import * as fs from 'node:fs/promises'
import { chmod, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import sharp from 'sharp'
import { PreviewRenditionCache } from '../src/preview-cache.ts'
import { handleProductOriginalPreviewHttp, PRODUCT_ORIGINAL_PREVIEW_PATH } from '../src/original-preview.ts'

vi.mock('node:fs/promises', async importOriginal => ({ ...await importOriginal<typeof fs>() }))
afterEach(() => { vi.restoreAllMocks() })

const business = '品牌/业务'
const relativePath = `${business}/货号`

async function listed(response: Response): Promise<{ files: string[]; versions: Record<string, string> }> {
  const body: unknown = await response.json()
  if (typeof body !== 'object' || body === null || !('files' in body) || !('versions' in body)) {
    throw new Error('expected an original listing')
  }
  const { files, versions } = body as { files: string[]; versions: Record<string, string> }
  expect(Object.keys(versions).sort()).toEqual([...files].sort())
  return { files, versions }
}

async function fixture() {
  const workspace = await mkdtemp(join(tmpdir(), 'dsh-original-preview-'))
  onTestFinished(() => rm(workspace, { recursive: true, force: true }))
  const source = join(workspace, 'source')
  const directory = join(source, ...relativePath.split('/'), '原图')
  await mkdir(directory, { recursive: true })
  const read = (query: Readonly<Record<string, string>> = {}, request?: RequestInit): Promise<Response> => {
    const params = new URLSearchParams({ relativePath, ...query })
    return handleProductOriginalPreviewHttp(new Request(`http://localhost${PRODUCT_ORIGINAL_PREVIEW_PATH}?${params}`, request),
      source, [business])
  }
  return { workspace, source, directory, read }
}

it('lists direct original files in filename order and reports an empty originals folder', async () => {
  const { directory, read } = await fixture()
  const empty = await read()
  expect(empty.status).toBe(200)
  expect(await listed(empty)).toEqual({ files: [], versions: {} })

  for (const name of ['照片10.PNG', '照片2.jpeg', '照片1.jpg', '照片01.jpg', '.private.jpg', 'draft.svg']) {
    await writeFile(join(directory, name), '')
  }
  await mkdir(join(directory, 'folder.jpg'))
  await writeFile(join(directory, 'folder.jpg', 'nested.png'), '')
  const manifest = await read()
  expect(manifest.status).toBe(200)
  expect(manifest.headers.get('cache-control')).toBe('private, no-store')
  const sorted = ['照片01.jpg', '照片1.jpg', '照片2.jpeg', '照片10.PNG']
  expect((await listed(manifest)).files).toEqual(sorted)
  const readEntries = fs.readdir
  vi.spyOn(fs, 'readdir').mockImplementationOnce(async (...args) => (await readEntries(...args)).reverse())
  expect((await listed(await read())).files).toEqual(sorted)
  expect((await read({}, { method: 'HEAD' })).body).toBeNull()
  expect((await read({ file: 'draft.svg' })).status).toBe(404)
  expect((await read({ file: '.private.jpg' })).status).toBe(404)
  expect((await read({ file: 'folder.jpg' })).status).toBe(404)
  const missing = await read({ file: 'missing.jpg' }, { method: 'HEAD' })
  expect(missing.status).toBe(404)
  expect(missing.body).toBeNull()

  await rm(directory, { recursive: true })
  await writeFile(directory, 'not a directory')
  expect((await read()).status).toBe(404)
})

it('serves unchanged original bytes and bounded thumbnails without changing aspect ratio', async () => {
  const { directory, read } = await fixture()
  const file = '原图 + 角度 #1.JPG'
  const original = await sharp({ create: { width: 110, height: 660, channels: 3, background: '#819b78' } }).jpeg().toBuffer()
  await writeFile(join(directory, file), original)
  const image = await read({ file })
  expect(image.status).toBe(200)
  expect(image.headers.get('content-type')).toBe('image/jpeg')
  expect(image.headers.get('x-content-type-options')).toBe('nosniff')
  expect(Buffer.from(await image.arrayBuffer())).toEqual(original)

  const thumb = await read({ file, thumb: '1' })
  expect(thumb.status).toBe(200)
  expect(thumb.headers.get('content-type')).toBe('image/webp')
  expect(await sharp(Buffer.from(await thumb.arrayBuffer())).metadata()).toMatchObject({ format: 'webp', width: 40, height: 240 })
  const thumbHead = await read({ file, thumb: '1' }, { method: 'HEAD' })
  expect(thumbHead.status).toBe(200)
  expect(thumbHead.headers.get('content-type')).toBe('image/webp')
  expect(thumbHead.body).toBeNull()
  const head = await read({ file }, { method: 'HEAD' })
  expect(head.status).toBe(200)
  expect(head.body).toBeNull()

  const png = await sharp(original).png().toBuffer()
  await writeFile(join(directory, '正面.png'), png)
  const pngResponse = await read({ file: '正面.png' })
  expect(pngResponse.headers.get('content-type')).toBe('image/png')
  expect(Buffer.from(await pngResponse.arrayBuffer())).toEqual(png)

  await writeFile(join(directory, file), 'not a JPEG')
  expect((await read({ file })).status).toBe(422)
  expect((await read({ file, thumb: '1' })).status).toBe(422)
  await writeFile(join(directory, file), Buffer.from('ffd8ff', 'hex'))
  expect((await read({ file, thumb: '1' })).status).toBe(422)
})

it('lists and serves originals when realpath cannot resolve the source volume', async () => {
  const { directory, read } = await fixture()
  const file = 'source.png'
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#819b78' } }).png().toBuffer()
  await writeFile(join(directory, file), bytes)
  vi.spyOn(fs, 'realpath').mockRejectedValue(Object.assign(new Error('mapped volume'), { code: 'EINVAL' }))
  expect((await listed(await read())).files).toEqual([file])
  const original = await read({ file })
  expect(original.status).toBe(200)
  expect(Buffer.from(await original.arrayBuffer())).toEqual(bytes)
  const thumb = await read({ file, thumb: '1' })
  expect(thumb.status).toBe(200)
  expect(thumb.headers.get('content-type')).toBe('image/webp')
})

it('propagates cancellation while streaming a large original', async () => {
  const { directory, read } = await fixture()
  const file = 'large.png'
  await sharp({ create: { width: 1536, height: 1024, channels: 3, background: '#819b78' } })
    .png({ compressionLevel: 0 }).toFile(join(directory, file))
  const request = new AbortController()
  const result = await read({ file }, { signal: request.signal })
  expect(result.status).toBe(200)
  if (result.body === null) throw new Error('expected original image stream')
  const reader = result.body.getReader()
  expect((await reader.read()).done).toBe(false)
  request.abort()
  await expect(reader.closed).rejects.toMatchObject({ name: 'AbortError' })
})

it('rejects malformed paths, unlisted business folders and linked originals directories', async () => {
  const { workspace, source, directory, read } = await fixture()
  const noQuery = await handleProductOriginalPreviewHttp(new Request(`http://localhost${PRODUCT_ORIGINAL_PREVIEW_PATH}`), source, [business])
  expect(noQuery.status).toBe(400)
  for (const path of ['', '/abs', 'a/../b', 'a\\b', 'a/\0b', `${business}//货号`, 'D:/abs']) {
    expect((await read({ relativePath: path })).status).toBe(400)
  }
  for (const file of ['../out.jpg', 'nested/a.jpg', 'a.jpg:stream', '']) {
    expect((await read({ file })).status).toBe(400)
  }
  expect((await read({ thumb: '1' })).status).toBe(400)
  expect((await read({ file: 'a.jpg', thumb: '0' })).status).toBe(400)
  const originalsElsewhere = join(workspace, 'elsewhere', '原图')
  await mkdir(originalsElsewhere, { recursive: true })
  await writeFile(join(originalsElsewhere, 'outside.jpg'), '')
  await mkdir(join(source, 'other', 'business', 'hidden', '原图'), { recursive: true })
  expect((await read({ relativePath: 'other/business/hidden' })).status).toBe(404)
  expect((await read({ relativePath: `${business}/missing` })).status).toBe(404)
  expect((await read({ relativePath: business })).status).toBe(404)
  expect((await read({ relativePath: `${business}/a/b/c/d/e/f` })).status).toBe(404)
  expect((await read({ relativePath: `${business}/.backup/货号` })).status).toBe(404)
  await rm(directory, { recursive: true })
  await symlink(originalsElsewhere, directory, 'junction')
  expect((await read()).status).toBe(404)
  expect((await read({ file: 'outside.jpg' })).status).toBe(404)
  await rm(directory)
  await symlink(join(workspace, 'elsewhere'), join(directory, '..', '..', 'linked'), 'junction')
  expect((await read({ relativePath: `${business}/linked` })).status).toBe(404)
})

it.each(['junction', 'directory'] as const)('rejects an originals directory replaced by a %s while its entries are read', async (replacement) => {
  const { workspace, directory, read } = await fixture()
  const outside = join(workspace, 'outside')
  await mkdir(outside)
  const readEntries = fs.readdir
  vi.spyOn(fs, 'readdir').mockImplementationOnce(async (...args) => {
    await rename(directory, join(workspace, 'old-originals'))
    if (replacement === 'junction') await symlink(outside, directory, 'junction')
    else await mkdir(directory)
    return readEntries(...args)
  })
  expect((await read()).status).toBe(404)
})

it('refuses a source root that stops being a directory during a gallery read', async () => {
  const { workspace, source, read } = await fixture()
  const ordinaryFile = join(workspace, 'ordinary.txt')
  await writeFile(ordinaryFile, '')
  const root = await fs.stat(source)
  const replaced = await fs.stat(ordinaryFile)
  vi.spyOn(fs, 'stat').mockResolvedValueOnce(root).mockResolvedValueOnce(replaced)
  expect((await read()).status).toBe(404)
})

it('closes the handle without serving bytes when an opened source mismatches its listing', async () => {
  const { directory, read } = await fixture()
  const file = 'changed.jpg'
  await writeFile(join(directory, file), '')
  const openFile = fs.open
  let closed = 0
  vi.spyOn(fs, 'open').mockImplementationOnce(async (...args) => {
    const handle = await openFile(...args)
    const opened = await handle.stat()
    // Windows reports the NTFS file index above double precision, where a unit increment rounds back to the original.
    vi.spyOn(handle, 'stat').mockResolvedValueOnce(Object.assign(opened, { ino: opened.ino + 2 ** 20 }))
    const close = handle.close.bind(handle)
    vi.spyOn(handle, 'close').mockImplementation(async () => { await close(); closed++ })
    return handle
  })
  expect((await read({ file })).status).toBe(404)
  expect(closed).toBe(1)
})

it.skipIf(process.platform === 'win32')('excludes symlink files from the gallery and rejects direct reads', async () => {
  const { workspace, directory, read } = await fixture()
  const external = join(workspace, 'outside.JPG')
  await writeFile(external, 'outside')
  await symlink(external, join(directory, 'linked.jpg'), 'file')
  expect(await listed(await read())).toEqual({ files: [], versions: {} })
  expect((await read({ file: 'linked.jpg' })).status).toBe(404)
})

it('reports an unavailable source without exposing its Host path and propagates cancellation', async () => {
  const { source, directory, read } = await fixture()
  const signal = AbortSignal.abort(new Error('cancelled preview'))
  await expect(read({}, { signal })).rejects.toThrow('cancelled preview')
  const errno = (code: string): Error => Object.assign(new Error(`could not read ${directory}`), { code })
  vi.spyOn(fs, 'readdir').mockRejectedValueOnce(errno('EACCES'))
  const denied = await read()
  expect(denied.status).toBe(503)
  expect(await denied.text()).toBe('product-pipeline: original images are unavailable')
  const file = 'raced.jpg'
  await writeFile(join(directory, file), '')
  vi.spyOn(fs, 'open').mockRejectedValueOnce(errno('ELOOP'))
  expect((await read({ file })).status).toBe(404)
  await rm(source, { recursive: true })
  const failure = await read()
  expect(failure.status).toBe(503)
  expect(await failure.text()).toBe('product-pipeline: original images are unavailable')
  await writeFile(source, '')
  expect((await read()).status).toBe(503)
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('reports permission failures without presenting an empty gallery', async () => {
  const { directory, read } = await fixture()
  await chmod(directory, 0o000)
  try {
    const denied = await read()
    expect(denied.status).toBe(503)
    expect(await denied.text()).toBe('product-pipeline: original images are unavailable')
  } finally {
    await chmod(directory, 0o700)
  }
})

it('lists direct images in an operations product folder and still reads 原图 for a brand', async () => {
  const { workspace, source, read } = await fixture()
  const operations = '【商品套图-原图-运营】'
  const operationsRoot = join(workspace, operations)
  const code = 'PD62610294'
  const product = join(operationsRoot, code)
  await mkdir(join(product, '原图'), { recursive: true })
  await writeFile(join(product, '原图', 'nested.png'), '')
  for (const name of ['照片10.PNG', '照片2.jpeg', '照片1.jpg', '.private.jpg', 'notes.txt']) {
    await writeFile(join(product, name), '')
  }
  await mkdir(join(operationsRoot, 'EMPTY1'))
  const preview = (relativePath: string, root?: string): Promise<Response> => {
    const params = new URLSearchParams({ relativePath })
    const request = new Request(`http://localhost${PRODUCT_ORIGINAL_PREVIEW_PATH}?${params}`)
    return handleProductOriginalPreviewHttp(request, source, [business],
      root === undefined ? undefined : { operationsRoot: root })
  }
  expect((await preview(`${operations}/${code}`)).status).toBe(404)
  expect((await listed(await preview(`${operations}/${code}`, operationsRoot))).files)
    .toEqual(['照片1.jpg', '照片2.jpeg', '照片10.PNG'])
  expect(await listed(await preview(`${operations}/EMPTY1`, operationsRoot))).toEqual({ files: [], versions: {} })
  expect((await preview(`${operations}/${code}/原图`, operationsRoot)).status).toBe(404)
  await writeFile(join(source, ...relativePath.split('/'), '原图', 'brand.jpg'), '')
  expect((await listed(await preview(relativePath, operationsRoot))).files).toEqual(['brand.jpg'])
  expect((await listed(await read())).files).toEqual(['brand.jpg'])
})

it.each(['thumb', 'display'])('revalidates a tenant %s without reading the full source again', async (mode) => {
  const { workspace, directory, source, read } = await fixture()
  const file = 'cover.jpg'
  await writeFile(join(directory, file), await sharp({
    create: { width: 1700, height: 320, channels: 3, background: '#819b78' },
  }).jpeg().toBuffer())
  const v = (await listed(await read())).versions[file]
  if (!v) throw new Error('missing cover version')
  const cache = new PreviewRenditionCache(join(workspace, 'cache'))
  const url = new URL(PRODUCT_ORIGINAL_PREVIEW_PATH, 'http://localhost')
  url.search = new URLSearchParams({ relativePath, file, v, ...(mode === 'thumb' ? { thumb: '1' } : { w: '1600' }) }).toString()
  const authorize = vi.fn()
  const get = (etag?: string) => handleProductOriginalPreviewHttp(
    new Request(url, { headers: etag ? { 'if-none-match': etag } : {} }), source, [business],
    { cache, cacheImmutable: false, authorize, storage: { originalFiles: async () => undefined } },
  )
  const first = await get()
  expect(first.headers.get('cache-control')).toBe('private, no-cache')
  const etag = first.headers.get('etag')
  expect(etag).toBeTruthy()
  const open = fs.open
  let reads = 0
  vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
    const handle = await open(...args)
    vi.spyOn(handle, 'readFile').mockImplementation(async () => { reads++; throw new Error('unexpected full read') })
    return handle
  })
  const again = await get(`W/${etag ?? ''}`)
  expect(again.status).toBe(304)
  expect(again.body).toBeNull()
  expect(await (await get()).arrayBuffer()).toEqual(await first.arrayBuffer())
  expect(reads).toBe(0)
  authorize.mockImplementationOnce(() => { throw new Error('revoked') })
  expect((await get(etag ?? '')).status).toBe(503)
  await rm(join(directory, file))
  expect((await get(etag ?? '')).status).toBe(404)
})

it('invalidates the listing when an image version is stale', async () => {
  const { directory, source } = await fixture()
  await writeFile(join(directory, 'cover.jpg'), await sharp({
    create: { width: 20, height: 20, channels: 3, background: '#819b78' },
  }).jpeg().toBuffer())
  const url = new URL(PRODUCT_ORIGINAL_PREVIEW_PATH, 'http://localhost')
  url.search = new URLSearchParams({ relativePath, file: 'cover.jpg', thumb: '1', v: 'stale' }).toString()
  const invalidateOriginalFiles = vi.fn()
  const response = await handleProductOriginalPreviewHttp(new Request(url), source, [business], {
    storage: { originalFiles: async () => undefined, invalidateOriginalFiles },
  })
  expect(response.status).toBe(200)
  expect(invalidateOriginalFiles).toHaveBeenCalledWith(directory)
})

it('revalidates an original listing, forwards explicit refresh and checks access before reuse', async () => {
  const { directory, source } = await fixture()
  await writeFile(join(directory, 'front.jpg'), '')
  const url = new URL(PRODUCT_ORIGINAL_PREVIEW_PATH, 'http://localhost')
  url.search = new URLSearchParams({ relativePath }).toString()
  const authorize = vi.fn()
  const refreshes: boolean[] = []
  const get = (headers: Record<string, string>) => handleProductOriginalPreviewHttp(new Request(url, { headers }),
    source, [business], {
      cacheImmutable: false, authorize,
      storage: {
        async originalFiles(root, _identity, load, refresh) {
          expect(root).toBe(directory)
          refreshes.push(Boolean(refresh))
          return load()
        },
      },
    })
  const first = await get({})
  const etag = first.headers.get('etag')
  if (!etag) throw new Error('missing listing validator')
  expect((await get({ 'if-none-match': etag })).status).toBe(304)
  await writeFile(join(directory, 'back.jpg'), '')
  const changed = await get({ 'if-none-match': etag, 'cache-control': 'no-cache' })
  expect((await listed(changed)).files).toEqual(['back.jpg', 'front.jpg'])
  expect(refreshes).toEqual([false, false, true])
  authorize.mockImplementationOnce(() => { throw new Error('revoked') })
  expect((await get({ 'if-none-match': changed.headers.get('etag') ?? '' })).status).toBe(503)
})
