/**
 * Unified Media Library Host service (`ctx.mediaLibrary`, Typert Remote
 * namespace `mediaLibrary`).
 * @module @deepseek-ai/dsh-media-library
 */

import { randomUUID } from 'node:crypto'
import os from 'node:os'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-unified-storage'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Config, resolveMediaLibraryConfig, type MediaLibraryConfig, type ResolvedMediaLibraryConfig } from './config.ts'
import { handleContentRequest, handleUploadRequest, handleZipRequest } from './http-routes.ts'
import { applyAutoIndexBatch, extractMediaFromSessionEvent, type IndexableSessionEvent } from './indexer.ts'
import { PersonalLibrarySource, type MediaLibraryCutoverDomainHandle, type MediaLibraryDomainHandle, type UpsertPersonalAssetInput } from './personal-source.ts'
import { ReadonlyDirSource } from './readonly-dir-source.ts'
import { kindFromMediaType, type MediaLibrarySource } from './source.ts'
import { CURRENT_BACKFILL_VERSION, mediaLibraryDomainSpec } from './spec.ts'
import { mediaLibraryCutoverDomainSpec } from './cutover-spec.ts'
import { MediaLibrarySqliteStore } from './sqlite-store.ts'
import { MediaThumbCache } from './thumb-cache.ts'
import { MediaPageReader } from './page-reader.ts'
import {
  PERSONAL_SOURCE_ID,
  type ImportFromSourceRequest,
  type MediaAssetOrigin,
  type MediaAssetRecord,
  type MediaBatchUpdateRequest,
  type MediaBrowseRequest,
  type MediaBrowseResult,
  type MediaCollectionId,
  type MediaCollectionRecord,
  type MediaGetRequest,
  type MediaLibraryChangedEvent,
  type MediaListQuery,
  type MediaListResult,
  type MediaRemoveRequest,
  type MediaRemoveResult,
  type MediaSourceId,
  type MediaSourceInfo,
  type MediaSyncResult,
  type MediaToggleFavoriteByKeyRequest,
  type MediaToggleFavoriteByKeyResult,
  type MediaUpdateRequest,
  type SaveAssetResult,
  type SaveFromAttachmentRequest,
} from './types.ts'

export type { MediaLibraryConfig, ResolvedMediaLibraryConfig, ResolvedSharedRoot, SharedRootConfig } from './config.ts'
export type { MediaLibrarySource, MediaContentStreamTarget } from './source.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    mediaLibrary: MediaLibraryService
  }
}

interface ConnectionFetchRegistration {
  readonly fetch: {
    register(route: {
      readonly path: string
      readonly methods: readonly string[]
      readonly requestBody: 'buffered' | 'streaming'
      readonly fetch: (request: Request) => Promise<Response>
    }): () => void
  }
}

const SUPPORTED_IMAGE_MIMES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

function attachmentUpsertInput(req: SaveFromAttachmentRequest, origin: MediaAssetOrigin): UpsertPersonalAssetInput {
  const storage = req.storage
  const common = {
    ...req.favorite === undefined ? {} : { favorite: req.favorite },
    ...req.tags === undefined ? {} : { tags: req.tags },
    ...req.collectionIds === undefined ? {} : { collectionIds: req.collectionIds },
    ...req.note === undefined ? {} : { note: req.note },
    ...req.originMeta === undefined ? {} : { originMeta: req.originMeta },
  }
  if (storage.kind === 'image-attachment') {
    return {
      kind: 'image',
      role: req.role ?? 'general',
      origin,
      name: req.name ?? storage.ref.name ?? `image-${storage.ref.attachmentId.slice(0, 8)}`,
      mediaType: storage.ref.mediaType,
      bytes: storage.ref.bytes,
      width: storage.ref.width,
      height: storage.ref.height,
      contentKey: `img:${storage.ref.attachmentId}`,
      version: storage.ref.attachmentId,
      storage,
      ...req.pinnedSubject === undefined ? {} : { pinnedSubject: req.pinnedSubject },
      ...common,
    }
  }
  return {
    kind: kindFromMediaType(storage.mediaType),
    role: req.role ?? 'general',
    origin,
    name: req.name ?? storage.ref.name,
    mediaType: storage.mediaType,
    bytes: storage.ref.bytes,
    contentKey: `file:${storage.ref.attachmentId}`,
    version: storage.ref.attachmentId,
    storage,
    pinnedSubject: false,
    ...common,
  }
}

