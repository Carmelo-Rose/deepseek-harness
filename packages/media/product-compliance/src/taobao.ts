/** Product capture through a shared logged-in Chrome (or a private persistent profile) with explicit human login. */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Browser, BrowserContext, Frame, Page, Request, Route } from 'playwright-core'
import sharp from 'sharp'
import { z } from 'zod'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { ComplianceAsset, ComplianceAssetId, ComplianceBrowserAction, ComplianceBrowserFrame, ComplianceControlId, ComplianceCoverage, ComplianceReportId } from './types.ts'
import { ensureCdpBrowser, type BrowserStartResult } from './browser-start.ts'
import { imageAsset, imageMediaType } from './image-asset.ts'
import { decodeTaobaoText, parseTaobaoData, parseTaobaoPayload, taobaoChallengeHtml, type TaobaoDom } from './taobao-parse.ts'
import { normalizeTaobaoUrl, taobaoItemId, taobaoNetworkUrl, TaobaoCollectorError, type TaobaoTransport, type TaobaoTransportResponse } from './taobao-policy.ts'
import { TaobaoTunnel } from './taobao-tunnel.ts'
import { installTaobaoNative } from './taobao-native.ts'

export { TaobaoCollectorError, normalizeTaobaoUrl } from './taobao-policy.ts'

/** Browser paths, network budgets and human-control lease resolved by deployment. */
export interface TaobaoCollectorOptions {
  /** DevTools endpoint of the Chrome shared by every tenant; when set, no private profile is launched. */
  readonly cdpUrl?: string
  /** Loopback CONNECT tunnel required by shared Chrome; private browsers otherwise own an ephemeral tunnel. */
  readonly tunnelUrl?: string
  /** Applies to an owned private tunnel; an external shared listener owns its DNS policy. */
  readonly allowFakeIp?: boolean
  readonly profileDir?: string
  /** Interactive Windows scheduled task that starts the shared Chrome when its DevTools endpoint is down. */
  readonly startTask?: string
  /** Total wait for the shared Chrome DevTools endpoint after starting its task, in milliseconds. */
  readonly startTimeoutMs?: number
  readonly channel: string
  readonly executablePath?: string
  readonly timeoutMs: number
  readonly settleMs: number
  /** DNS server IPs for tunnel connections; configured servers resolve IPv4 A records, while omitted or empty uses OS DNS. */
  readonly dnsServers?: readonly string[] | undefined
  readonly maxFileBytes: number
  readonly maxTotalBytes: number
  readonly maxImagePixels: number
  readonly maxAssets: number
  readonly controlLeaseMs: number
  /** Diagnostic sink for collection failures; receives only error names and messages. */
  readonly onError?: (error: unknown) => void
}
/** Signed-in state of the browser's Taobao account. */
export interface TaobaoAccount { readonly loggedIn: boolean; readonly nick?: string }
/** A snapshot of one product; a challenge retains partial coverage and requires explicit continuation. */
export interface TaobaoCollection {
  readonly name: string
  readonly sourceUrl: string
  readonly assets: readonly ComplianceAsset[]
  readonly coverage: readonly ComplianceCoverage[]
  readonly requiresLogin: boolean
}
/** Immutable file storage supplied by the inspection service. */
export interface TaobaoCollectionIO {
  /**
   * Preserve exact source bytes before publishing their attachment reference.
   * @param data - bounded source image bytes.
   * @param name - display filename, never a Host path.
   * @returns durable file reference.
   */
  saveFile(data: Uint8Array, name: string): Promise<FileAttachmentRef>
}

const VIEWPORT = { width: 1280, height: 800 }
const LOGIN_URL = 'https://login.taobao.com/member/login.jhtml'
/** Browser owner used while an operator signs in before any report exists. */
export const TAOBAO_LOGIN_OWNER = 'taobao-login' as ComplianceReportId
const SESSION_COOKIES = ['unb', 'cookie17', '_l_g_']
const PROFILE_MARKER = '.dsh-product-compliance-profile'
const PROFILE_MARKER_CONTENT = 'dsh-product-compliance-v1\n'
const challengeHostname = /(?:^|\.)(?:login|passport|auth)\./i
const challengePath = /(?:^|\/)(?:punish|captcha|login)(?:[/.?]|$)/i

function isChallengeUrl(input: string): boolean {
  try {
    const url = new URL(input)
    if (challengeHostname.test(url.hostname) || challengePath.test(url.pathname)) return true
  } catch (error) {
    // Relative frame sources are checked by path below.
    void error
  }
  return challengePath.test(input)
}
const imageCandidate = z.object({ url: z.string(), label: z.string() })
const domSchema = z.object({
  title: z.string(), itemId: z.string(), main: z.array(imageCandidate), sku: z.array(imageCandidate), detail: z.array(imageCandidate),
  detailText: z.string(), payloads: z.array(z.string()), challenge: z.boolean(), truncated: z.boolean(),
})

