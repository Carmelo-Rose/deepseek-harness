/**
 * The Douyin `VideoResolveProvider`: reads a share page, ranks the video
 * sources it embeds, and downloads the best one.
 *
 * Ported from the Mono deployment's veFaaS `video/resolve` function. It reads
 * only the data Douyin already renders into its public share pages — there is
 * no request signing here, and none is reimplemented.
 * @module @deepseek-ai/dsh-video-resolve-douyin
 */

import type { ResolvedVideo, VideoResolveProvider, VideoResolveRequest } from '@deepseek-ai/dsh-video-resolve'
import { VideoResolveError } from '@deepseek-ai/dsh-video-resolve'
import { resolveThroughBrowser, type BrowserLauncher, type BrowserResolveLimits } from './browser.ts'
import { throwDownloadFailure } from './download-failure.ts'
import {
  DOUYIN_SOURCE_HOST_SUFFIXES,
  buildDouyinPageData,
  extractDouyinAwemeId,
  isAllowedHost,
  isProbableVideoResponse,
  normalizeRemoteUrl,
  normalizeVideoContentType,
  parseDouyinHtmlJson,
  rankVideoCandidates,
  type VideoCandidate,
} from './parse.ts'

/** Registry id this provider claims on `ctx.videoResolve`. */
export const DOUYIN_VIDEO_RESOLVE_PROVIDER_ID = 'douyin'

/**
 * Desktop and mobile browser `User-Agent` strings.
 *
 * These are a deliberate, narrowly scoped exception to the repo's "never a
 * browser disguise" default (see `dsh-web-fetch-http`). Douyin's share pages
 * serve a data-bearing document only to a browser-shaped client; a product
 * agent receives a shell with no video source, so the resolver would have
 * nothing to read. The exception covers this one platform provider and does
 * not travel to the general HTTP fetch tool.
 */
const DESKTOP_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const MOBILE_USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

/** Cap on one share-page or detail-API text read. */
const MAX_PAGE_BYTES = 8 * 1024 * 1024
/** Number of ranked candidates attempted before giving up. */
const MAX_DOWNLOAD_ATTEMPTS = 16

/** Tunables a composition may override. */
export interface DouyinResolveLimits {
  /** Per-request timeout (ms) for page reads and each download attempt. */
  readonly timeoutMs: number
  /**
   * Drive a real browser first. Douyin serves no video source to a plain HTTP
   * read any more, so this is the path that actually resolves; the page-scrape
   * below survives only as the no-browser fallback.
   */
  readonly browser: BrowserResolveLimits & { readonly enabled: boolean }
}

/** Headers a desktop browser sends for a Douyin page. */
function desktopHeaders(referer: string, accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'): Record<string, string> {
  return {
    'user-agent': DESKTOP_USER_AGENT,
    accept,
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    referer,
  }
}

/** Headers a mobile browser sends; the share page and CDN both key off these. */
function mobileHeaders(referer: string, accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'): Record<string, string> {
  return {
    'user-agent': MOBILE_USER_AGENT,
    accept,
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    referer,
  }
}

/** Combine the caller's signal with a per-request timeout. */
function requestSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}

/** Rethrow a caller abort unchanged; anything else becomes `undefined`. */
function rethrowCallerAbort(error: unknown, signal?: AbortSignal): void {
  if (signal?.aborted === true) throw error
}

/** One fetched body plus the URL redirects settled on. */
interface RemoteBody {
  body: Uint8Array
  contentType: string
  finalUrl: string
  status: number
}

/**
 * Fetch a URL, following redirects, and read at most `maxBytes` of the body.
 * @param url - absolute URL to read.
 * @param headers - request headers.
 * @param maxBytes - inclusive cap on the buffered body.
 * @param limits - timeout tunables.
 * @param signal - caller cancellation.
 * @returns the buffered body and the post-redirect URL.
 */
async function fetchRemote(
  url: string,
  headers: Record<string, string>,
  maxBytes: number,
  limits: DouyinResolveLimits,
  signal?: AbortSignal,
): Promise<RemoteBody> {
  const response = await fetch(url, { headers, redirect: 'follow', signal: requestSignal(limits.timeoutMs, signal) })
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new VideoResolveError(
      'VIDEO_TOO_LARGE',
      `douyin: source is ${declared} bytes, over the ${maxBytes} byte limit`,
    )
  }
  const buffer = new Uint8Array(await response.arrayBuffer())
  // Content-Length is advisory; the buffered length is what actually bounds us.
  if (buffer.length > maxBytes) {
    throw new VideoResolveError(
      'VIDEO_TOO_LARGE',
      `douyin: source is ${buffer.length} bytes, over the ${maxBytes} byte limit`,
    )
  }
  return {
    body: buffer,
    contentType: (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() as string,
    finalUrl: response.url === '' ? url : response.url,
    status: response.status,
  }
}

