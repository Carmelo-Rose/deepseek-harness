/**
 * Authenticated previews of a product's source images.
 * A brand path reads that product's immediate `原图/` folder.
 * `【商品套图-原图-运营】/<code>` reads image files directly in that browse-root child.
 */
import { constants, type Stats } from 'node:fs'
import { lstat, open, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { CANDIDATE_MAX_DEPTH, classifyProductRootFailure } from './candidates.ts'
import { originalImageType } from './original-image.ts'
import {
  PREVIEW_DISPLAY_EDGE, PREVIEW_IMMUTABLE_CACHE, PREVIEW_NO_STORE, PREVIEW_THUMB_EDGE,
  displayFitsOriginal, encodePreviewWebp, fileVersion, originalFileIdentity, previewRenditionKey,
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
async function originalsDirectoryIdentity(root: string, rootInfo: Stats, segments: readonly string[]): Promise<string | undefined> {
  if (!rootInfo.isDirectory()) return undefined
  let current = root
  const identities = [fileIdentity(rootInfo)]
  for (const segment of segments) {
    current = path.join(current, segment)
    const info = await lstat(current)
    if (!info.isDirectory()) return undefined
    identities.push(fileIdentity(info))
  }
  return identities.join('/')
}

/** Host-owned options for one original-preview route. */
export interface ProductOriginalPreviewOptions {
  /**
   * Reuses encoded thumbnails and display renditions.
   * Omitted means every encoded request is produced again; responses stay correct.
   */
  cache?: PreviewRenditionCache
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
 * `&v=` equal to that file's version allows a private immutable browser cache.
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
    const directoryIdentity = await originalsDirectoryIdentity(root, rootInfo, directorySegments)
    if (directoryIdentity === undefined) return respond(NOT_FOUND, 404)
    const directoryChanged = async (): Promise<boolean> =>
      await originalsDirectoryIdentity(root, await stat(root), directorySegments) !== directoryIdentity
    if (file === null) {
      const entries = await readdir(directory, { withFileTypes: true })
      if (await directoryChanged()) return respond(NOT_FOUND, 404)
      request.signal.throwIfAborted()
      const names = entries.filter(entry => entry.isFile() && isVisibleImageName(entry.name))
        .map(entry => entry.name).sort(compareNames)
      const files: string[] = []
      const versions: Record<string, string> = {}
      for (const name of names) {
        const info = await lstat(path.join(directory, name))
        if (!info.isFile()) continue
        files.push(name)
        versions[name] = fileVersion(info)
      }
      if (await directoryChanged()) return respond(NOT_FOUND, 404)
      request.signal.throwIfAborted()
      return respond(JSON.stringify({ files, versions }), 200, 'application/json; charset=utf-8')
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
      const cacheControl = query.get('v') === fileVersion(opened) ? PREVIEW_IMMUTABLE_CACHE : PREVIEW_NO_STORE
      if (thumb === '1' || width !== null) {
        const bytes = await handle.readFile({ signal: request.signal })
        if (!bytes.subarray(0, signature.length).equals(signature)) return respond(INVALID_IMAGE, 422)
        const mode = thumb === '1' ? 'thumb' : 'display'
        const key = previewRenditionKey(originalFileIdentity(opened), mode)
        const cached = await options?.cache?.get(key)
        if (cached !== undefined) {
          request.signal.throwIfAborted()
          return respond(new Uint8Array(cached), 200, 'image/webp', cacheControl)
        }
        if (mode === 'display' && await displayFitsOriginal(bytes)) {
          request.signal.throwIfAborted()
          return respond(bytes, 200, type, cacheControl)
        }
        try {
          const image = await encodePreviewWebp(bytes, mode === 'thumb' ? PREVIEW_THUMB_EDGE : PREVIEW_DISPLAY_EDGE, mode === 'thumb' ? 75 : 80)
          request.signal.throwIfAborted()
          await options?.cache?.put(key, image)
          return respond(new Uint8Array(image), 200, 'image/webp', cacheControl)
        } catch (_error: unknown) {
          request.signal.throwIfAborted()
          return respond(INVALID_IMAGE, 422)
        }
      }
      const prefix = Buffer.alloc(signature.length)
      const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0)
      if (bytesRead !== signature.length || !prefix.equals(signature)) return respond(INVALID_IMAGE, 422)
      request.signal.throwIfAborted()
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
    const vanished = classifyProductRootFailure(error) === 'missing'
      || (error instanceof Error && 'code' in error && error.code === 'ELOOP')
    return vanished ? respond(NOT_FOUND, 404) : respond(UNREADABLE, 503)
  }
}
