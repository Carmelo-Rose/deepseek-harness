/**
 * Personal tenant-scoped media library source backed by the `media_library`
 * per-record storage domain.
 * @module @deepseek-ai/dsh-media-library/src/personal-source
 */

import { createHash, randomUUID } from 'node:crypto'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { DatasetAction, DatasetReport } from '@deepseek-ai/dsh-unified-storage'
import type { ResolvedMediaLibraryConfig } from './config.ts'
import type { MediaLibrarySource } from './source.ts'
import type { DismissedContentKeyRecord, MediaLibraryGlobalState, mediaLibraryDomainSpec } from './spec.ts'
import type { mediaLibraryCutoverDomainSpec } from './cutover-spec.ts'
import { MediaLibrarySqliteStore, canonicalMediaJson, mediaLibraryFingerprint, type MediaMigrationState } from './sqlite-store.ts'
import {
  PERSONAL_SOURCE_ID,
  type MediaAssetId,
  type MediaAssetKind,
  type MediaAssetOrigin,
  type MediaAssetOriginMeta,
  type MediaAssetRecord,
  type MediaAssetRole,
  type MediaAssetStorage,
  type MediaBatchUpdateRequest,
  type MediaCollectionId,
  type MediaCollectionRecord,
  type MediaLibraryCounts,
  type MediaListQuery,
  type MediaListResult,
  type MediaSourceInfo,
  type MediaUpdateRequest,
  type SaveAssetResult,
} from './types.ts'

/** Storage domain handle type for `media_library`. */
export type MediaLibraryDomainHandle = Domain<typeof mediaLibraryDomainSpec>
/** Handle for the small durable active-store marker. */
export type MediaLibraryCutoverDomainHandle = Domain<typeof mediaLibraryCutoverDomainSpec>

/** Input for creating or deduplicating an asset in the personal library. */
export interface UpsertPersonalAssetInput {
  readonly kind: MediaAssetKind
  readonly role: MediaAssetRole
  readonly origin: MediaAssetOrigin
  readonly name: string
  readonly mediaType: string
  readonly bytes: number
  readonly width?: number
  readonly height?: number
  readonly durationSeconds?: number
  readonly contentKey: string
  readonly version: string
  readonly storage: MediaAssetStorage
  readonly favorite?: boolean
  readonly pinnedSubject?: boolean
  readonly tags?: readonly string[]
  readonly collectionIds?: readonly MediaCollectionId[]
  readonly note?: string
  readonly originMeta?: MediaAssetOriginMeta
  readonly createdAt?: number
}

/** Durable marker updates around the brief authoritative-store transition. */
export interface MediaLibraryCutoverCallbacks {
  /** Persist `switching` while the personal write lock is held. */
  begin(): Promise<void>
  /** Persist `sqlite` after the SQLite active bit commits. */
  complete(): Promise<void>
  /** Clear the marker after rollback is verified and the active bit commits. */
  rollback(): Promise<void>
}

const UPLOAD_ORIGINS: ReadonlySet<MediaAssetOrigin> = new Set([
  'manual-upload',
  'shared-import',
  'chat-upload',
  'video-input',
])

const OUTPUT_ORIGINS: ReadonlySet<MediaAssetOrigin> = new Set([
  'image2-output',
  'image2-split',
  'tool-image-output',
  'video-output',
  'tool-video-output',
  'video-remake-delivery',
])

const SUBJECT_ROLES: ReadonlySet<MediaAssetRole> = new Set(['product', 'model', 'logo'])

function dismissedTableKey(contentKey: string): string {
  return createHash('sha256').update(contentKey).digest('hex')
}

function normalizeTags(
  tags: readonly string[] | undefined,
  maxTags: number,
  maxLength: number,
): readonly string[] {
  if (tags === undefined) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    const trimmed = raw.trim().slice(0, maxLength)
    if (trimmed.length === 0 || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (out.length >= maxTags) break
  }
  return out
}

function isFrequentAsset(asset: MediaAssetRecord): boolean {
  return asset.favorite || asset.pinnedSubject
}

function isSubjectCandidate(asset: MediaAssetRecord): boolean {
  if (asset.kind !== 'image') return false
  return asset.favorite || asset.pinnedSubject || SUBJECT_ROLES.has(asset.role)
}

/** Personal read-write media library source for one tenant. */
export class PersonalLibrarySource implements MediaLibrarySource {
  private readonly assets = new Map<MediaAssetId, MediaAssetRecord>()
  private readonly byContentKey = new Map<string, MediaAssetId>()
  private readonly collections = new Map<MediaCollectionId, MediaCollectionRecord>()
  private readonly dismissed = new Set<string>()
  private writeChain: Promise<void> = Promise.resolve()
  private domainPromise: Promise<MediaLibraryDomainHandle> | undefined
  private resolvedDomain: MediaLibraryDomainHandle | undefined

