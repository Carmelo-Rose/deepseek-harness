import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import sharp from 'sharp'
import { PREVIEW_REVALIDATE, PreviewRenditionCache, previewRenditionKey } from '../src/preview-cache.ts'
import { TemplatePreviewStore } from '../src/template-preview.ts'

it('serves only published, unchanged preview assets and downsizes the thumbnail', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-template-preview-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'example'))
  const image = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#713f28' } }).jpeg().toBuffer()
  const file = path.join(root, 'example', 'preview.jpg')
  await writeFile(file, image)
  const digest = createHash('sha256').update(image).digest('hex')
  const store = new TemplatePreviewStore()
  const catalog = store.begin()
  const original = catalog.url('example', 'preview.jpg', digest, false)
  const thumbnail = catalog.url('example', 'preview.jpg', digest, true)
  const request = (url: string, method = 'GET'): Request => new Request(new URL(url, 'http://localhost'), { method })
  expect((await store.respond(request(original), root)).status).toBe(404)
  catalog.publish([{ workflowId: 'example' }])
  const response = await store.respond(request(original), root)
  expect(response.status).toBe(200)
  expect(Buffer.from(await response.arrayBuffer())).toEqual(image)
  expect(response.headers.get('etag')).toBe(`"${digest}"`)
  const small = await store.respond(request(thumbnail), root)
  expect(small.headers.get('content-type')).toBe('image/webp')
  expect(await sharp(Buffer.from(await small.arrayBuffer())).metadata()).toMatchObject({ width: 240, height: 180 })
  expect((await store.respond(request(original, 'HEAD'), root)).body).toBeNull()
  expect((await store.respond(request(original.replace(digest, '0'.repeat(64))), root)).status).toBe(404)
  expect((await store.respond(request(`${original}&thumb=2`), root)).status).toBe(404)
  const cancelled = new AbortController()
  cancelled.abort()
  await expect(store.respond(new Request(new URL(original, 'http://localhost'), { signal: cancelled.signal }), root)).rejects.toThrow()
  expect((await store.respond(request(original.replace('preview.jpg', '..%2Fother.jpg')), root)).status).toBe(404)
  await writeFile(file, 'changed')
  expect((await store.respond(request(original), root)).status).toBe(404)
  const replacement = store.begin()
  replacement.publish([])
  expect((await store.respond(request(original), root)).status).toBe(404)
})

it('revalidates tenant template previews only after the source digest and authorization are checked', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-template-preview-etag-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'example'))
  const image = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#713f28' } }).jpeg().toBuffer()
  await writeFile(path.join(root, 'example', 'preview.jpg'), image)
  const digest = createHash('sha256').update(image).digest('hex')
  const store = new TemplatePreviewStore()
  const catalog = store.begin()
  const original = catalog.url('example', 'preview.jpg', digest, false)
  const thumbnail = catalog.url('example', 'preview.jpg', digest, true)
  const display = `${original}&w=1600`
  catalog.publish([{ workflowId: 'example' }])
  const request = (url: string, etag?: string): Request => new Request(new URL(url, 'http://localhost'), {
    headers: etag === undefined ? {} : { 'if-none-match': etag },
  })
  const checks: string[] = []
  const authorize = () => { checks.push('authorized') }

  const first = await store.respond(request(thumbnail), root, false, authorize)
  const tag = first.headers.get('etag')
  expect(first.headers.get('cache-control')).toBe(PREVIEW_REVALIDATE)
  expect(tag).toMatch(/^"[a-f0-9]{64}"$/u)
  const revalidated = await store.respond(request(thumbnail, `W/${tag}`), root, false, authorize)
  expect(revalidated.status).toBe(304)
  expect(revalidated.body).toBeNull()
  expect(revalidated.headers.get('etag')).toBe(tag)

  const displayResponse = await store.respond(request(display), root, false, authorize)
  const displayTag = displayResponse.headers.get('etag')
  expect((await store.respond(request(display, displayTag ?? undefined), root, false, authorize)).status).toBe(304)
  expect(checks.length).toBeGreaterThanOrEqual(8)

  const denied = new Error('template grant revoked')
  await expect(store.respond(request(thumbnail, tag ?? undefined), root, false, () => { throw denied })).rejects.toBe(denied)
})

