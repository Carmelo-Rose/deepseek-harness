/**
 * Browser-driven Douyin resolution: drive a real Chromium to the share page
 * and read the payloads the page fetches for itself.
 *
 * This exists because the server-side page read no longer works. Douyin stopped
 * server-rendering any video source: `www.douyin.com/video/<id>` answers with a
 * JS-VM bootstrap shell, the `iesdouyin.com` share page's `_ROUTER_DATA` no
 * longer carries `videoInfoRes`, and the web detail endpoint answers an
 * unsigned request with `403 Blocked by ArgusSecurityPlugin`. The signature the
 * endpoint wants (`X-Bogus` / `a_bogus` / `_signature`) is computed by the
 * page's own JavaScript, so the only honest way to obtain a signed request is
 * to let the page make it — the mechanism Mono's shipping Douyin module uses
 * (`douyin/README.md`: 全程不用自己请求抖音 API).
 *
 * No signing is reimplemented here, and no page shape is re-learned: the
 * payloads the browser observes are handed to the same {@link buildDouyinPageData}
 * this package already owns, so the candidate scoring stays one asset.
 * @module @deepseek-ai/dsh-video-resolve-douyin
 */

import type { ResolvedVideo, VideoResolveRequest } from '@deepseek-ai/dsh-video-resolve'
import { VideoResolveError } from '@deepseek-ai/dsh-video-resolve'
import {
  buildDouyinPageData,
  extractDouyinAwemeId,
  isProbableVideoResponse,
  normalizeVideoContentType,
  rankVideoCandidates,
} from './parse.ts'
import { throwDownloadFailure } from './download-failure.ts'

/** How the resolver obtains and drives a browser. */
export interface BrowserResolveLimits {
  /** Navigation and per-download timeout in milliseconds. */
  readonly timeoutMs: number
  /**
   * How long to keep watching the page after `domcontentloaded`. The signed
   * detail request is issued by the page's own scripts, so the resolver has to
   * outlast that fetch rather than read a rendered document.
   */
  readonly settleMs: number
  /** Run without a visible window. Always true in a service deployment. */
  readonly headless: boolean
  /** Installed browser channel to drive, e.g. `chrome` or `msedge`. */
  readonly channel: string
  /** Explicit browser binary, when the channel is not installed under its standard name. */
  readonly executablePath?: string
}

/** Cap on one intercepted response body kept for parsing. */
const MAX_BODY_BYTES = 8 * 1024 * 1024
/** Cap on the concatenated raw text handed to the last-resort URL scan. */
const MAX_SCANNED_TEXT = 16 * 1024 * 1024
/** Number of ranked candidates attempted before giving up. */
const MAX_DOWNLOAD_ATTEMPTS = 8

/** The subset of a Playwright response this resolver reads. */
export interface BrowserResponseLike {
  url: () => string
  headers: () => Record<string, string>
  text: () => Promise<string>
}

/** The subset of a Playwright `APIResponse` this resolver reads. */
export interface BrowserFetchResponseLike {
  status: () => number
  headers: () => Record<string, string>
  body: () => Promise<Buffer>
}

/** The subset of a Playwright page this resolver drives. */
export interface BrowserPageLike {
  on: (event: 'response', handler: (response: BrowserResponseLike) => void) => void
  goto: (url: string, options: { waitUntil: 'domcontentloaded'; timeout: number }) => Promise<unknown>
  waitForTimeout: (ms: number) => Promise<void>
  url: () => string
  evaluate: (script: string) => Promise<unknown>
}

/** The subset of a Playwright browser context this resolver uses. */
export interface BrowserContextLike {
  newPage: () => Promise<BrowserPageLike>
  /** Same-context fetch: it carries the cookies and headers a bare fetch cannot reproduce. */
  request: {
    get: (url: string, options: { headers: Record<string, string>; timeout: number })
    => Promise<BrowserFetchResponseLike>
  }
}

/** The subset of a Playwright browser this resolver uses. */
export interface BrowserLike {
  newContext: (options: { locale: string; viewport: { width: number; height: number } })
  => Promise<BrowserContextLike>
  close: () => Promise<void>
}

/** Obtain a browser. Injected so the resolution flow is testable without one. */
export type BrowserLauncher = (limits: BrowserResolveLimits) => Promise<BrowserLike>

/** Read every `<video>`/`<source>` address the player has committed to the DOM. */
const VIDEO_SRC_SCRIPT = `Array.from(document.querySelectorAll('video, video source'))
  .map(el => el.src).filter(src => typeof src === 'string' && src !== '')`

/**
 * Launch the installed Chromium channel through playwright-core.
 * @param limits - headless preference plus the explicitly chosen channel or executable path.
 * @returns the launched browser wrapped in the resolver-facing interface.
 */
export const launchChromium: BrowserLauncher = async (limits) => {
  // Imported here rather than at module load: a composition that never
  // resolves a share link should not pay for the driver.
  const { chromium } = await import('playwright-core')
  return chromium.launch({
    headless: limits.headless,
    ...limits.executablePath === undefined ? { channel: limits.channel } : { executablePath: limits.executablePath },
  })
}

/** True for a response body worth parsing as an embedded payload. */
function isPayloadResponse(contentType: string): boolean {
  return contentType.includes('json') || contentType.includes('javascript') || contentType.includes('text/html')
}

/** Everything one page visit observed. */
interface Observed {
  /** Successfully parsed JSON payloads, in arrival order. */
  objects: unknown[]
  /** Concatenated raw bodies, for the last-resort URL scan. */
  text: string
}

