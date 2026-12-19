/**
 * Browser-uploaded originals for deployments that cannot mount the shared
 * source drive. Bytes stream into a hidden per-upload folder beside the
 * product's `原图/`; a commit swaps the whole set in, so a run never reads a
 * half-uploaded folder and a re-upload replaces the previous originals.
 * @module @deepseek-ai/dsh-product-pipeline/upload
 */

import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { originalImageType } from './original-image.ts'
import { atomicPublish } from './publish.ts'

/** Host route receiving one original per POST. */
export const PRODUCT_UPLOAD_PATH = '/api/product-pipeline/upload'

/** Default per-file upload ceiling in bytes. */
export const DEFAULT_MAX_UPLOAD_BYTES = 50 * 1024 * 1024

/** Default originals accepted for one product code. */
export const DEFAULT_MAX_UPLOAD_FILES = 60

const UPLOAD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
const UNSAFE_SEGMENT = /[\\/:*?"<>|]/u
const MAX_CODE_LENGTH = 100
const MAX_NAME_LENGTH = 200

/** True when a name would leave its folder or is not portable across Host filesystems. */
function isUnsafeSegment(value: string): boolean {
  return UNSAFE_SEGMENT.test(value) || value.split('').some(char => char.charCodeAt(0) < 0x20)
}

/** Per-file and per-product upload ceilings. */
export interface ProductUploadLimits {
  readonly maxFileBytes: number
  readonly maxFiles: number
}

/** A rejected upload with the HTTP status the route answers. */
export class ProductUploadError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param message - operator-facing reason without Host paths.
   * @param status - HTTP status for the upload route.
   */
  constructor(message: string, readonly status: 400 | 409 | 413 = 400) {
    super(message)
    this.name = 'ProductUploadError'
  }
}

/**
 * Validate one product code as a single folder name below the upload folder.
 * @param code - operator-typed product code.
 * @returns the trimmed code.
 */
export function assertProductCode(code: string): string {
  const trimmed = code.trim()
  if (trimmed === '' || trimmed.length > MAX_CODE_LENGTH || trimmed.startsWith('.')
    || trimmed === '原图' || isUnsafeSegment(trimmed)) {
    throw new ProductUploadError('product-pipeline: product code must be one folder name')
  }
  return trimmed
}

/**
 * Validate the browser-generated upload batch id.
 * @param uploadId - lowercase UUID chosen by the browser for one batch.
 * @returns the same id.
 */
export function assertUploadId(uploadId: string): string {
  if (!UPLOAD_ID_PATTERN.test(uploadId)) throw new ProductUploadError('product-pipeline: uploadId must be a UUID')
  return uploadId
}

/**
 * Validate one original's file name.
 * @param name - browser file name, without any folder part.
 * @returns the same name.
 */
export function assertUploadName(name: string): string {
  if (name === '' || name.length > MAX_NAME_LENGTH || name.startsWith('.') || isUnsafeSegment(name)
    || path.basename(name) !== name || originalImageType(name) === undefined) {
    throw new ProductUploadError('product-pipeline: upload must be one JPG/JPEG/PNG file name')
  }
  return name
}

/**
 * Hidden staging folder for one upload batch.
 * @param productFolder - absolute product folder below the upload folder.
 * @param uploadId - validated batch id.
 * @returns the staging directory beside `原图/`.
 */
export function uploadStagingDir(productFolder: string, uploadId: string): string {
  return path.join(productFolder, `.upload-${uploadId}`)
}

/**
 * Stream one original into its batch folder, replacing a same-named file of
 * that batch. Oversized bodies are cut off and leave nothing behind.
 * @param stagingDir - batch folder from {@link uploadStagingDir}.
 * @param name - validated file name.
 * @param chunks - request body.
 * @param maxBytes - per-file ceiling.
 * @param signal - request cancellation.
 * @returns bytes written.
 */
export async function writeUploadedFile(
  stagingDir: string,
  name: string,
  chunks: AsyncIterable<Uint8Array>,
  maxBytes: number,
  signal: AbortSignal,
): Promise<number> {
  await mkdir(stagingDir, { recursive: true })
  const part = path.join(stagingDir, `.${name}.${randomUUID()}.part`)
  const handle = await open(part, 'wx')
  let written = 0
  let closed = false
  try {
    for await (const chunk of chunks) {
      signal.throwIfAborted()
      written += chunk.byteLength
      if (written > maxBytes) {
        throw new ProductUploadError(`product-pipeline: upload exceeds ${String(maxBytes)} bytes`, 413)
      }
      await handle.write(chunk)
    }
    if (written === 0) throw new ProductUploadError('product-pipeline: upload is empty')
    await handle.close()
    closed = true
    await rename(part, path.join(stagingDir, name))
    return written
  } catch (error: unknown) {
    if (!closed) await handle.close().catch(() => {})
    await rm(part, { force: true })
    throw error
  }
}