const DOM_READ = `(() => {
  const limit = __LIMIT__;
  const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const image = el => ({url: el.getAttribute('data-ks-lazyload') || el.getAttribute('data-src') || el.currentSrc || el.src || '', label: el.alt || el.title || ''});
  const collect = selector => Array.from(document.querySelectorAll(selector)).filter(el => !el.closest('[class*="recommend"],[class*="Recommend"]')).filter(el => !el.closest('a[href*="item.htm"]') || el.closest('[class*="sku"],[class*="Sku"]')).slice(0, limit + 1).map(image);
  const main = collect('#J_UlThumb img,[class*="mainPic"] img,[class*="MainPic"] img,[class*="PicGallery"] img,[class*="picGallery"] img,[class*="mainImage"] img,[class*="MainImage"] img');
  const sku = collect('[class*="sku"] img,[class*="Sku"] img');
  const skuValues = '[class*="skuValue"] [title],[class*="SkuValue"] [title],[class*="valueItem"] [title],[class*="ValueItem"] [title],[class*="sku"] [data-value],#J_isku li';
  const skuChrome = '[class*="ItemLabel"],[class*="itemLabel"],[class*="ItemTitle"],[class*="MainTitle"],[class*="mainTitle"],[class*="ww-"]';
  for (const el of Array.from(document.querySelectorAll(skuValues)).filter(el => el.closest('[class*="sku"],[class*="Sku"],#J_isku') && !el.closest(skuChrome)).slice(0, limit + 1)) {
    const value = el.getAttribute('title') || el.textContent.trim();
    const name = el.closest('[class*="skuItem"],[class*="SkuItem"]')?.querySelector('[class*="ItemLabel"],[class*="itemLabel"]')?.textContent?.trim();
    if (value) sku.push({url:'',label: name ? name + ': ' + value : value});
  }
  const detailSelector = '#description,#J_DivItemDesc,[class*="descV8"],[class*="desc-v8"],[class*="ItemDetail--desc"],[class*="DetailDesc"],[class*="detailDesc"]';
  const detail = Array.from(document.querySelectorAll(detailSelector)).flatMap(el => Array.from(el.querySelectorAll('img')).slice(0, limit + 1).map(image)).slice(0, limit + 1);
  const detailText = Array.from(document.querySelectorAll(detailSelector)).map(el => el.innerText || '').join(String.fromCharCode(10)).slice(0, __TEXT_LIMIT__);
  const title = document.querySelector('[itemprop="name"]')?.textContent?.trim() || document.querySelector('[class*="mainTitle--"],[class*="MainTitle--"],[class*="ItemTitle--"]')?.textContent?.trim() || document.querySelector('h1')?.textContent?.trim() || document.querySelector('meta[property="og:title"]')?.content?.trim() || (/(?:-淘宝网|-tmall\.com天猫)$/.test(document.title) ? document.title.replace(/-(?:淘宝网|tmall\.com天猫)$/, '').trim() : '');
  const canonical = document.querySelector('link[rel="canonical"]')?.href || location.href;
  const itemId = new URL(canonical, location.href).searchParams.get('id') || '';
  const payloads = [];
  for (const el of Array.from(document.querySelectorAll('script[type="application/json"]')).slice(0, limit)) { if (el.textContent.length <= __TEXT_LIMIT__) payloads.push(el.textContent); }
  for (const key of ['__INIT_DATA__','__INITIAL_STATE__','__NEXT_DATA__','__APOLLO_STATE__','__ICE_APP_CONTEXT__']) { try { const value = JSON.stringify(Reflect.get(window,key)); if (value && value.length <= __TEXT_LIMIT__) payloads.push(value); } catch(error) { void error; } }
  const loginUrl = /(?:^|\\.)(?:login|passport|auth)\\./i.test(location.hostname) || /\\/(?:punish|captcha|login)(?:[/.?]|$)/i.test(location.pathname);
  const promptOnly = !title && /扫码登录|短信登录|安全验证|访问验证|拖动滑块|滑动验证|登录后查看|访问异常|访问被拒绝/.test(document.title + ' ' + (document.body?.innerText || '').slice(0,2048));
  const challenge = loginUrl || promptOnly || Array.from(document.querySelectorAll('#nocaptcha,#login-form,#J_LoginBox,[id^="nc_"][id$="wrapper"],iframe[src*="punish"],iframe[src*="login"],iframe[src*="passport"],[class*="baxia"],[class*="Captcha"],[class*="captcha"],[role="dialog"]')).some(el => visible(el) && (/captcha|punish|login|nocaptcha|nc_|baxia|J_LoginBox|passport/.test(el.id + ' ' + el.className + ' ' + (el.getAttribute('src') || '')) || /扫码登录|短信登录|安全验证|拖动滑块|滑动验证/.test(el.textContent || '')));
  return {title,itemId,main:main.slice(0,limit),sku:sku.slice(0,limit),detail:detail.slice(0,limit),detailText,payloads,challenge,truncated:main.length>limit||sku.length>limit||detail.length>limit};
})()`

/** Image bytes cached from one page response. */
export interface CachedImage { readonly body: Uint8Array; readonly mediaType: string }

/** One report (or the login window) at a time may navigate or acquire human control in this process. */
export class TaobaoCollector {
  private context: Promise<BrowserContext> | undefined
  private browser: Browser | undefined
  private tunnel: TaobaoTunnel | undefined
  private tunnelReady: Promise<string> | undefined
  private activePage: Page | undefined
  private readonly ownPages = new Set<Page>()
  private readonly pageClosures = new Map<Page, Promise<void>>()
  private owner: ComplianceReportId | undefined
  private lease: { readonly id: ComplianceControlId; expiresAt: number } | undefined
  private collection: Promise<unknown> | undefined
  private acquisitionCleanup: Promise<void> | undefined
  private acquisitionPoisoned = false
  private loginOpening: Promise<{ controlId: ComplianceControlId }> | undefined
  private loginClosing: Promise<void> | undefined
  private collectionAbort: AbortController | undefined
  private controlTail: Promise<void> = Promise.resolve()
  private controlPending = 0
  private readonly lifetime = new AbortController()
  private networkAbort = new AbortController()
  private operationSignal: AbortSignal | undefined
  private generation = 0
  private readonly requests = new Set<Promise<void>>()
  private readonly frameNavigations = new Map<Frame, Promise<void>>()
  private readonly frameChallenges = new Set<Frame>()
  private readonly images = new Map<string, CachedImage>()
  private payloads: unknown[] = []
  private totalBytes = 0
  private budgetExceeded = false
  private capture = false
  private signingOut: Promise<void> | undefined
  private closing: Promise<void> | undefined

  /**
   * @param options - private profile, installed browser and deployment budgets.
   * @param transport - optional synthetic response adapter for isolated platform fixtures; production uses Chrome networking.
   */
  constructor(private readonly options: TaobaoCollectorOptions, private readonly transport?: TaobaoTransport) {}

  /**
   * Snapshot one product using this tenant's account; login challenges pause without discarding acquired content.
   * @param reportId - report holding this browser until release.
   * @param url - approved product link or platform share message.
   * @param io - immutable evidence storage.
   * @param signal - caller cancellation; abort closes the active product tab.
   * @returns acquired materials and explicit four-section coverage.
   */
  collect(reportId: ComplianceReportId, url: string, io: TaobaoCollectionIO, signal: AbortSignal): Promise<TaobaoCollection> {
    this.assertOpen()
    const source = normalizeTaobaoUrl(url)
    if (this.collection !== undefined || this.acquisitionCleanup !== undefined || this.acquisitionPoisoned || this.loginClosing !== undefined || this.controlPending > 0 || (this.owner !== undefined && this.owner !== reportId) || this.lease !== undefined && this.lease.expiresAt > Date.now()) throw new TaobaoCollectorError('browser-busy')
    this.owner = reportId
    this.lease = undefined
    this.collectionAbort = new AbortController()
    const combined = AbortSignal.any([
      signal, this.collectionAbort.signal, this.lifetime.signal, AbortSignal.timeout(this.options.timeoutMs),
    ])
    this.operationSignal = combined
    const pending = this.captureProduct(source, io, combined).catch((error: unknown) => {
      if (signal.aborted) signal.throwIfAborted()
      this.options.onError?.(error)
      if (error instanceof TaobaoCollectorError) throw error
      if (error instanceof Error && error.name === 'TimeoutError') throw new TaobaoCollectorError('timeout')
      throw new TaobaoCollectorError('browser-operation')
    }).finally(() => {
      this.capture = false
      this.collection = undefined
      this.collectionAbort = undefined
      this.operationSignal = undefined
    })
    this.collection = pending
    return pending
  }

