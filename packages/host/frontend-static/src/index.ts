/**
 * @deepseek-ai/dsh-host-frontend-static — SPA dist server over the webserver
 * fallback seat: a webserver resource serving the built frontend directory
 * with explicit index entry points. A readable index renders at the dist root
 * and configured index path; missing paths return 404, traversal outside the
 * dist root is 403, unknown extensions ship as octet-stream, and non-GET/HEAD
 * is 405. An HTTP index request first passes Connection's browser
 * authentication and renders for the browser Peer; an in-process read renders
 * for the Peer its caller admitted. Both renders go through the webserver's
 * index render (structured injection rows, then raw taps). Dist assets stay
 * public while optional release media uses browser-cookie authorization and
 * streamed byte ranges; every dist file other than the index carries a weak ETag with
 * `cache-control: no-cache` and answers a matching `If-None-Match` with 304,
 * while the index always answers `cache-control: no-cache`: it
 * names every other asset by its content-hashed filename, so a cached index
 * surviving a rebuild would send the browser after files a cleaned dist no
 * longer has. The dist location is workspace
 * knowledge of the composing application, so `distIndex` is typically
 * supplied through a `!!js` expression, never hardcoded by a deployment.
 * @module @deepseek-ai/dsh-host-frontend-static
 */

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { realpath, readFile, stat } from 'node:fs/promises'
import { dirname, extname, join, normalize, posix, resolve, sep, win32 } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'

/** Stable Cordis plugin name. */
export const name = 'frontend-static'

/** Services required before the authenticated fallback seat can be claimed. */
export const inject = ['webServer', 'connection']

/** Plugin config: the dist anchor and optional release-media directory. */
export interface Config {
  /** Absolute path of index.html inside the dist root. */
  distIndex: string
  /** Optional absolute directory containing YYYY-MM-DD/feature-slug/filename media. */
  releaseMediaDir?: string
}

export const Config: z<Config> = z.object({
  distIndex: z.string().required(),
  releaseMediaDir: z.string(),
})

const HTML_MIME = 'text/html; charset=utf-8'

const MIME: Record<string, string> = {
  '.html': HTML_MIME,
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  // Launchers require an image Content-Type for the install icons.
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  // The packed VFS image. Served as its own bytes, never as a Content-Encoding:
  // the worker inflates the body itself, and a transport-level encoding would
  // leave it inflating an already-decoded archive.
  '.gz': 'application/gzip',
}

const STATIC_MISS_CODES: ReadonlySet<string | undefined> = new Set([
  'ENOENT',
  'EISDIR',
  'ENOTDIR',
])

const RELEASE_MEDIA_MIME: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

const RELEASE_MEDIA_PREFIX = '/release-media/'

/** Resolve one byte range; multi-range requests fall back to a complete response. */
function byteRange(value: string | null, size: number): { start: number; end: number } | undefined | null {
  if (value === null) return undefined
  if (value.includes(',')) return undefined
  const match = /^bytes=(\d*)-(\d*)$/.exec(value)
  if (match === null || size === 0 || (match[1] === '' && match[2] === '')) return null
  let start: number
  let end: number
  if (match[1] === '') {
    const suffix = Number(match[2])
    if (Number.isNaN(suffix) || suffix <= 0) return null
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(match[1])
    const requestedEnd = match[2] === '' ? size - 1 : Number(match[2])
    if (!Number.isSafeInteger(start) || start >= size) return null
    end = Number.isFinite(requestedEnd) ? Math.min(requestedEnd, size - 1) : size - 1
    if (start > end) return null
  }
  return { start, end }
}

function byteStream(nodeStream: ReturnType<typeof createReadStream>): ReadableStream<Uint8Array> {
  const iterator = nodeStream[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iterator.next()
      if (next.done) controller.close()
      else {
        const chunk: unknown = next.value
        if (!(chunk instanceof Uint8Array)) throw new Error('frontend-static: media chunk is not bytes')
        const copy = new Uint8Array(chunk.byteLength)
        copy.set(chunk)
        controller.enqueue(copy)
      }
    },
    cancel() { nodeStream.destroy() },
  })
}