  constructor(
    private readonly domainSource: MediaLibraryDomainHandle | (() => Promise<MediaLibraryDomainHandle>),
    private readonly config: ResolvedMediaLibraryConfig,
    private readonly sqlite?: MediaLibrarySqliteStore,
    private readonly authorize?: () => void,
    private readonly assertOperational?: () => void,
    private readonly cutover?: MediaLibraryCutoverCallbacks,
  ) {
    if (typeof domainSource !== 'function') this.resolvedDomain = domainSource
  }

  /** Load legacy indices, or only the small catalogs after an explicit SQLite switch. */
  async load(): Promise<void> {
    this.assets.clear()
    this.byContentKey.clear()
    this.collections.clear()
    this.dismissed.clear()

    if (this.sqlite?.isActive === true) {
      for (const collection of this.sqlite.listCollections()) this.collections.set(collection.id, collection)
      if (typeof this.domainSource === 'function') {
        this.resolvedDomain = undefined
        this.domainPromise = undefined
      }
    } else {
      const domain = await this.getDomain()
      for (const [, record] of domain.table('assets').entries()) {
        this.assets.set(record.id, record)
        this.byContentKey.set(record.contentKey, record.id)
      }
      for (const [, collection] of domain.table('collections').entries()) {
        this.collections.set(collection.id, collection)
      }
      for (const [, entry] of domain.table('dismissed').entries()) {
        this.dismissed.add(entry.contentKey)
      }
    }
    return Promise.resolve()
  }

  /**
   * Wait for all writes queued before teardown to settle.
   * @returns settlement once the accepted write chain drains.
   */
  drain(): Promise<void> { return this.writeChain }

  /**
   * Current authoritative SQLite revision for cache keys, or undefined in legacy mode.
   * @returns monotonic SQLite revision, or undefined while the legacy domain is authoritative.
   */
  queryVersion(): string | undefined {
    this.authorize?.()
    this.assertOperational?.()
    return this.sqlite?.isActive === true ? this.sqlite.revision : undefined
  }

  /**
   * Read the current backfill checkpoint from the authoritative store.
   * @returns durable backfill version and last run timestamp.
   */
  async backfillState(): Promise<MediaLibraryGlobalState> {
    this.authorize?.()
    this.assertOperational?.()
    if (this.sqlite?.isActive === true) return this.sqlite.backfillState()
    return (await this.getDomain()).global.get()
  }

  /**
   * Persist the backfill checkpoint with the authoritative media data.
   * @param state - backfill version and last run timestamp to persist.
   */
  async setBackfillState(state: MediaLibraryGlobalState): Promise<void> {
    return this.withWriteLock(async () => {
      if (this.sqlite?.isActive === true) this.sqlite.setBackfillState(state)
      else await (await this.getDomain()).global.set(state)
    })
  }

  /**
   * Migration status for the tenant coordinator.
   * @returns dataset migration status, progress, and verification flags.
   */
  async migrationReport(): Promise<DatasetReport> {
    this.authorize?.()
    if (this.sqlite === undefined) {
      const domain = await this.getDomain()
      return {
        count: domain.table('assets').size,
        status: 'legacy',
        checkpoint: '',
        progress: 0,
        error: null,
        verified: false,
        backup: false,
        rollbackReady: false,
      }
    }
    const state = this.sqlite.migrationState()
    const complete = state.status === 'ready' || state.status === 'verified' || state.status === 'active' || state.status === 'rolled-back'
    const count = this.sqlite.isActive
      ? this.sqlite.countAssets()
      : (await this.getDomain()).table('assets').size
    let progress: number
    if (complete) progress = 100
    else if (state.expectedCount === 0) progress = 0
    else progress = Math.min(99, Math.floor((state.copiedCount / state.expectedCount) * 100))
    return {
      count,
      status: this.sqlite.isActive ? 'active' : state.status,
      checkpoint: state.checkpoint,
      progress,
      error: state.error,
      verified: state.verifiedFingerprint !== null,
      backup: state.verifiedFingerprint !== null || this.sqlite.isActive,
      rollbackReady: this.sqlite.isActive,
    }
  }

