/**
 * Authenticated previews of a product's source images.
 * A brand path reads that product's immediate `原图/` folder.
 * `【商品套图-原图-运营】/<code>` reads image files directly in that browse-root child.
 */
import { constants, type Stats } from 'node:fs'
import { lstat, open, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import sharp from 'sharp'
import { CANDIDATE_MAX_DEPTH, classifyProductRootFailure } from './candidates.ts'
import { originalImageType } from './original-image.ts'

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

/**
 * List or serve originals without scanning other products or changing product state.
 * @param request - `GET|HEAD ?relativePath=` lists names, `&file=` selects a source, and `&thumb=1` requests its thumbnail.
 * @param sourceRoot - configured source directory on the Host.
 * @param browseFolders - configured business folders. An empty list uses the source root.
 * @param operationsRoot - absolute `【商品套图-原图-运营】` folder. Omitted leaves that path unread.
 * @returns JSON containing `files`, original JPEG/PNG bytes, or a WebP thumbnail.
 * Unreadable sources return 503, absent or excluded files 404, invalid queries 400 and invalid image data 422.
 */
export async function handleProductOriginalPreviewHttp(
  request: Request,
  sourceRoot: string,
  browseFolders: readonly string[],
  operationsRoot?: string,
): Promise<Response> {
  request.signal.throwIfAborted()
  const respond = (body: BodyInit, status: number, type = 'text/plain; charset=utf-8'): Response =>
    new Response(request.method === 'HEAD' ? null : body, {
      status, headers: { 'content-type': type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
    })
  const query = new URL(request.url).searchParams
  const segments = (query.get('relativePath') ?? '').split('/')
  const file = query.get('file')
  const thumb = query.get('thumb')
  if (segments.some(segment => !isPathSegment(segment)) || (file !== null && !isPathSegment(file))
    || (thumb !== null && (thumb !== '1' || file === null))) {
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
      const files = entries.filter(entry => entry.isFile() && isVisibleImageName(entry.name))
        .map(entry => entry.name).sort(compareNames)
      return respond(JSON.stringify({ files }), 200, 'application/json; charset=utf-8')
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
      if (thumb === '1') {
        const bytes = await handle.readFile({ signal: request.signal })
        if (!bytes.subarray(0, signature.length).equals(signature)) return respond(INVALID_IMAGE, 422)
        try {
          const image = await sharp(bytes).rotate().resize({ width: 240, height: 240, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 75 }).toBuffer()
          request.signal.throwIfAborted()
          return respond(image, 200, 'image/webp')
        } catch (_error: unknown) {
          request.signal.throwIfAborted()
          return respond(INVALID_IMAGE, 422)
        }
      }
      const prefix = Buffer.alloc(signature.length)
      const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0)
      if (bytesRead !== signature.length || !prefix.equals(signature)) return respond(INVALID_IMAGE, 422)
      request.signal.throwIfAborted()
      if (request.method === 'HEAD') return respond('', 200, type)
      const stream = handle.createReadStream({ start: 0, end: opened.size - 1, signal: request.signal })
      const body = Readable.toWeb(stream, { strategy: { highWaterMark: 1 } }) as ReadableStream<Uint8Array>
      const response = respond(body, 200, type)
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
