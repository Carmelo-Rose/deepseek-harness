/**
 * Unified Media Library Host service (`ctx.mediaLibrary`, Typert Remote
 * namespace `mediaLibrary`).
 * @module @deepseek-ai/dsh-media-library
 */

import os from 'node:os'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-storage-domain'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Config, resolveMediaLibraryConfig, type MediaLibraryConfig, type ResolvedMediaLibraryConfig } from './config.ts'
import { handleContentRequest, handleUploadRequest, handleZipRequest } from './http-routes.ts'
import { applyAutoIndexBatch, extractMediaFromSessionEvent, type IndexableSessionEvent } from './indexer.ts'
import { PersonalLibrarySource, type MediaLibraryDomainHandle } from './personal-source.ts'
import { ReadonlyDirSource } from './readonly-dir-source.ts'
import { kindFromMediaType, type MediaLibrarySource } from './source.ts'
import { CURRENT_BACKFILL_VERSION, mediaLibraryDomainSpec } from './spec.ts'
import { MediaThumbCache } from './thumb-cache.ts'
import {
  PERSONAL_SOURCE_ID,
  type ImportFromSourceRequest,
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

export { Config, resolveMediaLibraryConfig } from './config.ts'
export type { MediaLibraryConfig, ResolvedMediaLibraryConfig, ResolvedSharedRoot, SharedRootConfig } from './config.ts'
export { mediaLibraryDomainSpec, CURRENT_BACKFILL_VERSION } from './spec.ts'
export type { MediaLibrarySource, MediaContentStreamTarget } from './source.ts'
export { PersonalLibrarySource } from './personal-source.ts'
export { ReadonlyDirSource } from './readonly-dir-source.ts'
export { MediaThumbCache } from './thumb-cache.ts'
export { extractMediaFromSessionEvent, applyAutoIndexBatch } from './indexer.ts'
export * from './types.ts'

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

/** Host service and Typert Remote for the unified media library. */
export class MediaLibraryService extends TypertRemoteService {
  static inject = ['attachments', 'storage', 'storageDomain'] as const
  static Config = Config

  private readonly resolvedConfig: ResolvedMediaLibraryConfig
  private readonly sourcesMap = new Map<MediaSourceId, MediaLibrarySource>()
  private readonly lifecycle = new AbortController()
  private personal!: PersonalLibrarySource
  private domain!: MediaLibraryDomainHandle
  private thumbCache!: MediaThumbCache
  private revision = 0
  private ready!: Promise<void>

  constructor(ctx: Context, config: MediaLibraryConfig = {}) {
    super(ctx, 'mediaLibrary')
    this.resolvedConfig = resolveMediaLibraryConfig(config)

    const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
    const cacheDir = path.join(home, 'cache', 'media-library')
    this.thumbCache = new MediaThumbCache(
      cacheDir,
      this.resolvedConfig.thumbCacheMaxBytes,
      this.resolvedConfig.ffmpegPath,
      this.resolvedConfig.videoThumbConcurrency,
      this.resolvedConfig.videoThumbTimeoutMs,
    )

    this.ready = this.initialize()

    this.ctx.effect(() => () => {
      this.lifecycle.abort()
      this.thumbCache.dispose()
    }, 'media-library: lifecycle')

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
      scope.effect(() => connection.fetch.register({
        path: '/api/media-library/content',
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: async (request) => {
          await this.ready
          return handleContentRequest(request, { ...deps, personal: this.personal })
        },
      }), 'media-library: content route')
      scope.effect(() => connection.fetch.register({
        path: '/api/media-library/upload',
        methods: ['POST'],
        requestBody: 'streaming',
        fetch: async (request) => {
          await this.ready
          return handleUploadRequest(request, { ...deps, personal: this.personal })
        },
      }), 'media-library: upload route')
      scope.effect(() => connection.fetch.register({
        path: '/api/media-library/zip',
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: async (request) => {
          await this.ready
          return handleZipRequest(request, { ...deps, personal: this.personal })
        },
      }), 'media-library: zip route')
    })

    // Real-time session event indexing.
    this.ctx.on('session/event', (session, event) => {
      void this.handleSessionEvent(session.id, event)
    })
  }

  private async initialize(): Promise<void> {
    this.domain = await this.ctx.storage.domain.open(mediaLibraryDomainSpec)
    this.personal = new PersonalLibrarySource(this.domain, this.resolvedConfig)
    await this.personal.load()
    this.sourcesMap.set(PERSONAL_SOURCE_ID, this.personal)

    for (const root of this.resolvedConfig.sharedRoots) {
      const src = new ReadonlyDirSource(root, this.resolvedConfig)
      await src.checkAvailability()
      this.sourcesMap.set(root.id, src)
    }

    void this.prewarmExistingVideoThumbs().catch((error: unknown) => {
      // Startup warming is optional and must not become an unhandled rejection.
      if (!this.lifecycle.signal.aborted) void error
    })

    if (this.resolvedConfig.backfillOnStart) {
      const globalState = this.domain.global.get()
      if (globalState.backfillVersion < CURRENT_BACKFILL_VERSION) {
        void this.runBackfill().catch(() => undefined)
      }
    }
  }

  private emitChanged(reason: MediaLibraryChangedEvent['reason']): void {
    this.revision++
    this.ctx.emit('media-library/changed', { revision: this.revision, reason })
  }

  private async prewarmExistingVideoThumbs(): Promise<void> {
    let cursor: string | undefined
    do {
      if (this.lifecycle.signal.aborted) return
      const page = await this.personal.list({
        kinds: ['video'],
        limit: this.resolvedConfig.maxPageSize,
        ...cursor === undefined ? {} : { cursor },
      })
      const next = page.nextCursor
      await Promise.all(page.items.map(async (item) => {
        if (this.lifecycle.signal.aborted || item.storage.kind !== 'file-attachment') return
        const hostPath = this.ctx.attachments.fileHostPath(item.storage.ref)
        if (hostPath === undefined) return
        await this.thumbCache.prewarmVideoThumbs(hostPath, item.version)
      }))
      cursor = next
    } while (cursor !== undefined)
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

  /** List all registered media library sources. */
  @Remote
  async sources(): Promise<readonly MediaSourceInfo[]> {
    await this.ready
    return [...this.sourcesMap.values()].map(src => src.info())
  }

  /** Query indexed media assets with filtering, sorting, and cursor pagination. */
  @Remote
  async list(query?: MediaListQuery): Promise<MediaListResult> {
    await this.ready
    const q = query ?? {}
    const sourceId = q.sourceId ?? PERSONAL_SOURCE_ID
    const src = this.sourcesMap.get(sourceId)
    if (src?.list === undefined) {
      return {
        items: [],
        total: 0,
        counts: { all: 0, favorites: 0, subjects: 0, uploads: 0, outputs: 0, byCollection: {} },
      }
    }
    return src.list(q)
  }

  /** Browse directories and media files in a readonly shared directory source. */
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
    return src.browse(request)
  }

  /** Fetch one asset record by source and ID. */
  @Remote
  async get(request: MediaGetRequest): Promise<MediaAssetRecord | undefined> {
    await this.ready
    return this.sourcesMap.get(request.sourceId)?.get(request.id)
  }

  /** List all user collections in the personal library. */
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
    const storage = req.storage
    const common = {
      ...req.favorite === undefined ? {} : { favorite: req.favorite },
      ...req.tags === undefined ? {} : { tags: req.tags },
      ...req.collectionIds === undefined ? {} : { collectionIds: req.collectionIds },
      ...req.note === undefined ? {} : { note: req.note },
      ...req.originMeta === undefined ? {} : { originMeta: req.originMeta },
    }
    const result = storage.kind === 'image-attachment'
      ? await this.personal.upsert({
        kind: 'image',
        role: req.role ?? 'general',
        origin: req.origin ?? 'chat-upload',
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
      }, 'auto')
      : await this.personal.upsert({
        kind: kindFromMediaType(storage.mediaType),
        role: req.role ?? 'general',
        origin: req.origin ?? 'chat-upload',
        name: req.name ?? storage.ref.name,
        mediaType: storage.mediaType,
        bytes: storage.ref.bytes,
        contentKey: `file:${storage.ref.attachmentId}`,
        version: storage.ref.attachmentId,
        storage,
        pinnedSubject: false,
        ...common,
      }, 'auto')
    if (result !== undefined && !result.deduplicated) {
      this.emitChanged('upsert')
    }
  }

  /** Save or deduplicate an existing attachment reference into the personal library. */
  @Remote
  async saveFromAttachment(req: SaveFromAttachmentRequest): Promise<SaveAssetResult> {
    await this.ready
    const storage = req.storage
    const common = {
      ...req.favorite === undefined ? {} : { favorite: req.favorite },
      ...req.tags === undefined ? {} : { tags: req.tags },
      ...req.collectionIds === undefined ? {} : { collectionIds: req.collectionIds },
      ...req.note === undefined ? {} : { note: req.note },
      ...req.originMeta === undefined ? {} : { originMeta: req.originMeta },
    }
    const result = storage.kind === 'image-attachment'
      ? await this.personal.upsert({
        kind: 'image',
        role: req.role ?? 'general',
        origin: req.origin ?? 'manual-upload',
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
      }, 'explicit')
      : await this.personal.upsert({
        kind: kindFromMediaType(storage.mediaType),
        role: req.role ?? 'general',
        origin: req.origin ?? 'manual-upload',
        name: req.name ?? storage.ref.name,
        mediaType: storage.mediaType,
        bytes: storage.ref.bytes,
        contentKey: `file:${storage.ref.attachmentId}`,
        version: storage.ref.attachmentId,
        storage,
        pinnedSubject: false,
        ...common,
      }, 'explicit')

    if (result === undefined) {
      throw new Error('media-library: failed to save attachment')
    }
    this.emitChanged('upsert')
    return result
  }

  /** Copy one readonly source asset into the personal library. */
  @Remote
  async importFromSource(req: ImportFromSourceRequest): Promise<SaveAssetResult> {
    await this.ready
    const src = this.sourcesMap.get(req.sourceId)
    if (src === undefined || src.resolveContent === undefined) {
      throw new Error(`media-library: source "${req.sourceId}" does not support import`)
    }
    const asset = await src.get(req.id)
    const target = await src.resolveContent(req.id)
    if (asset === undefined || target === undefined || target.hostPath === undefined) {
      throw new Error('media-library: source asset not found')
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
      if (ref === undefined) throw new Error('media-library: failed to store imported image')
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

  /** Update mutable metadata on one personal library asset. */
  @Remote
  async update(req: MediaUpdateRequest): Promise<MediaAssetRecord | undefined> {
    await this.ready
    const updated = await this.personal.update(req)
    if (updated !== undefined) this.emitChanged('update')
    return updated
  }

  /** Batch-update multiple personal library assets. */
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
   */
  @Remote
  async removeAssets(req: MediaRemoveRequest): Promise<MediaRemoveResult> {
    await this.ready
    const removed = await this.personal.remove(req.ids)
    if (removed > 0) this.emitChanged('remove')
    return { removed }
  }

  /** Toggle favorite state by content key. */
  @Remote
  async toggleFavoriteByKey(req: MediaToggleFavoriteByKeyRequest): Promise<MediaToggleFavoriteByKeyResult> {
    await this.ready
    const item = await this.personal.toggleFavoriteByKey(req.contentKey, req.favorite)
    if (item === undefined) return { found: false }
    this.emitChanged('update')
    return { found: true, item }
  }

  /** Create a new collection. */
  @Remote
  async createCollection(req: { readonly name: string }): Promise<MediaCollectionRecord> {
    await this.ready
    const created = await this.personal.createCollection(req.name)
    this.emitChanged('collection')
    return created
  }

  /** Rename an existing collection. */
  @Remote
  async renameCollection(req: { readonly id: MediaCollectionId; readonly name: string }): Promise<MediaCollectionRecord | undefined> {
    await this.ready
    const updated = await this.personal.renameCollection(req.id, req.name)
    if (updated !== undefined) this.emitChanged('collection')
    return updated
  }

  /** Delete a collection. */
  @Remote
  async deleteCollection(req: { readonly id: MediaCollectionId }): Promise<{ readonly deleted: boolean }> {
    await this.ready
    const deleted = await this.personal.deleteCollection(req.id)
    if (deleted) this.emitChanged('collection')
    return { deleted }
  }

  /** Run an idempotent backfill pass over recent sessions. */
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
      const sessions = await persistence.list().catch(() => [])
      const slice = sessions.slice(0, this.resolvedConfig.backfillMaxSessions)
      const isAborted = (): boolean => this.lifecycle.signal.aborted
      for (const entry of slice) {
        if (isAborted()) break
        scannedSessions++
        const loaded = await persistence.open(entry.id).catch(() => undefined)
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

    await this.domain.global.set({
      backfillVersion: CURRENT_BACKFILL_VERSION,
      lastBackfillAt: Date.now(),
    })
    if (indexed > 0) this.emitChanged('backfill')
    return { indexed, scannedSessions }
  }
}

export default MediaLibraryService
