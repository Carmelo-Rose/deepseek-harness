/**
 * Pure Douyin share-page reading: URL normalization, embedded-JSON extraction,
 * video-candidate collection, and candidate ranking. Every function here is
 * dependency-free and side-effect free so the whole page-shape contract is
 * testable from fixture HTML without network access.
 *
 * Ported from the Mono deployment's `video/resolve` function. The page shapes
 * (`RENDER_DATA`, `__UNIVERSAL_DATA_FOR_REHYDRATION__`, `window._ROUTER_DATA`)
 * and the candidate scores are the part validated against live Douyin pages —
 * treat both as pinned behavior and change them only against real pages.
 * @module @deepseek-ai/dsh-video-resolve-douyin
 */

/** Hostnames accepted as a Douyin share-page source. */
export const DOUYIN_SOURCE_HOST_SUFFIXES: readonly string[] = ['douyin.com', 'iesdouyin.com']

/** Hostnames a downloadable Douyin video source may live on. */
export const DOUYIN_VIDEO_HOST_SUFFIXES: readonly string[] = [
  'douyin.com',
  'douyinvod.com',
  'douyinpic.com',
  'byteimg.com',
  'bytedance.com',
  'amemv.com',
  'snssdk.com',
]

/** One discovered video source with the response field it came from and its rank. */
export interface VideoCandidate {
  /** Normalized absolute URL. */
  url: string
  /** Dotted JSON path or `html`, used both for scoring and diagnostics. */
  source: string
  /** Rank from {@link scoreVideoCandidate}; higher is tried first. */
  score: number
}

/** Metadata and ranked sources read off one share page. */
export interface DouyinPageData {
  /** Douyin `aweme_id`; empty when the page never revealed one. */
  awemeId: string
  /** Video caption. */
  title: string
  /** Author nickname. */
  author: string
  /** Cover image URL. */
  coverUrl: string
  /** Download candidates, best first. */
  candidates: VideoCandidate[]
}

/**
 * True when `hostname` equals or is a subdomain of any suffix.
 * @param hostname - host to test.
 * @param suffixes - accepted domain suffixes.
 * @returns whether the host is allowed.
 */
export function isAllowedHost(hostname: string, suffixes: readonly string[]): boolean {
  const host = hostname.toLowerCase()
  return suffixes.some(suffix => host === suffix || host.endsWith(`.${suffix}`))
}

/** Text carried by a primitive input; objects and nullish values carry none. */
function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  return ''
}

/**
 * Undo the escaping Douyin applies to URLs embedded in page JSON.
 * @param value - raw embedded value.
 * @returns the unescaped text.
 */
export function normalizeEscapedUrl(value: unknown): string {
  return textOf(value)
    .replace(/\\u002[fF]/g, '/')
    .replace(/\\\//g, '/')
    .replace(/\\u0026/g, '&')
    .replace(/&amp;/g, '&')
}

/**
 * Canonical absolute http(s) URL, or empty when the value is not one.
 * @param value - candidate URL.
 * @returns the normalized URL, or empty.
 */
export function normalizeRemoteUrl(value: unknown): string {
  const text = normalizeEscapedUrl(value).trim()
  if (text === '') return ''
  try {
    const parsed = new URL(text)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.toString()
  } catch {
    return ''
  }
}

/**
 * Decode the HTML entities Douyin's inline JSON payloads are escaped with.
 * @param value - escaped payload text.
 * @returns the decoded text.
 */
export function decodeHtmlEntities(value: unknown): string {
  return textOf(value)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCharCode(Number.parseInt(dec, 10)))
}

/** `decodeURIComponent` that returns its input rather than throwing on bad escapes. */
function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Read the Douyin `aweme_id` out of a URL or a blob of page text.
 * @param value - a URL, share text, or page HTML.
 * @returns the numeric id, or empty when none is present.
 */
