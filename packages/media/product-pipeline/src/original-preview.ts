/**
 * Authenticated previews of a product's source images.
 * A brand path reads that product's immediate `原图/` folder.
 * `【商品套图-原图-运营】/<code>` reads image files directly in that browse-root child.
 */
import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { UnifiedStorage } from '@deepseek-ai/dsh-unified-storage'
import { CANDIDATE_MAX_DEPTH, classifyProductRootFailure } from './candidates.ts'
import { originalImageType } from './original-image.ts'
import {
  PREVIEW_DISPLAY_EDGE, PREVIEW_IMMUTABLE_CACHE, PREVIEW_NO_STORE, PREVIEW_REVALIDATE, PREVIEW_THUMB_EDGE,
  displayFitsOriginal, encodePreviewWebp, fileVersion, matchesIfNoneMatch, originalFileIdentity, previewRenditionKey,
  type PreviewRenditionCache,
} from './preview-cache.ts'

/** Host route listing originals and serving individual images. */
export const PRODUCT_ORIGINAL_PREVIEW_PATH = '/api/product-pipeline/original-preview'

const ORIGINALS_FOLDER = '原图'
/** Listing key for the operations browse root. The same literal is the picker row key. */
const OPERATIONS_BROWSE_FOLDER = '【商品套图-原图-运营】'
const SIGNATURE = {
  'image/jpeg': Buffer.from('ffd8ff', 'hex'),
  'image/png': Buffer.from('89504e470d0a1a0a', 'hex'),
}
/* v8 ignore next -- Windows uses ordinary read flags. POSIX has no-follow and non-blocking open flags. */
const READ_FLAGS = constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK)
const NOT_FOUND = 'product-pipeline: original image not found'
const UNREADABLE = 'product-pipeline: original images are unavailable'
const INVALID_IMAGE = 'product-pipeline: original image could not be decoded'

function isPathSegment(name: string): boolean {
  return name.trim() !== '' && name !== '.' && name !== '..' && !/[\\/:\0]/u.test(name)
}

function isVisibleImageName(name: string): boolean {
  return isPathSegment(name) && !name.startsWith('.') && originalImageType(name) !== undefined
}

function compareNames(left: string, right: string): number {
  return left.localeCompare(right, 'en', { numeric: true }) || (left < right ? -1 : Number(left > right))
}

function fileIdentity(info: Stats): string {
  return `${info.dev}:${info.ino}`
}

/** Reject linked directories below the configured root and detect replacement without realpath on SMB. */
async function originalsDirectoryIdentity(
  root: string, rootInfo: Stats, segments: readonly string[], listing: boolean,
): Promise<string | undefined> {
  if (!rootInfo.isDirectory()) return undefined
  let current = root
  const identities = [fileIdentity(rootInfo)]
  let modified = rootInfo.mtimeMs
  for (const segment of segments) {
    current = path.join(current, segment)
    const info = await lstat(current)
    if (!info.isDirectory()) return undefined
    identities.push(fileIdentity(info))
    modified = info.mtimeMs
  }
  return listing ? `${identities.join('/')}:${modified}` : identities.join('/')
}

class ChangedOriginals extends /* plain-error: package-local error class; no coded public contract. */ Error {}
class InvalidOriginal extends /* plain-error: package-local error class; no coded public contract. */ Error {}

async function listOriginals(directory: string, changed: () => Promise<boolean>, signal?: AbortSignal) {
  const entries = await readdir(directory, { withFileTypes: true })
  if (await changed()) throw new ChangedOriginals()
  const names = entries.filter(entry => entry.isFile() && isVisibleImageName(entry.name))
    .map(entry => entry.name).sort(compareNames)
  const files: string[] = []
  const versions: Record<string, string> = {}
  for (let offset = 0; offset < names.length; offset += 4) {
    signal?.throwIfAborted()
    const batch = names.slice(offset, offset + 4)
    const results = await Promise.all(batch.map(async name => ({ name, info: await lstat(path.join(directory, name)) })))
    for (const { name, info } of results) {
      if (!info.isFile()) continue
      files.push(name)
      versions[name] = fileVersion(info)
    }
  }
  if (await changed()) throw new ChangedOriginals()
  return { files, versions }
}

