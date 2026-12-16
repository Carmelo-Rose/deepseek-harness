import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import sharp from 'sharp'
import { handleProductOriginalPreviewHttp, PRODUCT_ORIGINAL_PREVIEW_PATH } from '../src/original-preview.ts'
import {
  PREVIEW_IMMUTABLE_CACHE, PREVIEW_NO_STORE, PreviewRenditionCache,
  originalFileIdentity, previewRenditionKey,
} from '../src/preview-cache.ts'
import { TemplatePreviewStore } from '../src/template-preview.ts'

const business = '品牌/业务'
const relativePath = `${business}/货号`

async function originals() {
  const workspace = await mkdtemp(path.join(tmpdir(), 'dsh-preview-rendition-'))
  onTestFinished(() => rm(workspace, { recursive: true, force: true }))
  const source = path.join(workspace, 'source')
  const directory = path.join(source, ...relativePath.split('/'), '原图')
  const cacheDir = path.join(workspace, 'cache')
  await mkdir(directory, { recursive: true })
  const cache = new PreviewRenditionCache(cacheDir)
  const read = (query: Readonly<Record<string, string>> = {}, request?: RequestInit, renditions = cache): Promise<Response> => {
    const params = new URLSearchParams({ relativePath, ...query })
    return handleProductOriginalPreviewHttp(
      new Request(`http://localhost${PRODUCT_ORIGINAL_PREVIEW_PATH}?${params}`, request),
      source, [business], { cache: renditions },
    )
  }
  return { directory, cacheDir, cache, read }
}

it('keeps encoded thumbnails and display renditions, and caches only a matching version', async () => {
  const { directory, cacheDir, read } = await originals()
  const file = 'wide.jpg'
  const original = await sharp({ create: { width: 1800, height: 900, channels: 3, background: '#819b78' } }).jpeg().toBuffer()
  await writeFile(path.join(directory, file), original)
  const listing = await read()
  const body = await listing.json() as { versions: Record<string, string> }
  const version = body.versions[file]
  expect(version).toMatch(/-\d+$/u)

  const thumb = await read({ file, thumb: '1', v: version ?? '' })
  expect(thumb.headers.get('cache-control')).toBe(PREVIEW_IMMUTABLE_CACHE)
  expect(thumb.headers.get('content-type')).toBe('image/webp')
  const encoded = Buffer.from(await thumb.arrayBuffer())
  expect((await sharp(encoded).metadata()).width).toBeLessThanOrEqual(240)

  const info = await stat(path.join(directory, file))
  const identity = originalFileIdentity(info)
  const key = previewRenditionKey(JSON.stringify([path.join(directory, file), identity, info.ctimeMs]), 'thumb')
  const marker = Buffer.alloc(32, 7)
  await writeFile(path.join(cacheDir, key), marker)
  const again = await read({ file, thumb: '1', v: version ?? '' }, undefined, new PreviewRenditionCache(cacheDir))
  expect(Buffer.from(await again.arrayBuffer())).toEqual(marker)
  expect(again.headers.get('cache-control')).toBe(PREVIEW_IMMUTABLE_CACHE)

  const stale = await read({ file, thumb: '1', v: '0-0' })
  expect(stale.status).toBe(200)
  expect(stale.headers.get('cache-control')).toBe(PREVIEW_NO_STORE)
  const plain = await read({ file, thumb: '1' })
  expect(plain.headers.get('cache-control')).toBe(PREVIEW_NO_STORE)

  const display = await read({ file, w: '1600', v: version ?? '' }, undefined, new PreviewRenditionCache(path.join(cacheDir, 'empty')))
  expect(display.headers.get('content-type')).toBe('image/webp')
  const shown = await sharp(Buffer.from(await display.arrayBuffer())).metadata()
  expect(shown.width).toBeLessThanOrEqual(1600)
  expect(shown.height).toBeLessThanOrEqual(1600)
  expect((await read({ file, w: '2560' })).status).toBe(400)
  expect((await read({ file, thumb: '1', w: '1600' })).status).toBe(400)
})

