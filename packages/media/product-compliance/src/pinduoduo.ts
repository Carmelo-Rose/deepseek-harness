/** Read the Pinduoduo goods_detail buyer preview through the shared inspection browser. */
import type { Frame, Page } from 'playwright-core'
import { z } from 'zod'
import type { ComplianceReportId } from './types.ts'
import type { CachedImage, TaobaoCollectionIO, TaobaoCollector } from './taobao.ts'
import { PDD_BUYER_IMAGES, PDD_FRAME_READ, PDD_PARENT_READ, PDD_REFRESH, PDD_SCROLL, PDD_TITLE_READ, PDD_WARM } from './pinduoduo-page.ts'
import { capturePddPreview, PDD_PREVIEW_SCROLL_DELAY_MS, type PddBuyerImages, type PddPreviewCapture, type PddPreviewDriver, type PddPreviewRead } from './pinduoduo-preview.ts'
import { normalizePinduoduoUrl, pddFrameLooksLikeLogin, PinduoduoCollectorError, pinduoduoNetworkUrl } from './pinduoduo-policy.ts'
import { TaobaoCollectorError } from './taobao-policy.ts'

export { PinduoduoCollectorError, normalizePinduoduoUrl, isPinduoduoMerchantUrl, normalizeInspectionUrl } from './pinduoduo-policy.ts'
export type { PddPreviewCapture } from './pinduoduo-preview.ts'

/**
 * Reject a navigation that left goods_detail or left the merchant host.
 * An edit-product path is a failure, not an inspection source.
 * @param input - landed page URL.
 */
export function assertGoodsDetailLanding(input: string): void {
  const landed = new URL(input)
  if (landed.protocol !== 'https:' || landed.hostname !== 'mms.pinduoduo.com') throw new PinduoduoCollectorError('blocked-network')
  if (/edit/iu.test(landed.pathname)) throw new PinduoduoCollectorError('browser-operation')
}

const parentSchema = z.object({ merchantLogin: z.boolean(), previewSrc: z.string() })
const frameSchema = z.object({
  login: z.boolean(), href: z.string(), viewTop: z.number(), viewBottom: z.number(),
  viewWidth: z.number().positive(),
  images: z.array(z.object({ url: z.string(), top: z.number(), bottom: z.number(), left: z.number(),
    width: z.number().positive() })).max(500), name: z.string().max(200),
})
const PREVIEW_FRAME = 'iframe[src*="decoration_preview"]'

/**
 * Drive one goods_detail page. Image loading and refresh stay inside the buyer preview; the merchant form is not read.
 * Preview images are kept from the page's own responses; a missing image reuses this tab.
 */
export class PddPreviewPage implements PddPreviewDriver {
  private referer = ''

  /**
   * @param page - owned goods_detail page.
   * @param timeoutMs - navigation budget for the goods_detail page and image fallback.
   * @param readImages - image responses the page task already downloaded, keyed by response URL.
   */
  constructor(
    private readonly page: Page,
    private readonly timeoutMs: number,
    private readonly readImages: () => ReadonlyMap<string, CachedImage>,
  ) {}