  /**
   * Run one page task under the same browser lock as product collection.
   * @param reportId - report holding this browser until release.
   * @param signal - caller cancellation. Abort closes the page.
   * @param admit - destination check for this page. Taobao collection does not use this method.
   * @param task - reads the page with the operation cancellation signal. The caller closes nothing; this method closes the page.
   * @param totalTimeoutMs - deadline for the complete page task, in milliseconds.
   * @returns the task result. Taobao collector errors and other thrown values pass through; the caller maps them.
   */
  withPage<T>(
    reportId: ComplianceReportId, signal: AbortSignal, admit: (input: string) => URL,
    task: (page: Page, signal: AbortSignal) => Promise<T>, totalTimeoutMs: number,
  ): Promise<T> {
    this.assertOpen()
    if (this.collection !== undefined || this.acquisitionCleanup !== undefined || this.acquisitionPoisoned || this.loginClosing !== undefined || this.controlPending > 0 || (this.owner !== undefined && this.owner !== reportId) || this.lease !== undefined && this.lease.expiresAt > Date.now()) throw new TaobaoCollectorError('browser-busy')
    this.owner = reportId
    this.lease = undefined
    this.collectionAbort = new AbortController()
    this.images.clear()
    this.payloads = []
    this.capture = true
    const deadline = AbortSignal.timeout(totalTimeoutMs)
    const combined = AbortSignal.any([
      signal, this.collectionAbort.signal, this.lifetime.signal, deadline,
    ])
    this.operationSignal = combined
    const pending = this.runPage(admit, task, combined).catch((error: unknown) => {
      if (signal.aborted) signal.throwIfAborted()
      this.options.onError?.(error)
      if (deadline.aborted && combined.reason === deadline.reason) throw new TaobaoCollectorError('timeout')
      if (error instanceof TaobaoCollectorError) throw error
      throw error
    }).finally(() => {
      this.capture = false
      this.images.clear()
      this.payloads = []
      this.collection = undefined
      this.collectionAbort = undefined
      this.operationSignal = undefined
    })
    this.collection = pending
    return pending
  }

  /**
   * Return image responses cached for the current page task.
   * The caller must hold this collector's page lock; entries are discarded when the task ends.
   * @returns a read-only view of the exact response URLs and their bytes.
   */
  pageImages(): ReadonlyMap<string, CachedImage> {
    return this.images
  }

  /**
   * Acquire a temporary human-control lease for a report paused at login.
   * @param reportId - current browser owner.
   * @returns opaque control authority; another client must wait or release its lease.
   */
  async takeControl(reportId: ComplianceReportId): Promise<{ controlId: ComplianceControlId }> {
    this.assertOwner(reportId)
    if (this.collection !== undefined || this.acquisitionCleanup !== undefined || this.acquisitionPoisoned || this.loginClosing !== undefined || this.controlPending > 0 || this.lease !== undefined && this.lease.expiresAt > Date.now()) throw new TaobaoCollectorError('browser-busy')
    const id = randomUUID() as ComplianceControlId
    this.lease = { id, expiresAt: Date.now() + this.options.controlLeaseMs }
    return this.enqueueControl(async () => {
      try {
        const page = await this.currentPage()
        await page.mouse.up()
        this.assertControl(reportId, id)
        this.generation += 1
        this.totalBytes = 0
        this.budgetExceeded = false
        return { controlId: id }
      } catch (error) {
        if (this.activeControl?.id === id) this.lease = undefined
        if (error instanceof TaobaoCollectorError) throw error
        throw new TaobaoCollectorError('browser-operation')
      }
    })
  }

  /**
   * Read a transient viewport image without persisting the login page.
   * @param reportId - current report.
   * @param controlId - live human-control lease.
   * @returns JPEG bytes and a hostname without query parameters.
   */
  async frame(reportId: ComplianceReportId, controlId: ComplianceControlId): Promise<ComplianceBrowserFrame> {
    return this.enqueueControl(async () => {
      this.assertControl(reportId, controlId)
      try {
        const page = await this.currentPage()
        const url = taobaoNetworkUrl(page.url())
        return { data: await page.screenshot({ type: 'jpeg', quality: 75, timeout: this.options.timeoutMs }), ...VIEWPORT, hostname: url.hostname }
      } catch (error) {
        if (error instanceof TaobaoCollectorError) throw error
        throw new TaobaoCollectorError('browser-operation')
      }
    })
  }

  /**
   * Apply one enumerated action; errors never include text, passwords, or key sequences.
   * @param reportId - current report.
   * @param controlId - live human-control lease.
   * @param action - pointer, wheel, navigation key, or inserted text.
   */
  async input(reportId: ComplianceReportId, controlId: ComplianceControlId, action: ComplianceBrowserAction): Promise<void> {
    return this.enqueueControl(async () => {
      this.assertControl(reportId, controlId)
      try {
        const page = await this.currentPage()
        switch (action.kind) {
          case 'move':
          case 'down':
          case 'up':
            if (!Number.isFinite(action.x) || !Number.isFinite(action.y) || action.x < 0 || action.y < 0 || action.x > VIEWPORT.width || action.y > VIEWPORT.height) throw new TaobaoCollectorError('invalid-input')
            await page.mouse.move(action.x, action.y)
            if (action.kind === 'down') await page.mouse.down()
            if (action.kind === 'up') await page.mouse.up()
            break
          case 'wheel':
            if (!Number.isFinite(action.deltaX) || !Number.isFinite(action.deltaY) || Math.abs(action.deltaX) > VIEWPORT.width * 5 || Math.abs(action.deltaY) > VIEWPORT.height * 5) throw new TaobaoCollectorError('invalid-input')
            await page.mouse.wheel(action.deltaX, action.deltaY)
            break
          case 'key':
            if (!['Enter', 'Tab', 'Shift+Tab', 'Escape', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'ControlOrMeta+A', 'Control+A', 'Meta+A'].includes(action.key)) throw new TaobaoCollectorError('invalid-input')
            await page.keyboard.press(action.key)
            break
          case 'text':
            if (action.text.length > 16_384) throw new TaobaoCollectorError('invalid-input')
            await page.keyboard.insertText(action.text)
            break
          default:
            throw new TaobaoCollectorError('invalid-input')
        }
      } catch (error) {
        if (error instanceof TaobaoCollectorError) throw error
        throw new TaobaoCollectorError('browser-operation')
      }
    })
  }

  /**
   * Report whether the browser holds a Taobao session, without navigating.
   * @returns signed-in state and the account nickname when Taobao exposes it.
   */
  async account(): Promise<TaobaoAccount> {
    const context = await this.getContext()
    const cookies = await context.cookies(['https://www.taobao.com', 'https://login.taobao.com'])
    const live = cookies.filter(cookie => cookie.value !== '' && (cookie.expires <= 0 || cookie.expires * 1000 > Date.now()))
    const loggedIn = live.some(cookie => SESSION_COOKIES.includes(cookie.name))
    const raw = live.find(cookie => cookie.name === 'tracknick' || cookie.name === '_nk_')?.value
    const nick = raw === undefined ? undefined : decodeNick(raw)
    return { loggedIn, ...(loggedIn && nick !== undefined && nick !== '' ? { nick } : {}) }
  }