export function extractDouyinAwemeId(value: unknown): string {
  const text = textOf(value)
  let parsed: URL | undefined
  try {
    parsed = new URL(text)
  } catch (_notUrl) {
    // Not a URL: fall through to the text scan below.
  }
  if (parsed !== undefined) {
    const modalId = parsed.searchParams.get('modal_id') ?? parsed.searchParams.get('aweme_id')
    if (modalId !== null && /^\d{8,}$/.test(modalId)) return modalId
    const pathMatch = /\/(?:video|note)\/(\d{8,})/i.exec(parsed.pathname)
    if (pathMatch?.[1] !== undefined) return pathMatch[1]
  }
  const fallback = /(?:aweme_id|modal_id|\/video\/|\/note\/)["'=:/?&]+(\d{8,})/i.exec(text)
  return fallback?.[1] ?? ''
}

/**
 * Slice one balanced JSON literal out of `text`, starting at the first `{` or
 * `[` at or after `startIndex`. String contents and escapes are skipped so a
 * brace inside a string never closes the literal early.
 * @param text - the page text to scan.
 * @param startIndex - index to begin scanning from.
 * @returns the JSON source, or empty when no balanced literal starts there.
 */
export function extractBalancedJson(text: string, startIndex: number): string {
  let i = startIndex
  while (i < text.length && /\s/.test(text[i] as string)) i += 1
  const opener = text[i]
  let closer: string
  if (opener === '{') closer = '}'
  else if (opener === '[') closer = ']'
  else closer = ''
  if (closer === '') return ''

  let depth = 0
  let inString = false
  let quote = ''
  let escaped = false
  for (; i < text.length; i += 1) {
    const char = text[i] as string
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) inString = false
      continue
    }
    if (char === '"' || char === "'") {
      inString = true
      quote = char
    } else if (char === opener) {
      depth += 1
    } else if (char === closer) {
      depth -= 1
      if (depth === 0) return text.slice(startIndex, i + 1).trim()
    }
  }
  return ''
}

/** Parse `raw` as JSON, optionally trying a percent-decoded variant first. */
function pushJsonVariants(out: unknown[], raw: string, shouldDecodeUri: boolean): void {
  const cleaned = raw.trim()
  if (cleaned === '') return
  const variants = shouldDecodeUri ? [safeDecodeURIComponent(cleaned), cleaned] : [cleaned]
  for (const variant of variants) {
    try {
      out.push(JSON.parse(variant))
      return
    } catch {
      continue
    }
  }
}

/**
 * Every JSON payload Douyin embeds in a share page, in the three shapes it
 * ships: the percent-encoded `RENDER_DATA` script, the plain
 * `__UNIVERSAL_DATA_FOR_REHYDRATION__` script, and bare `window.*` assignments.
 * @param html - the page source.
 * @returns each successfully parsed payload; an unparseable one is skipped.
 */