  /** @inheritdoc */
  async open(url: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    this.page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => undefined) })
    await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.timeoutMs })
    assertGoodsDetailLanding(this.page.url())
    this.referer = this.page.url()
    await this.page.waitForSelector(PREVIEW_FRAME, { timeout: Math.min(this.timeoutMs, 10_000) }).catch((error: unknown) => {
      // A login wall has no preview iframe. The next read reports that instead of treating it as success.
      void error
    })
  }

  /** @inheritdoc */
  async read(signal: AbortSignal): Promise<PddPreviewRead> {
    signal.throwIfAborted()
    const empty = { merchantLogin: false, previewMissing: false, previewLogin: false,
      viewportTop: 0, viewportBottom: 0, images: [], previewName: '' } as const
    const parent = parentSchema.parse(await this.page.evaluate(PDD_PARENT_READ))
    if (parent.merchantLogin) return { ...empty, merchantLogin: true, previewMissing: true }
    const frame = this.previewFrame()
    if (frame === undefined) return { ...empty, previewMissing: parent.previewSrc === '', previewLogin: parent.previewSrc !== '' }
    let parsed: z.infer<typeof frameSchema>
    try { parsed = frameSchema.parse(await frame.evaluate(PDD_FRAME_READ)) }
    catch (error) {
      // A detached preview cannot be inspected; let the caller attempt the preview refresh.
      void error
      return { ...empty, previewLogin: true }
    }
    if (parsed.login || pddFrameLooksLikeLogin(parsed.href)) return { ...empty, previewLogin: true }
    return { ...empty, viewportTop: parsed.viewTop, viewportBottom: parsed.viewBottom,
      images: parsed.images, previewName: parsed.name }
  }

  /** @inheritdoc */
  async readTitle(signal: AbortSignal): Promise<{ readonly goodsId: string; readonly name: string } | undefined> {
    signal.throwIfAborted()
    try {
      const handle = await this.page.waitForSelector('iframe[src*="goods.html"]', { timeout: Math.min(this.timeoutMs, 10_000) })
      const frame = await handle.contentFrame()
      if (frame === null) return undefined
      await frame.waitForLoadState('domcontentloaded', { timeout: Math.min(this.timeoutMs, 10_000) })
      if (!/^https:\/\/mobile\.yangkeduo\.com\/goods\.html(?:[?#]|$)/iu.test(frame.url())) return undefined
      await frame.waitForFunction(`Boolean((${PDD_TITLE_READ}).name && (${PDD_TITLE_READ}).goodsId)`, undefined,
        { timeout: Math.min(this.timeoutMs, 10_000) })
      signal.throwIfAborted()
      const title = z.object({ goodsId: z.string(), name: z.string().max(200) }).parse(await frame.evaluate(PDD_TITLE_READ))
      return title.goodsId === '' || title.name.trim() === '' ? undefined : title
    } catch (error) {
      signal.throwIfAborted()
      // A detached or incomplete buyer preview cannot supply a verified title.
      void error
      return undefined
    }
  }

  /** @inheritdoc */
  async readBuyerImages(signal: AbortSignal): Promise<PddBuyerImages | undefined> {
    signal.throwIfAborted()
    try {
      const handle = await this.page.waitForSelector('iframe[src*="goods.html"]', { timeout: Math.min(this.timeoutMs, 10_000) })
      const frame = await handle.contentFrame()
      if (frame === null || !/^https:\/\/mobile\.yangkeduo\.com\/goods\.html(?:[?#]|$)/iu.test(frame.url())) return undefined
      const gallery = z.object({ total: z.number().int().nonnegative(), urls: z.array(z.string()).max(500) }).nullable()
      const sku = z.object({ total: z.number().int().nonnegative(), items: z.array(z.object({
        goodsId: z.string(), url: z.string(), label: z.string(),
      })).max(500) }).nullable()
      return z.object({ goodsId: z.string(), main: gallery, detail: gallery, sku }).parse(await frame.evaluate(PDD_BUYER_IMAGES))
    } catch (error) {
      signal.throwIfAborted()
      // A detached or malformed buyer preview cannot establish image coverage.
      void error
      return undefined
    }
  }

  /** @inheritdoc */
  async warmImages(urls: readonly string[], signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const frame = this.page.frames().find(item => /^https:\/\/mobile\.yangkeduo\.com\/goods\.html(?:[?#]|$)/iu.test(item.url()))
    if (frame === undefined) return
    try { await frame.evaluate(PDD_WARM, urls) }
    catch (error) { signal.throwIfAborted(); void error }
  }

  /** @inheritdoc */
  async refresh(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    const clicked: unknown = await this.page.evaluate(PDD_REFRESH)
    if (clicked !== '刷新') throw new PinduoduoCollectorError('browser-operation')
    await this.page.waitForSelector(PREVIEW_FRAME, { timeout: Math.min(this.timeoutMs, 10_000) }).catch((error: unknown) => {
      // The preview iframe may still be absent after 刷新. The next read reports that.
      void error
    })
    const frame = this.previewFrame()
    if (frame !== undefined) {
      await frame.waitForLoadState('domcontentloaded', { timeout: Math.min(this.timeoutMs, 10_000) }).catch((error: unknown) => {
        // A detached iframe cannot report load. The next read classifies the preview.
        void error
      })
    }
  }

  /** @inheritdoc */
  async scroll(signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted()
    const frame = this.previewFrame()
    if (frame === undefined) return false
    return await frame.evaluate(PDD_SCROLL) === true
  }

  /** @inheritdoc */
  async fetchImage(url: string, signal: AbortSignal): Promise<CachedImage> {
    signal.throwIfAborted()
    const admitted = pinduoduoNetworkUrl(url)
    const cached = cachedPreviewImage(this.readImages(), admitted.toString())
    if (cached !== undefined) return cached
    const referer = this.referer === '' ? this.page.url() : this.referer
    return await loadPddPreviewImage(this.navigateImage, referer, admitted.toString(), signal)
  }

  private readonly navigateImage = async (image: URL, referer: string, signal: AbortSignal): Promise<CachedImage> => {
    signal.throwIfAborted()
    const response = await this.page.goto(image.toString(), { referer, waitUntil: 'load', timeout: this.timeoutMs })
    if (response === null || !response.ok()) throw new PinduoduoCollectorError('browser-operation')
    const mediaType = response.headers()['content-type']?.replace(/;.*$/u, '')
    if (mediaType === undefined || !mediaType.startsWith('image/')) throw new PinduoduoCollectorError('browser-operation')
    return { body: await response.body(), mediaType }
  }

  private previewFrame(): Frame | undefined {
    return this.page.frames().find(frame => frame.parentFrame() !== null && /decoration_preview/iu.test(frame.url()))
  }
}

/** Budgets shared with the inspection service. */
export interface PinduoduoCollectorOptions {
  readonly timeoutMs: number
  readonly previewTimeoutMs: number
  readonly maxFileBytes: number
  readonly maxTotalBytes: number
  readonly maxImagePixels: number
  readonly maxAssets: number
  /** Pause between preview scroll steps. */
  readonly scrollDelayMs?: number
}

/**
 * Collect one Pinduoduo goods_detail buyer preview into the existing evidence pipeline.
 * The collector reads the decoration preview and the matching buyer preview images. It does not submit, edit, or publish the product.
 */
export class PinduoduoCollector {
  /**
   * @param browser - shared inspection browser. Taobao collection keeps its own page admission.
   * @param options - time and byte budgets.
   */
  constructor(
    private readonly browser: Pick<TaobaoCollector, 'withPage' | 'pageImages'>,
    private readonly options: PinduoduoCollectorOptions,
  ) {}

  /**
   * Open goods_detail and recover a logged-out preview with 刷新.
   * @param reportId - report holding the shared browser.
   * @param url - merchant-backend link. It is rewritten to goods_detail before navigation.
   * @param io - immutable image storage.
   * @param signal - caller cancellation.
   * @returns product images with coverage. `requiresLogin` is false;
   * a login wall that refresh does not clear fails the product.
   */
  async collect(reportId: ComplianceReportId, url: string, io: TaobaoCollectionIO, signal: AbortSignal): Promise<PddPreviewCapture> {
    const source = normalizePinduoduoUrl(url)
    try {
      return await this.browser.withPage(reportId, signal, pinduoduoNetworkUrl, async (page, operationSignal) => {
        const driver = new PddPreviewPage(page, this.options.timeoutMs, () => this.browser.pageImages())
        return await capturePddPreview(driver, source, {
          maxFileBytes: this.options.maxFileBytes, maxTotalBytes: this.options.maxTotalBytes,
          maxImagePixels: this.options.maxImagePixels, maxAssets: this.options.maxAssets,
          scrollDelayMs: this.options.scrollDelayMs ?? PDD_PREVIEW_SCROLL_DELAY_MS,
        }, io, operationSignal)
      }, this.options.previewTimeoutMs)
    } catch (error) {
      throw mapPddError(error, signal)
    }
  }
}

const IMAGE_ASSET_ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/iu

/** Read the stable image asset id from one PDD CDN path, ignoring size and quality query variants. */
function imageAssetId(input: string): string | undefined {
  try {
    return IMAGE_ASSET_ID.exec(new URL(input).pathname)?.[1]?.toLowerCase()
  } catch (error) {
    void error
    return undefined
  }
}

/**
 * Return bytes already downloaded for one preview image.
 * The same PDD image asset can appear under different CDN resize queries.
 * @param images - image responses cached for the active page task.
 * @param url - image URL read from the preview.
 * @returns cached bytes, or undefined when the page did not load the asset.
 */
export function cachedPreviewImage(images: ReadonlyMap<string, CachedImage>, url: string): CachedImage | undefined {
  const exact = images.get(url)
  if (exact !== undefined) return exact
  const id = imageAssetId(url)
  if (id === undefined) return undefined
  let best: CachedImage | undefined
  let bestWidth = -1
  for (const [candidate, image] of images) {
    if (imageAssetId(candidate) !== id) continue
    const width = imageWidth(candidate)
    if (width > bestWidth) {
      best = image
      bestWidth = width
    }
  }
  return best
}

/** Read the declared CDN width from one resize query, or 0 when the URL names none. */
function imageWidth(input: string): number {
  const width = /(?:thumbnail\/|(?:^|[/?&])w[/_=])(\d+)/iu.exec(input)?.[1]
  return width === undefined ? 0 : Number(width)
}

/**
 * Fetch one preview image after the Pinduoduo host check.
 * The callback owns the admitted browser page and reuses the preview tab, so this function opens no tab.
 * @param fetchAdmitted - admitted-page download.
 * @param referer - goods_detail URL sent as the referrer.
 * @param url - image URL read from the preview iframe.
 * @param signal - caller cancellation.
 * @returns image bytes and a media type.
 */
export async function loadPddPreviewImage(
  fetchAdmitted: (url: URL, referer: string, signal: AbortSignal) => Promise<{ body: Uint8Array; mediaType: string }>,
  referer: string, url: string, signal: AbortSignal,
): Promise<{ body: Uint8Array; mediaType: string }> {
  signal.throwIfAborted()
  return await fetchAdmitted(pinduoduoNetworkUrl(url), referer, signal)
}

function mapPddError(error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return error
  if (error instanceof PinduoduoCollectorError) return error
  if (error instanceof TaobaoCollectorError) {
    if (error.code === 'blocked-network' || error.code === 'timeout' || error.code === 'download-limit') {
      return new PinduoduoCollectorError(error.code)
    }
    return error
  }
  if (error instanceof Error && error.name === 'TimeoutError') return new PinduoduoCollectorError('timeout')
  if (error instanceof Error && error.name === 'AbortError') return error
  return new PinduoduoCollectorError('browser-operation')
}
