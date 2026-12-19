/**
 * ZIP download and raster-image preview of a published product set for operators
 * who cannot open the output drive. Only deliverable folders and top-level files
 * are exposed; recovery records, publish stages, and backups stay on the Host.
 * @module @deepseek-ai/dsh-product-pipeline/download
 */

import { createHash } from 'node:crypto'
import { createReadStream, type Dirent } from 'node:fs'
import { lstat, open, readFile, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { Zip, ZipPassThrough } from 'fflate'
import { encodePreviewWebp, matchesIfNoneMatch, PREVIEW_REVALIDATE, PREVIEW_THUMB_EDGE,
  previewRenditionKey, type PreviewRenditionCache } from './preview-cache.ts'
import type { PublishedSetIndex } from './published-sets.ts'

export { PublishedSetIndex } from './published-sets.ts'

/** Host route answering one product's deliverable ZIP. */
export const PRODUCT_DOWNLOAD_PATH = '/api/product-pipeline/download'

/** Host route listing and serving published raster images for preview. */
export const PRODUCT_PREVIEW_PATH = '/api/product-pipeline/preview'

/** Published folders that make up the deliverable. */
const DELIVERABLE_DIRS = ['主图', 'SKU', 'images']

/** Response queue ceiling before the producer waits for a pull. */
const RESPONSE_HIGH_WATER_MARK_BYTES = 1 << 16

/** One archived file. */
export interface ProductDeliverableFile {
  /** Forward-slash path inside the ZIP. */
  readonly entry: string
  readonly absolute: string
}

/**
 * List the deliverable files of one published product folder.
 * @param detailFolder - absolute published product folder.
 * @returns files in archive order; empty when nothing is published.
 */
export async function listProductDeliverables(detailFolder: string): Promise<readonly ProductDeliverableFile[]> {
  const top = await readDirectory(detailFolder)
  const files: ProductDeliverableFile[] = top
    .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
    .map(entry => ({ entry: entry.name, absolute: path.join(detailFolder, entry.name) }))
  for (const folder of DELIVERABLE_DIRS) {
    if (top.some(entry => entry.isDirectory() && entry.name === folder)) {
      await collect(path.join(detailFolder, folder), folder, files)
    }
  }
  return files
}

async function collect(absolute: string, entry: string, files: ProductDeliverableFile[]): Promise<void> {
  const children = (await readDirectory(absolute)).filter(child => !child.name.startsWith('.'))
  children.sort((left, right) => left.name.localeCompare(right.name, 'en', { numeric: true }))
  for (const child of children) {
    if (child.isDirectory()) await collect(path.join(absolute, child.name), `${entry}/${child.name}`, files)
    else if (child.isFile()) files.push({ entry: `${entry}/${child.name}`, absolute: path.join(absolute, child.name) })
  }
}

async function readDirectory(absolute: string): Promise<Dirent[]> {
  try {
    return await readdir(absolute, { withFileTypes: true })
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
}

/** Pull-driven wait so a slow browser bounds how much ZIP is buffered. */
class CapacityGate {
  private release: (() => void) | undefined

  async wait(controller: ReadableStreamDefaultController<Uint8Array>, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (controller.desiredSize === null || controller.desiredSize > 0) return
    await new Promise<void>((resolve) => {
      const done = (): void => {
        this.release = undefined
        signal.removeEventListener('abort', done)
        resolve()
      }
      this.release = done
      signal.addEventListener('abort', done, { once: true })
    })
    signal.throwIfAborted()
  }

  pulled(): void {
    this.release?.()
  }
}

/**
 * Stream files as a stored (uncompressed) ZIP: JPEG and PNG are already
 * compressed, so deflating them would only spend Host CPU.
 * @param files - entries from {@link listProductDeliverables}.
 * @param signal - request cancellation.
 * @returns the archive byte stream; a read failure errors it rather than shipping a truncated set.
 */
export function streamProductDeliverablesZip(
  files: readonly ProductDeliverableFile[],
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const consumerAbort = new AbortController()
  const producerSignal = AbortSignal.any([signal, consumerAbort.signal])
  const capacity = new CapacityGate()
  let zip: Zip | undefined
  return new ReadableStream<Uint8Array>({
    start(controller) {
      // The session-log export archive opens its fflate callback the same way, but its
      // compression level, cancellation, and queue backpressure are caller-specific; a
      // shared seam here would cost more to maintain than these fourteen matched lines.
      /* jscpd:ignore-start */
      const archive = new Zip((error, data, final) => {
        if (error) {
          controller.error(error)
          return
        }
        if (data.byteLength > 0) controller.enqueue(data)
        if (final) controller.close()
      })
      /* jscpd:ignore-end */
      zip = archive
      void (async () => {
        try {
          for (const file of files) {
            const entry = new ZipPassThrough(file.entry)
            archive.add(entry)
            for await (const chunk of createReadStream(file.absolute, { signal: producerSignal })) {
              entry.push(chunk as Uint8Array, false)
              await capacity.wait(controller, producerSignal)
            }
            entry.push(new Uint8Array(), true)
          }
          archive.end()
        } catch (error: unknown) {
          archive.terminate()
          controller.error(error instanceof Error
            ? error
            : /* plain-error: local failure; no coded HarnessError contract. */ new Error(String(error)))
        }
      })()
    },
    pull() {
      capacity.pulled()
    },
    cancel() {
      consumerAbort.abort(/* plain-error: cancel constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('product-pipeline: download cancelled'))
      zip?.terminate()
    },
  }, {
    highWaterMark: RESPONSE_HIGH_WATER_MARK_BYTES,
    size: chunk => chunk.byteLength,
  })
}

/**
 * Answer one authenticated ZIP request.
 * @param request - `GET|HEAD ?relativePath=` with the product path relative to `sourceRoot`.
 * @param resolve - maps that path to its published folder; throws for paths outside the configured roots.
 * @param index - Optional tenant-owned output manifests.
 * @returns the ZIP, 400 for an illegal path, or 404 when nothing is published yet.
 */
export async function handleProductDownloadHttp(
  request: Request,
  resolve: (relativePath: string) => { readonly detailFolder: string; readonly outputName: string },
  index?: PublishedSetIndex,
): Promise<Response> {
  const relativePath = new URL(request.url).searchParams.get('relativePath') ?? ''
  let target
  try {
    if (relativePath.trim() === '') throw /* plain-error: handleProductDownloadHttp throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: relativePath is required')
    target = resolve(relativePath)
  } catch (error: unknown) {
    return new Response(error instanceof Error ? error.message : String(error), { status: 400 })
  }
  let files
  try {
    files = await (index?.list(target.detailFolder) ?? listProductDeliverables(target.detailFolder))
    if (index) {
      for (const file of files) {
        if (!await listedRegularFile(target.detailFolder, file.absolute)) throw /* plain-error: handleProductDownloadHttp throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Invalid published file')
      }
    }
  } catch {
    // The read error names the Host output path; keep it on the Host.
    return new Response('product-pipeline: published set is unreadable', { status: 500 })
  }
  if (files.length === 0) return new Response('product-pipeline: nothing is published for this product yet', { status: 404 })
  const headers = {
    'content-type': 'application/zip',
    'content-disposition': productZipDisposition(path.posix.basename(target.outputName)),
    'cache-control': 'no-store',
  }
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(streamProductDeliverablesZip(files, request.signal), { status: 200, headers })
}

function previewMime(entry: string): string | undefined {
  switch (path.posix.extname(entry).toLowerCase()) {
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.png': return 'image/png'
    case '.webp': return 'image/webp'
    default: return undefined
  }
}

function missingPath(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

/** Drop a Win32 extended-length prefix so a drive letter and a UNC path can be compared. */
function stripWindowsPrefix(value: string): string {
  if (value.startsWith('\\\\?\\UNC\\')) return `\\\\${value.slice(8)}`
  if (value.startsWith('\\\\?\\')) return value.slice(4)
  return value
}

function windowsPath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/u.test(value) || value.startsWith('\\\\')
}

/** Volume root with a trailing separator. `\\server\share` and `\\server\share\` are one root. */
function volumeRoot(value: string): string {
  const root = path.win32.parse(stripWindowsPrefix(value)).root.replaceAll('/', '\\')
  return root.endsWith('\\') ? root : `${root}\\`
}

function previewRelative(root: string, target: string, win32: boolean): string {
  if (!win32) return path.posix.relative(root, target)
  return path.win32.relative(stripWindowsPrefix(root).toLowerCase(), stripWindowsPrefix(target).toLowerCase())
}

function relativeEscapes(relative: string, win32: boolean): boolean {
  const separator = win32 ? '\\' : '/'
  const absolute = win32 ? path.win32.isAbsolute(relative) : path.posix.isAbsolute(relative)
  return relative === '' || relative === '..' || relative.startsWith(`..${separator}`) || absolute
}

/**
 * Rewrite a drive-letter path and a UNC path onto one root when `mapped` is that drive's volume.
 * @param root - realpath of the published folder.
 * @param target - realpath of the listed file.
 * @param mapped - realpath of the drive-letter root.
 * @returns both paths on the UNC or drive root, or undefined when they are different volumes.
 */
function sameWindowsVolume(root: string, target: string, mapped: string): { root: string; target: string } | undefined {
  const directory = stripWindowsPrefix(root)
  const file = stripWindowsPrefix(target)
  const dirRoot = volumeRoot(directory)
  const fileRoot = volumeRoot(file)
  const mappedRoot = volumeRoot(mapped)
  if (/^[A-Za-z]:\\$/u.test(dirRoot) && mappedRoot.toLowerCase() === fileRoot.toLowerCase()) {
    return { root: mappedRoot + directory.slice(path.win32.parse(directory).root.length), target: file }
  }
  if (/^[A-Za-z]:\\$/u.test(fileRoot) && mappedRoot.toLowerCase() === dirRoot.toLowerCase()) {
    return { root: directory, target: mappedRoot + file.slice(path.win32.parse(file).root.length) }
  }
  return undefined
}

/**
 * Whether the resolved file sits outside the resolved published folder.
 * Drive-letter, UNC, and `\\?\` forms of one volume do not count as an escape.
 * @param root - realpath of the published folder.
 * @param target - realpath of the listed file.
 * @returns true when the file is not strictly inside that folder.
 */
async function resolvedPreviewEscapes(root: string, target: string): Promise<boolean> {
  const win32 = windowsPath(root) || windowsPath(target)
  if (!relativeEscapes(previewRelative(root, target, win32), win32)) return false
  if (!win32) return true
  const dirRoot = volumeRoot(root)
  const fileRoot = volumeRoot(target)
  if (dirRoot.toLowerCase() === fileRoot.toLowerCase()) return true
  let drive: string | undefined
  if (/^[A-Za-z]:\\$/u.test(dirRoot)) drive = dirRoot
  else if (/^[A-Za-z]:\\$/u.test(fileRoot)) drive = fileRoot
  if (drive === undefined) return true
  let mapped: string
  try {
    mapped = await realpath(drive)
  } catch (_error: unknown) {
    // The drive root could not be resolved, so the two forms are not one volume.
    return true
  }
  const aligned = sameWindowsVolume(root, target, mapped)
  if (aligned === undefined) return true
  return relativeEscapes(previewRelative(aligned.root, aligned.target, true), true)
}

/**
 * Whether `absolute` is a regular file lexically inside `root` with no junction along the path.
 * @param root - published folder that listing already read.
 * @param absolute - listed file path joined under that folder.
 * @returns false when a segment is a junction or the final entry is not a file.
 */
async function listedRegularFile(root: string, absolute: string): Promise<boolean> {
  const relative = path.relative(root, absolute)
  // path.join of a listed entry stays inside the published folder.
  /* v8 ignore next -- joined preview entries cannot lexically leave the published folder */
  if (relativeEscapes(relative, relative.includes('\\'))) return false
  let current = root
  const segments = relative.split(path.sep)
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment)
    const info = await lstat(current)
    if (info.isSymbolicLink()) return false
    if (index === segments.length - 1 && !info.isFile()) return false
  }
  return true
}

/**
 * Answer an authenticated published-image preview request without changing product state.
 * @param request - `GET|HEAD ?relativePath=` lists image entries; `&file=` selects an exact listed entry.
 * @param resolve - validates the product path and returns its absolute published folder.
 * @param index - Optional tenant-owned output manifests.
 * @param cache - Shared thumbnail budget and full-resolution display validators.
 * @returns a JSON directory listing or image bytes; 400 for invalid paths, 404 for missing,
 * unlisted, non-raster, or escaping images, and 500 for unreadable output, without internal error paths.
 * A Windows drive letter, UNC path, and `\\?\` prefix for the same volume still return the image.
 * When `realpath` cannot resolve the volume, a listed regular file is returned only if no path
 * segment is a junction. Strip and display images require private revalidation. Direct file reads and unindexed listings disable caching.
 */
export async function handleProductPreviewHttp(
  request: Request,
  resolve: (relativePath: string) => { readonly detailFolder: string },
  index?: PublishedSetIndex,
  cache?: PreviewRenditionCache,
): Promise<Response> {
  const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  const respond = (body: BodyInit, status: number, mime = 'text/plain; charset=utf-8'): Response =>
    new Response(request.method === 'HEAD' ? null : body, {
      status, headers: { ...headers, 'content-type': mime },
    })
  const params = new URL(request.url).searchParams
  const relativePath = params.get('relativePath') ?? ''
  if (relativePath.trim() === '' || relativePath.includes('\0')) {
    return respond('product-pipeline: invalid relativePath', 400)
  }
  let target
  try {
    target = resolve(relativePath)
  } catch {
    // Resolver failures may contain Host paths; the HTTP response owns redaction.
    return respond('product-pipeline: invalid relativePath', 400)
  }
  const entry = params.get('file')
  const thumb = params.get('thumb')
  const display = params.get('display')
  if (display !== null && (display !== '1' || entry === null || thumb !== null)) {
    return respond('product-pipeline: invalid display request', 400)
  }
  if (thumb !== null && (thumb !== '1' || entry === null)) return respond('product-pipeline: invalid thumbnail', 400)
  if (entry !== null && (entry.includes('\\') || entry.includes(':') || entry.includes('\0')
    || entry.split('/').some(segment => segment === '' || segment === '.' || segment === '..'))) {
    return respond('product-pipeline: invalid image path', 400)
  }
  try {
    const files = (await (index?.list(target.detailFolder) ?? listProductDeliverables(target.detailFolder)))
      .filter(file => previewMime(file.entry) !== undefined)
    if (entry === null) {
      if (files.length === 0) return respond('product-pipeline: no published images', 404)
      const listing = JSON.stringify({ directory: target.detailFolder, files: files.map(file => file.entry) })
      if (!index) return respond(listing, 200, 'application/json; charset=utf-8')
      index.authorize(target.detailFolder)
      const etag = '"' + createHash('sha256').update(listing).digest('hex') + '"'
      const listingHeaders = { ...headers, 'content-type': 'application/json; charset=utf-8', 'cache-control': PREVIEW_REVALIDATE, etag }
      if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers: listingHeaders })
      return new Response(request.method === 'HEAD' ? null : listing, { headers: listingHeaders })
    }
    const file = files.find(file => file.entry === entry)
    if (file === undefined) return respond('product-pipeline: image not found', 404)
    // realpath refuses a junction swapped in after listing. A mapped volume may reject
    // realpath, or return a drive letter and a UNC or \\?\ path for one volume; those still
    // match. When realpath cannot resolve the volume, read the listed path only if no
    // segment is a junction.
    let canonical = file.absolute
    try {
      const directory = await realpath(target.detailFolder)
      const absolute = await realpath(file.absolute)
      if (await resolvedPreviewEscapes(directory, absolute)) return respond('product-pipeline: image not found', 404)
      canonical = absolute
    } catch (error: unknown) {
      if (missingPath(error)) throw error
      if (!(await listedRegularFile(target.detailFolder, file.absolute))) {
        return respond('product-pipeline: image not found', 404)
      }
    }
    if (thumb === '1' || display === '1') {
      const handle = await open(canonical, 'r')
      try {
        const info = await handle.stat({ bigint: true })
        if (!info.isFile()) return respond('product-pipeline: image not found', 404)
        const identity = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
        // Keep long detail sheets pixel-identical. Only the digest is retained for full images.
        const strip = thumb === '1'
        const key = previewRenditionKey(JSON.stringify(['output', canonical, identity]), strip ? 'thumb' : 'display')
        const mime = strip ? 'image/webp' : previewMime(file.entry)
        if (!mime) return respond('product-pipeline: image not found', 404)
        const condition = request.headers.get('if-none-match')
        const known = cache?.originalValidator(key)
        const unchanged = known && matchesIfNoneMatch(condition, known.etag)
        const cached = strip && !unchanged ? await cache?.get(key) : undefined
        request.signal.throwIfAborted()
        let bytes = cached
        if (!unchanged && !bytes) {
          const source = await handle.readFile({ signal: request.signal })
          bytes = strip ? await encodePreviewWebp(source, PREVIEW_THUMB_EDGE, 75) : source
        }
        const current = await lstat(canonical, { bigint: true })
        if (!current.isFile() || [current.dev, current.ino, current.size, current.mtimeNs, current.ctimeNs].join(':') !== identity
          || !await listedRegularFile(target.detailFolder, file.absolute)) return respond('product-pipeline: image not found', 404)
        index?.authorize(target.detailFolder)
        request.signal.throwIfAborted()
        const imageHeaders = { ...headers, 'content-type': mime, 'cache-control': PREVIEW_REVALIDATE, etag: known?.etag ?? '' }
        if (!bytes) return new Response(null, { status: 304, headers: imageHeaders })
        if (strip && !cached) await cache?.put(key, bytes)
        request.signal.throwIfAborted()
        index?.authorize(target.detailFolder)
        imageHeaders.etag = '"' + createHash('sha256').update(bytes).digest('hex') + '"'
        cache?.rememberOriginal(key, imageHeaders.etag, mime)
        if (matchesIfNoneMatch(condition, imageHeaders.etag)) return new Response(null, { status: 304, headers: imageHeaders })
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), { headers: imageHeaders })
      } finally {
        await handle.close()
      }
    }
    // Read before returning headers so an unreadable file is a 500, not a truncated 200.
    const bytes = await readFile(canonical, { signal: request.signal })
    index?.authorize(target.detailFolder)
    return respond(bytes, 200, previewMime(file.entry))
  } catch (error: unknown) {
    if (missingPath(error)) return respond('product-pipeline: image not found', 404)
    return respond('product-pipeline: published images are unreadable', 500)
  }
}

/**
 * RFC 6266 attachment header for a non-ASCII product code.
 * @param name - archive base name, usually the published folder name.
 * @returns the `content-disposition` value.
 */
export function productZipDisposition(name: string): string {
  const fallback = name.replace(/[^\w.-]/gu, '_') || 'product-set'
  return `attachment; filename="${fallback}.zip"; filename*=UTF-8''${encodeURIComponent(`${name}.zip`)}`
}