/** Host service and Typert Remote for the unified media library. */
export class MediaLibraryService extends TypertRemoteService {
  static inject = ['attachments', 'storage', 'storageDomain']
  static Config = Config

  // A list can reuse posters only within this tenant service's lifetime.
  private readonly posterScope = randomUUID()
  private readonly resolvedConfig: ResolvedMediaLibraryConfig
  private readonly sourcesMap = new Map<MediaSourceId, MediaLibrarySource>()
  private readonly lifecycle = new AbortController()
  private personal!: PersonalLibrarySource
  private domain: MediaLibraryDomainHandle | undefined
  private domainPromise: Promise<MediaLibraryDomainHandle> | undefined
  private cutoverDomain!: MediaLibraryCutoverDomainHandle
  private sqliteStore: MediaLibrarySqliteStore | undefined
  private pageReader: MediaPageReader | undefined
  private readonly background = new Set<Promise<void>>()
  private thumbCache!: MediaThumbCache
  private revision = 0
  private ready!: Promise<void>

  constructor(ctx: Context, config: MediaLibraryConfig = {}) {
    super(ctx, 'mediaLibrary')
    this.resolvedConfig = resolveMediaLibraryConfig(config)

    const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
    this.thumbCache = new MediaThumbCache(path.join(home, 'cache', 'media-library'),
      this.resolvedConfig.thumbCacheMaxBytes, this.ctx.get('unifiedStorage'), this.resolvedConfig.ffmpegPath,
      this.resolvedConfig.videoThumbConcurrency, this.resolvedConfig.videoThumbTimeoutMs)

    this.ready = this.initialize()
    void this.ready.catch(() => {
      if (!this.lifecycle.signal.aborted) this.ctx.logger('mediaLibrary').error('Media library unavailable. Check the storage selection and backup before restarting.')
    })

    this.ctx.effect(() => async () => {
      this.lifecycle.abort()
      this.thumbCache.dispose()
      await this.ready.catch(() => undefined)
      await Promise.allSettled(this.background)
      await this.personal.drain()
      if (this.pageReader) await this.pageReader.close()
      if (this.sqliteStore) this.sqliteStore.close()
      await Promise.all([this.domain?.close(), this.cutoverDomain.close()])
    }, 'media-library: storage lifetime')

    this.ctx.inject(['connection'], (scope) => {
      const connection = Reflect.get(scope, 'connection') as ConnectionFetchRegistration | undefined
      if (connection?.fetch === undefined) return
      const deps = {
        config: this.resolvedConfig,
        attachments: this.ctx.attachments,
        personal: this.personal,
        thumbCache: this.thumbCache,
        getSource: (id: MediaSourceId) => this.sourcesMap.get(id),
        notifyChanged: (reason: MediaLibraryChangedEvent['reason']) => { this.emitChanged(reason) },
      }
      const httpDeps = () => ({
        ...deps,
        personal: this.personal,
        ...this.ctx.get('unifiedStorage') === undefined
          ? {}
          : { authorizeTenant: () => { this.authorizeTenantAccess() } },
      })
      scope.effect(() => connection.fetch.register({
        path: '/api/media-library/content',
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: async (request) => {
          await this.ready
          return handleContentRequest(request, httpDeps())
        },
      }), 'media-library: content route')
      scope.effect(() => connection.fetch.register({
        path: '/api/media-library/upload',
        methods: ['POST'],
        requestBody: 'streaming',
        fetch: async (request) => {
          await this.ready
          return handleUploadRequest(request, httpDeps())
        },
      }), 'media-library: upload route')
      scope.effect(() => connection.fetch.register({
        path: '/api/media-library/zip',
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async (request) => {
          await this.ready
          return handleZipRequest(request, httpDeps())
        },
      }), 'media-library: zip route')
    })

    // Real-time session event indexing.
    this.ctx.on('session/event', (session, event) => {
      this.track(this.handleSessionEvent(session.id, event))
    })
  }

