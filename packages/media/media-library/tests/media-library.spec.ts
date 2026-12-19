import { Buffer } from 'node:buffer'
import { mkdtemp, mkdir, rename, rm, symlink, unlink, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AttachmentStore, {
  type AttachmentId,
  type FileAttachmentRef,
  type ImageAttachmentLimits,
  type ImageAttachmentRef,
  type SaveImageAttachment,
  type StoredImageAttachment,
} from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { UnifiedStorage } from '@deepseek-ai/dsh-unified-storage'
import StorageHub from '@deepseek-ai/dsh-storage'
import * as storageDomain from '@deepseek-ai/dsh-storage-domain'
import * as storageJson from '@deepseek-ai/dsh-storage-json'
import { resolveMediaLibraryConfig } from '../src/config.ts'
import { applyAutoIndexBatch, extractMediaFromSessionEvent } from '../src/indexer.ts'
import { mediaLibraryDomainSpec } from '../src/spec.ts'
import { PersonalLibrarySource } from '../src/personal-source.ts'
import { ReadonlyDirSource } from '../src/readonly-dir-source.ts'
import { MediaThumbCache } from '../src/thumb-cache.ts'
import { mediaLibraryCutoverDomainSpec } from '../src/cutover-spec.ts'
import { MediaLibrarySqliteStore } from '../src/sqlite-store.ts'
import type { MediaAssetId, MediaAssetRecord, MediaSourceId } from '../src/types.ts'
import { handleContentRequest, handleUploadRequest, handleZipRequest } from '../src/http-routes.ts'

async function migrationCutover(ctx: Context) {
  const control = await ctx.storage.domain.open(mediaLibraryCutoverDomainSpec)
  return {
    begin: async () => { await control.global.set({ mode: 'switching' }) },
    complete: async () => { await control.global.set({ mode: 'sqlite' }) },
    rollback: async () => { await control.global.set({ mode: 'legacy' }) },
    mode: () => control.global.get().mode,
  }
}

function migrationImageRef(id: string): ImageAttachmentRef {
  return {
    attachmentId: `sha256-${id}` as AttachmentId,
    mediaType: 'image/png',
    bytes: 12,
    width: 2,
    height: 2,
  }
}

/** Typed route-test attachment backend; image operations are outside these file-route cases. */
class TestAttachmentStore extends AttachmentStore {
  readonly imageLimits: ImageAttachmentLimits = {
    maxImageBytes: 1_048_576,
    maxImagesPerMessage: 20,
    maxMessageImageBytes: 20_971_520,
    maxImagePixels: 40_000_000,
    maxImageDimension: 16_000,
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
  }

  constructor(
    ctx: Context,
    private readonly fileRef: FileAttachmentRef,
    private readonly filePath: string,
  ) {
    super(ctx)
  }

  override fileHostPath(ref: FileAttachmentRef): string | undefined {
    return ref.attachmentId === this.fileRef.attachmentId ? this.filePath : undefined
  }

  override async saveFile(): Promise<FileAttachmentRef> {
    return this.fileRef
  }

  async validateImage(_input: SaveImageAttachment): Promise<void> {
    throw new Error('Image operations are not used by file-route tests')
  }

  async saveImage(_input: SaveImageAttachment): Promise<ImageAttachmentRef> {
    throw new Error('Image operations are not used by file-route tests')
  }

  async readImage(_ref: ImageAttachmentRef): Promise<StoredImageAttachment> {
    throw new Error('Image operations are not used by file-route tests')
  }
}

async function createTestPng(width = 8, height = 8): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r: 200, g: 100, b: 50, alpha: 1 } },
  }).png().toBuffer()
}

