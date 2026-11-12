import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { handleProductDownloadHttp, listProductDeliverables, productZipDisposition } from '../src/download.ts'

function downloadRequest(relativePath: string, method: 'GET' | 'HEAD' = 'GET'): Request {
  return new Request(`http://host/api/product-pipeline/download?${new URLSearchParams({ relativePath }).toString()}`, { method })
}

describe('product download', () => {
  let root: string | undefined

  afterEach(async () => {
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

  it('keeps a non-ASCII product name in the RFC 6266 filename', () => {
    expect(productZipDisposition('围巾-01')).toBe(
      `attachment; filename="__-01.zip"; filename*=UTF-8''${encodeURIComponent('围巾-01.zip')}`,
    )
  })
})