/**
 * Watch one page's traffic, keeping every payload body it is handed.
 *
 * Bodies are read opportunistically: a response whose body is already gone,
 * or is not text, simply contributes nothing. The observer must never reject
 * the whole resolution over one unreadable response.
 * @param page - the page to watch.
 * @returns the accumulator the caller reads after the page settles.
 */
export function observePayloads(page: BrowserPageLike): Observed {
  const observed: Observed = { objects: [], text: '' }
  page.on('response', (response) => {
    const contentType = (response.headers()['content-type'] ?? '').toLowerCase()
    if (!isPayloadResponse(contentType)) return
    void response.text().then((body) => {
      if (body.length === 0 || body.length > MAX_BODY_BYTES) return
      if (observed.text.length + body.length <= MAX_SCANNED_TEXT) observed.text += `\n${body}`
      try {
        observed.objects.push(JSON.parse(body))
      } catch (_notJson) {
        // Not JSON: the raw text above is still scanned for addresses.
      }
    }).catch(() => undefined)
  })
  return observed
}

/**
 * Download the first ranked candidate that answers with real video bytes,
 * through the browser context so the request carries its cookies and Referer.
 * @param context - the browser context that loaded the page.
 * @param candidates - ranked download candidates.
 * @param referer - the settled page URL the CDN keys off.
 * @param maxBytes - inclusive cap on the downloaded body.
 * @param limits - timeout tunables.
 * @returns the downloaded bytes with their media type and source URL.
 */
async function downloadThroughContext(
  context: BrowserContextLike,
  candidates: readonly { url: string; source: string }[],
  referer: string,
  maxBytes: number,
  limits: BrowserResolveLimits,
): Promise<{ data: Uint8Array; mediaType: string; sourceVideoUrl: string }> {
  const failures: string[] = []
  let tooLarge: VideoResolveError | undefined

  for (const candidate of candidates.slice(0, MAX_DOWNLOAD_ATTEMPTS)) {
    if (/\.m3u8(?:\?|$)/i.test(candidate.url)) continue
    try {
      const response = await context.request.get(candidate.url, {
        headers: { referer, accept: '*/*' },
        timeout: limits.timeoutMs,
      })
      if (response.status() < 200 || response.status() > 299) throw /* plain-error: downloadThroughContext throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`HTTP ${response.status()}`)
      const body = new Uint8Array(await response.body())
      if (body.length > maxBytes) {
        throw new VideoResolveError(
          'VIDEO_TOO_LARGE',
          `douyin: source is ${body.length} bytes, over the ${maxBytes} byte limit`,
        )
      }
      const contentType = (response.headers()['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
      if (!isProbableVideoResponse(contentType, candidate.url, body)) {
        throw /* plain-error: downloadThroughContext throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`non-video response: ${contentType === '' ? 'unknown' : contentType}`)
      }
      return {
        data: body,
        mediaType: normalizeVideoContentType(contentType, candidate.url),
        sourceVideoUrl: candidate.url,
      }
    } catch (error: unknown) {
      // Remember an over-size refusal: if every candidate is the same video at
      // different bitrates, size is the real answer, not "all sources failed".
      if (error instanceof VideoResolveError) tooLarge = error
      failures.push(`${candidate.source}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  throwDownloadFailure(failures, tooLarge)
}

/**
 * Resolve one share URL by loading it in a real browser and reading what the
 * page fetched for itself.
 * @param request - the URL, byte cap, and cancellation signal.
 * @param limits - browser and timeout tunables.
 * @param launch - browser factory; defaults to the installed Chromium channel.
 * @returns the downloaded video and its metadata.
 */
export async function resolveThroughBrowser(
  request: VideoResolveRequest,
  limits: BrowserResolveLimits,
  launch: BrowserLauncher = launchChromium,
): Promise<ResolvedVideo> {
  const browser = await launch(limits)
  try {
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    const observed = observePayloads(page)

    await page.goto(request.url, { waitUntil: 'domcontentloaded', timeout: limits.timeoutMs })
    // The signed detail fetch happens after the document is parsed, so the
    // resolver waits on the page's own traffic rather than on its markup.
    await page.waitForTimeout(limits.settleMs)
    request.signal?.throwIfAborted()

    const landed = page.url()
    let domText = ''
    let sources: unknown
    try {
      sources = await page.evaluate(VIDEO_SRC_SCRIPT)
    } catch (_evaluateFailed) {
      // A navigating or closed page costs the DOM hint, not the resolution.
    }
    if (Array.isArray(sources)) domText = sources.filter((src): src is string => typeof src === 'string').join('\n')

    const awemeId = extractDouyinAwemeId(landed) || extractDouyinAwemeId(request.url)
    const data = buildDouyinPageData({
      objects: observed.objects,
      html: `${observed.text}\n${domText}`,
      awemeId,
    })
    if (data.candidates.length === 0) {
      throw new VideoResolveError(
        'SOURCE_NOT_FOUND',
        'douyin: the page loaded but exposed no video source '
        + '(a private, deleted, or image-only post, or a verification interstitial)',
      )
    }

    const downloaded = await downloadThroughContext(
      context,
      rankVideoCandidates(data.candidates),
      landed,
      request.maxBytes,
      limits,
    )
    return {
      data: downloaded.data,
      mediaType: downloaded.mediaType,
      sourceId: awemeId,
      title: data.title,
      author: data.author,
      sourceVideoUrl: downloaded.sourceVideoUrl,
    }
  } finally {
    // One browser per resolution: a long-lived one would accumulate the
    // platform's own state across unrelated users of this deployment.
    await browser.close().catch(() => undefined)
  }
}