describe('@deepseek-ai/dsh-media-library', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-media-library-test-'))
  })

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true })
  })

  it('uses stable SQLite pages, preserves short substring search, and rejects expired or cross-tenant cursors', () => {
    const makeAsset = (id: string, name: string, createdAt: number): MediaAssetRecord => ({
      id: id as MediaAssetId,
      sourceId: 'personal' as MediaSourceId,
      scope: 'tenant',
      kind: 'image',
      role: 'general',
      origin: 'manual-upload',
      name,
      mediaType: 'image/png',
      bytes: 8,
      contentKey: `image:${id}`,
      version: id,
      storage: {
        kind: 'image-attachment',
        ref: {
          attachmentId: `sha256-${id}` as AttachmentId,
          mediaType: 'image/png',
          bytes: 8,
          width: 1,
          height: 1,
        },
      },
      favorite: false,
      pinnedSubject: false,
      tags: [],
      collectionIds: [],
      createdAt,
      updatedAt: createdAt,
    })
    const firstTenant = new MediaLibrarySqliteStore(path.join(tmpDir, 'media-a.sqlite'))
    const secondTenant = new MediaLibrarySqliteStore(path.join(tmpDir, 'media-b.sqlite'))
    try {
      firstTenant.putAsset(makeAsset('a', '短袖 23 商品图', 30))
      firstTenant.putAsset(makeAsset('b', 'blue sweater', 20))
      firstTenant.putAsset(makeAsset('c', '商品23背面', 10))
      secondTenant.putAsset(makeAsset('a', '短袖 23 商品图', 30))
      secondTenant.putAsset(makeAsset('c', '商品23背面', 10))

      const query = { query: '23', sort: 'newest' as const, limit: 1 }
      const first = firstTenant.list(query, 200, 60)
      expect(first.items.map(item => item.id)).toEqual(['a'])
      expect(first.total).toBe(2)
      expect(first.nextCursor).toBeDefined()
      const nextCursor = first.nextCursor
      if (nextCursor === undefined) throw new Error('Expected a second page cursor')
      expect(firstTenant.list({ ...query, cursor: nextCursor }, 200, 60).items.map(item => item.id)).toEqual(['c'])
      expect(secondTenant.list({ ...query, cursor: nextCursor }, 200, 60).cursorExpired).toBe(true)

      firstTenant.putAsset(makeAsset('b', 'updated sweater', 40))
      const expired = firstTenant.list({ ...query, cursor: nextCursor }, 200, 60)
      expect(expired.cursorExpired).toBe(true)
      expect(expired.items).toEqual([])
    } finally {
      firstTenant.close()
      secondTenant.close()
    }
  })

  it('validates and resolves configuration', () => {
    const resolved = resolveMediaLibraryConfig()
    expect(resolved.sharedRoots).toEqual([])
    expect(resolved.defaultPageSize).toBe(60)
    expect(resolved.autoIndexChatDocuments).toBe(false)
    expect(resolved.videoThumbConcurrency).toBe(2)
    expect(resolved.videoThumbTimeoutMs).toBe(30_000)
    expect(resolved.ffmpegPath).toBe('ffmpeg')

    expect(() => resolveMediaLibraryConfig({
      sharedRoots: [{ id: 'personal', label: 'Bad', path: tmpDir }],
    })).toThrow(/invalid sharedRoots id/u)

    expect(() => resolveMediaLibraryConfig({
      sharedRoots: [{ id: 'nas', label: 'NAS', path: 'relative/path' }],
    })).toThrow(/absolute path/u)

    expect(() => resolveMediaLibraryConfig({
      sharedRoots: [
        { id: 'nas', label: 'NAS 1', path: tmpDir },
        { id: 'nas', label: 'NAS 2', path: tmpDir },
      ],
    })).toThrow(/duplicate sharedRoots id/u)
  })

  it('supports PersonalLibrarySource CRUD, deduplication, dismissed suppression, collections, and filtering', async () => {
    const ctx = new Context()
    ctx.plugin(StorageHub)
    ctx.plugin(storageJson, { root: path.join(tmpDir, 'storages') })
    ctx.plugin(storageDomain, { backend: 'json' })
    await new Promise(resolve => setImmediate(resolve))

    try {
      const domain = await ctx.storage.domain.open(mediaLibraryDomainSpec)
      const config = resolveMediaLibraryConfig()
      const personal = new PersonalLibrarySource(domain, config)
      await personal.load()

      const col = await personal.createCollection('Autumn Hats')
      expect(personal.listCollections()).toHaveLength(1)

      const imgRef: ImageAttachmentRef = {
        attachmentId: 'sha256-aaa111' as AttachmentId,
        mediaType: 'image/png',
        bytes: 1234,
        width: 100,
        height: 100,
        name: 'hat.png',
      }

      const first = await personal.upsert({
        kind: 'image',
        role: 'product',
        origin: 'manual-upload',
        name: 'hat.png',
        mediaType: 'image/png',
        bytes: 1234,
        width: 100,
        height: 100,
        contentKey: 'img:sha256-aaa111',
        version: 'sha256-aaa111',
        storage: { kind: 'image-attachment', ref: imgRef },
        pinnedSubject: true,
        tags: ['hat', 'autumn'],
        collectionIds: [col.id],
      }, 'explicit')
      expect(first?.deduplicated).toBe(false)

      // Deduplication hit
      const dup = await personal.upsert({
        kind: 'image',
        role: 'product',
        origin: 'manual-upload',
        name: 'hat.png',
        mediaType: 'image/png',
        bytes: 1234,
        contentKey: 'img:sha256-aaa111',
        version: 'sha256-aaa111',
        storage: { kind: 'image-attachment', ref: imgRef },
        favorite: true,
      }, 'explicit')
      expect(dup?.deduplicated).toBe(true)
      expect(dup?.item.favorite).toBe(true)

      const listed = await personal.list({ view: 'subjects', query: 'hat', collectionId: col.id })
      expect(listed.total).toBe(1)
      expect(listed.counts.favorites).toBe(1)
      expect(listed.counts.subjects).toBe(1)

      // Remove suppresses auto-index but explicit re-upload restores it
      const removed = await personal.remove([first!.item.id])
      expect(removed).toBe(1)

      const autoSuppressed = await personal.upsert({
        kind: 'image',
        role: 'general',
        origin: 'chat-upload',
        name: 'hat.png',
        mediaType: 'image/png',
        bytes: 1234,
        contentKey: 'img:sha256-aaa111',
        version: 'sha256-aaa111',
        storage: { kind: 'image-attachment', ref: imgRef },
      }, 'auto')
      expect(autoSuppressed).toBeUndefined()

      const restored = await personal.upsert({
        kind: 'image',
        role: 'product',
        origin: 'manual-upload',
        name: 'hat.png',
        mediaType: 'image/png',
        bytes: 1234,
        contentKey: 'img:sha256-aaa111',
        version: 'sha256-aaa111',
        storage: { kind: 'image-attachment', ref: imgRef },
      }, 'explicit')
      expect(restored?.deduplicated).toBe(false)

      // Deleting collection unlinks it from assets
      const deleted = await personal.deleteCollection(col.id)
      expect(deleted).toBe(true)
      expect(personal.listCollections()).toHaveLength(0)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reconciles legacy changes before an explicit SQLite switch and rolls back the latest records', async () => {
    const ctx = new Context()
    ctx.plugin(StorageHub)
    ctx.plugin(storageJson, { root: path.join(tmpDir, 'storages-migration') })
    ctx.plugin(storageDomain, { backend: 'json' })
    await new Promise(resolve => setImmediate(resolve))

    let sqlite: MediaLibrarySqliteStore | undefined
    try {
      const domain = await ctx.storage.domain.open(mediaLibraryDomainSpec)
      const personal = new PersonalLibrarySource(domain, resolveMediaLibraryConfig())
      await personal.load()
      const first = await personal.upsert({
        kind: 'image',
        role: 'general',
        origin: 'manual-upload',
        name: 'first.png',
        mediaType: 'image/png',
        bytes: 12,
        contentKey: 'img:first',
        version: 'first',
        storage: { kind: 'image-attachment', ref: migrationImageRef('first') },
      }, 'explicit')
      const second = await personal.upsert({
        kind: 'image',
        role: 'general',
        origin: 'manual-upload',
        name: 'second.png',
        mediaType: 'image/png',
        bytes: 12,
        contentKey: 'img:second',
        version: 'second',
        storage: { kind: 'image-attachment', ref: migrationImageRef('second') },
      }, 'explicit')
      if (first === undefined || second === undefined) throw new Error('Expected both migration fixtures')

      sqlite = new MediaLibrarySqliteStore(path.join(tmpDir, 'media-migration.sqlite'))
      const cutover = await migrationCutover(ctx)
      const migrating = new PersonalLibrarySource(domain, resolveMediaLibraryConfig(), sqlite, undefined, undefined, cutover)
      await migrating.load()
      await migrating.runMigration('start', 1)
      await migrating.update({ id: first.item.id, note: 'updated during copy' })
      await migrating.remove([second.item.id])
      await migrating.createCollection('during copy')
      await migrating.runMigration('resume', 10)
      await migrating.runMigration('resume', 10)
      await migrating.runMigration('verify', 10)
      expect(sqlite.isActive).toBe(false)
      await migrating.runMigration('switch', 10)
      expect(cutover.mode()).toBe('sqlite')
      expect(sqlite.isActive).toBe(true)

      const active = await migrating.list({ query: 'updated during copy' })
      expect(active.total).toBe(1)
      expect(active.items[0]?.note).toBe('updated during copy')
      await migrating.update({ id: first.item.id, note: 'latest value' })
      await migrating.runMigration('rollback', 10)
      expect(cutover.mode()).toBe('legacy')
      expect(sqlite.isActive).toBe(false)
      const restored = await migrating.list({ query: 'latest value' })
      expect(restored.total).toBe(1)
      expect(restored.items[0]?.note).toBe('latest value')
    } finally {
      sqlite?.close()
      await ctx.fiber.dispose()
    }
  })

  it('restarts an interrupted media copy, preserves deduplication and CRUD through cutover, and restores an exact rollback', async () => {
    const storageRoot = path.join(tmpDir, 'storages-interrupted-migration')
    const sqliteFile = path.join(tmpDir, 'media-interrupted-migration.sqlite')
    const openContext = async () => {
      const ctx = new Context()
      await ctx.plugin(StorageHub)
      await ctx.plugin(storageJson, { root: storageRoot })
      await ctx.plugin(storageDomain, { backend: 'json' })
      const domain = await ctx.storage.domain.open(mediaLibraryDomainSpec)
      return { ctx, domain }
    }
    let { ctx, domain } = await openContext()
    let sqlite = new MediaLibrarySqliteStore(sqliteFile)
    try {
      const collection = await new PersonalLibrarySource(domain, resolveMediaLibraryConfig()).createCollection('migration group')
      const original = new PersonalLibrarySource(domain, resolveMediaLibraryConfig())
      await original.load()
      const first = await original.upsert({
        kind: 'image', role: 'product', origin: 'manual-upload', name: 'first.png', mediaType: 'image/png', bytes: 12,
        contentKey: 'img:migration-first', version: 'sha256-first', storage: { kind: 'image-attachment', ref: migrationImageRef('first') },
        collectionIds: [collection.id],
      }, 'explicit')
      const second = await original.upsert({
        kind: 'image', role: 'general', origin: 'manual-upload', name: 'second.png', mediaType: 'image/png', bytes: 12,
        contentKey: 'img:migration-second', version: 'sha256-second', storage: { kind: 'image-attachment', ref: migrationImageRef('second') },
      }, 'explicit')
      if (first === undefined || second === undefined) throw new Error('Expected both restart fixtures')

      const cutover = await migrationCutover(ctx)
      const migrating = new PersonalLibrarySource(domain, resolveMediaLibraryConfig(), sqlite, undefined, undefined, cutover)
      await migrating.load()
      const writeBatch = sqlite.putAssetBatch.bind(sqlite)
      let interrupted = false
      sqlite.putAssetBatch = (records) => {
        writeBatch(records)
        if (!interrupted) {
          interrupted = true
          throw new Error('simulated interruption after durable media batch')
        }
      }
      await expect(migrating.runMigration('start', 1)).rejects.toThrow('simulated interruption')
      expect(sqlite.countAssets()).toBe(1)
      expect(sqlite.migrationState()).toMatchObject({ status: 'copying', checkpoint: '', copiedCount: 0 })

      sqlite.close()
      await ctx.fiber.dispose()
      const resumedContext = await openContext()
      ctx = resumedContext.ctx
      domain = resumedContext.domain
      sqlite = new MediaLibrarySqliteStore(sqliteFile)
      const resumedCutover = await migrationCutover(ctx)
      const resumed = new PersonalLibrarySource(domain, resolveMediaLibraryConfig(), sqlite, undefined, undefined, resumedCutover)
      await resumed.load()
      for (let attempt = 0; attempt < 5 && sqlite.migrationState().status !== 'ready'; attempt++) {
        await resumed.runMigration('resume', 1)
      }
      expect(sqlite.migrationState()).toMatchObject({ status: 'ready', copiedCount: 2 })
      await resumed.update({ id: first.item.id, note: 'changed while copying' })
      await resumed.runMigration('verify', 10)
      expect(await resumed.migrationReport()).toMatchObject({ status: 'verified', verified: true, backup: true })
      expect(await resumed.matchesSqliteSnapshot()).toBe(true)
      await resumed.runMigration('switch', 10)
      expect(resumedCutover.mode()).toBe('sqlite')
      expect(sqlite.isActive).toBe(true)
      expect(await resumed.list({ query: 'changed while copying' })).toMatchObject({ total: 1 })

      await resumed.update({ id: first.item.id, note: 'latest after cutover', favorite: true })
      const duplicate = await resumed.upsert({
        kind: 'image', role: 'product', origin: 'manual-upload', name: 'same content.png', mediaType: 'image/png', bytes: 12,
        contentKey: 'img:migration-first', version: 'sha256-first', storage: { kind: 'image-attachment', ref: migrationImageRef('first') },
      }, 'explicit')
      expect(duplicate?.deduplicated).toBe(true)
      expect(sqlite.countAssets()).toBe(2)
      const added = await resumed.upsert({
        kind: 'image', role: 'general', origin: 'manual-upload', name: 'added.png', mediaType: 'image/png', bytes: 12,
        contentKey: 'img:migration-added', version: 'sha256-added', storage: { kind: 'image-attachment', ref: migrationImageRef('added') },
      }, 'explicit')
      if (added === undefined) throw new Error('Expected the post-cutover asset')
      await resumed.update({ id: added.item.id, name: 'added-updated.png' })
      expect(await resumed.remove([second.item.id])).toBe(1)
      const renamed = await resumed.renameCollection(collection.id, 'active migration group')
      expect(renamed?.name).toBe('active migration group')
      expect(await resumed.deleteCollection(collection.id)).toBe(true)
      await resumed.setBackfillState({ backfillVersion: 2, lastBackfillAt: 42 })
      expect(await resumed.matchesSqliteSnapshot()).toBe(false)

      sqlite.close()
      await ctx.fiber.dispose()
      const activeContext = await openContext()
      ctx = activeContext.ctx
      domain = activeContext.domain
      sqlite = new MediaLibrarySqliteStore(sqliteFile, false, true)
      const activeCutover = await migrationCutover(ctx)
      expect(activeCutover.mode()).toBe('sqlite')
      const afterRestart = new PersonalLibrarySource(domain, resolveMediaLibraryConfig(), sqlite, undefined, undefined, activeCutover)
      await afterRestart.load()
      expect(sqlite.isActive).toBe(true)
      expect(await afterRestart.list({ query: 'latest after cutover' })).toMatchObject({ total: 1 })
      await afterRestart.runMigration('rollback', 10)
      expect(activeCutover.mode()).toBe('legacy')
      expect(await afterRestart.migrationReport()).toMatchObject({ status: 'rolled-back', progress: 100, verified: false, rollbackReady: false })
      expect(sqlite.isActive).toBe(false)
      expect(await afterRestart.matchesSqliteSnapshot()).toBe(true)
      expect(await afterRestart.list({ query: 'latest after cutover' })).toMatchObject({ total: 1 })
      expect(await afterRestart.list({ query: 'added-updated' })).toMatchObject({ total: 1 })
      expect(await afterRestart.list({ query: 'second.png' })).toMatchObject({ total: 0 })
      expect([...domain.table('dismissed').entries()].map(([, item]) => item.contentKey)).toContain('img:migration-second')
      expect(domain.table('collections').size).toBe(0)
      expect(domain.table('assets').size).toBe(2)
    } finally {
      sqlite.close()
      await ctx.fiber.dispose()
    }
  })

  it('extracts media from session events and skips unmixed native.mp4', async () => {
    const config = resolveMediaLibraryConfig()
    const sid = 'sess-1' as SessionId

    const chatEvents = extractMediaFromSessionEvent(sid, {
      type: 'user/message',
      timestamp: 1000,
      data: {
        content: [
          {
            type: 'image',
            attachment: {
              attachmentId: 'img-1',
              mediaType: 'image/png',
              bytes: 50,
              width: 10,
              height: 10,
              name: 'pic.png',
            },
          },
          {
            type: 'file',
            attachment: { attachmentId: 'doc-1', bytes: 20, name: 'notes.txt' },
          },
          {
            type: 'file',
            attachment: { attachmentId: 'vid-1', bytes: 900, name: 'clip.mp4' },
          },
        ],
      },
    }, config)
    expect(chatEvents).toHaveLength(2)
    expect(chatEvents.map(e => e.kind)).toEqual(['image', 'video'])

    const nativeSkipped = extractMediaFromSessionEvent(sid, {
      type: 'video/generation-v2',
      timestamp: 2000,
      data: {
        status: 'succeeded',
        jobId: 'job-1',
        video: { attachmentId: 'vid-native', bytes: 100, name: 'native.mp4' },
      },
    }, config)
    expect(nativeSkipped).toHaveLength(0)

    const remakeDelivered = extractMediaFromSessionEvent(sid, {
      type: 'plugin:video-remake/status-v1',
      timestamp: 3000,
      data: {
        stage: 'delivered',
        jobId: 'remake-42',
        filename: 'final.mp4',
        directory: 'D:/out',
        mode: 'both',
      },
    }, config)
    expect(remakeDelivered).toHaveLength(1)
    expect(remakeDelivered[0]?.contentKey).toBe('remake:remake-42')

    // Apply batch to personal source
    const ctx = new Context()
    ctx.plugin(StorageHub)
    ctx.plugin(storageJson, { root: path.join(tmpDir, 'storages-idx') })
    ctx.plugin(storageDomain, { backend: 'json' })
    await new Promise(resolve => setImmediate(resolve))
    try {
      const domain = await ctx.storage.domain.open(mediaLibraryDomainSpec)
      const personal = new PersonalLibrarySource(domain, config)
      await personal.load()
      const added = await applyAutoIndexBatch(personal, [...chatEvents, ...remakeDelivered])
      expect(added).toBe(3)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('browses ReadonlyDirSource safely and rejects traversal and symlinks', async () => {
    const sharedDir = path.join(tmpDir, 'shared')
    const subDir = path.join(sharedDir, 'hats')
    await mkdir(subDir, { recursive: true })
    const png = await createTestPng(16, 16)
    await writeFile(path.join(subDir, 'sample.png'), png)
    await writeFile(path.join(sharedDir, 'readme.txt'), 'ignored')

    const config = resolveMediaLibraryConfig({
      sharedRoots: [{ id: 'nas', label: 'Shared NAS', path: sharedDir, defaultRole: 'product' }],
    })
    const src = new ReadonlyDirSource(config.sharedRoots[0]!, config)
    expect(await src.checkAvailability()).toBe(true)

    const rootList = await src.browse({ sourceId: 'nas' as MediaSourceId })
    expect(rootList.available).toBe(true)
    expect(rootList.folders).toEqual([{ name: 'hats', relativePath: 'hats' }])
    expect(rootList.items).toHaveLength(0)

    const subList = await src.browse({ sourceId: 'nas' as MediaSourceId, relativePath: 'hats' })
    expect(subList.items).toHaveLength(1)
    expect(subList.items[0]?.id).toBe('hats/sample.png')

    await expect(src.browse({ sourceId: 'nas' as MediaSourceId, relativePath: '../outside' })).rejects.toThrow(/traversal/u)

    // Thumbnail cache test
    const cache = new MediaThumbCache(path.join(tmpDir, 'thumb-cache'), 1024 * 1024)
    const webp = await cache.getOrCreate(path.join(subDir, 'sample.png'), 'v1', 8)
    expect(webp.byteLength).toBeGreaterThan(0)

    // Symlink check (best effort on Windows without elevated privilege)
    let linked = false
    try {
      linked = await symlink(path.join(subDir, 'sample.png'), path.join(sharedDir, 'link.png')).then(() => true)
    } catch (_symlinkUnsupported) {
      // Symlink creation may require privilege on Windows; skip the check below.
    }
    if (linked) {
      const afterLink = await src.browse({ sourceId: 'nas' as MediaSourceId })
      expect(afterLink.items.find(i => i.name === 'link.png')).toBeUndefined()
    }
  })

  it('uses the shared directory index for cards and rechecks root authorization before content access', async () => {
    const config = resolveMediaLibraryConfig({
      sharedRoots: [{ id: 'public', label: 'Shared', path: tmpDir }],
    })
    const authorizedRoots: string[] = []
    let indexedBrowseCalls = 0
    const access: Pick<UnifiedStorage, 'authorizeRoot' | 'browse'> = {
      authorizeRoot: (root) => { authorizedRoots.push(root) },
      browse: async () => {
        indexedBrowseCalls++
        return {
          folders: [{ name: 'catalog', relativePath: 'catalog' }],
          items: [{ name: 'sample.png', relativePath: 'sample.png', mtimeMs: 1000, size: 123 }],
          total: 1,
        }
      },
    }
    const source = new ReadonlyDirSource(config.sharedRoots[0]!, config, access)
    const page = await source.browse({ sourceId: config.sharedRoots[0]!.id })
    expect(page.items.map(item => item.name)).toEqual(['sample.png'])
    expect(indexedBrowseCalls).toBe(1)
    expect(authorizedRoots).toEqual([tmpDir])
    expect(await source.get(page.items[0]!.id)).toBeUndefined()
    expect(authorizedRoots).toHaveLength(3)

    const deniedAccess: Pick<UnifiedStorage, 'authorizeRoot' | 'browse'> = {
      authorizeRoot: () => { throw new Error('Shared root access was revoked') },
      browse: async () => {
        indexedBrowseCalls++
        return undefined
      },
    }
    const deniedSource = new ReadonlyDirSource(config.sharedRoots[0]!, config, deniedAccess)
    await expect(deniedSource.browse({ sourceId: config.sharedRoots[0]!.id })).rejects.toThrow(/revoked/u)
    expect(indexedBrowseCalls).toBe(1)
  })

  it('versions readonly files by indexed or live file identity without opening files during browse', async () => {
    const filePath = path.join(tmpDir, 'sample.png')
    const fixedTime = new Date(1_234_000)
    await writeFile(filePath, 'first')
    await utimes(filePath, fixedTime, fixedTime)

    const config = resolveMediaLibraryConfig({
      sharedRoots: [{ id: 'revision', label: 'Shared', path: tmpDir }],
    })
    const root = config.sharedRoots[0]!
    const liveSource = new ReadonlyDirSource(root, config)
    const first = await liveSource.get('sample.png' as MediaAssetId)
    expect(first?.version).toMatch(/^sha256:[a-f0-9]{64}$/u)

    const replacementPath = path.join(tmpDir, 'replacement.png')
    await writeFile(replacementPath, 'other')
    await utimes(replacementPath, fixedTime, fixedTime)
    await unlink(filePath)
    await rename(replacementPath, filePath)
    const replacement = await liveSource.get('sample.png' as MediaAssetId)
    expect(replacement?.bytes).toBe(first?.bytes)
    expect(replacement?.createdAt).toBe(first?.createdAt)
    expect(replacement?.version).not.toBe(first?.version)

    const currentVersion = replacement?.version
    if (currentVersion === undefined) throw new Error('Expected a live file version')
    const revision = currentVersion.slice('sha256:'.length)
    const indexedAccess: Pick<UnifiedStorage, 'authorizeRoot' | 'browse'> = {
      authorizeRoot: () => {},
      browse: async () => ({
        folders: [],
        items: [{ name: 'sample.png', relativePath: 'sample.png', mtimeMs: 1_234_000, size: 5, fileRevision: revision }],
        total: 1,
      }),
    }
    const indexedSource = new ReadonlyDirSource(root, config, indexedAccess)
    const indexedPage = await indexedSource.browse({ sourceId: root.id })
    expect(indexedPage.items[0]?.version).toBe(currentVersion)

    const legacyAccess: Pick<UnifiedStorage, 'authorizeRoot' | 'browse'> = {
      authorizeRoot: () => {},
      browse: async () => ({
        folders: [],
        items: [{ name: 'sample.png', relativePath: 'sample.png', mtimeMs: 1_234_000, size: 5 }],
        total: 1,
      }),
    }
    const legacySource = new ReadonlyDirSource(root, config, legacyAccess)
    const getSpy = vi.spyOn(legacySource, 'get')
    const legacyPage = await legacySource.browse({ sourceId: root.id })
    expect(legacyPage.items[0]?.version).toBe('legacy:1234000:5')
    expect(getSpy).not.toHaveBeenCalled()
  })

  it('warms the 720 and 1080 video cover variants in ascending order', async () => {
    const cache = new MediaThumbCache(path.join(tmpDir, 'video-prewarm'), 1024 * 1024, undefined, 'ffmpeg', 2, 30_000)
    const prewarm = vi.spyOn(cache, 'prewarmVideoThumb').mockResolvedValue(true)
    await expect(cache.prewarmVideoThumbs('video.mp4', 'source-v1')).resolves.toBe(true)
    expect(prewarm.mock.calls.map(([, , edge]) => edge)).toEqual([720, 1080])

    prewarm.mockResolvedValueOnce(false)
    await expect(cache.prewarmVideoThumbs('video.mp4', 'source-v2')).resolves.toBe(false)
    expect(prewarm.mock.calls.slice(2).map(([, , edge]) => edge)).toEqual([720, 1080])
    cache.dispose()
  })

  it('handles HTTP content 206 range, upload, and zip routes', async () => {
    const filePath = path.join(tmpDir, 'video.mp4')
    const payload = Buffer.from('0123456789abcdefghij')
    await writeFile(filePath, payload)

    const ctx = new Context()
    ctx.plugin(StorageHub)
    ctx.plugin(storageJson, { root: path.join(tmpDir, 'storages-http') })
    ctx.plugin(storageDomain, { backend: 'json' })
    await new Promise(resolve => setImmediate(resolve))
    try {
      const domain = await ctx.storage.domain.open(mediaLibraryDomainSpec)
      const config = resolveMediaLibraryConfig()
      const personal = new PersonalLibrarySource(domain, config)
      await personal.load()

      const fileRef: FileAttachmentRef = {
        attachmentId: 'vid-sha' as AttachmentId,
        bytes: payload.byteLength,
        name: 'video.mp4',
      }
      const saved = await personal.upsert({
        kind: 'video',
        role: 'footage',
        origin: 'manual-upload',
        name: 'video.mp4',
        mediaType: 'video/mp4',
        bytes: payload.byteLength,
        contentKey: 'file:vid-sha',
        version: 'vid-sha',
        storage: { kind: 'file-attachment', ref: fileRef, mediaType: 'video/mp4' },
      }, 'explicit')

      const fakeAttachments = new TestAttachmentStore(ctx, fileRef, filePath)
      const thumbCache = new MediaThumbCache(path.join(tmpDir, 'tc'), 1024 * 1024)
      const requestedEdges: number[] = []
      const coverBytes = Buffer.from('video-cover-webp')
      vi.spyOn(thumbCache, 'getVideoOrCreate').mockImplementation(async (_source, _version, edge) => {
        requestedEdges.push(edge)
        return { bytes: coverBytes, durationSeconds: 12.5 }
      })
      const prewarm = vi.spyOn(thumbCache, 'prewarmVideoThumbs').mockResolvedValue(true)

      const deps = {
        config,
        attachments: fakeAttachments,
        personal,
        thumbCache,
        getSource: (id: MediaSourceId) => (id === 'personal' ? personal : undefined),
        notifyChanged: () => {},
      }

      // 206 Partial Content
      const rangeReq = new Request(`http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&v=vid-sha`, {
        headers: { range: 'bytes=2-5' },
      })
      const rangeRes = await handleContentRequest(rangeReq, deps)
      expect(rangeRes.status).toBe(206)
      expect(rangeRes.headers.get('content-range')).toBe('bytes 2-5/20')
      expect(rangeRes.headers.get('x-content-type-options')).toBe('nosniff')
      expect(await rangeRes.text()).toBe('2345')

      // 416 Invalid Range
      const badRangeReq = new Request(`http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}`, {
        headers: { range: 'bytes=50-60' },
      })
      const badRangeRes = await handleContentRequest(badRangeReq, deps)
      expect(badRangeRes.status).toBe(416)

      const coverReq = new Request(`http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=thumb`)
      const coverRes = await handleContentRequest(coverReq, deps)
      expect(coverRes.status).toBe(200)
      expect(coverRes.headers.get('content-type')).toBe('image/webp')
      expect(coverRes.headers.get('x-media-duration-seconds')).toBe('12.5')
      expect(Buffer.from(await coverRes.arrayBuffer())).toEqual(coverBytes)

      const hdCoverReq = new Request(`http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=thumb&edge=1080`)
      expect((await handleContentRequest(hdCoverReq, deps)).status).toBe(200)
      expect(requestedEdges).toEqual([720, 1080])

      const versionedCoverUrl = `http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=thumb&v=vid-sha`
      const tenantAuthorized = { ...deps, authorizeTenant: () => {} }
      const versionedCover = await handleContentRequest(new Request(versionedCoverUrl), tenantAuthorized)
      const etag = versionedCover.headers.get('etag')
      expect(versionedCover.headers.get('cache-control')).toBe('private, no-cache, must-revalidate')
      expect(etag).toMatch(/^"[a-f0-9]{64}"$/u)
      const hdVersionedCover = await handleContentRequest(new Request(`${versionedCoverUrl}&edge=1080`), tenantAuthorized)
      expect(hdVersionedCover.headers.get('etag')).not.toBe(etag)
      const conditionalCover = await handleContentRequest(new Request(versionedCoverUrl, {
        headers: { 'if-none-match': etag! },
      }), tenantAuthorized)
      expect(conditionalCover.status).toBe(304)
      expect(conditionalCover.headers.get('etag')).toBe(etag)
      expect(conditionalCover.headers.get('cache-control')).toBe('private, no-cache, must-revalidate')
      expect(requestedEdges).toEqual([720, 1080, 720, 1080])

      const mismatchedVersion = await handleContentRequest(new Request(
        `http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=thumb&v=old`,
      ), tenantAuthorized)
      expect(mismatchedVersion.headers.get('etag')).toBeNull()
      expect(mismatchedVersion.headers.get('cache-control')).toBe('no-store')
      expect(requestedEdges).toEqual([720, 1080, 720, 1080, 720])
      const invalidCoverReq = new Request(`http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=thumb&edge=360`)
      expect((await handleContentRequest(invalidCoverReq, deps)).status).toBe(400)
      expect(requestedEdges).toEqual([720, 1080, 720, 1080, 720])

      let authorizationChecks = 0
      const revokedAfterRead = await handleContentRequest(coverReq, {
        ...deps,
        authorizeTenant: () => {
          authorizationChecks++
          if (authorizationChecks === 4) throw new Error('tenant access revoked')
        },
      })
      expect(revokedAfterRead.status).toBe(503)
      expect(authorizationChecks).toBe(4)

      // Upload
      const uploadReq = new Request('http://localhost/api/media-library/upload?name=video.mp4&mediaType=video/mp4&role=footage', {
        method: 'POST',
        body: payload,
      })
      const uploadRes = await handleUploadRequest(uploadReq, deps)
      expect(uploadRes.status).toBe(200)
      const uploadJson = await uploadRes.json() as { deduplicated: boolean }
      expect(uploadJson.deduplicated).toBe(true)
      expect(prewarm).toHaveBeenCalledWith(filePath, 'vid-sha')

      const sharedVideoPath = path.join(tmpDir, 'shared-video.mp4')
      await writeFile(sharedVideoPath, 'readonly-video')
      const sharedConfig = resolveMediaLibraryConfig({
        sharedRoots: [{ id: 'shared-video', label: 'Shared videos', path: tmpDir }],
      })
      const sharedRoot = sharedConfig.sharedRoots[0]!
      const sharedSource = new ReadonlyDirSource(sharedRoot, sharedConfig)
      const sharedAsset = await sharedSource.get('shared-video.mp4' as MediaAssetId)
      if (sharedAsset === undefined) throw new Error('Expected the shared video fixture')
      const getSpy = vi.spyOn(sharedSource, 'get')
      const getWithContentSpy = vi.spyOn(sharedSource, 'getWithContent')
      const resolveContentSpy = vi.spyOn(sharedSource, 'resolveContent')
      let signedAuthorizationChecks = 0
      const sharedDeps = {
        ...deps,
        config: sharedConfig,
        getSource: (id: MediaSourceId) => id === sharedRoot.id ? sharedSource : personal,
        authorizeTenant: () => { signedAuthorizationChecks++ },
      }
      const sharedUrl = `http://localhost/api/media-library/content?source=${sharedRoot.id}&id=${sharedAsset.id}&variant=thumb&v=${encodeURIComponent(sharedAsset.version)}`
      const sharedCover = await handleContentRequest(new Request(sharedUrl), sharedDeps)
      const sharedEtag = sharedCover.headers.get('etag')
      expect(sharedCover.status).toBe(200)
      expect(sharedEtag).toMatch(/^"[a-f0-9]{64}"$/u)
      expect(getSpy).not.toHaveBeenCalled()
      expect(getWithContentSpy).toHaveBeenCalledTimes(2)
      expect(resolveContentSpy).toHaveBeenCalledTimes(1)

      signedAuthorizationChecks = 0
      const sharedConditional = await handleContentRequest(new Request(sharedUrl, {
        headers: { 'if-none-match': sharedEtag! },
      }), sharedDeps)
      expect(sharedConditional.status).toBe(304)
      expect(resolveContentSpy).toHaveBeenCalledTimes(2)
      expect(getWithContentSpy).toHaveBeenCalledTimes(4)
      expect(signedAuthorizationChecks).toBe(4)

      const sharedImagePath = path.join(tmpDir, 'shared-image.png')
      await writeFile(sharedImagePath, 'image fixture')
      const sharedImage = await sharedSource.get('shared-image.png' as MediaAssetId)
      if (sharedImage === undefined) throw new Error('Expected the shared image fixture')
      const imagePreview = vi.spyOn(thumbCache, 'getOrCreate').mockResolvedValue(Buffer.from('image-preview'))
      const imageRef: ImageAttachmentRef = {
        attachmentId: 'image-sha' as AttachmentId, mediaType: 'image/png', bytes: 13, width: 1, height: 1,
      }
      const savedImage = await personal.upsert({
        kind: 'image', role: 'product', origin: 'manual-upload', name: 'image.png', mediaType: 'image/png', bytes: 13,
        contentKey: 'img:image-sha', version: 'image-sha', storage: { kind: 'image-attachment', ref: imageRef },
      }, 'explicit')
      vi.spyOn(fakeAttachments, 'imageHostPath').mockReturnValue(sharedImagePath)
      const personalImageUrl = `http://localhost/api/media-library/content?source=personal&id=${savedImage!.item.id}&variant=display&v=image-sha`
      const personalImage = await handleContentRequest(new Request(personalImageUrl), tenantAuthorized)
      const personalImageEtag = personalImage.headers.get('etag')!
      expect(personalImageEtag).toMatch(/^"[a-f0-9]{64}"$/u)
      expect((await handleContentRequest(new Request(personalImageUrl, { headers: { 'if-none-match': personalImageEtag } }), tenantAuthorized)).status).toBe(304)
      imagePreview.mockClear()
      const imageUrl = `http://localhost/api/media-library/content?source=${sharedRoot.id}&id=${sharedImage.id}&variant=thumb&v=${encodeURIComponent(sharedImage.version)}`
      const image = await handleContentRequest(new Request(imageUrl), sharedDeps)
      const imageEtag = image.headers.get('etag')!
      expect(image.headers.get('cache-control')).toBe('private, no-cache, must-revalidate')
      expect(imageEtag).toMatch(/^"[a-f0-9]{64}"$/u)
      const imageConditional = await handleContentRequest(new Request(imageUrl, { headers: { 'if-none-match': imageEtag } }), sharedDeps)
      expect(imageConditional.status).toBe(304)
      expect(imagePreview).toHaveBeenCalledTimes(1)
      await expect(handleContentRequest(new Request(imageUrl, { headers: { 'if-none-match': imageEtag } }), {
        ...sharedDeps, authorizeTenant: () => { throw new Error('revoked') },
      })).rejects.toThrow('revoked')
      await writeFile(sharedImagePath, 'changed image fixture')
      const changed = await handleContentRequest(new Request(imageUrl, { headers: { 'if-none-match': imageEtag } }), sharedDeps)
      expect(changed.status).toBe(200)
      expect(changed.headers.get('cache-control')).toBe('no-store')

      // ZIP
      const zipReq = new Request(`http://localhost/api/media-library/zip?ids=${saved!.item.id}`)
      const zipRes = await handleZipRequest(zipReq, deps)
      expect(zipRes.status).toBe(200)
      expect(zipRes.headers.get('content-type')).toBe('application/zip')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