export function parseDouyinHtmlJson(html: string): unknown[] {
  const objects: unknown[] = []
  const text = html

  for (const match of text.matchAll(/<script[^>]+id=["']RENDER_DATA["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    pushJsonVariants(objects, decodeHtmlEntities(match[1]), true)
  }
  for (const match of text.matchAll(/<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    pushJsonVariants(objects, decodeHtmlEntities(match[1]), false)
  }
  for (const marker of ['window._ROUTER_DATA', 'window.__INIT_PROPS__', 'window.__INITIAL_STATE__']) {
    const idx = text.indexOf(marker)
    if (idx < 0) continue
    const eqIdx = text.indexOf('=', idx)
    if (eqIdx < 0) continue
    const json = extractBalancedJson(text, eqIdx + 1)
    if (json !== '') pushJsonVariants(objects, json, false)
  }
  return objects
}

/**
 * Every absolute URL in a blob of text, with trailing punctuation trimmed.
 * @param value - text to scan.
 * @returns the normalized URLs found.
 */
export function extractVideoUrlsFromText(value: unknown): string[] {
  const text = normalizeEscapedUrl(value)
  const matches = text.match(/https?:\/\/[^\s"'<>]+/gi) ?? []
  return matches
    .map(url => url.replace(/[),.;\]}]+$/g, ''))
    .map(url => normalizeRemoteUrl(url))
    .filter(url => url !== '')
}

/**
 * Whether a URL looks like a downloadable Douyin video rather than a page,
 * image, or manifest.
 * @param rawUrl - candidate URL.
 * @returns true when the host and shape both match a video source.
 */
export function isLikelyDouyinVideoUrl(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  if (!isAllowedHost(parsed.hostname, DOUYIN_VIDEO_HOST_SUFFIXES)) return false

  const text = rawUrl.toLowerCase()
  return text.includes('/aweme/v1/play')
    || text.includes('video_id=')
    || text.includes('is_play_url=')
    || text.includes('mime_type=video')
    || text.includes('/video/tos/')
    || text.includes('/obj/tos-')
    || text.includes('.mp4')
    || text.includes('.webm')
    || text.includes('.mov')
}

/**
 * Rank one candidate. The weights are the migrated asset: `playwm` and
 * `watermark` are pushed below everything else, which is what makes the chosen
 * source the watermark-free one, and `.m3u8` is pushed out entirely because a
 * manifest is not a file this pipeline can inline.
 * @param url - candidate URL.
 * @param source - dotted JSON path the URL was found at.
 * @returns the score; higher is tried first.
 */
export function scoreVideoCandidate(url: string, source = ''): number {
  const lowerUrl = url.toLowerCase()
  const lowerSource = source.toLowerCase()
  let score = 0

  if (lowerSource.includes('play_addr')) score += 90
  if (lowerSource.includes('bit_rate')) score += 25
  if (lowerSource.includes('download_addr')) score += 20
  if (lowerUrl.includes('/aweme/v1/play')) score += 80
  if (lowerUrl.includes('.mp4')) score += 45
  if (lowerUrl.includes('mime_type=video')) score += 30
  if (lowerUrl.startsWith('https://')) score += 8
  if (lowerUrl.includes('playwm') || lowerUrl.includes('watermark')) score -= 60
  if (lowerUrl.includes('.m3u8')) score -= 90

  return score
}

/**
 * Append `rawUrl` as a candidate when it normalizes to a plausible video source.
 * @param out - accumulator, appended in place.
 * @param rawUrl - candidate URL, possibly escaped.
 * @param source - dotted JSON path the URL was found at.
 */
export function addVideoCandidate(out: VideoCandidate[], rawUrl: unknown, source = ''): void {
  const url = normalizeRemoteUrl(normalizeEscapedUrl(rawUrl))
  if (url === '' || !isLikelyDouyinVideoUrl(url)) return
  out.push({ url, source, score: scoreVideoCandidate(url, source) })
}

/**
 * Walk one parsed payload collecting every video URL, remembering the JSON path
 * each came from so `play_addr` and `bit_rate` entries outrank loose matches.
 * Depth and count are bounded because the payload is attacker-shaped input.
 * @param value - the payload node to walk.
 * @param out - accumulator, appended in place.
 * @param path - JSON path segments walked so far.
 */
export function collectVideoCandidates(value: unknown, out: VideoCandidate[], path: string[] = []): void {
  if (value === null || value === undefined || path.length > 14 || out.length > 800) return

  if (typeof value === 'string') {
    for (const url of extractVideoUrlsFromText(value)) addVideoCandidate(out, url, path.join('.'))
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => { collectVideoCandidates(item, out, path.concat(String(index))) })
    return
  }
  if (typeof value !== 'object') return

  const record = value as Record<string, unknown>
  if (Array.isArray(record.url_list)) {
    const source = path.join('.')
    for (const url of record.url_list) addVideoCandidate(out, url, source)
  }
  for (const [key, child] of Object.entries(record)) {
    collectVideoCandidates(child, out, path.concat(key))
  }
}

/**
 * Deduplicate by URL keeping the best score, then order best-first.
 * @param candidates - raw candidates, possibly repeating a URL.
 * @returns unique candidates ordered best-first.
 */
export function rankVideoCandidates(candidates: readonly VideoCandidate[]): VideoCandidate[] {
  const byUrl = new Map<string, VideoCandidate>()
  for (const candidate of candidates) {
    if (candidate.url === '') continue
    const existing = byUrl.get(candidate.url)
    if (existing === undefined || candidate.score > existing.score) byUrl.set(candidate.url, candidate)
  }
  return [...byUrl.values()].sort((left, right) => right.score - left.score)
}

/** Breadth-first search for the first object node satisfying `predicate`. */
function findFirstObject(values: unknown[], predicate: (item: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  const stack = [...values]
  let inspected = 0
  while (stack.length > 0 && inspected < 5000) {
    inspected += 1
    const item = stack.shift()
    if (typeof item !== 'object' || item === null) continue
    if (!Array.isArray(item) && predicate(item as Record<string, unknown>)) return item as Record<string, unknown>
    if (Array.isArray(item)) {
      const entries: unknown[] = item
      stack.push(...entries)
    } else {
      const childValues: unknown[] = Object.values(item)
      stack.push(...childValues)
    }
  }
  return null
}

/** Breadth-first search for the first non-empty string under any of `keys`. */
function findFirstStringByKey(values: unknown[], keys: readonly string[]): string {
  const wanted = new Set(keys)
  const stack = [...values]
  let inspected = 0
  while (stack.length > 0 && inspected < 5000) {
    inspected += 1
    const item = stack.shift()
    if (typeof item !== 'object' || item === null) continue
    for (const [key, child] of Object.entries(item as Record<string, unknown>)) {
      if (wanted.has(key) && typeof child === 'string' && child.trim() !== '') return child.trim()
      if (typeof child === 'object' && child !== null) stack.push(child)
    }
  }
  return ''
}

/** First non-empty trimmed string among the arguments. */
function pickFirstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

/** First usable URL from a string or a Douyin `{ url_list }` node. */
function pickFirstUrl(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return normalizeRemoteUrl(value)
  const list = (value as { url_list?: unknown }).url_list
  if (Array.isArray(list)) {
    for (const url of list) {
      const normalized = normalizeRemoteUrl(normalizeEscapedUrl(url))
      if (normalized !== '') return normalized
    }
  }
  return ''
}

/**
 * Fold every parsed payload plus the raw HTML into ranked candidates and the
 * display metadata that accompanies them.
 * @param input - parsed payloads, the page HTML, and the known aweme id.
 * @returns metadata plus ranked download candidates.
 */
export function buildDouyinPageData(
  input: { objects: unknown[]; html: string; awemeId: string },
): DouyinPageData {
  const { objects, html, awemeId } = input
  const candidates: VideoCandidate[] = []
  for (const object of objects) collectVideoCandidates(object, candidates)
  // The HTML scan is the last resort: it has no JSON path, so its entries score
  // below any `play_addr` hit and only win when the payloads yielded nothing.
  for (const url of extractVideoUrlsFromText(html)) addVideoCandidate(candidates, url, 'html')

  const awemeObject = findFirstObject(objects, (item) => {
    const candidate = item.aweme_id ?? item.awemeId
    if (awemeId !== '' && typeof candidate === 'string' && candidate === awemeId) return true
    return item.video !== undefined && (item.desc !== undefined || item.author !== undefined || item.share_info !== undefined)
  })
  const video = awemeObject?.video as { cover?: unknown; origin_cover?: unknown } | undefined
  const author = awemeObject?.author as { nickname?: unknown } | undefined
  const shareInfo = awemeObject?.share_info as { share_title?: unknown } | undefined
  const authorUserInfo = awemeObject?.author_user_info as { nickname?: unknown } | undefined

  return {
    awemeId,
    title: pickFirstString(awemeObject?.desc, shareInfo?.share_title, findFirstStringByKey(objects, ['desc', 'title'])),
    author: pickFirstString(author?.nickname, authorUserInfo?.nickname, findFirstStringByKey(objects, ['nickname'])),
    coverUrl: pickFirstString(pickFirstUrl(video?.cover), pickFirstUrl(video?.origin_cover), findFirstStringByKey(objects, ['cover_url', 'cover'])),
    candidates: rankVideoCandidates(candidates),
  }
}

/**
 * True when the response body is a real media file rather than an HTML or JSON error.
 * @param contentType - response media type, already lowercased and stripped.
 * @param url - the post-redirect URL, used as a last-resort extension hint.
 * @param body - the downloaded bytes.
 * @returns whether the body should be treated as video.
 */
export function isProbableVideoResponse(contentType: string, url: string, body: Uint8Array): boolean {
  const sample = Buffer.from(body.slice(0, 160)).toString('utf8')
  if (/^\s*(<!doctype|<html|<\?xml|<Error[\s>]|[{[])/i.test(sample)) return false
  if (contentType.startsWith('video/')) return true
  if (contentType === 'application/octet-stream' && hasVideoMagicBytes(body)) return true
  return hasVideoMagicBytes(body) || /\.(mp4|webm|mov)(?:\?|$)/i.test(url)
}

/**
 * ISO-BMFF (`ftyp`) or Matroska/WebM (EBML) container signature.
 * @param body - the downloaded bytes.
 * @returns whether a known container signature is present.
 */
export function hasVideoMagicBytes(body: Uint8Array): boolean {
  if (body.length < 12) return false
  if (Buffer.from(body.slice(4, 8)).toString('ascii') === 'ftyp') return true
  return body[0] === 0x1a && body[1] === 0x45 && body[2] === 0xdf && body[3] === 0xa3
}

/**
 * Extension-derived media type, falling back to `video/mp4`.
 * @param contentType - response media type header value.
 * @param url - the post-redirect URL, used when the header is unhelpful.
 * @returns a concrete `video/*` media type.
 */
export function normalizeVideoContentType(contentType: string, url: string): string {
  const normalized = (contentType.split(';')[0] as string).trim().toLowerCase()
  if (normalized.startsWith('video/')) return normalized
  const lower = url.toLowerCase()
  if (lower.includes('.mov')) return 'video/quicktime'
  if (lower.includes('.webm')) return 'video/webm'
  if (lower.includes('.mkv')) return 'video/x-matroska'
  return 'video/mp4'
}