/** Fetch a URL and decode it as UTF-8 text. */
async function fetchRemoteText(
  url: string,
  headers: Record<string, string>,
  limits: DouyinResolveLimits,
  signal?: AbortSignal,
): Promise<{ text: string; finalUrl: string }> {
  const result = await fetchRemote(url, headers, MAX_PAGE_BYTES, limits, signal)
  return { text: Buffer.from(result.body).toString('utf8'), finalUrl: result.finalUrl }
}

/**
 * Try Douyin's own detail endpoint. It frequently refuses an unsigned request,
 * which is why it is one of three sources rather than the only one.
 * @returns the parsed payload, or undefined when the endpoint refused.
 */
async function fetchDetailPayload(
  awemeId: string,
  referer: string,
  limits: DouyinResolveLimits,
  signal?: AbortSignal,
): Promise<unknown> {
  const detailUrls = [
    `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${encodeURIComponent(awemeId)}&aid=6383&device_platform=webapp`,
    `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${encodeURIComponent(awemeId)}&device_platform=webapp&aid=6383&channel=channel_pc_web`,
  ]
  for (const detailUrl of detailUrls) {
    try {
      const result = await fetchRemoteText(detailUrl, desktopHeaders(referer, 'application/json, text/plain, */*'), limits, signal)
      return JSON.parse(result.text)
    } catch (error: unknown) {
      rethrowCallerAbort(error, signal)
      continue
    }
  }
  return undefined
}

/**
 * Download the first ranked candidate that answers with real video bytes.
 * Manifests and non-video responses are skipped rather than returned, because
 * a `.m3u8` or an HTML error page would reach the model as a corrupt file.
 * @returns the downloaded bytes with their media type and source URL.
 */