it('rejects a warm rendition after same-size file replacement with the prior modification time', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-template-preview-replaced-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'example'))
  const image = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#713f28' } }).jpeg().toBuffer()
  const file = path.join(root, 'example', 'preview.jpg')
  await writeFile(file, image)
  const digest = createHash('sha256').update(image).digest('hex')
  const cacheDir = path.join(root, 'cache')
  const store = new TemplatePreviewStore(new PreviewRenditionCache(cacheDir))
  const catalog = store.begin()
  const thumbnail = catalog.url('example', 'preview.jpg', digest, true)
  catalog.publish([{ workflowId: 'example' }])
  const request = (etag?: string): Request => new Request(new URL(thumbnail, 'http://localhost'), {
    headers: etag === undefined ? {} : { 'if-none-match': etag },
  })

  const first = await store.respond(request(), root, false)
  const etag = first.headers.get('etag')
  expect(first.status).toBe(200)
  expect((await store.respond(request(etag ?? undefined), root, false)).status).toBe(304)

  const previous = await stat(file)
  const staged = path.join(root, 'example', 'replacement.jpg')
  const backup = path.join(root, 'example', 'previous.jpg')
  const changed = Buffer.from(image)
  changed[0] = changed[0]! ^ 0xff
  await writeFile(staged, changed)
  await utimes(staged, previous.atime, previous.mtime)
  await rename(file, backup)
  await rename(staged, file)

  expect((await store.respond(request(etag ?? undefined), root, false)).status).toBe(404)
})

it('reuses only a fully decodable bounded WebP rendition from the legacy digest cache', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-template-preview-legacy-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'example'))
  const image = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#713f28' } }).jpeg().toBuffer()
  await writeFile(path.join(root, 'example', 'preview.jpg'), image)
  const digest = createHash('sha256').update(image).digest('hex')
  const cacheDir = path.join(root, 'legacy-cache')
  await mkdir(cacheDir)
  const key = previewRenditionKey(digest, 'thumb')
  const cached = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#18324b' } }).webp().toBuffer()
  await writeFile(path.join(cacheDir, key), cached)
  const store = new TemplatePreviewStore(new PreviewRenditionCache(cacheDir))
  const catalog = store.begin()
  const thumbnail = catalog.url('example', 'preview.jpg', digest, true)
  catalog.publish([{ workflowId: 'example' }])
  const response = await store.respond(new Request(new URL(thumbnail, 'http://localhost')), root)
  expect(Buffer.from(await response.arrayBuffer())).toEqual(cached)

  const corrupt = Buffer.alloc(24, 9)
  await writeFile(path.join(cacheDir, key), corrupt)
  const fallback = new TemplatePreviewStore(new PreviewRenditionCache(cacheDir))
  const next = fallback.begin()
  next.url('example', 'preview.jpg', digest, true)
  next.publish([{ workflowId: 'example' }])
  const regenerated = await fallback.respond(new Request(new URL(thumbnail, 'http://localhost')), root)
  expect(regenerated.status).toBe(200)
  expect(Buffer.from(await regenerated.arrayBuffer())).not.toEqual(corrupt)
})

it('keeps the newest catalog when overlapping reads finish out of order', () => {
  const store = new TemplatePreviewStore()
  const older = store.begin()
  const newer = store.begin()
  const digest = '1'.repeat(64)
  const nextDigest = '2'.repeat(64)
  older.url('shared', 'preview.jpg', digest, false)
  older.url('removed', 'preview.jpg', digest, false)
  newer.url('shared', 'preview.jpg', nextDigest, false)
  expect(newer.publish([{ workflowId: 'shared' }])).toBe(true)
  expect(older.publish([{ workflowId: 'shared' }, { workflowId: 'removed' }])).toBe(false)
  const sameOlder = store.begin()
  const sameNewer = store.begin()
  sameOlder.url('shared', 'preview.jpg', nextDigest, false)
  sameNewer.url('shared', 'preview.jpg', nextDigest, false)
  expect(sameNewer.publish([{ workflowId: 'shared' }])).toBe(true)
  expect(sameOlder.publish([{ workflowId: 'shared' }])).toBe(true)
})