  /**
   * Copy and verify legacy media, then switch only after explicit coordinator commands.
   * @param action - coordinator command selecting copy, verify, switch, rollback, or rebuild.
   * @param batchSize - requested copy batch size, clamped to 1–10000 records.
   */
  runMigration(action: DatasetAction, batchSize: number): Promise<void> {
    this.authorize?.()
    if (this.sqlite === undefined) {
      throw /* plain-error: runMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: unified storage is not mounted for this tenant')
    }
    const size = Math.max(1, Math.min(10_000, Math.trunc(batchSize)))
    return this.withWriteLock(async () => {
      switch (action) {
        case 'start':
        case 'retry':
          await this.startMigration()
          await this.copyMigrationBatch(size)
          return
        case 'resume':
          await this.copyMigrationBatch(size)
          return
        case 'pause':
          this.updateMigrationState({ ...this.requireSqlite().migrationState(), status: 'paused', error: null })
          return
        case 'verify':
          await this.verifyMigration()
          return
        case 'switch':
          await this.switchToSqlite()
          return
        case 'rollback':
          await this.rollbackToLegacy()
          return
        case 'rebuild':
          if (this.requireSqlite().isActive) {
            throw /* plain-error: runMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: rebuilding the active media database requires a separate verified snapshot')
          }
          await this.startMigration()
          await this.copyMigrationBatch(size)
          return
      }
    }, false)
  }

  /** @inheritdoc */
  info(): MediaSourceInfo {
    return {
      id: PERSONAL_SOURCE_ID,
      label: 'Personal library',
      scope: 'tenant',
      defaultRole: 'general',
      available: true,
      capabilities: {
        write: true,
        update: true,
        remove: true,
        organize: true,
        favorite: true,
        browseFolders: false,
      },
    }
  }

  /** @inheritdoc */
  get(id: MediaAssetId): Promise<MediaAssetRecord | undefined> {
    this.authorize?.()
    this.assertOperational?.()
    return Promise.resolve(this.readAsset(id))
  }

  /**
   * Look up one indexed asset by its deduplication content key.
   * @param contentKey - deduplication key stored on the asset.
   * @returns the asset indexed under the key, or undefined when none matches.
   */
  getByContentKey(contentKey: string): MediaAssetRecord | undefined {
    this.authorize?.()
    this.assertOperational?.()
    return this.sqlite?.isActive === true
      ? this.sqlite.getAssetByContentKey(contentKey)
      : this.readAssetByContentKey(contentKey)
  }

  /**
   * Insert or deduplicate one asset in the personal library.
   * @param input - asset fields and storage locator.
   * @param mode - `'auto'` respects `dismissed` suppression; `'explicit'` restores dismissed keys.
   * @returns saved record and whether it matched an existing record, or undefined if suppressed.
   */
  async upsert(
    input: UpsertPersonalAssetInput,
    mode: 'explicit' | 'auto',
  ): Promise<SaveAssetResult | undefined> {
    return this.withWriteLock(async () => {
      const dismissed = this.sqlite?.isActive === true
        ? this.sqlite.isDismissed(input.contentKey)
        : this.dismissed.has(input.contentKey)
      if (mode === 'auto' && dismissed) return undefined
      if (mode === 'explicit' && dismissed && this.sqlite?.isActive !== true) {
        this.dismissed.delete(input.contentKey)
        await (await this.getDomain()).table('dismissed').delete(dismissedTableKey(input.contentKey))
      }
      const restoreKey = mode === 'explicit' && dismissed ? input.contentKey : undefined

      const existing = this.readAssetByContentKey(input.contentKey)
      if (existing !== undefined) {
        if (mode === 'auto') {
          return { item: existing, deduplicated: true }
        }
        const mergedTags = input.tags === undefined
          ? existing.tags
          : normalizeTags([...existing.tags, ...input.tags], this.config.maxTagsPerAsset, this.config.maxTagLength)
        const mergedCollections = input.collectionIds === undefined
          ? existing.collectionIds
          : [...new Set([...existing.collectionIds, ...input.collectionIds.filter(id => this.collections.has(id))])]
        const nextNote = input.note !== undefined ? input.note.slice(0, this.config.maxNoteLength) : existing.note
        const updated: MediaAssetRecord = {
          ...existing,
          role: input.role !== 'general' ? input.role : existing.role,
          favorite: input.favorite ?? existing.favorite,
          pinnedSubject: input.pinnedSubject ?? existing.pinnedSubject,
          tags: mergedTags,
          collectionIds: mergedCollections,
          ...nextNote === undefined ? {} : { note: nextNote },
          updatedAt: Date.now(),
        }
        await this.writeAsset(updated, restoreKey)
        return { item: updated, deduplicated: true }
      }

      const now = Date.now()
      const createdAt = input.createdAt ?? now
      const id = randomUUID() as MediaAssetId
      const validCollections = (input.collectionIds ?? []).filter(cid => this.collections.has(cid))
      const record: MediaAssetRecord = {
        id,
        sourceId: PERSONAL_SOURCE_ID,
        scope: 'tenant',
        kind: input.kind,
        role: input.role,
        origin: input.origin,
        name: input.name.trim() || 'untitled',
        mediaType: input.mediaType,
        bytes: input.bytes,
        ...input.width === undefined ? {} : { width: input.width },
        ...input.height === undefined ? {} : { height: input.height },
        ...input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds },
        contentKey: input.contentKey,
        version: input.version,
        storage: input.storage,
        favorite: input.favorite ?? false,
        pinnedSubject: input.pinnedSubject ?? false,
        tags: normalizeTags(input.tags, this.config.maxTagsPerAsset, this.config.maxTagLength),
        collectionIds: [...new Set(validCollections)],
        ...input.note === undefined ? {} : { note: input.note.slice(0, this.config.maxNoteLength) },
        ...input.originMeta === undefined ? {} : { originMeta: input.originMeta },
        createdAt,
        updatedAt: now,
      }
      await this.writeAsset(record, restoreKey)
      this.byContentKey.set(record.contentKey, id)
      return { item: record, deduplicated: false }
    })
  }

  /** @inheritdoc */
  list(query: MediaListQuery = {}): Promise<MediaListResult> {
    this.authorize?.()
    this.assertOperational?.()
    if (this.sqlite?.isActive === true) {
      return Promise.resolve(this.sqlite.list(query, this.config.maxPageSize, this.config.defaultPageSize))
    }
    const allItems = [...this.assets.values()]
    const counts = this.computeCounts(allItems)
    const search = query.query?.trim().toLowerCase() ?? ''
    const kindSet = query.kinds !== undefined && query.kinds.length > 0 ? new Set(query.kinds) : undefined
    const roleSet = query.roles !== undefined && query.roles.length > 0 ? new Set(query.roles) : undefined
    const originSet = query.origins !== undefined && query.origins.length > 0 ? new Set(query.origins) : undefined

    const filtered = allItems.filter((item) => {
      if (query.view === 'favorites' && !isFrequentAsset(item)) return false
      if (query.view === 'subjects' && !isSubjectCandidate(item)) return false
      if (query.view === 'uploads' && !UPLOAD_ORIGINS.has(item.origin)) return false
      if (query.view === 'outputs' && !OUTPUT_ORIGINS.has(item.origin)) return false
      if (kindSet !== undefined && !kindSet.has(item.kind)) return false
      if (roleSet !== undefined && !roleSet.has(item.role)) return false
      if (originSet !== undefined && !originSet.has(item.origin)) return false
      if (query.collectionId !== undefined && !item.collectionIds.includes(query.collectionId)) return false
      if (query.tag !== undefined && !item.tags.includes(query.tag)) return false
      if (search.length > 0) {
        const hay = [
          item.name,
          item.note ?? '',
          item.originMeta?.prompt ?? '',
          item.originMeta?.importedFrom?.relativePath ?? '',
          ...item.tags,
        ].join(' ').toLowerCase()
        if (!hay.includes(search)) return false
      }
      return true
    })

    const sort = query.sort ?? 'newest'
    filtered.sort((a, b) => {
      switch (sort) {
        case 'oldest':
          return a.createdAt - b.createdAt || a.id.localeCompare(b.id)
        case 'name-asc':
          return a.name.localeCompare(b.name) || b.createdAt - a.createdAt
        case 'size-desc':
          return b.bytes - a.bytes || b.createdAt - a.createdAt
        case 'newest':
        default:
          return b.createdAt - a.createdAt || a.id.localeCompare(b.id)
      }
    })

    const limit = Math.max(1, Math.min(query.limit ?? this.config.defaultPageSize, this.config.maxPageSize))
    const offset = query.cursor !== undefined ? Math.max(0, Number.parseInt(query.cursor, 10) || 0) : 0
    const page = filtered.slice(offset, offset + limit)
    const nextCursor = offset + page.length < filtered.length ? String(offset + page.length) : undefined

    return Promise.resolve({
      items: page,
      ...nextCursor === undefined ? {} : { nextCursor },
      total: filtered.length,
      counts,
    })
  }

  /**
   * Update mutable fields of one personal asset.
   * @param req - target asset id plus the fields to overwrite; omitted fields keep their current values.
   * @returns the updated record, or undefined when the id is not indexed.
   */
  async update(req: MediaUpdateRequest): Promise<MediaAssetRecord | undefined> {
    return this.withWriteLock(async () => {
      const existing = this.readAsset(req.id)
      if (existing === undefined) return undefined
      const nextNote = req.note !== undefined ? req.note.slice(0, this.config.maxNoteLength) : existing.note
      const updated: MediaAssetRecord = {
        ...existing,
        name: req.name !== undefined ? (req.name.trim() || existing.name) : existing.name,
        role: req.role ?? existing.role,
        favorite: req.favorite ?? existing.favorite,
        pinnedSubject: req.pinnedSubject ?? existing.pinnedSubject,
        tags: req.tags !== undefined
          ? normalizeTags(req.tags, this.config.maxTagsPerAsset, this.config.maxTagLength)
          : existing.tags,
        collectionIds: req.collectionIds !== undefined
          ? [...new Set(req.collectionIds.filter(id => this.collections.has(id)))]
          : existing.collectionIds,
        ...nextNote === undefined ? {} : { note: nextNote },
        updatedAt: Date.now(),
      }
      await this.writeAsset(updated)
      return updated
    })
  }

  /**
   * Batch-update multiple personal assets.
   * @param req - target asset ids plus shared flag, tag, and collection changes.
   * @returns updated records in request order, omitting ids that are not indexed.
   */
  async batchUpdate(req: MediaBatchUpdateRequest): Promise<readonly MediaAssetRecord[]> {
    return this.withWriteLock(async () => {
      const updatedList: MediaAssetRecord[] = []
      const removeTagSet = new Set(req.removeTags ?? [])
      const removeColSet = new Set(req.removeCollectionIds ?? [])
      for (const id of req.ids) {
        const existing = this.readAsset(id)
        if (existing === undefined) continue
        const nextTags = normalizeTags(
          [...existing.tags.filter(t => !removeTagSet.has(t)), ...(req.addTags ?? [])],
          this.config.maxTagsPerAsset,
          this.config.maxTagLength,
        )
        const nextCols = [...new Set([
          ...existing.collectionIds.filter(c => !removeColSet.has(c)),
          ...(req.addCollectionIds ?? []).filter(c => this.collections.has(c)),
        ])]
        const updated: MediaAssetRecord = {
          ...existing,
          role: req.role ?? existing.role,
          favorite: req.favorite ?? existing.favorite,
          pinnedSubject: req.pinnedSubject ?? existing.pinnedSubject,
          tags: nextTags,
          collectionIds: nextCols,
          updatedAt: Date.now(),
        }
        await this.writeAsset(updated)
        updatedList.push(updated)
      }
      return updatedList
    })
  }

  /**
   * Remove assets from the index (non-destructive) and suppress future auto-backfill.
   * @param ids - assets to dismiss from the library; unknown ids are skipped.
   * @returns the number of records removed.
   */
  async remove(ids: readonly MediaAssetId[]): Promise<number> {
    return this.withWriteLock(async () => {
      let removed = 0
      const now = Date.now()
      for (const id of ids) {
        const existing = this.readAsset(id)
        if (existing === undefined) continue
        if (this.byContentKey.get(existing.contentKey) === id) this.byContentKey.delete(existing.contentKey)
        const dismissed: DismissedContentKeyRecord = { contentKey: existing.contentKey, dismissedAt: now }
        this.dismissed.add(existing.contentKey)
        if (this.sqlite?.isActive === true) this.sqlite.deleteAssetAndDismiss(id, dismissed)
        else {
          await this.deleteAsset(id)
          await (await this.getDomain()).table('dismissed').put(dismissedTableKey(existing.contentKey), dismissed)
        }
        removed++
      }
      return removed
    })
  }

  /**
   * Toggle or set favorite state by content key.
   * @param contentKey - deduplication key of the target asset.
   * @param favorite - desired state; omitted flips the current value.
   * @returns the updated record, or undefined when the key is not indexed; an already-matching record returns unchanged.
   */
  async toggleFavoriteByKey(contentKey: string, favorite?: boolean): Promise<MediaAssetRecord | undefined> {
    const existing = this.getByContentKey(contentKey)
    if (existing === undefined) return undefined
    const nextFavorite = favorite ?? !existing.favorite
    if (nextFavorite === existing.favorite) return existing
    return this.update({ id: existing.id, favorite: nextFavorite })
  }

  /**
   * List all user collections sorted by creation time.
   * @returns a snapshot of every collection, oldest first.
   */
  listCollections(): readonly MediaCollectionRecord[] {
    this.authorize?.()
    this.assertOperational?.()
    if (this.sqlite?.isActive === true) return this.sqlite.listCollections()
    return [...this.collections.values()].sort((a, b) => a.createdAt - b.createdAt)
  }

  /**
   * Create a new collection.
   * @param name - display name, trimmed, truncated to 80 characters, and non-blank.
   * @returns the persisted collection record.
   */
  async createCollection(name: string): Promise<MediaCollectionRecord> {
    return this.withWriteLock(async () => {
      const trimmed = name.trim()
      if (trimmed.length === 0) throw /* plain-error: createCollection throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: collection name cannot be empty')
      const now = Date.now()
      const record: MediaCollectionRecord = {
        id: randomUUID() as MediaCollectionId,
        name: trimmed.slice(0, 80),
        createdAt: now,
        updatedAt: now,
      }
      if (this.sqlite?.isActive === true) this.sqlite.putCollection(record)
      else await (await this.getDomain()).table('collections').put(record.id, record)
      this.collections.set(record.id, record)
      return record
    })
  }

  /**
   * Rename an existing collection.
   * @param id - collection to rename.
   * @param name - new display name, trimmed, truncated to 80 characters, and non-blank.
   * @returns the updated record, or undefined when the id is unknown.
   */
  async renameCollection(id: MediaCollectionId, name: string): Promise<MediaCollectionRecord | undefined> {
    return this.withWriteLock(async () => {
      const existing = this.sqlite?.isActive === true ? this.sqlite.getCollection(id) : this.collections.get(id)
      if (existing === undefined) return undefined
      const trimmed = name.trim()
      if (trimmed.length === 0) throw /* plain-error: renameCollection throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: collection name cannot be empty')
      const updated: MediaCollectionRecord = {
        ...existing,
        name: trimmed.slice(0, 80),
        updatedAt: Date.now(),
      }
      if (this.sqlite?.isActive === true) this.sqlite.putCollection(updated)
      else await (await this.getDomain()).table('collections').put(id, updated)
      this.collections.set(id, updated)
      return updated
    })
  }

  /**
   * Delete a collection and unlink it from all assets.
   * @param id - collection to delete.
   * @returns true when the collection existed and was removed, false when the id is unknown.
   */
  async deleteCollection(id: MediaCollectionId): Promise<boolean> {
    return this.withWriteLock(async () => {
      const existing = this.sqlite?.isActive === true ? this.sqlite.getCollection(id) : this.collections.get(id)
      if (existing === undefined) return false
      const now = Date.now()
      if (this.sqlite?.isActive === true) {
        this.sqlite.unlinkCollection(id, now)
      } else {
        const domain = await this.getDomain()
        await domain.table('collections').delete(id)
        for (const asset of this.assets.values()) {
          if (!asset.collectionIds.includes(id)) continue
          const updated: MediaAssetRecord = {
            ...asset,
            collectionIds: asset.collectionIds.filter(cid => cid !== id),
            updatedAt: now,
          }
          await domain.table('assets').put(updated.id, updated)
          this.assets.set(updated.id, updated)
        }
      }
      this.collections.delete(id)
      return true
    })
  }

  private computeCounts(items: readonly MediaAssetRecord[]): MediaLibraryCounts {
    let favorites = 0
    let subjects = 0
    let uploads = 0
    let outputs = 0
    const byCollection: Record<string, number> = {}
    for (const col of this.collections.keys()) byCollection[col] = 0
    for (const item of items) {
      if (isFrequentAsset(item)) favorites++
      if (isSubjectCandidate(item)) subjects++
      if (UPLOAD_ORIGINS.has(item.origin)) uploads++
      if (OUTPUT_ORIGINS.has(item.origin)) outputs++
      for (const cid of item.collectionIds) {
        if (cid in byCollection) byCollection[cid] = (byCollection[cid] ?? 0) + 1
      }
    }
    return {
      all: items.length,
      favorites,
      subjects,
      uploads,
      outputs,
      byCollection,
    }
  }

  private readAsset(id: MediaAssetId): MediaAssetRecord | undefined {
    return this.sqlite?.isActive === true ? this.sqlite.getAsset(id) : this.assets.get(id)
  }

  private readAssetByContentKey(contentKey: string): MediaAssetRecord | undefined {
    if (this.sqlite?.isActive === true) return this.sqlite.getAssetByContentKey(contentKey)
    const id = this.byContentKey.get(contentKey)
    return id === undefined ? undefined : this.readAsset(id)
  }

  private async writeAsset(record: MediaAssetRecord, restoreContentKey?: string): Promise<void> {
    if (this.sqlite?.isActive === true) {
      if (restoreContentKey === undefined) this.sqlite.putAsset(record)
      else this.sqlite.putAssetAndRestore(record, restoreContentKey)
      return
    }
    await (await this.getDomain()).table('assets').put(record.id, record)
    this.assets.set(record.id, record)
    this.byContentKey.set(record.contentKey, record.id)
  }

  private async deleteAsset(id: MediaAssetId): Promise<void> {
    if (this.sqlite?.isActive === true) {
      this.sqlite.deleteAsset(id)
      return
    }
    await (await this.getDomain()).table('assets').delete(id)
    this.assets.delete(id)
  }

  private withWriteLock<T>(operation: () => Promise<T>, requireOperational = true): Promise<T> {
    const current = this.writeChain.then(() => {
      this.authorize?.()
      if (requireOperational) this.assertOperational?.()
      return operation()
    })
    this.writeChain = current.then(() => undefined, () => undefined)
    return current
  }

  private async startMigration(): Promise<void> {
    const sqlite = this.requireSqlite()
    if (sqlite.isActive) throw /* plain-error: startMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: migration cannot restart after SQLite becomes authoritative')
    const domain = await this.getDomain()
    sqlite.clearForMigration(domain.table('assets').keys())
    const state: MediaMigrationState = {
      status: 'copying',
      checkpoint: '',
      expectedCount: domain.table('assets').size,
      copiedCount: 0,
      sourceFingerprint: '',
      verifiedFingerprint: null,
      error: null,
    }
    sqlite.setBackfillState(domain.global.get())
    const sourceFingerprint = await this.legacyFingerprint()
    for (const [, collection] of domain.table('collections').entries()) sqlite.putCollection(collection)
    for (const [, record] of domain.table('dismissed').entries()) sqlite.putDismissed(record)
    sqlite.setMigrationState({ ...state, sourceFingerprint })
  }

  private async copyMigrationBatch(batchSize: number): Promise<void> {
    const sqlite = this.requireSqlite()
    if (sqlite.isActive) throw /* plain-error: copyMigrationBatch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: the SQLite dataset is already active')
    const state = sqlite.migrationState()
    if (state.status !== 'copying' && state.status !== 'paused') {
      throw /* plain-error: copyMigrationBatch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`media-library: cannot copy a migration in state "${state.status}"`)
    }
    const domain = await this.getDomain()
    const checkpoint = state.checkpoint
    const keys = sqlite.copyKeys(checkpoint, batchSize)
    if (keys.length > 0) {
      const source = domain.table('assets')
      sqlite.putAssetBatch(keys.flatMap((key) => {
        const record = source.get(key)
        return record ? [record] : []
      }))
      sqlite.setMigrationState({
        ...state,
        status: 'copying',
        checkpoint: keys.at(-1) ?? '',
        copiedCount: state.copiedCount + keys.length,
        error: null,
      })
      return
    }
    sqlite.setMigrationState({ ...state, status: 'ready', error: null })
  }

  private async verifyMigration(): Promise<void> {
    const sqlite = this.requireSqlite()
    if (sqlite.isActive) throw /* plain-error: verifyMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: active SQLite data is already authoritative')
    let state = sqlite.migrationState()
    if (state.status !== 'ready' && state.status !== 'verified' && state.status !== 'rolled-back') {
      throw /* plain-error: verifyMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: migration copy is incomplete; resume it before verification')
    }
    const { fingerprint: legacyFingerprint, assetCount } = await this.synchronizeSqliteFromLegacy()
    const sqliteFingerprint = sqlite.dataFingerprint()
    if (sqliteFingerprint !== legacyFingerprint) {
      const error = 'The synchronized SQLite data differs from the legacy media snapshot.'
      sqlite.setMigrationState({ ...state, status: 'failed', error, verifiedFingerprint: null })
      throw /* plain-error: verifyMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`media-library: ${error}`)
    }
    state = {
      ...state,
      expectedCount: assetCount,
      copiedCount: assetCount,
      sourceFingerprint: legacyFingerprint,
    }
    sqlite.setMigrationState({
      ...state,
      status: 'verified',
      checkpoint: 'verified',
      verifiedFingerprint: legacyFingerprint,
      error: null,
    })
  }

  private async switchToSqlite(): Promise<void> {
    const sqlite = this.requireSqlite()
    const state = sqlite.migrationState()
    if (sqlite.isActive || state.status !== 'verified' || state.verifiedFingerprint === null) {
      throw /* plain-error: switchToSqlite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: verified legacy migration is required before switching')
    }
    const { fingerprint: currentFingerprint, assetCount } = await this.synchronizeSqliteFromLegacy()
    if (currentFingerprint !== state.verifiedFingerprint || sqlite.dataFingerprint() !== state.verifiedFingerprint) {
      sqlite.setMigrationState({
        ...state,
        status: 'ready',
        expectedCount: assetCount,
        copiedCount: assetCount,
        checkpoint: 'verify-required',
        sourceFingerprint: currentFingerprint,
        error: 'Media changed after verification; verify again before switching.',
        verifiedFingerprint: null,
      })
      throw /* plain-error: switchToSqlite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: media changed after verification; verify again before switching')
    }
    const cutover = this.cutover
    if (!cutover) throw /* plain-error: switchToSqlite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: cutover coordinator is unavailable')
    await cutover.begin()
    try {
      sqlite.setActive(true, { ...state, status: 'active', checkpoint: 'active', error: null })
    } catch (error) {
      await cutover.rollback()
      throw error
    }
    await cutover.complete()
    await this.load()
  }

  private async rollbackToLegacy(): Promise<void> {
    const sqlite = this.requireSqlite()
    if (!sqlite.isActive) throw /* plain-error: rollbackToLegacy throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite is not active, so rollback is unavailable')

    const collections = sqlite.listCollections()
    const dismissed = sqlite.allDismissed()
    const domain = await this.getDomain()
    const assetTable = domain.table('assets')
    const collectionTable = domain.table('collections')
    const dismissedTable = domain.table('dismissed')
    for (const id of assetTable.keys()) {
      const record = assetTable.get(id)
      if (record === undefined) continue
      if (record.id !== id) throw /* plain-error: rollbackToLegacy throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: legacy asset key does not match its record ID')
      if (sqlite.getAsset(record.id) === undefined) await assetTable.delete(id)
    }
    let assetCheckpoint = ''
    while (true) {
      const batch = sqlite.legacyBatch(assetCheckpoint, 500)
      if (batch.length === 0) break
      for (const record of batch) await assetTable.put(record.id, record)
      assetCheckpoint = batch.at(-1)?.id ?? assetCheckpoint
    }
    await collectionTable.deleteMany([...collectionTable.keys()].filter(id => !collections.some(record => record.id === id)))
    for (const record of collections) await collectionTable.put(record.id, record)
    const dismissedByKey = new Set(dismissed.map(record => dismissedTableKey(record.contentKey)))
    await dismissedTable.deleteMany([...dismissedTable.keys()].filter(key => !dismissedByKey.has(key)))
    for (const record of dismissed) await dismissedTable.put(dismissedTableKey(record.contentKey), record)
    await domain.global.set(sqlite.backfillState())

    const state = sqlite.migrationState()
    const restoredFingerprint = await this.legacyFingerprint()
    if (restoredFingerprint !== sqlite.dataFingerprint()) {
      sqlite.setMigrationState({ ...state, status: 'failed', error: 'Legacy rollback copy could not be verified.', verifiedFingerprint: null })
      throw /* plain-error: rollbackToLegacy throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: legacy rollback copy could not be verified; SQLite remains authoritative')
    }
    sqlite.setActive(false, { ...state, status: 'rolled-back', checkpoint: 'rolled-back', verifiedFingerprint: null, error: null })
    await this.cutover?.rollback()
    await this.load()
  }

  private async legacyFingerprint(): Promise<string> {
    const domain = await this.getDomain()
    const assets = [...domain.table('assets').entries()].map(([, record]) => record)
    const collections = [...domain.table('collections').entries()].map(([, record]) => record)
    const dismissed = [...domain.table('dismissed').entries()].map(([, record]) => record)
    return mediaLibraryFingerprint(assets, collections, dismissed, domain.global.get())
  }

  /**
   * Compare complete legacy and SQLite snapshots while recovering a marked cutover.
   * @returns true when SQLite is mounted and its fingerprint matches the legacy snapshot.
   */
  async matchesSqliteSnapshot(): Promise<boolean> {
    if (this.sqlite === undefined) return false
    return await this.legacyFingerprint() === this.sqlite.dataFingerprint()
  }

  private async synchronizeSqliteFromLegacy(): Promise<{ readonly fingerprint: string; readonly assetCount: number }> {
    const sqlite = this.requireSqlite()
    const domain = await this.getDomain()
    const assets = [...domain.table('assets').entries()].map(([, record]) => record)
    const assetsById = new Map(assets.map(record => [record.id, record]))
    for (const existing of sqlite.allAssets()) {
      if (!assetsById.has(existing.id)) sqlite.deleteAsset(existing.id)
    }
    for (const record of assets) {
      const existing = sqlite.getAsset(record.id)
      if (existing === undefined || canonicalMediaJson(existing) !== canonicalMediaJson(record)) sqlite.putAsset(record)
    }

    const collections = [...domain.table('collections').entries()].map(([, record]) => record)
    const collectionsById = new Map(collections.map(record => [record.id, record]))
    for (const existing of sqlite.listCollections()) {
      if (!collectionsById.has(existing.id)) sqlite.deleteCollection(existing.id)
    }
    for (const record of collections) {
      const existing = sqlite.getCollection(record.id)
      if (existing === undefined || canonicalMediaJson(existing) !== canonicalMediaJson(record)) sqlite.putCollection(record)
    }

    const dismissed = [...domain.table('dismissed').entries()].map(([, record]) => record)
    const globalState = domain.global.get()
    if (canonicalMediaJson(sqlite.backfillState()) !== canonicalMediaJson(globalState)) sqlite.setBackfillState(globalState)
    const dismissedKeys = new Set(dismissed.map(record => record.contentKey))
    for (const existing of sqlite.allDismissed()) {
      if (!dismissedKeys.has(existing.contentKey)) sqlite.deleteDismissed(existing.contentKey)
    }
    const currentDismissed = new Map(sqlite.allDismissed().map(record => [record.contentKey, record]))
    for (const record of dismissed) {
      const existing = currentDismissed.get(record.contentKey)
      if (existing === undefined || canonicalMediaJson(existing) !== canonicalMediaJson(record)) sqlite.putDismissed(record)
    }

    return {
      fingerprint: mediaLibraryFingerprint(assets, collections, dismissed, globalState),
      assetCount: assets.length,
    }
  }

  private updateMigrationState(state: MediaMigrationState): void {
    this.requireSqlite().setMigrationState(state)
  }

  private requireSqlite(): MediaLibrarySqliteStore {
    if (this.sqlite === undefined) throw /* plain-error: requireSqlite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: unified storage is not mounted for this tenant')
    return this.sqlite
  }

  private getDomain(): Promise<MediaLibraryDomainHandle> {
    if (this.resolvedDomain !== undefined) return Promise.resolve(this.resolvedDomain)
    if (this.domainPromise !== undefined) return this.domainPromise
    if (typeof this.domainSource !== 'function') {
      this.resolvedDomain = this.domainSource
      return Promise.resolve(this.domainSource)
    }
    this.domainPromise = this.domainSource().then((domain) => {
      this.resolvedDomain = domain
      return domain
    }, (error: unknown) => {
      this.domainPromise = undefined
      throw error
    })
    return this.domainPromise
  }
}
