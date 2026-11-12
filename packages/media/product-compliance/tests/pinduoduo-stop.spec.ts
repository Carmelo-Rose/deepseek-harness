/** Pinduoduo preview collects images across the product-parameter heading. */
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { AttachmentId, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { capturePddPreview, type PddPreviewDriver, type PddPreviewRead } from '../src/pinduoduo-preview.ts'

const url = 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=1021540439074'
const signal = (): AbortSignal => AbortSignal.timeout(10_000)
const limits = { maxFileBytes: 100_000, maxTotalBytes: 100_000, maxImagePixels: 10_000, maxAssets: 10, scrollDelayMs: 0 }
const imageUrls = ['https://img.pddpic.com/a.png', 'https://img.pddpic.com/params.png', 'https://img.pddpic.com/after.png']

function shot(top: number, bottom: number): PddPreviewRead {
  return { merchantLogin: false, previewMissing: false, previewLogin: false,
    viewportTop: top, viewportBottom: bottom, previewName: '', images: [
      { url: imageUrls[0]!, top: 0, bottom: 80 },
      { url: imageUrls[1]!, top: 80, bottom: 180 },
      { url: imageUrls[2]!, top: 180, bottom: 260 },
    ] }
}

async function fixture() {
  const png = new Uint8Array(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer())
  const reads = [shot(0, 100), shot(100, 200), shot(200, 300)]
  let index = 0
  const fetchImage = vi.fn(async (_url: string) => ({ body: png, mediaType: 'image/png' }))
  const scroll = vi.fn(async () => { index += 1; return index < reads.length })
  const driver: PddPreviewDriver = {
    open: async () => {}, read: async () => reads[Math.min(index, reads.length - 1)]!,
    readTitle: async () => undefined, readBuyerImages: async () => ({ goodsId: '1021540439074', main: null, sku: null,
      detail: { total: 3, urls: imageUrls } }),
    refresh: async () => {}, scroll, fetchImage,
  }
  const io = { saveFile: async (data: Uint8Array, name: string): Promise<FileAttachmentRef> => ({ attachmentId: 'fixture' as AttachmentId, name, bytes: data.length }) }
  return { driver, io, fetchImage, scroll }
}

describe('full product-parameter content', () => {
  it('collects the heading image and later images through the end of the preview', async () => {
    const f = await fixture()
    const result = await capturePddPreview(f.driver, url, limits, f.io, signal(), async () => {})
    expect(f.scroll).toHaveBeenCalledTimes(3)
    expect(f.fetchImage.mock.calls.map(call => call[0])).toEqual(imageUrls)
    expect(result.assets.filter(asset => asset.kind === 'image').map(asset => asset.sourceUrl)).toEqual(imageUrls)
    expect(result.coverage.find(item => item.part === 'detail')?.status).toBe('complete')
  })

  it('checks the matching product title alongside the complete detail', async () => {
    const f = await fixture()
    f.driver.readTitle = async () => ({ goodsId: '1021540439074', name: '全棉棒球帽遮阳防晒' })
    const result = await capturePddPreview(f.driver, url, limits, f.io, signal(), async () => {})
    expect(result.assets.filter(asset => asset.kind === 'text')).toMatchObject([
      { part: 'title', texts: [{ text: '全棉棒球帽遮阳防晒', location: '商品标题' }] },
    ])
    expect(result.coverage.find(item => item.part === 'title')?.status).toBe('complete')
    expect(result.coverage.find(item => item.part === 'sku')?.status).toBe('missing')
    expect(f.fetchImage.mock.calls.map(call => call[0])).toEqual(imageUrls)
  })

  it('does not use a title that belongs to a different product', async () => {
    const f = await fixture()
    f.driver.readTitle = async () => ({ goodsId: '1021540439075', name: '其他商品标题' })
    const result = await capturePddPreview(f.driver, url, limits, f.io, signal(), async () => {})
    expect(result.assets.some(asset => asset.kind === 'text')).toBe(false)
    expect(result.coverage.find(item => item.part === 'title')?.status).toBe('missing')
  })

  it('keeps detail images but marks them incomplete if the buyer gallery disagrees', async () => {
    const f = await fixture()
    f.driver.readBuyerImages = async () => ({ goodsId: '1021540439074', main: null, sku: null,
      detail: { total: 4, urls: imageUrls } })
    const result = await capturePddPreview(f.driver, url, limits, f.io, signal(), async () => {})
    expect(f.fetchImage.mock.calls.map(call => call[0])).toEqual(imageUrls)
    expect(result.coverage.find(item => item.part === 'detail')?.status).toBe('partial')
  })
})