/** Host-owned options for one original-preview route. */
export interface ProductOriginalPreviewOptions {
  /**
   * Reuses encoded thumbnails and display renditions.
   * Omitted means every encoded request is produced again; responses stay correct.
   */
  cache?: PreviewRenditionCache
  /** Tenant-owned directory listings for configured shared sources. */
  storage?: Pick<UnifiedStorage, 'originalFiles' | 'invalidateOriginalFiles'> | undefined
  /** False disables immutable browser caching while tenant access can be revoked. */
  cacheImmutable?: boolean
  /** Recheck the source grant after asynchronous reads, including before a 304. */
  authorize?: () => void
  /**
   * Absolute `【商品套图-原图-运营】` folder.
   * Omitted leaves that browse-root path unread.
   */
  operationsRoot?: string
}

/**
 * List or serve originals without scanning other products or changing product state.
 * @param request - `GET|HEAD ?relativePath=` lists names and `versions`. `&file=` selects a source,
 * `&thumb=1` requests a 240-pixel WebP, and `&w=1600` requests a display rendition.
 * `&v=` equal to that file's version allows private caching with revalidation when source grants can change.
 * @param sourceRoot - configured source directory on the Host.
 * @param browseFolders - configured business folders. An empty list uses the source root.
 * @param options - rendition cache and the absolute operations browse root.
 * Omitted encodes every thumbnail and display request again and leaves the operations path unread.
 * @returns JSON `{ files, versions }`, original JPEG/PNG bytes, a WebP thumbnail, or a display rendition.
 * Unreadable sources return 503, absent or excluded files 404, invalid queries 400 and invalid image data 422.
 */