async function downloadCandidate(
  candidates: readonly VideoCandidate[],
  referer: string,
  maxBytes: number,
  limits: DouyinResolveLimits,
  signal?: AbortSignal,
): Promise<{ data: Uint8Array; mediaType: string; sourceVideoUrl: string }> {
  const ranked = rankVideoCandidates(candidates).slice(0, MAX_DOWNLOAD_ATTEMPTS)
  const failures: string[] = []
  let tooLarge: VideoResolveError | undefined

  for (const candidate of ranked) {
    if (/\.m3u8(?:\?|$)/i.test(candidate.url)) continue
    try {
      const result = await fetchRemote(candidate.url, mobileHeaders(referer, '*/*'), maxBytes, limits, signal)
      if (result.status < 200 || result.status > 299) throw /* plain-error: downloadCandidate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`HTTP ${result.status}`)
      if (!isProbableVideoResponse(result.contentType, result.finalUrl, result.body)) {
        throw /* plain-error: downloadCandidate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`non-video response: ${result.contentType === '' ? 'unknown' : result.contentType}`)
      }
      return {
        data: result.body,
        mediaType: normalizeVideoContentType(result.contentType, result.finalUrl),
        sourceVideoUrl: candidate.url,
      }
    } catch (error: unknown) {
      rethrowCallerAbort(error, signal)
      // Remember an over-size refusal: if every candidate is the same video at
      // different bitrates, size is the real answer, not "all sources failed".
      if (error instanceof VideoResolveError) tooLarge = error
      failures.push(`${candidate.source}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  throwDownloadFailure(failures, tooLarge)
}

/**
 * The browser failure as a trailing clause on the fallback's own failure, so
 * one error line says both why the browser path did not run and what the page
 * read then found.
 * @param failure - the browser attempt's error, or undefined when it never ran.
 * @returns the clause to append, or empty.
 */
function browserNote(failure: unknown): string {
  if (failure === undefined) return ''
  if (failure instanceof Error) return ` Browser attempt: ${failure.message.slice(0, 300)}`
  if (typeof failure === 'string') return ` Browser attempt: ${failure.slice(0, 300)}`
  if (typeof failure === 'number' || typeof failure === 'boolean' || typeof failure === 'bigint') {
    return ` Browser attempt: ${String(failure).slice(0, 300)}`
  }
  try {
    const rendered: unknown = JSON.stringify(failure)
    if (typeof rendered !== 'string') return ' Browser attempt: <unserializable error>'
    return ` Browser attempt: ${rendered.slice(0, 300)}`
  } catch {
    return ' Browser attempt: <unserializable error>'
  }
}

/** Douyin share resolver: a real browser first, the page read as the fallback. */
export class DouyinVideoResolveProvider implements VideoResolveProvider {
  readonly id = DOUYIN_VIDEO_RESOLVE_PROVIDER_ID

  /**
   * @param limits - timeout and browser tunables supplied by the plugin.
   * @param launch - browser factory, injected by tests; production uses playwright-core.
   */
  constructor(
    private readonly limits: DouyinResolveLimits,
    private readonly launch?: BrowserLauncher,
  ) {}

  /**
   * Whether `url` is a Douyin or iesdouyin address.
   * @param url - candidate URL.
   * @returns true when this provider owns it.
   */
  canResolve(url: string): boolean {
    const normalized = normalizeRemoteUrl(url)
    if (normalized === '') return false
    return isAllowedHost(new URL(normalized).hostname, DOUYIN_SOURCE_HOST_SUFFIXES)
  }

  /**
   * Resolve one share URL to video bytes.
   *
   * The browser path runs first because it is the only one Douyin still
   * answers: a plain HTTP read of the share page gets a script shell, and the
   * detail endpoint refuses an unsigned request. The page read below stays as
   * the fallback for a deployment with no browser installed, and for the day
   * Douyin serves data to one again — so a browser that fails to launch
   * degrades to the old behavior instead of taking the feature down.
   * @param request - the URL, byte cap, and cancellation signal.
   * @returns the downloaded video and its metadata.
   */
  async resolve(request: VideoResolveRequest): Promise<ResolvedVideo> {
    const sourceUrl = normalizeRemoteUrl(request.url)
    if (sourceUrl === '' || !this.canResolve(sourceUrl)) {
      throw new VideoResolveError('UNSUPPORTED_URL', `douyin: ${request.url} is not a Douyin share URL`)
    }

    // Local, not a field: two concurrent resolutions must not read each
    // other's browser failure.
    let browserFailure: unknown
    if (this.limits.browser.enabled) {
      try {
        return await resolveThroughBrowser({ ...request, url: sourceUrl }, this.limits.browser, this.launch)
      } catch (error: unknown) {
        rethrowCallerAbort(error, request.signal)
        // A post that is genuinely unavailable, or a video over the caller's
        // ceiling, is the same answer on both paths: repeating the whole visit
        // through the page read would only delay the identical failure.
        if (error instanceof VideoResolveError && error.code !== 'DOWNLOAD_FAILED') throw error
        browserFailure = error
      }
    }

    // The short link redirects to the canonical video page; the settled URL is
    // both the aweme-id source and the Referer every later request needs.
    const page = await fetchRemoteText(sourceUrl, desktopHeaders(sourceUrl), this.limits, request.signal)
    const finalUrl = page.finalUrl
    const awemeId = extractDouyinAwemeId(finalUrl) || extractDouyinAwemeId(sourceUrl) || extractDouyinAwemeId(page.text)

    const objects: unknown[] = []
    let html = page.text
    if (awemeId !== '') {
      const detail = await fetchDetailPayload(awemeId, finalUrl, this.limits, request.signal)
      if (detail !== undefined) objects.push(detail)
      try {
        const shareUrl = `https://www.iesdouyin.com/share/video/${encodeURIComponent(awemeId)}/?region=CN&from=web_code_link`
        const mobilePage = await fetchRemoteText(shareUrl, mobileHeaders(finalUrl), this.limits, request.signal)
        objects.push(...parseDouyinHtmlJson(mobilePage.text))
        html = `${html}\n${mobilePage.text}`
      } catch (error: unknown) {
        rethrowCallerAbort(error, request.signal)
        // The mobile share page is one of three sources; losing it is survivable.
      }
    }
    objects.push(...parseDouyinHtmlJson(page.text))

    const data = buildDouyinPageData({ objects, html, awemeId })
    if (data.candidates.length === 0) {
      throw new VideoResolveError(
        'SOURCE_NOT_FOUND',
        'douyin: no video source was reachable. Douyin serves none to a plain page read, so this '
        + 'usually means the browser path did not run — check that the configured browser channel is '
        + `installed.${browserNote(browserFailure)}`,
      )
    }

    const downloaded = await downloadCandidate(data.candidates, finalUrl, request.maxBytes, this.limits, request.signal)
    return {
      data: downloaded.data,
      mediaType: downloaded.mediaType,
      sourceId: awemeId,
      title: data.title,
      author: data.author,
      sourceVideoUrl: downloaded.sourceVideoUrl,
    }
  }
}
