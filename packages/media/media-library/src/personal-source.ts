/**
 * Personal tenant-scoped media library source backed by the `media_library`
 * per-record storage domain.
 * @module @deepseek-ai/dsh-media-library/src/personal-source
 */

import { createHash, randomUUID } from 'node:crypto'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { ResolvedMediaLibraryConfig } from './config.ts'
import type { MediaLibrarySource } from './source.ts'
import type { mediaLibraryDomainSpec } from './spec.ts'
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

  constructor(
    private readonly domain: MediaLibraryDomainHandle,
    private readonly config: ResolvedMediaLibraryConfig,
  ) {}

  /** Load all persisted records from the storage domain into memory indices. */
  load(): Promise<void> {
    this.assets.clear()
    this.byContentKey.clear()
    this.collections.clear()
    this.dismissed.clear()

    for (const [, record] of this.domain.table('assets').entries()) {
      this.assets.set(record.id, record)
      this.byContentKey.set(record.contentKey, record.id)
    }
    for (const [, collection] of this.domain.table('collections').entries()) {
      this.collections.set(collection.id, collection)
    }
    for (const [, entry] of this.domain.table('dismissed').entries()) {
      this.dismissed.add(entry.contentKey)
    }
    return Promise.resolve()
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
    return Promise.resolve(this.assets.get(id))
  }

  /**
   * Look up one indexed asset by its deduplication content key.
   * @param contentKey - deduplication key stored on the asset.
   * @returns the asset indexed under the key, or undefined when none matches.
   */
  getByContentKey(contentKey: string): MediaAssetRecord | undefined {
    const id = this.byContentKey.get(contentKey)
    return id === undefined ? undefined : this.assets.get(id)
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
    if (mode === 'auto' && this.dismissed.has(input.contentKey)) {
      return undefined
    }
    if (mode === 'explicit' && this.dismissed.has(input.contentKey)) {
      this.dismissed.delete(input.contentKey)
      await this.domain.table('dismissed').delete(dismissedTableKey(input.contentKey))
    }

    const existingId = this.byContentKey.get(input.contentKey)
    if (existingId !== undefined) {
      const existing = this.assets.get(existingId)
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
        await this.domain.table('assets').put(updated.id, updated)
        this.assets.set(updated.id, updated)
        return { item: updated, deduplicated: true }
      }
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
    await this.domain.table('assets').put(id, record)
    this.assets.set(id, record)
    this.byContentKey.set(record.contentKey, id)
    return { item: record, deduplicated: false }
  }

  /** @inheritdoc */
  list(query: MediaListQuery = {}): Promise<MediaListResult> {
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
    const existing = this.assets.get(req.id)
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
    await this.domain.table('assets').put(updated.id, updated)
    this.assets.set(updated.id, updated)
    return updated
  }

  /**
   * Batch-update multiple personal assets.
   * @param req - target asset ids and the shared patch: role, favorite, pinned-subject, and tag or collection additions and removals.
   * @returns the records that were updated; ids missing from the index are skipped, so the result can be shorter than the request.
   */
  async batchUpdate(req: MediaBatchUpdateRequest): Promise<readonly MediaAssetRecord[]> {
    const updatedList: MediaAssetRecord[] = []
    for (const id of req.ids) {
      const existing = this.assets.get(id)
      if (existing === undefined) continue
      const removeTagSet = new Set(req.removeTags ?? [])
      const nextTags = normalizeTags(
        [...existing.tags.filter(t => !removeTagSet.has(t)), ...(req.addTags ?? [])],
        this.config.maxTagsPerAsset,
        this.config.maxTagLength,
      )
      const removeColSet = new Set(req.removeCollectionIds ?? [])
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
      await this.domain.table('assets').put(updated.id, updated)
      this.assets.set(updated.id, updated)
      updatedList.push(updated)
    }
    return updatedList
  }

  /**
   * Remove assets from the index (non-destructive) and suppress future auto-backfill.
   * @param ids - assets to dismiss from the library; unknown ids are skipped.
   * @returns the number of records removed.
   */
  async remove(ids: readonly MediaAssetId[]): Promise<number> {
    let removed = 0
    const now = Date.now()
    for (const id of ids) {
      const existing = this.assets.get(id)
      if (existing === undefined) continue
      await this.domain.table('assets').delete(id)
      this.assets.delete(id)
      if (this.byContentKey.get(existing.contentKey) === id) {
        this.byContentKey.delete(existing.contentKey)
      }
      this.dismissed.add(existing.contentKey)
      await this.domain.table('dismissed').put(dismissedTableKey(existing.contentKey), {
        contentKey: existing.contentKey,
        dismissedAt: now,
      })
      removed++
    }
    return removed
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
    return [...this.collections.values()].sort((a, b) => a.createdAt - b.createdAt)
  }

  /**
   * Create a new collection.
   * @param name - display name, trimmed, truncated to 80 characters, and non-blank.
   * @returns the persisted collection record.
   */
  async createCollection(name: string): Promise<MediaCollectionRecord> {
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      throw new Error('media-library: collection name cannot be empty')
    }
    const now = Date.now()
    const record: MediaCollectionRecord = {
      id: randomUUID() as MediaCollectionId,
      name: trimmed.slice(0, 80),
      createdAt: now,
      updatedAt: now,
    }
    await this.domain.table('collections').put(record.id, record)
    this.collections.set(record.id, record)
    return record
  }

  /**
   * Rename an existing collection.
   * @param id - collection to rename.
   * @param name - new display name, trimmed, truncated to 80 characters, and non-blank.
   * @returns the updated record, or undefined when the id is unknown.
   */
  async renameCollection(id: MediaCollectionId, name: string): Promise<MediaCollectionRecord | undefined> {
    const existing = this.collections.get(id)
    if (existing === undefined) return undefined
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      throw new Error('media-library: collection name cannot be empty')
    }
    const updated: MediaCollectionRecord = {
      ...existing,
      name: trimmed.slice(0, 80),
      updatedAt: Date.now(),
    }
    await this.domain.table('collections').put(id, updated)
    this.collections.set(id, updated)
    return updated
  }

  /**
   * Delete a collection and unlink it from all assets.
   * @param id - collection to delete.
   * @returns true when the collection existed and was removed, false when the id is unknown.
   */
  async deleteCollection(id: MediaCollectionId): Promise<boolean> {
    if (!this.collections.has(id)) return false
    await this.domain.table('collections').delete(id)
    this.collections.delete(id)
    const now = Date.now()
    for (const asset of this.assets.values()) {
      if (!asset.collectionIds.includes(id)) continue
      const updated: MediaAssetRecord = {
        ...asset,
        collectionIds: asset.collectionIds.filter(cid => cid !== id),
        updatedAt: now,
      }
      await this.domain.table('assets').put(updated.id, updated)
      this.assets.set(updated.id, updated)
    }
    return true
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
}