/**
 * Replace `原图/` with one finished batch.
 * @param productFolder - absolute product folder below the upload folder.
 * @param uploadId - validated batch id.
 * @param maxFiles - per-product ceiling.
 * @returns how many originals were published.
 */
export async function commitUploadedOriginals(
  productFolder: string,
  uploadId: string,
  maxFiles: number,
): Promise<number> {
  const stagingDir = uploadStagingDir(productFolder, uploadId)
  let entries
  try {
    entries = await readdir(stagingDir, { withFileTypes: true })
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new ProductUploadError('product-pipeline: upload batch has no files')
    }
    throw error
  }
  const originals = entries.filter(entry => entry.isFile() && !entry.name.startsWith('.')
    && originalImageType(entry.name) !== undefined)
  if (originals.length === 0) throw new ProductUploadError('product-pipeline: upload batch has no files')
  if (originals.length > maxFiles) {
    throw new ProductUploadError(`product-pipeline: upload batch exceeds ${String(maxFiles)} files`)
  }
  // The run rejects duplicate stems (`a.jpg` + `a.png`); refuse them before
  // they replace a working set of originals.
  const stems = new Set<string>()
  for (const entry of originals) {
    const stem = path.basename(entry.name, path.extname(entry.name)).toLocaleLowerCase()
    if (stems.has(stem)) throw new ProductUploadError(`product-pipeline: duplicate original name: ${stem}`)
    stems.add(stem)
  }
  const kept = new Set(originals.map(entry => entry.name))
  await Promise.all(entries.filter(entry => !kept.has(entry.name))
    .map(entry => rm(path.join(stagingDir, entry.name), { recursive: true, force: true })))
  await atomicPublish(stagingDir, path.join(productFolder, '原图'))
  return originals.length
}

/**
 * Drop an unfinished batch.
 * @param productFolder - absolute product folder below the upload folder.
 * @param uploadId - validated batch id.
 */
export async function discardUploadedOriginals(productFolder: string, uploadId: string): Promise<void> {
  await rm(uploadStagingDir(productFolder, uploadId), { recursive: true, force: true })
}

/** JSON body of the upload route. */
export type ProductUploadHttpResult =
  | { readonly ok: true; readonly value: { readonly bytes: number } }
  | { readonly ok: false; readonly error: { readonly message: string } }

/** Resolution of one upload request's product folder. */
export interface ProductUploadTarget {
  /** Absolute product folder for a validated code. */
  readonly productFolder: (code: string) => string
  readonly limits: ProductUploadLimits
}

/**
 * Handle one authenticated original upload.
 * @param target - folder resolution and limits from the kernel config.
 * @param request - `POST ?code=&uploadId=&name=` with an octet-stream body.
 * @returns JSON {@link ProductUploadHttpResult}.
 */
export async function handleProductUploadHttp(target: ProductUploadTarget, request: Request): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } })
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== 'application/octet-stream') {
    return new Response('content type must be application/octet-stream', { status: 415 })
  }
  const query = new URL(request.url).searchParams
  try {
    const code = assertProductCode(query.get('code') ?? '')
    const uploadId = assertUploadId(query.get('uploadId') ?? '')
    const name = assertUploadName(query.get('name') ?? '')
    const bytes = await writeUploadedFile(
      uploadStagingDir(target.productFolder(code), uploadId),
      name,
      requestBodyChunks(request.body),
      target.limits.maxFileBytes,
      request.signal,
    )
    return uploadJson({ ok: true, value: { bytes } }, 200)
  } catch (error: unknown) {
    // Only validation reasons reach the browser: filesystem errors carry Host paths.
    if (error instanceof ProductUploadError) return uploadJson({ ok: false, error: { message: error.message } }, error.status)
    return uploadJson({ ok: false, error: { message: 'product-pipeline: upload failed on the Host' } }, 500)
  }
}

function uploadJson(result: ProductUploadHttpResult, status: number): Response {
  return new Response(JSON.stringify(result), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

// A `ReadableStream` body drained as byte chunks is the standard adapter shape, and
// `client/file-upload` keeps its copy package-private. A shared util package would
// cost more to maintain than these ten lines save.
/* jscpd:ignore-start */
async function* requestBodyChunks(body: ReadableStream<Uint8Array> | null): AsyncIterable<Uint8Array> {
  if (body === null) return
  const reader = body.getReader()
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) return
      yield chunk.value
    }
  } finally {
    reader.releaseLock()
  }
}
/* jscpd:ignore-end */
