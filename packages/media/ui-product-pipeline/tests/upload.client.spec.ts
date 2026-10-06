import { describe, expect, it, vi } from 'vitest'
import { folderCode, newUploadId, pickOriginals, uploadOriginals, type ProductUploadTransport } from '../src/client/upload.ts'

const CAPABILITY = { folder: '上传/商品', route: 'api/product-pipeline/upload', maxFileBytes: 1024, maxFiles: 10 }

function picked(path: string): Blob & { name: string; webkitRelativePath: string } {
  const name = path.split('/').at(-1) ?? path
  return Object.assign(new Blob(['x']), { name, webkitRelativePath: path })
}

function json(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('upload helpers', () => {
  it('keeps only the 原图 images of a picked product folder', () => {
    const files = [picked('p1/原图/a.jpg'), picked('p1/原图/b.PNG'), picked('p1/主图/a.jpg'), picked('p1/原图/notes.txt')]
    expect(pickOriginals(files).map(file => file.webkitRelativePath)).toEqual(['p1/原图/a.jpg', 'p1/原图/b.PNG'])
    expect(folderCode(files)).toBe('p1')
  })

  it('takes every image of a plain pick and implies no code', () => {
    const files = [picked('a.jpg'), picked('a.jpg'), picked('b.gif')].map(file => Object.assign(file, { webkitRelativePath: '' }))
    expect(pickOriginals(files)).toHaveLength(1)
    expect(folderCode(files)).toBeNull()
    expect(folderCode([picked('原图/a.jpg')])).toBeNull()
  })

  it('makes v4 UUIDs without a secure context', () => {
    // An own `undefined` shadows the prototype method, as an insecure page sees it.
    const own = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true })
    try {
      expect(newUploadId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)
    } finally {
      if (own === undefined) Reflect.deleteProperty(crypto, 'randomUUID')
      else Object.defineProperty(crypto, 'randomUUID', own)
    }
  })
})

describe('uploadOriginals', () => {
  it('posts each file into one batch and commits it', async () => {
    const post = vi.fn<ProductUploadTransport['post']>(async () => json({ ok: true, value: { bytes: 1 } }))
    const commit = vi.fn<ProductUploadTransport['commit']>(async () => '上传/商品/p1')
    const discard = vi.fn<ProductUploadTransport['discard']>(async () => undefined)
    const progress = vi.fn()

    await expect(uploadOriginals(CAPABILITY, 'p1', [picked('a.jpg'), picked('b.jpg')], { post, commit, discard }, progress))
      .resolves.toBe('上传/商品/p1')
    const urls = post.mock.calls.map(([url]) => new URL(url, 'http://host/'))
    expect(urls.map(url => url.pathname)).toEqual(['/api/product-pipeline/upload', '/api/product-pipeline/upload'])
    expect(urls.map(url => url.searchParams.get('name'))).toEqual(['a.jpg', 'b.jpg'])
    const [uploadId] = new Set(urls.map(url => url.searchParams.get('uploadId')))
    expect(commit).toHaveBeenCalledWith({ code: 'p1', uploadId })
    expect(progress.mock.calls).toEqual([[1, 2], [2, 2]])
    expect(discard).not.toHaveBeenCalled()
  })

  it('discards the batch and surfaces the Host reason when a file is refused', async () => {
    const post = vi.fn<ProductUploadTransport['post']>(async () => json({ ok: false, error: { message: 'upload exceeds 1024 bytes' } }, 413))
    const commit = vi.fn<ProductUploadTransport['commit']>()
    const discard = vi.fn<ProductUploadTransport['discard']>(async () => undefined)

    await expect(uploadOriginals(CAPABILITY, 'p1', [picked('a.jpg')], { post, commit, discard }, () => undefined))
      .rejects.toThrow('upload exceeds 1024 bytes')
    expect(commit).not.toHaveBeenCalled()
    expect(discard).toHaveBeenCalledWith({ code: 'p1', uploadId: expect.any(String) as string })
  })

  it('reports a non-JSON transport failure by status', async () => {
    const post = vi.fn<ProductUploadTransport['post']>(async () => new Response('bad gateway', { status: 502 }))
    await expect(uploadOriginals(CAPABILITY, 'p1', [picked('a.jpg')],
      { post, commit: vi.fn(), discard: async () => undefined }, () => undefined)).rejects.toThrow('HTTP 502')
  })
})