  /**
   * Open the Taobao login page under a human-control lease before any report runs.
   * @returns control authority for frames and input; end it with endLogin.
   */
  async beginLogin(): Promise<{ controlId: ComplianceControlId }> {
    this.assertOpen()
    if (this.collection !== undefined || this.acquisitionCleanup !== undefined || this.acquisitionPoisoned
      || this.loginOpening !== undefined || this.loginClosing !== undefined || this.controlPending > 0
      || (this.owner !== undefined && this.owner !== TAOBAO_LOGIN_OWNER)
      || this.lease !== undefined && this.lease.expiresAt > Date.now()) throw new TaobaoCollectorError('browser-busy')
    this.owner = TAOBAO_LOGIN_OWNER
    const opening = (async (): Promise<{ controlId: ComplianceControlId }> => {
      try {
        const context = await this.getContext()
        const page = this.activePage !== undefined && !this.activePage.isClosed() && this.ownPages.has(this.activePage)
          ? this.activePage
          : await this.newPage(context)
        this.activePage = page
        // Take the lease before navigating: acquiring it retires in-flight requests, which would drop the QR code.
        const control = await this.takeControl(TAOBAO_LOGIN_OWNER)
        await page.bringToFront()
        await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: this.options.timeoutMs })
        this.assertOpen()
        return control
      } catch (error) {
        this.lease = undefined
        this.owner = undefined
        this.options.onError?.(error)
        if (error instanceof TaobaoCollectorError) throw error
        throw new TaobaoCollectorError('browser-operation')
      }    })()
    this.loginOpening = opening
    try { return await opening }
    finally { if (this.loginOpening === opening) this.loginOpening = undefined }
  }

  /**
   * Close the login window and free the browser for reports.
   * @param controlId - lease returned by beginLogin.
   */
  async endLogin(controlId: ComplianceControlId): Promise<void> {
    if (this.loginClosing !== undefined) { await this.loginClosing; return }
    if (this.owner !== TAOBAO_LOGIN_OWNER) return
    const closing = (async (): Promise<void> => {
      if (this.lease?.id === controlId) await this.releaseControl(TAOBAO_LOGIN_OWNER, controlId)
      await this.release(TAOBAO_LOGIN_OWNER)
      const results = await Promise.allSettled([...this.ownPages].map(page => this.closeOwnedPage(page)))
      if (results.some(result => result.status === 'rejected')) throw new TaobaoCollectorError('browser-operation')
    })()
    this.loginClosing = closing
    try { await closing }
    finally { if (this.loginClosing === closing) this.loginClosing = undefined }
  }

  /**
   * Release human control while keeping the tenant's authenticated browser.
   * @param reportId - current report.
   * @param controlId - live lease.
   */
  async releaseControl(reportId: ComplianceReportId, controlId: ComplianceControlId): Promise<void> {
    this.assertControl(reportId, controlId)
    this.lease = undefined
    await this.controlTail
    await this.activePage?.mouse.up().catch(() => undefined)
  }

  /**
   * Stop navigation and release one report without deleting its saved account.
   * @param reportId - current report.
   */
  async release(reportId: ComplianceReportId): Promise<void> {
    this.assertOpen()
    if (this.owner === undefined) return
    this.assertOwner(reportId)
    this.lease = undefined
    this.collectionAbort?.abort()
    await this.collection?.catch(() => undefined)
    await this.controlTail
    if (this.acquisitionCleanup === undefined) await this.activePage?.mouse.up().catch(() => undefined)
    this.lease = undefined
    this.owner = undefined
    this.generation += 1
    this.images.clear()
    this.payloads = []
  }

  /** Explicit account removal closes the browser before deleting only its marked private profile. */
  logout(): Promise<void> {
    this.assertOpen()
    const pending = (async (): Promise<void> => {
      if (this.options.cdpUrl !== undefined) {
        // The shared browser stays up for every tenant; signing out only clears its cookies.
        await this.getContext()
        await this.stopContext(async (context) => { await context.clearCookies() })
        return
      }
      await this.stopContext()
      await this.assertProfile()
      await rm(this.profileDir(), { recursive: true, force: true })
    })().finally(() => { this.signingOut = undefined })
    this.signingOut = pending
    return pending
  }

  /** Stop all owned browser work and await teardown, retaining the tenant's saved account. */
  close(): Promise<void> {
    if (this.closing !== undefined) return this.closing
    this.lifetime.abort()
    this.closing = (async (): Promise<void> => {
      await this.signingOut?.catch(() => undefined)
      try { await this.stopContext() }
      finally {
        await this.tunnelReady?.catch(() => undefined)
        await this.tunnel?.close()
      }
    })()
    return this.closing
  }

  private assertOpen(): void {
    if (this.closing !== undefined || this.lifetime.signal.aborted) throw new TaobaoCollectorError('collector-closed')
    if (this.signingOut !== undefined) throw new TaobaoCollectorError('browser-busy')
  }

  private get activeControl(): typeof this.lease { return this.lease }

  private get exceededBudget(): boolean { return this.budgetExceeded }

  private enqueueControl<T>(operation: () => Promise<T>): Promise<T> {
    this.controlPending += 1
    const pending = this.controlTail.then(operation)
    this.controlTail = pending.then(() => undefined, () => undefined)
    return pending.finally(() => { this.controlPending -= 1 })
  }

  private assertOwner(reportId: ComplianceReportId): void {
    this.assertOpen()
    if (this.owner !== reportId) throw new TaobaoCollectorError('browser-busy')
  }

  private assertControl(reportId: ComplianceReportId, controlId: ComplianceControlId): void {
    this.assertOwner(reportId)
    if (this.lease?.id !== controlId || this.lease.expiresAt <= Date.now()) throw new TaobaoCollectorError('control-expired')
    this.lease.expiresAt = Date.now() + this.options.controlLeaseMs
  }

  private profileDir(): string {
    if (this.options.profileDir === undefined) throw new TaobaoCollectorError('browser-unavailable')
    return this.options.profileDir
  }

  private async assertProfile(): Promise<void> {
    try {
      const info = await lstat(this.profileDir())
      if (!info.isDirectory() || info.isSymbolicLink() || await readFile(join(this.profileDir(), PROFILE_MARKER), 'utf8') !== PROFILE_MARKER_CONTENT) throw new TaobaoCollectorError('browser-unavailable')
    } catch (error) {
      if (error instanceof TaobaoCollectorError) throw error
      throw new TaobaoCollectorError('browser-unavailable')
    }
  }

  private async openContext(): Promise<BrowserContext> {
    if (this.options.cdpUrl !== undefined) {
      if (this.transport === undefined) await this.getTunnelUrl()
      return await this.connectShared(this.options.cdpUrl)
    }
    try {
      const profileDir = this.profileDir()
      await mkdir(profileDir, { recursive: true, mode: 0o700 })
      const info = await lstat(profileDir)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new TaobaoCollectorError('browser-unavailable')
      if ((await readdir(profileDir)).length === 0) await writeFile(join(profileDir, PROFILE_MARKER), PROFILE_MARKER_CONTENT, { flag: 'wx', mode: 0o600 })
      await this.assertProfile()
      const tunnelUrl = this.transport === undefined ? await this.getTunnelUrl() : undefined
      const { chromium } = await import('playwright-core')
      const context = await chromium.launchPersistentContext(profileDir, {
        ...(tunnelUrl === undefined ? {} : { proxy: { server: tunnelUrl, bypass: '<-loopback>' } }),
        headless: true, viewport: VIEWPORT, locale: 'zh-CN', serviceWorkers: 'block', acceptDownloads: false,
        args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--dns-prefetch-disable', '--disable-quic'],
        ...(this.options.executablePath === undefined
          ? { channel: this.options.channel } : { executablePath: this.options.executablePath }),
      })
      try {
        if (this.transport !== undefined) {
          await context.route('**/*', (route) => {
            const frame = this.navigationFrame(route.request())
            const pending = this.route(route)
            if (frame !== undefined) this.frameNavigations.set(frame, pending)
            const tracked = pending.finally(() => {
              if (frame !== undefined && this.frameNavigations.get(frame) === pending) this.frameNavigations.delete(frame)
              this.requests.delete(tracked)
            })
            this.requests.add(tracked)
            return tracked
          })
          await context.routeWebSocket('**/*', (socket) => { void socket.close().catch(() => undefined) })
          context.on('page', (page) => {
            this.activePage = page
            page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => undefined) })
          })
        }
        return context
      } catch (error) {
        await context.close()
        throw error
      }
    } catch (error) {
      await this.tunnel?.close()
      this.tunnel = undefined
      this.tunnelReady = undefined
      this.options.onError?.(error)
      if (error instanceof TaobaoCollectorError) throw error
      throw new TaobaoCollectorError('browser-unavailable')
    }
  }

  /** Attach to the shared Chrome, starting its configured task once when the endpoint is down. */
  private async connectShared(cdpUrl: string): Promise<BrowserContext> {
    try {
      return await this.attachShared(cdpUrl)
    } catch (error) {
      if (this.options.startTask === undefined) {
        this.options.onError?.(error)
        throw new TaobaoCollectorError('browser-unavailable')
      }
      let started: BrowserStartResult
      try {
        started = await ensureCdpBrowser({
          cdpUrl, startTask: this.options.startTask, timeoutMs: this.options.startTimeoutMs ?? 30_000,
        }, this.lifetime.signal)
      } catch (startError) {
        this.options.onError?.(startError)
        throw new TaobaoCollectorError('browser-unavailable')
      }
      if (started !== 'ready' && started !== 'started') {
        this.options.onError?.(error)
        throw new TaobaoCollectorError('browser-unavailable')
      }
      try {
        return await this.attachShared(cdpUrl)
      } catch (retryError) {
        this.options.onError?.(retryError)
        throw new TaobaoCollectorError('browser-unavailable')
      }
    }
  }

  /** Attach to the shared Chrome; routing is per page so other tenants' tabs are never intercepted. */
  private async attachShared(cdpUrl: string): Promise<BrowserContext> {
    const { chromium } = await import('playwright-core')
    const browser = await chromium.connectOverCDP(cdpUrl, { timeout: Math.min(this.options.timeoutMs, 15_000) })
    const context = browser.contexts()[0]
    if (context === undefined) {
      await browser.close().catch(() => undefined)
      throw new TaobaoCollectorError('browser-unavailable')
    }
    browser.on('disconnected', () => {
      if (this.browser !== browser) return
      this.browser = undefined
      this.context = undefined
      this.activePage = undefined
      this.ownPages.clear()
    })
    this.browser = browser
    return context
  }

  /** Open a page owned by this process; in shared mode it carries its own network policy. */
  private async newPage(context: BrowserContext, imageOnly = false, admit?: (input: string) => URL): Promise<Page> {
    const page = await context.newPage()
    this.ownPages.add(page)
    page.on('close', () => { this.ownPages.delete(page) })
    try {
      if (this.options.cdpUrl !== undefined && this.transport !== undefined) {
        await page.setViewportSize(VIEWPORT)
        await page.route('**/*', (route) => {
          const pending = this.route(route).finally(() => { this.requests.delete(pending) })
          this.requests.add(pending)
          return pending
        })
        await page.routeWebSocket('**/*', (socket) => { void socket.close().catch(() => undefined) })
        page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => undefined) })
      }
      if (this.transport === undefined) {
        await page.setViewportSize(VIEWPORT)
        await installTaobaoNative(page, await this.getTunnelUrl(), {
          timeoutMs: this.options.timeoutMs, maxFileBytes: this.options.maxFileBytes, maxRequests: this.options.maxAssets, imageOnly,
          ...(admit === undefined ? {} : { admit }),
          generation: () => this.generation,
          consume: (bytes, generation) => {
            if (generation !== this.generation) throw new TaobaoCollectorError('browser-operation')
            if (this.totalBytes + bytes > this.options.maxTotalBytes) throw new TaobaoCollectorError('download-limit')
            this.totalBytes += bytes
          },
          response: (url, result, generation) => { if (generation === this.generation) this.recordResponse(url, result) },
          failure: (error, generation) => {
            if (generation === this.generation && error instanceof TaobaoCollectorError && error.code === 'download-limit') this.budgetExceeded = true
          },
          track: (pending) => {
            this.requests.add(pending)
            void pending.finally(() => { this.requests.delete(pending) }).catch(() => undefined)
          },
        })
        page.on('popup', (popup) => { void popup.close().catch(() => undefined) })
        page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => undefined) })
      }
      return page
    } catch (error) {
      await this.closeOwnedPage(page).catch(() => undefined)
      throw error
    }
  }

  private closeOwnedPage(page: Page): Promise<void> {
    const existing = this.pageClosures.get(page)
    if (existing !== undefined) return existing
    const closing = this.performCloseOwnedPage(page).finally(() => {
      if (this.pageClosures.get(page) === closing) this.pageClosures.delete(page)
    })
    this.pageClosures.set(page, closing)
    return closing
  }

  private async performCloseOwnedPage(page: Page): Promise<void> {
    if (!page.isClosed()) {
      try { await page.close() }
      catch (error) {
        if (!page.isClosed()) {
          this.acquisitionPoisoned = true
          this.options.onError?.(error)
          throw new TaobaoCollectorError('browser-operation')
        }
      }
    }
    this.ownPages.delete(page)
    if (this.activePage === page) this.activePage = undefined
  }

  private getTunnelUrl(): Promise<string> {
    if (this.options.tunnelUrl !== undefined) return Promise.resolve(this.options.tunnelUrl)
    if (this.options.cdpUrl !== undefined) throw new TaobaoCollectorError('browser-proxy')
    this.tunnelReady ??= (async () => {
      this.tunnel = new TaobaoTunnel({
        dnsServers: this.options.dnsServers, allowFakeIp: this.options.allowFakeIp === true,
        timeoutMs: this.options.timeoutMs, maxConnections: this.options.maxAssets, maxBytes: this.options.maxTotalBytes,
      })
      return await this.tunnel.listen(0)
    })()
    return this.tunnelReady
  }

  private getContext(): Promise<BrowserContext> {
    this.assertOpen()
    this.context ??= this.openContext().catch((error: unknown) => { this.context = undefined; throw error })
    return this.context
  }

  private acquire<T>(pending: Promise<T>, signal: AbortSignal, discard: (value: T) => Promise<void>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false
      const abort = (): void => {
        settled = true
        const cleanup = pending.then(discard, () => undefined).catch((error: unknown) => {
          this.acquisitionPoisoned = true
          this.options.onError?.(error)
        }).finally(() => {
          if (this.acquisitionCleanup === cleanup) this.acquisitionCleanup = undefined
        })
        this.acquisitionCleanup = cleanup
        const reason: unknown = signal.reason
        reject(reason instanceof Error ? reason : /* plain-error: abort constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Browser acquisition cancelled', { cause: reason }))
      }
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) { abort(); return }
      void pending.then((value) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', abort)
        resolve(value)
      }, (error: unknown) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', abort)
        reject(error instanceof Error ? error : /* plain-error: acquire constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Browser acquisition failed', { cause: error }))
      })
    })
  }

  private async runPage<T>(
    admit: (input: string) => URL, task: (page: Page, signal: AbortSignal) => Promise<T>, signal: AbortSignal,
  ): Promise<T> {
    signal.throwIfAborted()
    this.generation += 1
    this.totalBytes = 0
    this.budgetExceeded = false
    const context = await this.acquire(this.getContext(), signal, async () => {})
    signal.throwIfAborted()
    const page = await this.acquire(this.newPage(context, false, admit), signal, async (late) => {
      await this.closeOwnedPage(late)
    })
    this.activePage = page
    let closing: Promise<void> | undefined
    const close = (): Promise<void> => closing ??= this.closeOwnedPage(page)
    const abort = (): void => { void close().catch(() => undefined) }
    signal.addEventListener('abort', abort, { once: true })
    try {
      signal.throwIfAborted()
      const result = await task(page, signal)
      signal.throwIfAborted()
      return result
    } finally {
      signal.removeEventListener('abort', abort)
      await close()
    }
  }

  private async currentPage(): Promise<Page> {
    const context = await this.getContext()
    if (this.activePage !== undefined && !this.activePage.isClosed()) return this.activePage
    const pages = this.transport !== undefined && this.options.cdpUrl === undefined ? context.pages() : [...this.ownPages]
    const page = pages[pages.length - 1] ?? await this.newPage(context)
    this.activePage = page
    return page
  }

  private navigationFrame(request: Request): Frame | undefined {
    if (!request.isNavigationRequest()) return undefined
    try {
      const frame = request.frame()
      return frame.parentFrame() === null ? undefined : frame
    } catch (error) {
      // Some navigation-like requests have no attached browser frame.
      void error
      return undefined
    }
  }

  private async frameIsVisible(frame: Frame): Promise<boolean> {
    try {
      const element = await frame.frameElement()
      try { return await element.isVisible() }
      finally { await element.dispose() }
    } catch (error) {
      // Detached frames cannot establish that a challenge was shown to the user.
      void error
      return false
    }
  }

  private async route(route: Route): Promise<void> {
    const generation = this.generation
    try {
      const request = route.request()
      const url = taobaoNetworkUrl(request.url())
      const frame = this.navigationFrame(request)
      if (this.capture && frame !== undefined && isChallengeUrl(url.toString()) && await this.frameIsVisible(frame)) {
        this.frameChallenges.add(frame)
      }
      if (this.totalBytes >= this.options.maxTotalBytes) { this.budgetExceeded = true; throw new TaobaoCollectorError('download-limit') }
      const body = request.postDataBuffer()
      if (body !== null && body.byteLength > this.options.maxFileBytes) throw new TaobaoCollectorError('download-limit')
      if (this.transport === undefined) throw new TaobaoCollectorError('browser-operation')
      const result = await this.transport({
        url: url.toString(), method: request.method(), headers: await request.allHeaders(), ...(body === null ? {} : { body }),
        signal: AbortSignal.any([
          this.networkAbort.signal, this.lifetime.signal,
          ...(this.operationSignal === undefined ? [] : [this.operationSignal]), AbortSignal.timeout(this.options.timeoutMs),
        ]),
        maxBytes: Math.min(this.options.maxFileBytes, this.options.maxTotalBytes - this.totalBytes),
        ...(this.options.dnsServers === undefined ? {} : { dnsServers: this.options.dnsServers }),
      })
      if (generation !== this.generation) { await route.abort('aborted'); return }
      if (result.body.byteLength > this.options.maxFileBytes || this.totalBytes + result.body.byteLength > this.options.maxTotalBytes) { this.budgetExceeded = true; throw new TaobaoCollectorError('download-limit') }
      this.totalBytes += result.body.byteLength
      if (result.status >= 300 && result.status < 400 && result.headers.location !== undefined) {
        const target = taobaoNetworkUrl(new URL(result.headers.location, url).toString())
        if (this.capture && frame !== undefined && isChallengeUrl(target.toString()) && await this.frameIsVisible(frame)) {
          this.frameChallenges.add(frame)
        }
      }
      this.recordResponse(url, result)
      await route.fulfill({ status: result.status, headers: { ...result.headers }, body: Buffer.from(result.body) })
    } catch (error) {
      // Browser routes can carry passwords and cookies; no original exception may leave this handler.
      if (error instanceof TaobaoCollectorError && error.code === 'download-limit') this.budgetExceeded = true
      await route.abort('blockedbyclient').catch(() => undefined)
    }
  }

  private recordResponse(url: URL, result: TaobaoTransportResponse): void {
    const contentType = result.headers['content-type'] ?? ''
    if (this.capture && result.status >= 200 && result.status < 300) {
      if (contentType.startsWith('image/') && this.images.size < this.options.maxAssets) this.images.set(url.toString(), { body: result.body, mediaType: contentType.replace(/;.*$/u, '') })
      else if (this.payloads.length < this.options.maxAssets) {
        const text = decodeTaobaoText(result.body, contentType)
        if (text !== undefined) {
          if (/json|javascript/.test(contentType) && /(?:mtop[^/]*(?:detail|desc)|\/(?:detail|desc))/i.test(url.toString())) {
            const value = parseTaobaoPayload(text)
            if (value !== undefined) this.payloads.push(value)
          } else if (/text\/html/i.test(contentType) && (url.hostname === 'desc.alicdn.com' || /\bdesc\b/i.test(url.pathname)) && !taobaoChallengeHtml(text)) {
            this.payloads.push({ data: { descHtml: text } })
          }
        }
      }
    }
  }

  private async settle(page: Page): Promise<void> {
    try {
      await page.waitForLoadState('networkidle', { timeout: this.options.settleMs })
    } catch (error) {
      // Live polling may never become idle; the current DOM remains a partial fallback.
      void error
    }
  }

  private async readDom(page: Page): Promise<TaobaoDom> {
    const source = DOM_READ.replaceAll('__LIMIT__', String(this.options.maxAssets)).replaceAll('__TEXT_LIMIT__', String(this.options.maxFileBytes))
    const dom = domSchema.parse(await page.evaluate(source))
    if (dom.challenge) return dom
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue
      try {
        const element = await frame.frameElement()
        try {
          if (!await element.isVisible()) continue
          const urls = [frame.url(), await element.getAttribute('src') ?? '']
          if (this.frameChallenges.has(frame) || urls.some(isChallengeUrl)) return { ...dom, challenge: true }
          const navigation = this.frameNavigations.get(frame)
          if (navigation !== undefined) await navigation
          if (await element.isVisible() && (this.frameChallenges.has(frame) || isChallengeUrl(frame.url()))) {
            return { ...dom, challenge: true }
          }
        } finally { await element.dispose() }
      } catch (error) {
        // A frame that navigated away cannot authorize capturing login content.
        void error
      }
    }
    return dom
  }

  private async captureProduct(source: string, io: TaobaoCollectionIO, signal: AbortSignal): Promise<TaobaoCollection> {
    this.generation += 1
    this.images.clear()
    this.payloads = []
    this.totalBytes = 0
    this.budgetExceeded = false
    this.frameChallenges.clear()
    this.capture = true
    const context = await this.getContext()
    signal.throwIfAborted()
    const previousPages = this.options.cdpUrl === undefined ? context.pages() : [...this.ownPages]
    const page = await this.newPage(context)
    this.activePage = page
    const closed = await Promise.allSettled(previousPages.map(previous => this.closeOwnedPage(previous)))
    if (closed.some(result => result.status === 'rejected')) {
      await this.closeOwnedPage(page).catch(() => undefined)
      throw new TaobaoCollectorError('browser-operation')
    }
    let closingPage: Promise<void> | undefined
    const abort = (): void => {
      closingPage ??= this.closeOwnedPage(page)
      void closingPage.catch(() => undefined)
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    const scrollMarker = `data-dsh-taobao-${randomUUID()}`
    const visibleScrollers = `Array.from(document.querySelectorAll('*')).filter(el => {
      if (el === document.body || el === document.documentElement) return false;
      const rect = el.getBoundingClientRect(); const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        && (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
    })`
    const scrollStep = `(() => {
      const marker = ${JSON.stringify(scrollMarker)};
      let moved = false;
      const windowBefore = scrollY;
      scrollBy(0, innerHeight);
      moved = scrollY !== windowBefore;
      for (const el of ${visibleScrollers}) {
        const next = Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + el.clientHeight);
        if (next > el.scrollTop) { el.setAttribute(marker, ''); el.scrollTop = next; moved = true; }
      }
      return moved ? new Promise(resolve => requestAnimationFrame(() => resolve())) : Promise.resolve();
    })()`
    const scrollFinished = `(() => {
      const documentHeight = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0);
      const windowCanScroll = scrollY + innerHeight < documentHeight;
      return !windowCanScroll && !${visibleScrollers}.some(el => el.scrollTop + el.clientHeight < el.scrollHeight);
    })()`
    const resetScroll = `(() => {
      window.scrollTo(0, 0);
      const marker = ${JSON.stringify(scrollMarker)};
      for (const el of document.querySelectorAll('*')) {
        if (el.hasAttribute(marker)) { el.scrollTop = 0; el.removeAttribute(marker); }
      }
    })()`
    try {
      signal.throwIfAborted()
      await page.goto(source, { waitUntil: 'domcontentloaded', timeout: this.options.timeoutMs })
      taobaoNetworkUrl(page.url())
      await this.settle(page)
      signal.throwIfAborted()
      let dom = await this.readDom(page)
      if (!dom.challenge) {
        for (let step = 0; step < this.options.maxAssets; step += 1) {
          await page.evaluate(scrollStep)
          await this.settle(page)
          signal.throwIfAborted()
          const atBottom = await page.evaluate(scrollFinished)
          if (atBottom === true) break
        }
        dom = await this.readDom(page)
      }
      const productDom = dom.challenge ? { ...dom, title: '', main: [], sku: [], detail: [], detailText: '', payloads: [] } : dom
      const parsed = parseTaobaoData(this.payloads, productDom, this.options.maxAssets, taobaoItemId(source) || taobaoItemId(page.url()))
      const hostname = new URL(page.url()).hostname
      let sourceUrl: string
      if (parsed.itemId === '') sourceUrl = source
      else {
        const itemHost = hostname === 'tmall.com' || hostname.endsWith('.tmall.com') ? 'detail.tmall.com' : 'item.taobao.com'
        sourceUrl = `https://${itemHost}/item.htm?id=${parsed.itemId}`
      }
      const assets: ComplianceAsset[] = []
      for (const part of ['title', 'sku', 'detail'] as const) {
        const texts = parsed.texts.filter(entry => entry.part === part).map(({ text, location }) => ({ text, location }))
        if (texts.length > 0) assets.push({ id: randomUUID() as ComplianceAssetId, relativePath: `${part}/文案.txt`, part, kind: 'text', sourceUrl, texts })
      }
      for (const [index, image] of parsed.images.entries()) {
        signal.throwIfAborted()
        const base = { id: randomUUID() as ComplianceAssetId, relativePath: `${image.part}/${index + 1}`, part: image.part, sourceUrl: image.url }
        try {
          const url = taobaoNetworkUrl(image.url.replace(/^http:/i, 'https:'))
          const captured = this.images.get(url.toString()) ?? await this.download(url, sourceUrl, signal)
          const metadata = await sharp(captured.body, { limitInputPixels: this.options.maxImagePixels }).metadata()
          const mediaType = imageMediaType(metadata.format)
          if (mediaType === undefined) throw new TaobaoCollectorError('browser-operation')
          const extension = mediaType === 'image/jpeg' ? 'jpg' : mediaType.split('/')[1]
          const relativePath = `${base.relativePath}.${extension}`
          const file = await io.saveFile(captured.body, `${image.part}-${index + 1}.${extension}`)
          assets.push(imageAsset(base, relativePath, file, mediaType, metadata))
        } catch (error) {
          if (signal.aborted) signal.throwIfAborted()
          if (this.acquisitionPoisoned) throw error
          assets.push({ ...base, kind: 'unsupported', unavailableReason: error instanceof TaobaoCollectorError && error.code === 'download-limit' ? '图片超过本次下载限制，未检测' : '图片未能读取，未检测' })
        }
      }
      if (parsed.truncated || this.exceededBudget) assets.push({ id: randomUUID() as ComplianceAssetId, relativePath: '未取得素材', part: 'unclassified', kind: 'unsupported', unavailableReason: '素材数量或下载总量超过本次限制，超出部分未检测' })
      const coverage: ComplianceCoverage[] = (['title', 'main', 'sku', 'detail'] as const).map((part) => {
        const matching = assets.filter(asset => asset.part === part)
        const readable = matching.some(asset => asset.kind !== 'unsupported')
        const full = readable && (part === 'title' || parsed.complete[part]) && matching.every(asset => asset.kind !== 'unsupported') && !parsed.truncated && !this.budgetExceeded && !dom.challenge
        let status: ComplianceCoverage['status']
        if (full) status = 'complete'
        else if (readable) status = 'partial'
        else status = 'missing'
        if (full) return { part, status }
        let reason: string
        if (dom.challenge) reason = '需人工完成淘宝登录或验证'
        else if (readable) reason = '仅取得部分素材，未取得部分未检测'
        else reason = '未取得该部位素材，未检测'
        return { part, status, reason }
      })
      return { name: parsed.title || parsed.itemId || '淘宝商品', sourceUrl, assets, coverage, requiresLogin: dom.challenge }
    } finally {
      signal.removeEventListener('abort', abort)
      this.capture = false
      this.frameChallenges.clear()
      if (!page.isClosed()) {
        try { await page.evaluate(resetScroll) }
        catch (error) {
          // A closing browser page may not accept its final scroll restoration.
          void error
        }
      }
      await closingPage
    }
  }

  private async download(input: URL, referer: string, signal: AbortSignal): Promise<CachedImage> {
    return await this.fetchAdmittedImage(input, referer, signal, taobaoNetworkUrl)
  }

  /**
   * Download one image through an admitted browser page.
   * The caller must already hold this collector's page lock. Taobao collection passes {@link taobaoNetworkUrl}.
   * @param input - absolute image URL.
   * @param referer - page URL sent as the referrer.
   * @param signal - caller cancellation. Abort closes the download page.
   * @param admit - destination check for this download page and its redirects.
   * @returns image bytes and a media type that starts with `image/`.
   */
  async fetchAdmittedImage(
    input: URL, referer: string, signal: AbortSignal, admit: (value: string) => URL,
  ): Promise<{ body: Uint8Array; mediaType: string }> {
    if (this.transport === undefined) {
      const page = await this.newPage(await this.getContext(), true, admit)
      let closingPage: Promise<void> | undefined
      const close = (): Promise<void> => closingPage ??= this.closeOwnedPage(page)
      const abort = (): void => { void close().catch(() => undefined) }
      signal.addEventListener('abort', abort, { once: true })
      try {
        signal.throwIfAborted()
        const response = await page.goto(input.toString(), { referer, waitUntil: 'load', timeout: this.options.timeoutMs })
        if (response === null || !response.ok()) throw new TaobaoCollectorError('browser-operation')
        const mediaType = response.headers()['content-type']?.replace(/;.*$/u, '')
        if (mediaType === undefined || !mediaType.startsWith('image/')) throw new TaobaoCollectorError('browser-operation')
        return { body: await response.body(), mediaType }
      } finally {
        signal.removeEventListener('abort', abort)
        await close()
      }
    }
    let url = input
    for (let redirects = 0; redirects < 10; redirects += 1) {
      if (this.totalBytes >= this.options.maxTotalBytes) throw new TaobaoCollectorError('download-limit')
      const context = await this.getContext()
      const cookies = await context.cookies(url.toString())
      const response = await this.transport({ url: url.toString(), method: 'GET', headers: { referer, cookie: cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ') }, signal, maxBytes: Math.min(this.options.maxFileBytes, this.options.maxTotalBytes - this.totalBytes),
        ...(this.options.dnsServers === undefined ? {} : { dnsServers: this.options.dnsServers }) })
      if (response.body.byteLength > this.options.maxFileBytes || this.totalBytes + response.body.byteLength > this.options.maxTotalBytes) throw new TaobaoCollectorError('download-limit')
      this.totalBytes += response.body.byteLength
      if (response.status >= 300 && response.status < 400 && response.headers.location !== undefined) {
        url = admit(new URL(response.headers.location, url).toString())
        continue
      }
      if (response.status < 200 || response.status >= 300 || !response.headers['content-type']?.startsWith('image/')) throw new TaobaoCollectorError('browser-operation')
      return { body: response.body, mediaType: response.headers['content-type'].replace(/;.*$/u, '') }
    }
    throw new TaobaoCollectorError('browser-operation')
  }

  private async stopContext(beforeDisconnect?: (context: BrowserContext) => Promise<void>): Promise<void> {
    this.collectionAbort?.abort()
    this.networkAbort.abort()
    this.generation += 1
    await this.collection?.catch(() => undefined)
    if (this.loginOpening !== undefined || this.loginClosing !== undefined) {
      const interrupted = await Promise.allSettled([...this.ownPages].map(page => this.closeOwnedPage(page)))
      if (interrupted.some(result => result.status === 'rejected')) throw new TaobaoCollectorError('browser-operation')
    }
    await this.loginOpening?.catch(() => undefined)
    await this.loginClosing?.catch(() => undefined)
    await this.acquisitionCleanup
    const context = this.context
    const resolvedContext = await context?.catch(() => undefined)
    const browser = this.browser
    if (this.options.cdpUrl !== undefined) {
      // Never close the shared browser or its default context: close our tabs and disconnect.
      const results = await Promise.allSettled([...this.ownPages].map(page => this.closeOwnedPage(page)))
      if (results.some(result => result.status === 'rejected')) throw new TaobaoCollectorError('browser-operation')
      if (beforeDisconnect !== undefined && resolvedContext !== undefined) {
        try { await beforeDisconnect(resolvedContext) }
        catch (error) {
          this.acquisitionPoisoned = true
          this.options.onError?.(error)
          throw new TaobaoCollectorError('browser-operation')
        }
      }
      await browser?.close().catch(() => undefined)
    } else if (context !== undefined) {
      try { await context.then(value => value.close(), () => undefined) }
      catch (error) {
        this.acquisitionPoisoned = true
        this.options.onError?.(error)
        throw new TaobaoCollectorError('browser-operation')
      }
    }
    this.context = undefined
    this.browser = undefined
    this.activePage = undefined
    this.owner = undefined
    this.lease = undefined
    this.capture = false
    await this.controlTail
    await Promise.allSettled([...this.requests])
    this.frameNavigations.clear()
    this.frameChallenges.clear()
    this.networkAbort = new AbortController()
    this.acquisitionPoisoned = false
    this.images.clear()
    this.payloads = []
  }
}

/**
 * Decode Taobao's nickname cookie, which mixes URL escapes and \uXXXX sequences.
 * @param raw - cookie value.
 * @returns readable nickname, or the raw value when it cannot be decoded.
 */
function decodeNick(raw: string): string {
  try {
    return decodeURIComponent(raw).replace(/\\u([0-9a-f]{4})/giu, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
  } catch (error) {
    // A malformed escape still identifies the account well enough to display.
    void error
    return raw
  }
}
