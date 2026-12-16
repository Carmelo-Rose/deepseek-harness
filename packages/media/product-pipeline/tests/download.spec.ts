import * as fs from 'node:fs/promises'
import { mkdir, mkdtemp, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { PreviewRenditionCache } from '../src/preview-cache.ts'
import { unzipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  handleProductDownloadHttp, handleProductPreviewHttp, listProductDeliverables, productZipDisposition, PRODUCT_PREVIEW_PATH,
} from '../src/download.ts'

vi.mock('node:fs/promises', async importOriginal => ({ ...await importOriginal<typeof fs>() }))

function previewRequest(file?: string, method: 'GET' | 'HEAD' = 'GET', relativePath = 'p1'): Request {
  const params = new URLSearchParams({ relativePath })
  if (file !== undefined) params.set('file', file)
  return new Request(`http://host${PRODUCT_PREVIEW_PATH}?${params.toString()}`, { method })
}

function downloadRequest(relativePath: string, method: 'GET' | 'HEAD' = 'GET'): Request {
  return new Request(`http://host/api/product-pipeline/download?${new URLSearchParams({ relativePath }).toString()}`, { method })
}

describe('product download', () => {
  let root: string | undefined

  afterEach(async () => {
    vi.restoreAllMocks()
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  async function publishedFolder(): Promise<string> {
    root = await mkdtemp(join(tmpdir(), 'dsh-download-'))
    const folder = join(root, 'p1')
    await mkdir(join(folder, '主图'), { recursive: true })
    await mkdir(join(folder, 'SKU'), { recursive: true })
    await mkdir(join(folder, 'images', '.dsh-images'), { recursive: true })
    await mkdir(join(folder, 'images.backup-1'), { recursive: true })
    await mkdir(join(folder, '.dsh-images', 'hat'), { recursive: true })
    await writeFile(join(folder, '主图', '01.jpg'), 'main')
    await writeFile(join(folder, 'SKU', 'red.jpg'), 'sku')
    await writeFile(join(folder, 'images', '02.jpg'), 'detail-2')
    await writeFile(join(folder, 'images', '10.jpg'), 'detail-10')
    await writeFile(join(folder, 'images', '.dsh-template.json'), '{}')
    await writeFile(join(folder, 'images', '.dsh-images', 'slot.json'), '{}')
    await writeFile(join(folder, 'images.backup-1', 'stale.jpg'), 'stale')
    await writeFile(join(folder, '.dsh-images', 'hat', 'identity.json'), '{}')
    await writeFile(join(folder, 'TEST_RESULT.txt'), 'test')
    return folder
  }

  it('archives deliverables and nothing the Host keeps for itself', async () => {
    const folder = await publishedFolder()
    const files = await listProductDeliverables(folder)
    expect(files.map(file => file.entry)).toEqual([
      'TEST_RESULT.txt', '主图/01.jpg', 'SKU/red.jpg', 'images/02.jpg', 'images/10.jpg',
    ])
  })

  it('streams the set as a ZIP named after the published folder', async () => {
    const folder = await publishedFolder()
    const response = await handleProductDownloadHttp(downloadRequest('上传/商品/p1'),
      () => ({ detailFolder: folder, outputName: 'p1' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toBe(productZipDisposition('p1'))
    const archive = unzipSync(new Uint8Array(await response.arrayBuffer()))
    expect(Object.keys(archive).sort()).toEqual(['SKU/red.jpg', 'TEST_RESULT.txt', 'images/02.jpg', 'images/10.jpg', '主图/01.jpg'])
    expect(new TextDecoder().decode(archive['images/10.jpg'])).toBe('detail-10')
  })

  it('answers HEAD without a body, 404 before publish, and 400 for paths the resolver refuses', async () => {
    const folder = await publishedFolder()
    const head = await handleProductDownloadHttp(downloadRequest('p1', 'HEAD'), () => ({ detailFolder: folder, outputName: 'p1' }))
    expect(head.status).toBe(200)
    expect(head.body).toBeNull()

    const missing = await handleProductDownloadHttp(downloadRequest('p2'),
      () => ({ detailFolder: join(folder, '..', 'p2'), outputName: 'p2' }))
    expect(missing.status).toBe(404)

    const refused = await handleProductDownloadHttp(downloadRequest('../x'), () => {
      throw new Error('product-pipeline: relativePath escapes detailRoot')
    })
    expect(refused.status).toBe(400)
    await expect(refused.text()).resolves.toMatch(/escapes/)

    const empty = await handleProductDownloadHttp(downloadRequest(' '), () => ({ detailFolder: folder, outputName: 'p1' }))
    expect(empty.status).toBe(400)
  })

  describe('published image preview', () => {
    it('lists only published raster entries and the resolved absolute directory', async () => {
      const folder = await publishedFolder()
      await writeFile(join(folder, 'cover.PNG'), 'cover')
      await writeFile(join(folder, 'images', 'unsafe.svg'), '<svg/>')
      await writeFile(join(folder, 'images', 'unsafe.html'), '<html/>')
      const resolve = vi.fn(() => ({ detailFolder: folder }))
      const response = await handleProductPreviewHttp(previewRequest(undefined, 'GET', '上传/商品/p1'), resolve)
      expect(resolve).toHaveBeenCalledWith('上传/商品/p1')
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      await expect(response.json()).resolves.toEqual({
        directory: folder,
        files: ['cover.PNG', '主图/01.jpg', 'SKU/red.jpg', 'images/02.jpg', 'images/10.jpg'],
      })
      const head = await handleProductPreviewHttp(previewRequest(undefined, 'HEAD'), resolve)
      expect(head.status).toBe(200)
      expect(head.body).toBeNull()
      expect([...head.headers]).toEqual([...response.headers])
    })

    it('serves a revalidated strip thumbnail while preserving the full result', async () => {
      const folder = await publishedFolder()
      const resolve = () => ({ detailFolder: folder })
      const entry = 'images/result.png'
      const original = await sharp({ create: { width: 600, height: 300, channels: 3, background: '#987654' } }).png().toBuffer()
      await writeFile(join(folder, entry), original)
      const cache = new PreviewRenditionCache(join(folder, '.cache'))
      const url = previewRequest(entry).url + '&thumb=1'
      const first = await handleProductPreviewHttp(new Request(url), resolve, undefined, cache)
      expect(first.headers.get('content-type')).toBe('image/webp')
      expect(await sharp(Buffer.from(await first.arrayBuffer())).metadata()).toMatchObject({ width: 240, height: 120 })
      const next = new Request(url, { headers: { 'if-none-match': first.headers.get('etag') ?? '' } })
      expect((await handleProductPreviewHttp(next, resolve, undefined, cache)).status).toBe(304)
      const display = previewRequest(entry).url + '&display=1'
      const full = await handleProductPreviewHttp(new Request(display), resolve, undefined, cache)
      expect(full.headers.get('cache-control')).toBe('private, no-cache')
      expect(Buffer.from(await full.arrayBuffer())).toEqual(original)
      const repeat = () => handleProductPreviewHttp(new Request(display, {
        headers: { 'if-none-match': full.headers.get('etag') ?? '' },
      }), resolve, undefined, cache)
      expect((await repeat()).status).toBe(304)
      expect((await handleProductPreviewHttp(new Request(display + '&thumb=1'), resolve)).status).toBe(400)
      expect(Buffer.from(await (await handleProductPreviewHttp(previewRequest(entry), resolve)).arrayBuffer())).toEqual(original)
      await writeFile(join(folder, entry), Buffer.concat([original, Buffer.from('changed')]))
      expect((await repeat()).status).toBe(200)
    })

    it.each([
      ['jpg', 'image/jpeg'], ['JPEG', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'],
    ])('serves exact %s bytes with its MIME and bodyless HEAD', async (extension, mime) => {
      const folder = await publishedFolder()
      const entry = `images/预览.${extension}`
      const bytes = new Uint8Array([0, 128, 255, 13, 10])
      await writeFile(join(folder, entry), bytes)
      const resolve = () => ({ detailFolder: folder })
      const response = await handleProductPreviewHttp(previewRequest(entry), resolve)
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe(mime)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
      const head = await handleProductPreviewHttp(previewRequest(entry, 'HEAD'), resolve)
      expect(head.status).toBe(200)
      expect(head.body).toBeNull()
      expect([...head.headers]).toEqual([...response.headers])
    })

    it.each(['GET', 'HEAD'] as const)('rejects invalid paths without exposing resolver errors for %s', async (method) => {
      const folder = await publishedFolder()
      const resolve = vi.fn(() => { throw new Error(`invalid private path: ${folder}`) })
      for (const relativePath of ['', ' ', '../outside', '/absolute', 'p1\0']) {
        const response = await handleProductPreviewHttp(previewRequest(undefined, method, relativePath), resolve)
        expect(response.status).toBe(400)
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
        expect(await response.text()).not.toContain(folder)
        if (method === 'HEAD') expect(response.body).toBeNull()
      }
      for (const file of ['', '../secret.jpg', 'images/../../secret.jpg', '/secret.jpg', 'C:\\secret.jpg', 'images\\02.jpg', 'x\0.jpg']) {
        const response = await handleProductPreviewHttp(previewRequest(file, method), () => ({ detailFolder: folder }))
        expect(response.status).toBe(400)
        if (method === 'HEAD') expect(response.body).toBeNull()
      }
    })

    it.each(['GET', 'HEAD'] as const)('returns 404 for missing, private, and non-raster images for %s', async (method) => {
      const folder = await publishedFolder()
      await writeFile(join(folder, 'images', 'unsafe.svg'), '<svg/>')
      await writeFile(join(folder, 'images', 'unsafe.html'), '<html/>')
      await mkdir(join(folder, '原图'))
      await writeFile(join(folder, '原图', 'source.jpg'), 'original')
      for (const file of ['images/missing.jpg', 'images.backup-1/stale.jpg', '原图/source.jpg',
        '.dsh-images/hat/identity.json', 'TEST_RESULT.txt', 'images/unsafe.svg', 'images/unsafe.html']) {
        const response = await handleProductPreviewHttp(previewRequest(file, method), () => ({ detailFolder: folder }))
        expect(response.status).toBe(404)
        if (method === 'HEAD') expect(response.body).toBeNull()
      }
      for (const file of [undefined, 'images/02.jpg']) {
        const response = await handleProductPreviewHttp(previewRequest(file, method),
          () => ({ detailFolder: join(folder, 'missing') }))
        expect(response.status).toBe(404)
        if (method === 'HEAD') expect(response.body).toBeNull()
      }
    })

    it('rejects a deliverable directory replaced by an escaping junction after listing', async () => {
      const folder = await publishedFolder()
      const outside = `${folder}-outside`
      await mkdir(outside)
      await writeFile(join(outside, '02.jpg'), 'private bytes')
      const originalRealpath = fs.realpath
      // Replace only after enumeration so the realpath check, not Dirent filtering, must refuse it.
      vi.spyOn(fs, 'realpath').mockImplementationOnce(async (file) => {
        const directory = await originalRealpath(file)
        await rename(join(folder, 'images'), join(folder, 'saved-images'))
        await symlink(outside, join(folder, 'images'), 'junction')
        return directory
      })
      try {
        const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
        expect(response.status).toBe(404)
        expect(await response.text()).not.toContain('private bytes')
      } finally {
        await unlink(join(folder, 'images'))
      }
    })

    it('accepts an actual output directory reached through a junction but omits linked children', async () => {
      const folder = await publishedFolder()
      const alias = `${folder}-alias`
      await symlink(folder, alias, 'junction')
      await symlink(join(folder, '主图'), join(folder, 'images', 'linked'), 'junction')
      try {
        const resolve = () => ({ detailFolder: alias })
        const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), resolve)
        expect(response.status).toBe(200)
        await expect(response.text()).resolves.toBe('detail-2')
        const unlisted = await handleProductPreviewHttp(previewRequest('images/linked/01.jpg'), resolve)
        expect(unlisted.status).toBe(404)
      } finally {
        await unlink(join(folder, 'images', 'linked'))
        await unlink(alias)
      }
    })

    it.each(['GET', 'HEAD'] as const)('redacts filesystem failures and distinguishes removed files for %s', async (method) => {
      const folder = await publishedFolder()
      const resolve = () => ({ detailFolder: folder })
      const denied = Object.assign(new Error(`cannot read ${folder}`), { code: 'EACCES' })
      vi.spyOn(fs, 'readdir').mockRejectedValueOnce(denied)
      const manifest = await handleProductPreviewHttp(previewRequest(undefined, method), resolve)
      expect(manifest.status).toBe(500)
      expect(await manifest.text()).not.toContain(folder)
      vi.spyOn(fs, 'readFile').mockRejectedValueOnce(denied)
      const image = await handleProductPreviewHttp(previewRequest('images/02.jpg', method), resolve)
      expect(image.status).toBe(500)
      expect(await image.text()).not.toContain(folder)
      vi.spyOn(fs, 'readFile').mockRejectedValueOnce(Object.assign(new Error(`removed ${folder}`), { code: 'ENOENT' }))
      const removed = await handleProductPreviewHttp(previewRequest('images/02.jpg', method), resolve)
      expect(removed.status).toBe(404)
      if (method === 'HEAD') {
        expect(manifest.body).toBeNull()
        expect(image.body).toBeNull()
        expect(removed.body).toBeNull()
      }
    })

    it.each(['GET', 'HEAD'] as const)('serves a listed image when realpath cannot resolve the volume for %s', async (method) => {
      const folder = await publishedFolder()
      vi.spyOn(fs, 'realpath').mockRejectedValue(Object.assign(new Error('mapped volume'), { code: 'EINVAL' }))
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg', method), () => ({ detailFolder: folder }))
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('image/jpeg')
      if (method === 'HEAD') expect(response.body).toBeNull()
      else await expect(response.text()).resolves.toBe('detail-2')
    })

    it('refuses an escaping junction when realpath cannot resolve the volume', async () => {
      const folder = await publishedFolder()
      const outside = `${folder}-outside`
      await mkdir(outside)
      await writeFile(join(outside, '02.jpg'), 'private bytes')
      let swapped = false
      vi.spyOn(fs, 'realpath').mockImplementation(async () => {
        if (!swapped) {
          await rename(join(folder, 'images'), join(folder, 'saved-images'))
          await symlink(outside, join(folder, 'images'), 'junction')
          swapped = true
        }
        throw Object.assign(new Error('mapped volume'), { code: 'EINVAL' })
      })
      try {
        const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
        expect(response.status).toBe(404)
        expect(await response.text()).not.toContain('private bytes')
      } finally {
        if (swapped) await unlink(join(folder, 'images'))
        await rm(outside, { recursive: true, force: true })
      }
    })

    it('serves a listed image when realpath mixes a mapped drive with its UNC target', async () => {
      const folder = await publishedFolder()
      const absolute = '\\\\server\\share\\团队空间\\包罗\\【Agent生成导出-待审】\\测试444围巾-AI\\images\\02.jpg'
      const read = vi.spyOn(fs, 'readFile').mockResolvedValue(Buffer.from('detail-2'))
      vi.spyOn(fs, 'realpath').mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return 'P:\\团队空间\\包罗\\【Agent生成导出-待审】\\测试444围巾-AI'
        if (text === join(folder, 'images', '02.jpg')) return absolute
        if (text === 'P:\\') return '\\\\?\\UNC\\server\\share'
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(200)
      await expect(response.text()).resolves.toBe('detail-2')
      const call = read.mock.calls[0]
      expect(call?.[0]).toBe(absolute)
      const options = call?.[1]
      expect(typeof options === 'object' && options !== null && 'signal' in options && options.signal instanceof AbortSignal).toBe(true)
    })

    it('serves a listed image when realpath keeps an extended-length UNC prefix', async () => {
      const folder = await publishedFolder()
      const absolute = '\\\\?\\UNC\\files\\share\\p1\\images\\02.jpg'
      vi.spyOn(fs, 'readFile').mockResolvedValue(Buffer.from('detail-2'))
      vi.spyOn(fs, 'realpath').mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return '\\\\?\\UNC\\Files\\Share\\p1'
        if (text === join(folder, 'images', '02.jpg')) return absolute
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(200)
      await expect(response.text()).resolves.toBe('detail-2')
    })

    it('refuses a realpath result on a different volume', async () => {
      const folder = await publishedFolder()
      const read = vi.spyOn(fs, 'readFile')
      vi.spyOn(fs, 'realpath').mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return 'P:\\团队空间\\包罗\\【Agent生成导出-待审】\\测试444围巾-AI'
        if (text === join(folder, 'images', '02.jpg')) return '\\\\other\\share\\secret.jpg'
        if (text === 'P:\\') return '\\\\server\\share\\'
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(404)
      expect(await response.text()).toBe('product-pipeline: image not found')
      expect(read).not.toHaveBeenCalled()
    })

    it('serves a listed image when the drive letter is the file and UNC is the folder', async () => {
      const folder = await publishedFolder()
      const absolute = 'P:\\团队空间\\包罗\\【Agent生成导出-待审】\\测试444围巾-AI\\images\\02.jpg'
      vi.spyOn(fs, 'readFile').mockResolvedValue(Buffer.from('detail-2'))
      vi.spyOn(fs, 'realpath').mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return '\\\\server\\share\\团队空间\\包罗\\【Agent生成导出-待审】\\测试444围巾-AI'
        if (text === join(folder, 'images', '02.jpg')) return absolute
        if (text === 'P:\\') return '\\\\?\\UNC\\server\\share\\'
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(200)
      await expect(response.text()).resolves.toBe('detail-2')
    })

    it('serves a listed image when realpath uses an extended-length drive prefix', async () => {
      const folder = await publishedFolder()
      const absolute = '\\\\?\\P:\\p1\\images\\02.jpg'
      vi.spyOn(fs, 'readFile').mockResolvedValue(Buffer.from('detail-2'))
      vi.spyOn(fs, 'realpath').mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return '\\\\?\\P:\\p1'
        if (text === join(folder, 'images', '02.jpg')) return absolute
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(200)
      await expect(response.text()).resolves.toBe('detail-2')
    })

    it('refuses a same-volume path that leaves the published folder', async () => {
      const folder = await publishedFolder()
      const read = vi.spyOn(fs, 'readFile')
      vi.spyOn(fs, 'realpath').mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return 'P:\\published'
        if (text === join(folder, 'images', '02.jpg')) return '\\\\server\\share\\elsewhere\\02.jpg'
        if (text === 'P:\\') return '\\\\server\\share'
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(404)
      expect(read).not.toHaveBeenCalled()
    })

    it('refuses a drive-letter file whose volume is not the published UNC folder', async () => {
      const folder = await publishedFolder()
      const read = vi.spyOn(fs, 'readFile')
      vi.spyOn(fs, 'realpath').mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return '\\\\server\\share\\p1'
        if (text === join(folder, 'images', '02.jpg')) return 'D:\\secret\\02.jpg'
        if (text === 'D:\\') return 'D:\\'
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(404)
      expect(read).not.toHaveBeenCalled()
    })

    it('refuses different UNC volumes and a drive root that cannot be resolved', async () => {
      const folder = await publishedFolder()
      const read = vi.spyOn(fs, 'readFile')
      const realpath = vi.spyOn(fs, 'realpath')
      realpath.mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return '\\\\server\\share\\p1'
        if (text === join(folder, 'images', '02.jpg')) return '\\\\other\\share\\secret.jpg'
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const different = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(different.status).toBe(404)
      realpath.mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return 'P:\\published'
        if (text === join(folder, 'images', '02.jpg')) return '\\\\evil\\share\\secret.jpg'
        throw Object.assign(new Error('mapped volume'), { code: 'EINVAL' })
      })
      const unresolved = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(unresolved.status).toBe(404)
      realpath.mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return '/published/p1'
        if (text === join(folder, 'images', '02.jpg')) return '\\\\server\\share\\p1\\images\\02.jpg'
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const mixed = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(mixed.status).toBe(404)
      expect(read).not.toHaveBeenCalled()
    })

    it('returns 404 when realpath reports the file is missing', async () => {
      const folder = await publishedFolder()
      const read = vi.spyOn(fs, 'readFile')
      vi.spyOn(fs, 'realpath').mockRejectedValue(Object.assign(new Error('gone'), { code: 'ENOENT' }))
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(404)
      expect(read).not.toHaveBeenCalled()
    })

    it('refuses a listed path replaced by a directory when realpath cannot resolve the volume', async () => {
      const folder = await publishedFolder()
      let replaced = false
      vi.spyOn(fs, 'realpath').mockImplementation(async () => {
        if (!replaced) {
          replaced = true
          await rm(join(folder, 'images', '02.jpg'))
          await mkdir(join(folder, 'images', '02.jpg'))
        }
        throw Object.assign(new Error('mapped volume'), { code: 'EINVAL' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(404)
    })

    it('refuses a resolved path that is the published folder or its parent', async () => {
      const folder = await publishedFolder()
      const read = vi.spyOn(fs, 'readFile')
      const realpath = vi.spyOn(fs, 'realpath')
      realpath.mockResolvedValue('P:\\published')
      const same = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(same.status).toBe(404)
      realpath.mockImplementation(async target => `${target}` === folder ? 'P:\\published\\child' : 'P:\\published')
      const parent = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(parent.status).toBe(404)
      expect(read).not.toHaveBeenCalled()
    })

    it('refuses a same-drive path outside the published folder', async () => {
      const folder = await publishedFolder()
      const read = vi.spyOn(fs, 'readFile')
      vi.spyOn(fs, 'realpath').mockImplementation(async (target) => {
        const text = `${target}`
        if (text === folder) return 'P:\\published'
        if (text === join(folder, 'images', '02.jpg')) return 'p:\\elsewhere\\02.jpg'
        throw Object.assign(new Error(`unexpected realpath ${text}`), { code: 'ENOENT' })
      })
      const response = await handleProductPreviewHttp(previewRequest('images/02.jpg'), () => ({ detailFolder: folder }))
      expect(response.status).toBe(404)
      expect(read).not.toHaveBeenCalled()
    })
  })

  it('keeps a non-ASCII product name in the RFC 6266 filename', () => {
    expect(productZipDisposition('围巾-01')).toBe(
      `attachment; filename="__-01.zip"; filename*=UTF-8''${encodeURIComponent('围巾-01.zip')}`,
    )
  })
})
