/** Read-only capture of the goods_detail phone previews. */
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { ComplianceAsset, ComplianceAssetId, ComplianceCoverage } from './types.ts'
import { imageAsset } from './image-asset.ts'
import { PinduoduoCollectorError, pinduoduoGoodsId, pinduoduoNetworkUrl } from './pinduoduo-policy.ts'
import { TaobaoCollectorError } from './taobao-policy.ts'

/** One slow step down the preview, then a pause so lazy images can load. */
export const PDD_PREVIEW_SCROLL_DELAY_MS = 450
/** Upper bound on slow-scroll steps when the preview does not reach its end. */
export const PDD_PREVIEW_SCROLL_LIMIT = 100
/** Clicks of the 刷新 control beside 预览. The control is not 编辑商品. */
export const PDD_PREVIEW_REFRESH_LIMIT = 2

/** One image inside the preview iframe, in document order. */
export interface PddPreviewImage {
  readonly url: string
  /** Document-relative top in CSS pixels. */
  readonly top: number
  /** Document-relative bottom in CSS pixels. */
  readonly bottom: number
}
/** One read of the phone preview. The merchant form on the parent page is not part of this value. */
export interface PddPreviewRead {
  /** The top-level page is the merchant login wall and has no preview toolbar. */
  readonly merchantLogin: boolean
  /** goods_detail has no decoration_preview / yangkeduo iframe. */
  readonly previewMissing: boolean
  /** The preview iframe is showing a login wall. */
  readonly previewLogin: boolean
  /** Document-relative top and bottom of the preview viewport. */
  readonly viewportTop: number
  readonly viewportBottom: number
  readonly images: readonly PddPreviewImage[]
  /** Buyer-facing name read inside the preview iframe. Empty when the iframe has none. */
  readonly previewName: string
}
/** Image lists read from the verified buyer preview. */
export interface PddBuyerImages {
  readonly goodsId: string
  readonly main: { readonly total: number; readonly urls: readonly string[] } | null
  readonly detail: { readonly total: number; readonly urls: readonly string[] } | null
  readonly sku: {
    readonly total: number
    readonly items: readonly { readonly goodsId: string; readonly url: string; readonly label: string }[]
  } | null
}
/** Preview session. Implementations may scroll and click 刷新; they do not submit or edit the product. */
export interface PddPreviewDriver {
  /**
   * Open the canonical goods_detail URL.
   * @param url - canonical merchant goods_detail link.
   * @param signal - caller cancellation.
   */
  open(url: string, signal: AbortSignal): Promise<void>
  /**
   * Read the phone preview only.
   * @param signal - caller cancellation.
   */
  read(signal: AbortSignal): Promise<PddPreviewRead>
  /** Read the buyer-preview image lists and SKU names when available. */
  readBuyerImages?(signal: AbortSignal): Promise<PddBuyerImages | undefined>
  /** Load discovered images before a fallback download navigates away. */
  warmImages?(urls: readonly string[], signal: AbortSignal): Promise<void>
  /** Read the buyer-preview product title and identity when available. */
  readTitle(signal: AbortSignal): Promise<{ readonly goodsId: string; readonly name: string } | undefined>
  /**
   * Click the 刷新 control beside 预览.
   * @param signal - caller cancellation.
   */
  refresh(signal: AbortSignal): Promise<void>
  /**
   * Scroll the preview down by one slow step.
   * @param signal - caller cancellation.
   * @returns whether the preview moved.
   */
  scroll(signal: AbortSignal): Promise<boolean>
  /**
   * Download one preview image.
   * @param url - HTTPS image URL from the preview.
   * @param signal - caller cancellation.
   */
  fetchImage(url: string, signal: AbortSignal): Promise<{ body: Uint8Array; mediaType: string }>
}
/** Budgets and the pause between scroll steps. */
export interface PddPreviewLimits {
  readonly maxFileBytes: number
  readonly maxTotalBytes: number
  readonly maxImagePixels: number
  readonly maxAssets: number
  readonly scrollDelayMs: number
}
/** Immutable file storage supplied by the inspection service. */
export interface PddPreviewIO {
  /**
   * Preserve exact image bytes.
   * @param data - bounded image bytes.
   * @param name - display filename, never a Host path.
   */
  saveFile(data: Uint8Array, name: string): Promise<FileAttachmentRef>
}
/** Product images ready for the existing vision recognition path. */
export interface PddPreviewCapture {
  readonly name: string
  readonly sourceUrl: string
  readonly assets: readonly ComplianceAsset[]
  readonly coverage: readonly ComplianceCoverage[]
  readonly requiresLogin: false
}

