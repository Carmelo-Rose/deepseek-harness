/** Read-only capture of the goods_detail phone preview above the 产品参数 heading. */
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { ComplianceAsset, ComplianceAssetId, ComplianceCoverage } from './types.ts'
import { PinduoduoCollectorError, pinduoduoGoodsId, pinduoduoNetworkUrl } from './pinduoduo-policy.ts'
import { TaobaoCollectorError } from './taobao-policy.ts'

/** Heading that ends preview capture. The heading and everything below it are not inspection inputs. */
export const PDD_PREVIEW_STOP_HEADING = '产品参数'
/** One slow step down the preview, then a pause so lazy images can load. */
export const PDD_PREVIEW_SCROLL_DELAY_MS = 450
/** Upper bound on slow-scroll steps when the heading never appears. */
export const PDD_PREVIEW_SCROLL_LIMIT = 24
/** Clicks of the 刷新 control beside 预览. The control is not 编辑商品. */
export const PDD_PREVIEW_REFRESH_LIMIT = 2

/** One image inside the preview iframe, in document order. */
export interface PddPreviewImage {
  readonly url: string
  /** Document-relative top in CSS pixels. */
  readonly top: number
}
/** One read of the phone preview. The merchant form on the parent page is not part of this value. */
export interface PddPreviewRead {
  /** The top-level page is the merchant login wall and has no preview toolbar. */
  readonly merchantLogin: boolean
  /** goods_detail has no decoration_preview / yangkeduo iframe. */
  readonly previewMissing: boolean
  /** The preview iframe is showing a login wall. */
  readonly previewLogin: boolean
  /** Document-relative top of a visible 产品参数 heading, or null when that heading is not in the viewport. */
  readonly stopTop: number | null
  /** Document-relative bottom of the preview viewport. */
  readonly viewportBottom: number
  readonly images: readonly PddPreviewImage[]
  /** Buyer-facing name read inside the preview iframe. Empty when the iframe has none. */
  readonly previewName: string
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
/** Preview images above the stop, ready for the existing vision recognition path. */
export interface PddPreviewCapture {
  readonly name: string
  readonly sourceUrl: string
  readonly assets: readonly ComplianceAsset[]
  readonly coverage: readonly ComplianceCoverage[]
  readonly requiresLogin: false
  /** True when a visible 产品参数 heading ended the scroll. */
  readonly stoppedAtHeading: boolean
}

/**
 * Scroll the preview until 产品参数 is visible, then keep only images above that heading.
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
  const kept = new Map<string, { url: string; top: number }>()
  let refreshes = 0
  let steps = 0
  let stopped = false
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
    if (read.stopTop !== null) {
      admit(kept, read.images, read.stopTop, read.viewportBottom)
      for (const [url, image] of kept) if (image.top >= read.stopTop) kept.delete(url)
      stopped = true
      break
    }
    admit(kept, read.images, null, read.viewportBottom)
    if (steps >= PDD_PREVIEW_SCROLL_LIMIT) break
    const moved = await driver.scroll(signal)
    steps += 1
    if (!moved) break
    await wait(limits.scrollDelayMs, signal)
  }
  const id = pinduoduoGoodsId(new URL(sourceUrl))
  const name = previewName !== '' && previewName !== PDD_PREVIEW_STOP_HEADING && !previewName.includes('登录')
    ? previewName.slice(0, 80) : `拼多多商品 ${id}`
  const ordered = [...kept.values()].sort((left, right) => left.top - right.top || left.url.localeCompare(right.url))
  const truncated = ordered.length > limits.maxAssets
  const selected = ordered.slice(0, limits.maxAssets)
  const assets: ComplianceAsset[] = []
  let totalBytes = 0
  for (const [index, image] of selected.entries()) {
    signal.throwIfAborted()
    const part = index === 0 ? 'main' : 'detail'
    const base = { id: randomUUID() as ComplianceAssetId, relativePath: `${part}/${index + 1}`, part, sourceUrl: image.url } as const
    try {
      const allowed = pinduoduoNetworkUrl(image.url)
      const downloaded = await driver.fetchImage(allowed.toString(), signal)
      if (downloaded.body.byteLength > limits.maxFileBytes || totalBytes + downloaded.body.byteLength > limits.maxTotalBytes) {
        throw new PinduoduoCollectorError('download-limit')
      }
      totalBytes += downloaded.body.byteLength
      const metadata = await sharp(downloaded.body, { limitInputPixels: limits.maxImagePixels }).metadata()
      const mediaType = metadata.format === 'jpeg' ? 'image/jpeg' : metadata.format === 'png' ? 'image/png'
        : metadata.format === 'webp' ? 'image/webp' : undefined
      if (mediaType === undefined) throw new PinduoduoCollectorError('browser-operation')
      const extension = mediaType === 'image/jpeg' ? 'jpg' : mediaType.split('/')[1]
      const relativePath = `${base.relativePath}.${extension}`
      const file = await io.saveFile(downloaded.body, `${part}-${index + 1}.${extension}`)
      const rotated = metadata.orientation !== undefined && [5, 6, 7, 8].includes(metadata.orientation)
      assets.push({
        ...base, relativePath, kind: 'image', file, mediaType,
        width: rotated ? metadata.height : metadata.width, height: rotated ? metadata.width : metadata.height,
      })
    } catch (error) {
      if (signal.aborted) signal.throwIfAborted()
      const reason = previewImageFailure(error)
      assets.push({ ...base, kind: 'unsupported', unavailableReason: reason })
    }
  }
  if (truncated) {
    assets.push({
      id: randomUUID() as ComplianceAssetId, relativePath: '未取得素材', part: 'unclassified', kind: 'unsupported',
      unavailableReason: '素材数量或下载总量超过本次限制，超出部分未检测',
    })
  }
  const readable = (part: 'main' | 'detail'): ComplianceAsset[] => assets.filter(asset => asset.part === part)
  const imageOk = (part: 'main' | 'detail'): boolean => readable(part).some(asset => asset.kind === 'image')
  const imageFull = (part: 'main' | 'detail'): boolean => readable(part).length > 0 && readable(part).every(asset => asset.kind === 'image')
  const stopReason = '预览未出现「产品参数」标题，已看到的图片仍会检测，不能算覆盖完整'
  const coverage: ComplianceCoverage[] = [
    { part: 'title', status: imageOk('main') || imageOk('detail') ? 'partial' : 'missing', reason: '标题在预览图片里，由图片识别读取；未读取左侧商品表单' },
    imageFull('main') && stopped && !truncated
      ? { part: 'main', status: 'complete' }
      : { part: 'main', status: imageOk('main') ? 'partial' : 'missing', reason: stopped ? '部分主图未能读取，未检测' : stopReason },
    { part: 'sku', status: 'missing', reason: '拼多多预览在「产品参数」标题之前没有单独的 SKU，未检测' },
    imageFull('detail') && stopped && !truncated
      ? { part: 'detail', status: 'complete' }
      : { part: 'detail', status: imageOk('detail') ? 'partial' : 'missing', reason: stopped ? (readable('detail').length === 0 ? '预览在「产品参数」之前没有单独的详情图' : '部分详情图未能读取，未检测') : stopReason },
  ]
  return { name, sourceUrl, assets, coverage, requiresLogin: false, stoppedAtHeading: stopped }
}

function previewImageFailure(error: unknown): string {
  const coded = error instanceof PinduoduoCollectorError || error instanceof TaobaoCollectorError ? error.code : undefined
  if (coded === 'download-limit') return '图片超过本次下载限制，未检测'
  if (coded === 'blocked-network') return '预览图片来自未允许的地址，未检测'
  return '图片未能读取，未检测'
}

function admit(
  kept: Map<string, { url: string; top: number }>, images: readonly PddPreviewImage[], ceiling: number | null, viewportBottom: number,
): void {
  for (const image of images) {
    if (!image.url.startsWith('https://')) continue
    if (ceiling !== null && image.top >= ceiling) continue
    if (ceiling === null && image.top >= viewportBottom) continue
    const previous = kept.get(image.url)
    if (previous === undefined) kept.set(image.url, { url: image.url, top: image.top })
    else previous.top = image.top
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