  private track(task: Promise<unknown>): void {
    const work = task.then(() => {}, () => {
      if (!this.lifecycle.signal.aborted) this.ctx.logger('mediaLibrary').warn('Media indexing failed. Retry library synchronization.')
    }).finally(() => this.background.delete(work))
    this.background.add(work)
  }

  private async initialize(): Promise<void> {
    this.cutoverDomain = await this.ctx.storage.domain.open(mediaLibraryCutoverDomainSpec)
    const cutoverMode = this.cutoverDomain.global.get().mode
    const unifiedStorage = this.ctx.get('unifiedStorage')
    if (unifiedStorage === undefined && cutoverMode !== 'legacy') {
      throw /* plain-error: initialize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: unified storage was removed after cutover; restore it before starting this tenant')
    }
    if (unifiedStorage !== undefined) {
      const file = unifiedStorage.databasePath('media')
      this.sqliteStore = new MediaLibrarySqliteStore(file, false, cutoverMode !== 'legacy')
      this.pageReader = new MediaPageReader({
        file, maximum: this.resolvedConfig.maxPageSize, fallback: this.resolvedConfig.defaultPageSize,
      })
      this.personal = new PersonalLibrarySource(
        () => this.openLegacyDomain(),
        this.resolvedConfig,
        this.sqliteStore,
        () => { unifiedStorage.authorizeTenant() },
        () => { this.assertPersonalOperational() },
        {
          begin: async () => { await this.cutoverDomain.global.set({ mode: 'switching' }) },
          complete: async () => { await this.cutoverDomain.global.set({ mode: 'sqlite' }) },
          rollback: async () => { await this.cutoverDomain.global.set({ mode: 'legacy' }) },
        },
      )
      if (this.sqliteStore.isActive && cutoverMode === 'legacy') {
        throw /* plain-error: initialize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite is active without a durable cutover marker')
      }
      if (!this.sqliteStore.isActive && cutoverMode !== 'legacy') {
        if (!await this.personal.matchesSqliteSnapshot()) {
          throw /* plain-error: initialize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: cutover is incomplete and the legacy snapshot differs; media access is blocked')
        }
        await this.cutoverDomain.global.set({ mode: 'legacy' })
      } else if (this.sqliteStore.isActive && cutoverMode === 'switching') {
        await this.cutoverDomain.global.set({ mode: 'sqlite' })
      }
      this.ctx.effect(() => unifiedStorage.registerDataset('media', {
        report: async () => {
          await this.ready
          return this.personal.migrationReport()
        },
        run: async (action, batchSize) => {
          await this.ready
          await this.personal.runMigration(action, batchSize)
          if (action === 'switch' && this.sqliteStore?.isActive) {
            const previous = this.domain
            this.domain = undefined
            this.domainPromise = undefined
            await previous?.close()
          }
          this.emitChanged('update')
        },
      }), 'media-library: migration owner')
    } else {
      this.domain = await this.openLegacyDomain()
      this.personal = new PersonalLibrarySource(this.domain, this.resolvedConfig)
    }
    await this.personal.load()
    this.sourcesMap.set(PERSONAL_SOURCE_ID, this.personal)

    for (const root of this.resolvedConfig.sharedRoots) {
      const src = new ReadonlyDirSource(root, this.resolvedConfig, unifiedStorage)
      this.sourcesMap.set(root.id, src)
      if (unifiedStorage) {
        this.track(src.checkAvailability().then((available) => {
          if (!available && !this.lifecycle.signal.aborted) this.emitChanged('sources')
        }))
      } else await src.checkAvailability()
    }

    this.track(this.prewarmExistingVideoThumbs())

    if (this.resolvedConfig.backfillOnStart) {
      const globalState = await this.personal.backfillState()
      if (globalState.backfillVersion < CURRENT_BACKFILL_VERSION) {
        this.track(this.runBackfill())
      }
    }
  }

  private openLegacyDomain(): Promise<MediaLibraryDomainHandle> {
    if (this.domain !== undefined) return Promise.resolve(this.domain)
    if (this.domainPromise !== undefined) return this.domainPromise
    this.domainPromise = this.ctx.storage.domain.open(mediaLibraryDomainSpec).then((domain) => {
      this.domain = domain
      return domain
    }, (error: unknown) => {
      this.domainPromise = undefined
      throw error
    })
    return this.domainPromise
  }

  private authorizeTenantAccess(): void {
    this.ctx.get('unifiedStorage')?.authorizeTenant()
    this.assertPersonalOperational()
  }

  private async prewarmExistingVideoThumbs(): Promise<void> {
    if (this.lifecycle.signal.aborted) return
    this.authorizeTenantAccess()
    const page = await this.personal.list({
      kinds: ['video'],
      sort: 'newest',
      limit: Math.min(24, this.resolvedConfig.maxPageSize),
    })
    this.authorizeTenantAccess()
    const items = page.items.filter(item => item.storage.kind === 'file-attachment')
    for (let offset = 0; offset < items.length; offset += 2) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- lifecycle can abort between awaited prewarm batches.
      if (this.lifecycle.signal.aborted) return
      await Promise.all(items.slice(offset, offset + 2).map(async (item) => {
        if (item.storage.kind !== 'file-attachment') return
        this.authorizeTenantAccess()
        const hostPath = this.ctx.attachments.fileHostPath(item.storage.ref)
        if (hostPath === undefined) return
        await this.thumbCache.prewarmVideoThumbs(hostPath, item.version)
      }))
    }
  }

  private assertPersonalOperational(): void {
    const unifiedStorage = this.ctx.get('unifiedStorage')
    if (unifiedStorage !== undefined) unifiedStorage.authorizeTenant()
    const mode = this.cutoverDomain.global.get().mode
    const sqliteActive = this.sqliteStore?.isActive === true
    if ((mode === 'legacy' && sqliteActive) || (mode !== 'legacy' && !sqliteActive)) {
      throw /* plain-error: assertPersonalOperational throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: cutover state is changing; refresh after storage recovery')
    }
  }

  private emitChanged(reason: MediaLibraryChangedEvent['reason']): void {
    this.revision++
    this.ctx.emit('media-library/changed', { revision: this.revision, reason })
  }

  private async handleSessionEvent(
    sessionId: NonNullable<MediaAssetRecord['originMeta']>['sessionId'],
    event: IndexableSessionEvent,
  ): Promise<void> {
    if (sessionId === undefined) return
    await this.ready
    const candidates = extractMediaFromSessionEvent(sessionId, event, this.resolvedConfig)
    if (candidates.length === 0) return
    const added = await applyAutoIndexBatch(this.personal, candidates)
    if (added > 0) this.emitChanged('upsert')
  }

  /**
   * Register an additional `MediaLibrarySource` provider (Phase 2/3 extension seam).
   * @param provider - source implementation.
   * @returns disposer that unregisters the source.
   */
  registerSource(provider: MediaLibrarySource): () => void {
    const info = provider.info()
    this.sourcesMap.set(info.id, provider)
    this.emitChanged('sources')
    return () => {
      if (this.sourcesMap.get(info.id) === provider) {
        this.sourcesMap.delete(info.id)
        this.emitChanged('sources')
      }
    }
  }

  /**
   * List all registered media library sources.
   * @returns info for the personal library and every registered source.
   */
  @Remote
  async sources(): Promise<readonly MediaSourceInfo[]> {
    await this.ready
    return [...this.sourcesMap.values()].map(src => src.info())
  }

  /**
   * Query indexed media assets with filtering, sorting, and cursor pagination.
   * @param query - filters, sort, and page request; defaults to the personal library's first page.
   * @returns the matching page together with navigation counts.
   */
  @Remote
  async list(query?: MediaListQuery): Promise<MediaListResult> {
    await this.ready
    const q = query ?? {}
    const sourceId = q.sourceId ?? PERSONAL_SOURCE_ID
    const src = this.sourcesMap.get(sourceId)
    const list = src?.list?.bind(src)
    if (src === undefined || list === undefined) {
      return {
        items: [],
        total: 0,
        counts: { all: 0, favorites: 0, subjects: 0, uploads: 0, outputs: 0, byCollection: {} },
      }
    }
    const unifiedStorage = this.ctx.get('unifiedStorage')
    if (src === this.personal && unifiedStorage && this.pageReader) {
      const reader = this.pageReader
      this.assertPersonalOperational()
      for (let attempt = 0; attempt < 2; attempt++) {
        const version = this.personal.queryVersion()
        if (version === undefined) return list(q)
        const page = await unifiedStorage.cached('media', version, q, () => reader.read(version, q))
        this.assertPersonalOperational()
        if (page && version === this.personal.queryVersion()) {
          // Attach only after permission and revision checks. Never persist the scope in Redis or SQLite.
          const items = page.items.map(item => item.kind === 'video' && item.storage.kind === 'file-attachment'
            ? { ...item, posterScope: this.posterScope }
            : item)
          return { ...page, items }
        }
      }
      throw /* plain-error: list throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Media changed during the query. Refresh the list.')
    }
    return list(q)
  }

  /**
   * Browse directories and media files in a readonly shared directory source.
   * @param request - source, relative directory, filter, and optional cursor.
   * @returns folders and media items for the directory, marking expired cursors.
   */
  @Remote
  async browse(request: MediaBrowseRequest): Promise<MediaBrowseResult> {
    await this.ready
    const src = this.sourcesMap.get(request.sourceId)
    if (src?.browse === undefined) {
      return {
        sourceId: request.sourceId,
        relativePath: request.relativePath ?? '',
        available: false,
        folders: [],
        items: [],
        total: 0,
      }
    }
    try {
      return await src.browse(request)
    } catch (error: unknown) {
      if (request.cursor !== undefined && error instanceof Error && error.message === 'Catalog changed. Refresh the list.') {
        return {
          sourceId: request.sourceId,
          relativePath: request.relativePath ?? '',
          available: true,
          folders: [],
          items: [],
          cursorExpired: true,
          total: 0,
        }
      }
      throw error
    }
  }

  /**
   * Fetch one asset record by source and ID.
   * @param request - source identifier and asset identifier.
   * @returns the asset record, or undefined when the source or asset is unknown.
   */
  @Remote
  async get(request: MediaGetRequest): Promise<MediaAssetRecord | undefined> {
    await this.ready
    return this.sourcesMap.get(request.sourceId)?.get(request.id)
  }

  /**
   * List all user collections in the personal library.
   * @returns collection records ordered by creation time.
   */
  @Remote
  async listCollections(): Promise<readonly MediaCollectionRecord[]> {
    await this.ready
    return this.personal.listCollections()
  }

  /**
   * Index an already-admitted attachment reference into the personal library in
   * `'auto'` mode (respecting dismissed suppression, notifying only on new inserts).
   * @param req - attachment descriptor, semantic role, origin, and session metadata.
   * @returns resolves after the upsert settles.
   */
  async autoIndexAttachment(req: SaveFromAttachmentRequest): Promise<void> {
    await this.ready
    const result = await this.personal.upsert(
      attachmentUpsertInput(req, req.origin ?? 'chat-upload'), 'auto')
    if (result !== undefined && !result.deduplicated) {
      this.emitChanged('upsert')
    }
  }

  /**
   * Save or deduplicate an existing attachment reference into the personal library.
   * @param req - attachment descriptor, semantic role, origin, and organization fields.
   * @returns the saved or existing record together with its deduplication flag.
   */
  @Remote
  async saveFromAttachment(req: SaveFromAttachmentRequest): Promise<SaveAssetResult> {
    await this.ready
    const result = await this.personal.upsert(
      attachmentUpsertInput(req, req.origin ?? 'manual-upload'), 'explicit')

    if (result === undefined) {
      throw /* plain-error: saveFromAttachment throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: failed to save attachment')
    }
    this.emitChanged('upsert')
    return result
  }

  /**
   * Copy one readonly source asset into the personal library.
   * @param req - source and asset identifiers plus optional role, favorite, pinned, and collection overrides.
   * @returns the personal library record created for the imported content.
   */
  @Remote
  async importFromSource(req: ImportFromSourceRequest): Promise<SaveAssetResult> {
    await this.ready
    const src = this.sourcesMap.get(req.sourceId)
    if (src === undefined || src.resolveContent === undefined) {
      throw /* plain-error: importFromSource throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`media-library: source "${req.sourceId}" does not support import`)
    }
    const asset = await src.get(req.id)
    const target = await src.resolveContent(req.id)
    if (asset === undefined || target === undefined || target.hostPath === undefined) {
      throw /* plain-error: importFromSource throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: source asset not found')
    }

    const data = await readFile(target.hostPath)
    const role = req.role ?? asset.role
    const originMeta = asset.storage.kind === 'readonly-path'
      ? { importedFrom: { sourceId: req.sourceId, relativePath: asset.storage.relativePath } }
      : undefined

    const importCommon = {
      name: target.filename,
      role,
      origin: 'shared-import' as const,
      ...req.favorite === undefined ? {} : { favorite: req.favorite },
      ...req.collectionIds === undefined ? {} : { collectionIds: req.collectionIds },
      ...originMeta === undefined ? {} : { originMeta },
    }
    let result: SaveAssetResult
    if (SUPPORTED_IMAGE_MIMES.has(target.mediaType)) {
      const [ref] = await this.ctx.attachments.saveImages([{
        data,
        mediaType: target.mediaType as ImageMediaType,
        name: target.filename,
      }])
      if (ref === undefined) throw /* plain-error: importFromSource throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: failed to store imported image')
      result = await this.saveFromAttachment({
        storage: { kind: 'image-attachment', ref },
        ...req.pinnedSubject === undefined ? {} : { pinnedSubject: req.pinnedSubject },
        ...importCommon,
      })
    } else {
      const ref = await this.ctx.attachments.saveFile({ data, name: target.filename })
      result = await this.saveFromAttachment({
        storage: { kind: 'file-attachment', ref, mediaType: target.mediaType },
        pinnedSubject: false,
        ...importCommon,
      })
    }
    return result
  }

  /**
   * Update mutable metadata on one personal library asset.
   * @param req - target asset id plus the fields to overwrite.
   * @returns the updated record, or undefined when the id is not indexed.
   */
  @Remote
  async update(req: MediaUpdateRequest): Promise<MediaAssetRecord | undefined> {
    await this.ready
    const updated = await this.personal.update(req)
    if (updated !== undefined) this.emitChanged('update')
    return updated
  }

  /**
   * Batch-update multiple personal library assets.
   * @param req - target asset ids plus shared flag, tag, and collection changes.
   * @returns the updated records, omitting ids that are not indexed.
   */
  @Remote
  async batchUpdate(req: MediaBatchUpdateRequest): Promise<readonly MediaAssetRecord[]> {
    await this.ready
    const updated = await this.personal.batchUpdate(req)
    if (updated.length > 0) this.emitChanged('update')
    return updated
  }

  /**
   * Remove assets from the personal library index (non-destructive).
   * The client remote namespace reserves `remove` for unmounting a method.
   * @param req - identifiers of the assets to remove and dismiss from auto-backfill.
   * @returns how many records were removed.
   */
  @Remote
  async removeAssets(req: MediaRemoveRequest): Promise<MediaRemoveResult> {
    await this.ready
    const removed = await this.personal.remove(req.ids)
    if (removed > 0) this.emitChanged('remove')
    return { removed }
  }

  /**
   * Toggle favorite state by content key.
   * @param req - deduplication content key and desired favorite state; omitted state flips the current value.
   * @returns whether a matching asset exists and, when found, its updated record.
   */
  @Remote
  async toggleFavoriteByKey(req: MediaToggleFavoriteByKeyRequest): Promise<MediaToggleFavoriteByKeyResult> {
    await this.ready
    const item = await this.personal.toggleFavoriteByKey(req.contentKey, req.favorite)
    if (item === undefined) return { found: false }
    this.emitChanged('update')
    return { found: true, item }
  }

  /**
   * Create a new collection.
   * @param req - display name, trimmed, truncated to 80 characters, and non-blank.
   * @returns the persisted collection record.
   */
  @Remote
  async createCollection(req: { readonly name: string }): Promise<MediaCollectionRecord> {
    await this.ready
    const created = await this.personal.createCollection(req.name)
    this.emitChanged('collection')
    return created
  }

  /**
   * Rename an existing collection.
   * @param req - target collection id and new display name.
   * @returns the updated record, or undefined when the id is unknown.
   */
  @Remote
  async renameCollection(req: { readonly id: MediaCollectionId; readonly name: string }): Promise<MediaCollectionRecord | undefined> {
    await this.ready
    const updated = await this.personal.renameCollection(req.id, req.name)
    if (updated !== undefined) this.emitChanged('collection')
    return updated
  }

  /**
   * Delete a collection and unlink it from all assets.
   * @param req - identifier of the collection to delete.
   * @returns whether the collection existed and was deleted.
   */
  @Remote
  async deleteCollection(req: { readonly id: MediaCollectionId }): Promise<{ readonly deleted: boolean }> {
    await this.ready
    const deleted = await this.personal.deleteCollection(req.id)
    if (deleted) this.emitChanged('collection')
    return { deleted }
  }

  /**
   * Run an idempotent backfill pass over recent sessions.
   * @returns counts of newly indexed assets and scanned sessions.
   */
  @Remote
  async syncNow(): Promise<MediaSyncResult> {
    await this.ready
    return this.runBackfill()
  }

  private async runBackfill(): Promise<MediaSyncResult> {
    let indexed = 0
    let scannedSessions = 0
    const persistence = Reflect.get(this.ctx, 'sessionPersistence') as {
      list?: () => Promise<readonly { readonly id: string }[]>
      open?: (id: string) => Promise<{ readonly events?: readonly IndexableSessionEvent[] } | undefined>
    } | undefined

    if (persistence?.list !== undefined && persistence.open !== undefined) {
      const sessions = await persistence.list()
      const slice = sessions.slice(0, this.resolvedConfig.backfillMaxSessions)
      const isAborted = (): boolean => this.lifecycle.signal.aborted
      for (const entry of slice) {
        if (isAborted()) break
        scannedSessions++
        const loaded = await persistence.open(entry.id)
        const events = loaded?.events ?? []
        for (const event of events) {
          if (isAborted()) break
          const candidates = extractMediaFromSessionEvent(
            entry.id as NonNullable<MediaAssetRecord['originMeta']>['sessionId'] & string,
            event,
            this.resolvedConfig,
          )
          if (candidates.length > 0) {
            indexed += await applyAutoIndexBatch(this.personal, candidates)
          }
        }
      }
    }

    this.lifecycle.signal.throwIfAborted()
    await this.personal.setBackfillState({
      backfillVersion: CURRENT_BACKFILL_VERSION,
      lastBackfillAt: Date.now(),
    })
    if (indexed > 0) this.emitChanged('backfill')
    return { indexed, scannedSessions }
  }
}

export default MediaLibraryService
