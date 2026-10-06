import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listProductCandidates } from '../src/candidates.ts'
import {
  assertProductCode, assertUploadId, assertUploadName, commitUploadedOriginals, discardUploadedOriginals,
  handleProductUploadHttp, uploadStagingDir, writeUploadedFile,
} from '../src/upload.ts'

const UPLOAD_ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const LIMITS = { maxFileBytes: 16, maxFiles: 2 }

async function* chunks(...parts: string[]): AsyncIterable<Uint8Array> {
  for (const part of parts) yield new TextEncoder().encode(part)
}

function uploadRequest(query: Record<string, string>, body: string, contentType = 'application/octet-stream'): Request {
  return new Request(`http://host/api/product-pipeline/upload?${new URLSearchParams(query).toString()}`, {
    method: 'POST',
    headers: { 'content-type': contentType },
    body,
  })
}

describe('product upload', () => {
  let root: string | undefined

  afterEach(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  it('accepts single folder names and image file names only', () => {
    expect(assertProductCode(' 62604171 ')).toBe('62604171')
    for (const code of ['', '..', '.hidden', 'a/b', 'a\\b', 'c:', '原图', 'a\u0001b']) {
      expect(() => assertProductCode(code)).toThrow(/product code/)
    }
    expect(assertUploadName('a_1.JPG')).toBe('a_1.JPG')
    for (const name of ['a.gif', '.a.jpg', 'x/a.jpg', 'a.jpg/', '']) {
      expect(() => assertUploadName(name)).toThrow(/JPG\/JPEG\/PNG/)
    }
    expect(() => assertUploadId('../escape')).toThrow(/UUID/)
  })

  it('cuts off an oversized body and leaves no file behind', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-upload-'))
    const staging = uploadStagingDir(join(root, 'p1'), UPLOAD_ID)
    await expect(writeUploadedFile(staging, 'a.jpg', chunks('0123456789', '0123456789'), 16, new AbortController().signal))
      .rejects.toMatchObject({ status: 413 })
    expect(await readdir(staging)).toEqual([])
  })

  it('swaps a committed batch in as 原图 and replaces the previous originals', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-upload-'))
    const product = join(root, '上传', '商品', 'p1')
    await mkdir(join(product, '原图'), { recursive: true })
    await writeFile(join(product, '原图', 'old.jpg'), 'old')
    const staging = uploadStagingDir(product, UPLOAD_ID)
    const signal = new AbortController().signal
    await writeUploadedFile(staging, 'a.jpg', chunks('aa'), 16, signal)
    await writeUploadedFile(staging, 'x_1.png', chunks('bb'), 16, signal)

    await expect(commitUploadedOriginals(product, UPLOAD_ID, 2)).resolves.toBe(2)
    expect((await readdir(join(product, '原图'))).sort()).toEqual(['a.jpg', 'x_1.png'])
    await expect(readFile(join(product, '原图', 'a.jpg'), 'utf8')).resolves.toBe('aa')
    expect(await readdir(product)).toEqual(['原图'])
  })

  it('refuses duplicate stems and oversized batches without touching 原图', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-upload-'))
    const product = join(root, 'p1')
    const staging = uploadStagingDir(product, UPLOAD_ID)
    const signal = new AbortController().signal
    await writeUploadedFile(staging, 'a.jpg', chunks('aa'), 16, signal)
    await writeUploadedFile(staging, 'a.png', chunks('bb'), 16, signal)
    await expect(commitUploadedOriginals(product, UPLOAD_ID, 5)).rejects.toThrow(/duplicate/)
    await expect(commitUploadedOriginals(product, UPLOAD_ID, 1)).rejects.toThrow(/exceeds 1 files/)
    expect(await readdir(product)).toEqual([`.upload-${UPLOAD_ID}`])

    await discardUploadedOriginals(product, UPLOAD_ID)
    expect(await readdir(product)).toEqual([])
    await expect(commitUploadedOriginals(product, UPLOAD_ID, 5)).rejects.toThrow(/no files/)
  })

  it('keeps unfinished batches out of the candidate list', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-upload-'))
    await writeUploadedFile(uploadStagingDir(join(root, 'p1'), UPLOAD_ID), 'a.jpg', chunks('aa'), 16, new AbortController().signal)
    await expect(listProductCandidates(root, undefined)).resolves.toEqual([])
  })

  it('answers the route with JSON and validation reasons only', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-upload-'))
    const base = root
    const target = { productFolder: (code: string) => join(base, code), limits: LIMITS }

    const accepted = await handleProductUploadHttp(target, uploadRequest({ code: 'p1', uploadId: UPLOAD_ID, name: 'a.jpg' }, 'abc'))
    expect(accepted.status).toBe(200)
    await expect(accepted.json()).resolves.toEqual({ ok: true, value: { bytes: 3 } })

    const tooLarge = await handleProductUploadHttp(target, uploadRequest({ code: 'p1', uploadId: UPLOAD_ID, name: 'b.jpg' }, 'x'.repeat(17)))
    expect(tooLarge.status).toBe(413)
    await expect(tooLarge.json()).resolves.toMatchObject({ ok: false })

    const escaping = await handleProductUploadHttp(target, uploadRequest({ code: '..', uploadId: UPLOAD_ID, name: 'a.jpg' }, 'abc'))
    expect(escaping.status).toBe(400)

    const wrongType = await handleProductUploadHttp(target, uploadRequest({ code: 'p1', uploadId: UPLOAD_ID, name: 'a.jpg' }, 'abc', 'text/plain'))
    expect(wrongType.status).toBe(415)
  })
})