/**
 * Scroll the complete decoration preview and collect the verified buyer preview image lists.
 * @param driver - phone-preview session. It cannot see the left merchant form.
 * @param sourceUrl - canonical goods_detail URL.
 * @param limits - download and scroll budgets.
 * @param io - immutable evidence storage.
 * @param signal - caller cancellation.
 * @param wait - pause between scroll steps. Tests pass a recording wait.
 * @returns image evidence for the existing inspection pipeline. This path does not write to Pinduoduo.
 */
export async function capturePddPreview(
  driver: PddPreviewDriver, sourceUrl: string, limits: PddPreviewLimits, io: PddPreviewIO, signal: AbortSignal,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = delay,
): Promise<PddPreviewCapture> {
  signal.throwIfAborted()
  await driver.open(sourceUrl, signal)
  const kept = new Map<string, PddPreviewImage>()
  let refreshes = 0
  let steps = 0
  let reachedEnd = false
  let previewName = ''
  while (true) {
    signal.throwIfAborted()
    const read = await driver.read(signal)
    if (read.merchantLogin) throw new PinduoduoCollectorError('preview-login')
    if (read.previewMissing || read.previewLogin) {
      if (refreshes >= PDD_PREVIEW_REFRESH_LIMIT) throw new PinduoduoCollectorError(read.previewMissing ? 'preview-missing' : 'preview-login')
      await driver.refresh(signal)
      refreshes += 1
      continue
    }
    if (read.previewName !== '' && previewName === '') previewName = read.previewName
    admit(kept, read.images, read.viewportBottom)
    if (steps >= PDD_PREVIEW_SCROLL_LIMIT) break
    const moved = await driver.scroll(signal)
    steps += 1
    if (!moved) { reachedEnd = true; break }
    await wait(limits.scrollDelayMs, signal)
  }
  const id = pinduoduoGoodsId(new URL(sourceUrl))
  const title = await driver.readTitle(signal)
  const buyer = await driver.readBuyerImages?.(signal)
  const matched = buyer?.goodsId === id ? buyer : undefined
  const titleText = title?.goodsId === id ? title.name.trim() : ''
  const name = titleText !== '' ? titleText.slice(0, 80)
    : previewName !== '' && !previewName.includes('登录')
      ? previewName.slice(0, 80) : `拼多多商品 ${id}`
  const detail = [...kept.values()].sort((left, right) => left.top - right.top || left.url.localeCompare(right.url))
  const gallery = matched?.main
  const sku = matched?.sku
  const reference = matched?.detail
  const mainUrls = gallery?.urls ?? []
  const skuItems = sku?.items ?? []
  const expectedDetail = reference?.urls ?? []
  const identity = (value: string): string => {
    try { return new URL(value).pathname } catch (error) { void error; return '' }
  }
  const detailMatches = reference !== null && reference !== undefined && reference.total === expectedDetail.length
    && expectedDetail.length === detail.length && expectedDetail.every((url, index) => identity(url) !== '' && identity(url) === identity(detail[index]?.url ?? ''))
  const mainKnown = gallery !== null && gallery !== undefined && gallery.total > 0 && gallery.total === mainUrls.length && mainUrls.every(url => url.startsWith('https://'))
  const skuKnown = sku !== null && sku !== undefined && sku.total > 0 && sku.total === skuItems.length
    && skuItems.every(item => item.goodsId === id && item.url.startsWith('https://') && item.label !== '' && !item.label.includes(' / '))
  const candidates: Array<{ part: 'main' | 'sku' | 'detail'; url: string; label?: string }> = [
    ...mainUrls.map(url => ({ part: 'main' as const, url })),
    ...skuItems.filter(item => item.goodsId === id).map(item => ({ part: 'sku' as const, url: item.url, label: item.label })),
    ...detail.map(image => ({ part: 'detail' as const, url: image.url })),
  ]
  const selected = candidates.slice(0, limits.maxAssets)
  const assets: ComplianceAsset[] = titleText === '' ? [] : [{
    id: randomUUID() as ComplianceAssetId, relativePath: 'title/文案.txt', part: 'title', kind: 'text', sourceUrl,
    texts: [{ text: titleText, location: '商品标题' }],
  }]
  const warm = selected.flatMap((item) => {
    try { return [pinduoduoNetworkUrl(item.url).toString()] } catch (error) { void error; return [] }
  })
  await driver.warmImages?.(warm, signal)
  let totalBytes = 0
  const ordinals = { main: 0, sku: 0, detail: 0 }
  for (const image of selected) {
    signal.throwIfAborted()
    const part = image.part
    const index = ++ordinals[part]
    const label = image.label === undefined ? '' : `-${image.label.replace(/[\\/:*?"<>|]/gu, '_').slice(0, 80)}`
    const base = { id: randomUUID() as ComplianceAssetId, relativePath: `${part}/${index}${label}`, part, sourceUrl: image.url } as const
    try {
      const allowed = pinduoduoNetworkUrl(image.url)
      const downloaded = await driver.fetchImage(allowed.toString(), signal)
      if (downloaded.body.byteLength > limits.maxFileBytes || totalBytes + downloaded.body.byteLength > limits.maxTotalBytes) throw new PinduoduoCollectorError('download-limit')
      totalBytes += downloaded.body.byteLength
      const metadata = await sharp(downloaded.body, { limitInputPixels: limits.maxImagePixels }).metadata()
      const mediaType = metadata.format === 'jpeg' ? 'image/jpeg' : metadata.format === 'png' ? 'image/png' : metadata.format === 'webp' ? 'image/webp' : undefined
      if (mediaType === undefined) throw new PinduoduoCollectorError('browser-operation')
      const extension = mediaType === 'image/jpeg' ? 'jpg' : mediaType.split('/')[1]
      const relativePath = `${base.relativePath}.${extension}`
      const file = await io.saveFile(downloaded.body, `${part}-${index}.${extension}`)
      assets.push(imageAsset(base, relativePath, file, mediaType, metadata))
    } catch (error) {
      if (signal.aborted) signal.throwIfAborted()
      assets.push({ ...base, kind: 'unsupported', unavailableReason: previewImageFailure(error) })
    }
  }
  if (selected.length < candidates.length) assets.push({
    id: randomUUID() as ComplianceAssetId, relativePath: '未取得素材', part: 'unclassified', kind: 'unsupported',
    unavailableReason: '素材数量或下载总量超过本次限制，超出部分未检测',
  })
  const partCoverage = (part: 'main' | 'sku' | 'detail', verified: boolean, reason: string): ComplianceCoverage => {
    const expected = candidates.filter(item => item.part === part).length
    const found = assets.filter(asset => asset.part === part)
    const good = found.filter(asset => asset.kind === 'image').length
    return verified && expected > 0 && good === expected && found.length === expected
      ? { part, status: 'complete' }
      : { part, status: good > 0 ? 'partial' : 'missing', reason }
  }
  const coverage: ComplianceCoverage[] = [
    titleText === '' ? { part: 'title', status: 'missing', reason: '买家预览未能确认同一商品标题，未检测' } : { part: 'title', status: 'complete' },
    partCoverage('main', mainKnown, '轮播主图未能完整取得或读取'),
    partCoverage('sku', skuKnown, '部分SKU图片或规格信息未能完整取得'),
    partCoverage('detail', reachedEnd && detailMatches, reachedEnd ? '详情图片与买家预览不一致或部分图片未能读取' : '详情未滚动至底部，部分内容未检测'),
  ]
  return { name, sourceUrl, assets, coverage, requiresLogin: false }

}

function previewImageFailure(error: unknown): string {
  const coded = error instanceof PinduoduoCollectorError || error instanceof TaobaoCollectorError ? error.code : undefined
  if (coded === 'download-limit') return '图片超过本次下载限制，未检测'
  if (coded === 'blocked-network') return '预览图片来自未允许的地址，未检测'
  return '图片未能读取，未检测'
}

function admit(kept: Map<string, PddPreviewImage>, images: readonly PddPreviewImage[], viewportBottom: number): void {
  for (const image of images) {
    if (!image.url.startsWith('https://') || image.top >= viewportBottom) continue
    const previous = kept.get(image.url)
    if (previous === undefined || image.top < previous.top) kept.set(image.url, image)
  }
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, ms)
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- Cancellation preserves the exact caller-provided reason.
    const abort = (): void => { clearTimeout(timer); reject(signal.reason) }
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}
