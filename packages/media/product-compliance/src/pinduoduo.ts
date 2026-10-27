/** Read the Pinduoduo goods_detail phone preview through the shared inspection browser. */
import type { Frame, Page } from 'playwright-core'
import { z } from 'zod'
import type { ComplianceReportId } from './types.ts'
import type { TaobaoCollectionIO, TaobaoCollector } from './taobao.ts'
import { PDD_FRAME_READ, PDD_PARENT_READ, PDD_REFRESH, PDD_SCROLL } from './pinduoduo-page.ts'
import {
  capturePddPreview, PDD_PREVIEW_SCROLL_DELAY_MS, type PddPreviewCapture, type PddPreviewDriver, type PddPreviewRead,
} from './pinduoduo-preview.ts'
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
  login: z.boolean(),
  stopTop: z.number().finite().nullable(),
  viewBottom: z.number().finite(),
  images: z.array(z.object({ url: z.string(), top: z.number().finite() })).max(500),
  name: z.string().max(200),
  href: z.string(),
})
const PREVIEW_FRAME = 'iframe[src*="decoration_preview"], iframe[src*="yangkeduo"]'

/**
 * Drive one goods_detail page. Scrolling and refresh stay inside the preview; the merchant form is not read.
 */
export class PddPreviewPage implements PddPreviewDriver {
  /**
   * @param page - owned goods_detail page.
   * @param timeoutMs - navigation budget for the goods_detail page.
   * @param fetchAdmitted - downloads one image through an admitted browser page. It does not open an unguarded tab.
   */
  constructor(
    private readonly page: Page,
    private readonly timeoutMs: number,
    private readonly fetchAdmitted: (url: URL, referer: string, signal: AbortSignal) => Promise<{ body: Uint8Array; mediaType: string }>,
  ) {}

  /** @inheritdoc */
  async open(url: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    this.page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => undefined) })
    await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.timeoutMs })
    assertGoodsDetailLanding(this.page.url())
    await this.page.waitForSelector(PREVIEW_FRAME, { timeout: Math.min(this.timeoutMs, 10_000) }).catch((error: unknown) => {
      // A login wall has no preview iframe. The next read reports that instead of treating it as success.
      void error
    })
  }

  /** @inheritdoc */
  async read(signal: AbortSignal): Promise<PddPreviewRead> {
    signal.throwIfAborted()
    const parent = parentSchema.parse(await this.page.evaluate(PDD_PARENT_READ))
    if (parent.merchantLogin) {
      return {
        merchantLogin: true, previewMissing: true, previewLogin: false, stopTop: null, viewportBottom: 0, images: [], previewName: '',
      }
    }
    const frame = this.previewFrame(parent.previewSrc)
    if (frame === undefined) {
      return {
        merchantLogin: false, previewMissing: parent.previewSrc === '', previewLogin: parent.previewSrc !== '',
        stopTop: null, viewportBottom: 0, images: [], previewName: '',
      }
    }
    let parsed: z.infer<typeof frameSchema>
    try { parsed = frameSchema.parse(await frame.evaluate(PDD_FRAME_READ)) }
    catch (error) {
      // A cross-origin or closed preview frame cannot be read. Treat it as a login wall so 刷新 can run.
      void error
      return {
        merchantLogin: false, previewMissing: false, previewLogin: true, stopTop: null, viewportBottom: 0, images: [], previewName: '',
      }
    }
    if (parsed.login || pddFrameLooksLikeLogin(parsed.href)) {
      return {
        merchantLogin: false, previewMissing: false, previewLogin: true, stopTop: null,
        viewportBottom: parsed.viewBottom, images: [], previewName: '',
      }
    }
    return {
      merchantLogin: false, previewMissing: false, previewLogin: false, stopTop: parsed.stopTop,
      viewportBottom: parsed.viewBottom, images: parsed.images, previewName: parsed.name,
    }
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
    const frame = this.previewFrame('')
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
    const frame = this.previewFrame('')
    if (frame === undefined) return false
    return await frame.evaluate(PDD_SCROLL) === true
  }

  /** @inheritdoc */
  async fetchImage(url: string, signal: AbortSignal): Promise<{ body: Uint8Array; mediaType: string }> {
    return await loadPddPreviewImage(this.fetchAdmitted, this.page.url(), url, signal)
  }

  private previewFrame(previewSrc: string): Frame | undefined {
    const frames = this.page.frames().filter(frame => frame.parentFrame() !== null)
    const matches = (value: string): boolean => /decoration_preview/iu.test(value) || /yangkeduo/iu.test(value)
    return frames.find(frame => matches(frame.url())) ?? frames.find(frame => matches(previewSrc) && frame.url() !== 'about:blank')
  }
}

/** Budgets shared with the inspection service. */
export interface PinduoduoCollectorOptions {
  readonly timeoutMs: number
  readonly maxFileBytes: number
  readonly maxTotalBytes: number
  readonly maxImagePixels: number
  readonly maxAssets: number
  /** Pause between preview scroll steps. Tests set zero. */
  readonly scrollDelayMs?: number
}

/**
 * Collect one Pinduoduo goods_detail preview into the existing evidence pipeline.
 * The collector reads images only. It does not submit, edit, or publish the product.
 */
export class PinduoduoCollector {
  /**
   * @param browser - shared inspection browser. Taobao collection keeps its own page admission.
   * @param options - time and byte budgets.
   */
  constructor(
    private readonly browser: Pick<TaobaoCollector, 'withPage' | 'fetchAdmittedImage'>,
    private readonly options: PinduoduoCollectorOptions,
  ) {}

  /**
   * Open goods_detail, recover a logged-out preview with 刷新, and stop at 产品参数.
   * @param reportId - report holding the shared browser.
   * @param url - merchant-backend link. It is rewritten to goods_detail before navigation.
   * @param io - immutable image storage.
   * @param signal - caller cancellation.
   * @returns preview images above the stop. `requiresLogin` is false; a login wall that refresh does not clear fails the product.
   */
  async collect(reportId: ComplianceReportId, url: string, io: TaobaoCollectionIO, signal: AbortSignal): Promise<PddPreviewCapture> {
    const source = normalizePinduoduoUrl(url)
    try {
      return await this.browser.withPage(reportId, signal, pinduoduoNetworkUrl, async (page) => {
        const driver = new PddPreviewPage(page, this.options.timeoutMs, (image, referer, caller) =>
          this.browser.fetchAdmittedImage(image, referer, caller, pinduoduoNetworkUrl))
        return await capturePddPreview(driver, source, {
          maxFileBytes: this.options.maxFileBytes, maxTotalBytes: this.options.maxTotalBytes,
          maxImagePixels: this.options.maxImagePixels, maxAssets: this.options.maxAssets,
          scrollDelayMs: this.options.scrollDelayMs ?? PDD_PREVIEW_SCROLL_DELAY_MS,
        }, io, signal)
      })
    } catch (error) {
      throw mapPddError(error, signal)
    }
  }
}

/**
 * Download one preview image after the Pinduoduo host check.
 * The fetch callback owns the admitted browser page. This function does not open a tab.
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