it('returns a small display rendition as the original bytes', async () => {
  const { directory, read } = await originals()
  const file = 'small.jpg'
  const original = await sharp({ create: { width: 32, height: 16, channels: 3, background: '#819b78' } }).jpeg().toBuffer()
  await writeFile(path.join(directory, file), original)
  const display = await read({ file, w: '1600' })
  expect(display.headers.get('content-type')).toBe('image/jpeg')
  expect(Buffer.from(await display.arrayBuffer())).toEqual(original)
  expect(display.headers.get('cache-control')).toBe(PREVIEW_NO_STORE)
})

it('drops the oldest rendition once the disk cache exceeds its limit and keeps the newest in memory', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'dsh-preview-cache-'))
  onTestFinished(() => rm(workspace, { recursive: true, force: true }))
  const disk = new PreviewRenditionCache(workspace, 8, 100)
  const older = 'a'.repeat(64)
  const newer = 'b'.repeat(64)
  await disk.put(older, Buffer.alloc(80, 1))
  await utimes(path.join(workspace, older), new Date(0), new Date(0))
  await disk.put(newer, Buffer.alloc(80, 2))
  const fresh = new PreviewRenditionCache(workspace, 8, 100)
  expect(await fresh.get(older)).toBeUndefined()
  expect(await fresh.get(newer)).toEqual(Buffer.alloc(80, 2))

  const memory = new PreviewRenditionCache(path.join(workspace, 'memory'), 1, 10_000_000)
  await memory.put(older, Buffer.alloc(4, 3))
  await memory.put(newer, Buffer.alloc(4, 4))
  await rm(path.join(workspace, 'memory'), { recursive: true, force: true })
  expect(await memory.get(older)).toBeUndefined()
  expect(await memory.get(newer)).toEqual(Buffer.alloc(4, 4))
})

it('serves a cached template thumbnail and a display rendition from the versioned URL', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-template-rendition-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'example'))
  const image = await sharp({ create: { width: 1800, height: 900, channels: 3, background: '#713f28' } }).jpeg().toBuffer()
  await writeFile(path.join(root, 'example', 'preview.jpg'), image)
  const digest = createHash('sha256').update(image).digest('hex')
  const cacheDir = path.join(root, 'cache')
  const store = new TemplatePreviewStore(new PreviewRenditionCache(cacheDir))
  const catalog = store.begin()
  const thumbnail = catalog.url('example', 'preview.jpg', digest, true)
  catalog.publish([{ workflowId: 'example' }])
  const request = (url: string): Request => new Request(new URL(url, 'http://localhost'))
  const first = await store.respond(request(thumbnail), root)
  expect(first.headers.get('cache-control')).toBe(PREVIEW_IMMUTABLE_CACHE)
  expect(first.headers.get('content-type')).toBe('image/webp')
  const key = previewRenditionKey(digest, 'thumb')
  const legacy = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#18324b' } }).webp().toBuffer()
  await writeFile(path.join(cacheDir, key), legacy)
  const cached = new TemplatePreviewStore(new PreviewRenditionCache(cacheDir))
  const published = cached.begin()
  published.url('example', 'preview.jpg', digest, true)
  published.publish([{ workflowId: 'example' }])
  const second = await cached.respond(request(thumbnail), root)
  expect(Buffer.from(await second.arrayBuffer())).toEqual(legacy)

  const display = await store.respond(request(`${thumbnail.replace('&thumb=1', '')}&w=1600`), root)
  expect(display.headers.get('content-type')).toBe('image/webp')
  const shown = await sharp(Buffer.from(await display.arrayBuffer())).metadata()
  expect(shown.width).toBeLessThanOrEqual(1600)
  expect(shown.height).toBeLessThanOrEqual(1600)
  expect((await store.respond(request(`${thumbnail}&w=1600`), root)).status).toBe(404)
  expect((await store.respond(request(`${thumbnail.replace('&thumb=1', '')}&w=2560`), root)).status).toBe(404)
  expect(await readFile(path.join(cacheDir, key))).toEqual(legacy)
})