/** Serve one release media file with single-range support and a canonical-root fence. */
async function serveReleaseMedia(request: Request, root: string): Promise<Response> {
  let segments: string[]
  try {
    segments = decodeURIComponent(new URL(request.url).pathname.slice(RELEASE_MEDIA_PREFIX.length)).split('/')
  } catch (error) {
    if (!(error instanceof URIError)) throw error
    return new Response(null, { status: 404 })
  }
  const [version, feature, filename] = segments
  if (segments.length !== 3 || version === undefined || feature === undefined || filename === undefined
    || !/^\d{4}-\d{2}-\d{2}$/.test(version)
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(feature)
    || !/^[A-Za-z0-9](?:[A-Za-z0-9_-]|\.[A-Za-z0-9_-]+)*$/.test(filename)
    || !isCalendarDate(version) || isWindowsDeviceName(feature) || isWindowsDeviceName(filename)) {
    return new Response(null, { status: 404 })
  }
  const extension = extname(filename).toLowerCase()
  const contentType = RELEASE_MEDIA_MIME[extension]
  if (contentType === undefined) return new Response(null, { status: 404 })

  const file = resolve(root, ...segments)
  if (!isInside(root, file)) return new Response(null, { status: 404 })
  try {
    const [canonicalRoot, canonicalFile] = await Promise.all([realpath(root), realpath(file)])
    if (!isInside(canonicalRoot, canonicalFile)) return new Response(null, { status: 404 })
    const info = await stat(canonicalFile)
    if (!info.isFile()) return new Response(null, { status: 404 })
    const range = request.headers.has('if-range') ? undefined : byteRange(request.headers.get('range'), info.size)
    if (range === null) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${info.size}`, 'accept-ranges': 'bytes' } })
    }
    const start = range?.start ?? 0
    const end = range?.end ?? info.size - 1
    const headers = new Headers({
      'accept-ranges': 'bytes',
      'cache-control': 'private, no-cache, no-transform',
      'content-length': String(range === undefined ? info.size : end - start + 1),
      'content-type': contentType,
      'x-content-type-options': 'nosniff',
    })
    if (range !== undefined) headers.set('content-range', `bytes ${start}-${end}/${info.size}`)
    if (request.method === 'HEAD') return new Response(null, { status: range === undefined ? 200 : 206, headers })
    if (info.size === 0) return new Response(null, { status: 200, headers })
    return new Response(byteStream(createReadStream(canonicalFile, { start, end })), { status: range === undefined ? 200 : 206, headers })
  } catch (error) {
    if (!STATIC_MISS_CODES.has((error as NodeJS.ErrnoException).code)) throw error
    return new Response(null, { status: 404 })
  }
}

function isInside(root: string, target: string): boolean {
  return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
}

function isCalendarDate(value: string): boolean {
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  return date.toISOString().slice(0, 10) === value
}

function isWindowsDeviceName(filename: string): boolean {
  return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(filename)
}

function isFullyQualifiedAbsolutePath(path: string): boolean {
  return process.platform === 'win32'
    ? win32.isAbsolute(path) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/.test(path)
    : posix.isAbsolute(path)
}

/** A Response body that is `bytes` itself, without the copy a buffer body gets. */
function bytesBody(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

/**
 * Answer one GET or HEAD dist request; the webserver answers any other method
 * with 405 before a resource runs. A malformed percent-escape or a filesystem
 * failure other than a missing or non-file target rejects.
 * @param request - the request; only its method and URL path are read.
 * @param distRoot - absolute dist root directory (resolved by the caller).
 * @param distIndex - absolute path of index.html inside distRoot.
 * @param authorizeIndex - answers an index request before its bytes are read:
 * the response to send instead of the index, or undefined to serve it.
 * @param renderIndex - turns the raw index.html body into the served document
 * for the dist root and configured index path.
 * @returns the dist response; a HEAD response carries the GET status and
 * headers without a body. A file other than the index carries
 * `cache-control: no-cache` and a weak ETag from a SHA-1 of its bytes, and a
 * request whose `If-None-Match` equals that ETag receives an empty 304.
 */
async function serveStatic(
  request: Request, distRoot: string, distIndex: string,
  authorizeIndex: () => Response | undefined,
  renderIndex: (html: string) => string,
): Promise<Response> {
  const target = resolve(normalize(join(distRoot, decodeURIComponent(new URL(request.url).pathname))))
  // Traversal rejection: the target must be distRoot itself (`/`) or stay under
  // it. `sep`, not '/': resolve() emits backslash paths on Windows, where a '/'
  // suffix would reject every legitimate subpath as traversal.
  if (target !== distRoot && !target.startsWith(distRoot + sep)) return new Response(null, { status: 403 })
  let body: string | Uint8Array<ArrayBuffer>
  let headers: Record<string, string>
  try {
    if (target === distRoot || target === distIndex) {
      const refusal = authorizeIndex()
      if (refusal !== undefined) return refusal
      body = renderIndex(await readFile(distIndex, 'utf8'))
      // The index names every other asset by its content-hashed filename and never
      // gets one itself, so it is the response that must always revalidate.
      headers = { 'content-type': HTML_MIME, 'cache-control': 'no-cache' }
    } else {
      body = await readFile(target)
      // Weak: gzip changes the transferred bytes.
      const cache = { 'cache-control': 'no-cache', etag: `W/"${createHash('sha1').update(body).digest('base64url')}"` }
      if (request.headers.get('if-none-match') === cache.etag) return new Response(null, { status: 304, headers: cache })
      headers = { 'content-type': MIME[extname(target)] ?? 'application/octet-stream', ...cache }
    }
  } catch (error) {
    // Only absent or non-file targets are 404; other filesystem failures reach
    // the caller, which the webserver answers with 400 over HTTP.
    if (!STATIC_MISS_CODES.has((error as NodeJS.ErrnoException).code)) throw error
    return new Response(null, { status: 404 })
  }
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(typeof body === 'string' ? body : bytesBody(body), { status: 200, headers })
}

/**
 * Claim the webserver fallback seat with a resource serving the dist.
 * @param ctx - plugin context carrying the webServer and connection services.
 * @param config - validated {@link Config}.
 */
export function apply(ctx: Context, config: Config): void {
  // Resolve once here: a YAML-supplied absolute path may use forward separators,
  // and the traversal fence compares against this platform's own spelling.
  const distIndex = resolve(config.distIndex)
  const distRoot = dirname(distIndex)
  if (config.releaseMediaDir !== undefined && !isFullyQualifiedAbsolutePath(config.releaseMediaDir)) {
    throw new Error('releaseMediaDir must be an absolute path')
  }
  const releaseMediaDir = config.releaseMediaDir === undefined ? undefined : resolve(config.releaseMediaDir)
  if (releaseMediaDir !== undefined && isInside(distRoot, releaseMediaDir)) {
    throw new Error('releaseMediaDir must be outside the public frontend dist')
  }
  // Connection's browser authentication writes the token exchange's 303 or
  // the 401 through a writeHead/end response; capture it as a Fetch response.
  // The answer stays a 401 unless Connection writes another one.
  const authorizeIndex = (request: Request): Response | undefined => {
    let status = 401
    let headers = new Headers()
    let body: string | undefined
    const admitted = ctx.connection.authorizeIndex(request, {
      writeHead(nextStatus, nextHeaders) {
        status = nextStatus
        headers = new Headers(nextHeaders)
      },
      end(text) { body = text },
    })
    return admitted ? undefined : new Response(body, { status, headers })
  }
  ctx.effect(() => ctx.webServer.registerFallback({
    resource: (request, peer) => {
      const pathname = new URL(request.url).pathname
      if (pathname === '/release-media' || pathname.startsWith(RELEASE_MEDIA_PREFIX)) {
        if (pathname === '/release-media') return Promise.resolve(new Response(null, { status: 404 }))
        if (releaseMediaDir === undefined) return Promise.resolve(new Response(null, { status: 404 }))
        // Release media shares the browser-cookie authorization used by the
        // index. In-process reads arrive with a Peer already admitted by caller.
        if (peer === undefined) {
          const refusal = authorizeIndex(request)
          if (refusal !== undefined) return Promise.resolve(refusal)
        }
        return serveReleaseMedia(request, releaseMediaDir)
      }
      return serveStatic(
        request,
        distRoot,
        distIndex,
        // A read with a Peer was admitted by its caller; an HTTP request carries
        // none and passes Connection's browser authentication instead.
        () => peer === undefined ? authorizeIndex(request) : undefined,
        // The browser authentication admits the owner's shared browser Peer. The
        // base goes in after all index transforms, so it precedes every resource
        // reference they insert.
        html => ctx.webServer.renderIndex(html, peer ?? ctx.connection.browserPeer)
          .replace(/<head(?:\s[^>]*)?>/i, open => `${open}<base href="./">`),
      )
    },
  }), 'frontend-static: fallback seat')
}
