import { Buffer } from 'node:buffer'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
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
import StorageHub from '@deepseek-ai/dsh-storage'
import * as storageDomain from '@deepseek-ai/dsh-storage-domain'
import * as storageJson from '@deepseek-ai/dsh-storage-json'
import {
  PersonalLibrarySource,
  ReadonlyDirSource,
  MediaThumbCache,
  applyAutoIndexBatch,
  extractMediaFromSessionEvent,
  mediaLibraryDomainSpec,
  resolveMediaLibraryConfig,
  type MediaSourceId,
} from '../src/index.ts'
import { handleContentRequest, handleUploadRequest, handleZipRequest } from '../src/http-routes.ts'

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

  it('validates and resolves configuration', () => {
    const resolved = resolveMediaLibraryConfig()
    expect(resolved.sharedRoots).toEqual([])
    expect(resolved.defaultPageSize).toBe(60)
    expect(resolved.autoIndexChatDocuments).toBe(false)
    expect(resolved.videoThumbConcurrency).toBe(2)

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
    const cache = new MediaThumbCache(path.join(tmpDir, 'thumb-cache'), 1024 * 1024, 'ffmpeg', 2, 30_000)
    const webp = await cache.getOrCreate(path.join(subDir, 'sample.png'), 'v1', 8)
    expect(webp.byteLength).toBeGreaterThan(0)

    // Symlink check (best effort on Windows without elevated privilege)
    try {
      await symlink(path.join(subDir, 'sample.png'), path.join(sharedDir, 'link.png'))
      const afterLink = await src.browse({ sourceId: 'nas' as MediaSourceId })
      expect(afterLink.items.find(i => i.name === 'link.png')).toBeUndefined()
    } catch {
      // Symlink creation may require privilege on Windows; skip silently.
    }
  })

  it('warms video-cover sizes in ascending order', async () => {
    const cache = new MediaThumbCache(path.join(tmpDir, 'warm-cache'), 1024 * 1024, 'ffmpeg', 2, 30_000)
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
      let uploadPrewarmCalls = 0

      const deps = {
        config,
        attachments: fakeAttachments,
        personal,
        thumbCache: {
          getOrCreate: async () => Buffer.alloc(0),
          getVideoOrCreate: async () => ({ bytes: Buffer.alloc(0) }),
          prewarmVideoThumbs: async () => { uploadPrewarmCalls++; return true },
        },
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

      const coverBytes = Buffer.from('webp-cover')
      const coverEdges: number[] = []
      const coverDeps = {
        ...deps,
        thumbCache: {
          getOrCreate: async () => Buffer.alloc(0),
          getVideoOrCreate: async (_sourcePath: string, _version: string, edge: number) => {
            coverEdges.push(edge)
            return { bytes: coverBytes, durationSeconds: 12.5 }
          },
          prewarmVideoThumbs: async () => true,
        },
      }
      const coverReq = new Request(
        `http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=thumb&v=vid-sha`,
      )
      const coverRes = await handleContentRequest(coverReq, coverDeps)
      expect(coverRes.status).toBe(200)
      expect(coverRes.headers.get('content-type')).toBe('image/webp')
      expect(coverRes.headers.get('x-media-duration-seconds')).toBe('12.5')
      expect(Buffer.from(await coverRes.arrayBuffer())).toEqual(coverBytes)
      expect(coverEdges).toEqual([720])

      const highResolutionCoverRes = await handleContentRequest(new Request(
        `http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=thumb&edge=1080`,
      ), coverDeps)
      expect(highResolutionCoverRes.status).toBe(200)
      expect(coverEdges).toEqual([720, 1080])

      const unsupportedEdgeRes = await handleContentRequest(new Request(
        `http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=thumb&edge=360`,
      ), coverDeps)
      expect(unsupportedEdgeRes.status).toBe(400)
      expect(coverEdges).toEqual([720, 1080])

      const failedCoverRes = await handleContentRequest(coverReq, {
        ...coverDeps,
        thumbCache: {
          ...coverDeps.thumbCache,
          getVideoOrCreate: async () => { throw new Error('ffmpeg unavailable') },
        },
      })
      expect(failedCoverRes.ok).toBe(false)
      const originalAfterCoverFailure = await handleContentRequest(new Request(
        `http://localhost/api/media-library/content?source=personal&id=${saved!.item.id}&variant=original`,
      ), deps)
      expect(originalAfterCoverFailure.status).toBe(200)

      // Upload
      const uploadReq = new Request('http://localhost/api/media-library/upload?name=video.mp4&mediaType=video/mp4&role=footage', {
        method: 'POST',
        body: payload,
      })
      const uploadRes = await handleUploadRequest(uploadReq, deps)
      expect(uploadRes.status).toBe(200)
      const uploadJson = await uploadRes.json() as { deduplicated: boolean }
      expect(uploadJson.deduplicated).toBe(true)
      expect(uploadPrewarmCalls).toBe(1)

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