export async function handleProductOriginalPreviewHttp(
  request: Request,
  sourceRoot: string,
  browseFolders: readonly string[],
  options?: ProductOriginalPreviewOptions,
): Promise<Response> {
  const operationsRoot = options?.operationsRoot
  request.signal.throwIfAborted()
  const respond = (body: BodyInit, status: number, type = 'text/plain; charset=utf-8', cacheControl = PREVIEW_NO_STORE): Response =>
    new Response(request.method === 'HEAD' ? null : body, {
      status, headers: { 'content-type': type, 'cache-control': cacheControl, 'x-content-type-options': 'nosniff' },
    })
  const previewHeaders = (type: string, policy: string, etag: string) => ({
    'content-type': type, 'cache-control': policy, 'x-content-type-options': 'nosniff', etag,
  })
  const preview = (body: string | Buffer, type: string, policy: string, validatorKey?: string): Response => {
    request.signal.throwIfAborted()
    options?.authorize?.()
    const payload = () => typeof body === 'string' ? body : new Uint8Array(body)
    if (policy === PREVIEW_NO_STORE) return respond(payload(), 200, type)
    const etag = '"' + createHash('sha256').update(body).digest('hex') + '"'
    if (validatorKey) options?.cache?.rememberOriginal(validatorKey, etag, type)
    const headers = previewHeaders(type, policy, etag)
    if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers })
    return new Response(request.method === 'HEAD' ? null : payload(), { headers })
  }
  const query = new URL(request.url).searchParams
  const segments = (query.get('relativePath') ?? '').split('/')
  const file = query.get('file')
  const thumb = query.get('thumb')
  const width = query.get('w')
  if (segments.some(segment => !isPathSegment(segment)) || (file !== null && !isPathSegment(file))
    || (thumb !== null && (thumb !== '1' || file === null))
    || (width !== null && (width !== String(PREVIEW_DISPLAY_EDGE) || file === null || thumb !== null))) {
    return respond('product-pipeline: invalid original preview request', 400)
  }
  const operationsCode = segments.length === 2 && segments[0] === OPERATIONS_BROWSE_FOLDER ? segments[1] : undefined
  if (operationsCode !== undefined && operationsRoot === undefined) return respond(NOT_FOUND, 404)
  if (operationsCode === undefined) {
    const businessDepth = browseFolders.length === 0 ? 0 : 2
    const product = segments.slice(businessDepth)
    if (product.length === 0 || product.length > CANDIDATE_MAX_DEPTH
      || product.some(segment => segment.startsWith('.') || segment === ORIGINALS_FOLDER)
      || (businessDepth > 0 && !browseFolders.includes(segments.slice(0, businessDepth).join('/')))) {
      return respond(NOT_FOUND, 404)
    }
  }

  const containment = operationsCode === undefined ? sourceRoot : operationsRoot
  if (containment === undefined) return respond(NOT_FOUND, 404)
  const root = path.resolve(containment)
  const rootInfo = await stat(root).catch((_error: unknown) => {
    request.signal.throwIfAborted()
    // A source-root read failure may include the configured Host path.
    return undefined
  })
  if (rootInfo === undefined || !rootInfo.isDirectory()) return respond(UNREADABLE, 503)

  try {
    const directorySegments = operationsCode === undefined ? [...segments, ORIGINALS_FOLDER] : [operationsCode]
    const directory = path.join(root, ...directorySegments)
    const directoryIdentity = await originalsDirectoryIdentity(root, rootInfo, directorySegments, file === null)
    if (directoryIdentity === undefined) return respond(NOT_FOUND, 404)
    const directoryChanged = async (): Promise<boolean> =>
      await originalsDirectoryIdentity(root, await stat(root), directorySegments, file === null) !== directoryIdentity
    if (file === null) {
      const identity = JSON.stringify([operationsCode === undefined ? 'brand' : 'operations', directory, directoryIdentity])
      const refresh = /(?:^|,)\s*(?:no-cache|max-age=0)\s*(?:,|$)/iu.test(request.headers.get('cache-control') ?? '')
        || request.headers.get('pragma')?.toLowerCase() === 'no-cache'
      // A shared scan must survive cancellation of the first caller. Each waiter checks its own directory.
      const shared = await options?.storage?.originalFiles(directory, identity, () =>
        listOriginals(directory, directoryChanged), refresh)
      request.signal.throwIfAborted()
      if (await directoryChanged()) return respond(NOT_FOUND, 404)
      const manifest = shared ?? await listOriginals(directory, directoryChanged, request.signal)
      return preview(JSON.stringify(manifest), 'application/json; charset=utf-8',
        options?.cacheImmutable === false ? PREVIEW_REVALIDATE : PREVIEW_NO_STORE)
    }
    const type = originalImageType(file)
    if (type === undefined || file.startsWith('.')) return respond(NOT_FOUND, 404)
    const absolute = path.join(directory, file)
    const before = await lstat(absolute)
    if (!before.isFile()) return respond(NOT_FOUND, 404)
    const handle = await open(absolute, READ_FLAGS)
    let streamed = false
    try {
      const [opened, after, changed] = await Promise.all([handle.stat(), lstat(absolute), directoryChanged()])
      if (changed || !opened.isFile() || !after.isFile()
        || fileIdentity(opened) !== fileIdentity(before) || fileIdentity(opened) !== fileIdentity(after)) {
        return respond(NOT_FOUND, 404)
      }
      request.signal.throwIfAborted()
      const signature = SIGNATURE[type]
      const versionMatches = query.get('v') === fileVersion(opened)
      if (query.has('v') && !versionMatches) options?.storage?.invalidateOriginalFiles?.(directory)
      const cacheControl = options?.cacheImmutable !== false && versionMatches ? PREVIEW_IMMUTABLE_CACHE : PREVIEW_NO_STORE
      if (thumb === '1' || width !== null) {
        const policy = versionMatches && options?.cacheImmutable === false
          ? PREVIEW_REVALIDATE : cacheControl
        const mode = thumb === '1' ? 'thumb' : 'display'
        const identity = originalFileIdentity(opened)
        const validatorKey = previewRenditionKey(JSON.stringify([absolute, identity, opened.ctimeMs]), mode)
        const known = options?.cache?.originalValidator(validatorKey)
        if (policy !== PREVIEW_NO_STORE && known && matchesIfNoneMatch(request.headers.get('if-none-match'), known.etag)) {
          options?.authorize?.()
          return new Response(null, { status: 304, headers: previewHeaders(known.type, policy, known.etag) })
        }
        // Network shares can report identical device and file numbers for different paths.
        const key = validatorKey
        const load = async (signal: AbortSignal): Promise<{ bytes: Buffer; type: string }> => {
          const unchanged = async () => {
            const [current, pathInfo, changed] = await Promise.all([handle.stat(), lstat(absolute), directoryChanged()])
            return !changed && pathInfo.isFile() && fileIdentity(pathInfo) === fileIdentity(opened)
              && originalFileIdentity(current) === identity && current.ctimeMs === opened.ctimeMs
              && originalFileIdentity(pathInfo) === identity && pathInfo.ctimeMs === opened.ctimeMs
          }
          const cached = await options?.cache?.get(key)
          signal.throwIfAborted()
          if (cached !== undefined) {
            if (!await unchanged()) throw new ChangedOriginals()
            return { bytes: cached, type: 'image/webp' }
          }
          const bytes = await handle.readFile({ signal })
          if (!bytes.subarray(0, signature.length).equals(signature)) throw new InvalidOriginal()
          let result: { bytes: Buffer; type: string }
          if (mode === 'display' && await displayFitsOriginal(bytes)) result = { bytes, type }
          else {
            try {
              result = { bytes: await encodePreviewWebp(bytes, mode === 'thumb' ? PREVIEW_THUMB_EDGE : PREVIEW_DISPLAY_EDGE,
                mode === 'thumb' ? 75 : 80, signal), type: 'image/webp' }
            } catch (_error: unknown) {
              signal.throwIfAborted()
              throw new InvalidOriginal()
            }
          }
          signal.throwIfAborted()
          if (!await unchanged()) throw new ChangedOriginals()
          if (result.type === 'image/webp') await options?.cache?.put(key, result.bytes)
          return result
        }
        const result = options?.cache
          ? await options.cache.originalWork(options.storage, key, mode, request.signal, load)
          : await load(request.signal)
        return preview(result.bytes, result.type, policy, validatorKey)
      }
      const prefix = Buffer.alloc(signature.length)
      const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0)
      if (bytesRead !== signature.length || !prefix.equals(signature)) return respond(INVALID_IMAGE, 422)
      request.signal.throwIfAborted()
      options?.authorize?.()
      if (request.method === 'HEAD') return respond('', 200, type, cacheControl)
      const stream = handle.createReadStream({ start: 0, end: opened.size - 1, signal: request.signal })
      const body = Readable.toWeb(stream, { strategy: { highWaterMark: 1 } }) as ReadableStream<Uint8Array>
      const response = respond(body, 200, type, cacheControl)
      streamed = true
      return response
    } finally {
      if (!streamed) await handle.close()
    }
  } catch (error: unknown) {
    request.signal.throwIfAborted()
    if (error instanceof InvalidOriginal) return respond(INVALID_IMAGE, 422)
    const vanished = error instanceof ChangedOriginals || classifyProductRootFailure(error) === 'missing'
      || (error instanceof Error && 'code' in error && error.code === 'ELOOP')
    return vanished ? respond(NOT_FOUND, 404) : respond(UNREADABLE, 503)
  }
}
