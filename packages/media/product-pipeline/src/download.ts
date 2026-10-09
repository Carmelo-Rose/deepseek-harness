/**
 * One-click ZIP of a published product set, so operators who cannot open the
 * output drive still receive 主图/SKU/images. Only the deliverable folders and
 * top-level files are archived; recovery records, publish stages, and backups
 * never leave the Host.
 * @module @deepseek-ai/dsh-product-pipeline/download
 */

import { createReadStream, type Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { Zip, ZipPassThrough } from 'fflate'

/** Host route answering one product's deliverable ZIP. */
export const PRODUCT_DOWNLOAD_PATH = '/api/product-pipeline/download'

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
          controller.error(error instanceof Error ? error : new Error(String(error)))
        }
      })()
    },
    pull() {
      capacity.pulled()
    },
    cancel() {
      consumerAbort.abort(new Error('product-pipeline: download cancelled'))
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
 * @returns the ZIP, 400 for an illegal path, or 404 when nothing is published yet.
 */
export async function handleProductDownloadHttp(
  request: Request,
  resolve: (relativePath: string) => { readonly detailFolder: string; readonly outputName: string },
): Promise<Response> {
  const relativePath = new URL(request.url).searchParams.get('relativePath') ?? ''
  let target
  try {
    if (relativePath.trim() === '') throw new Error('product-pipeline: relativePath is required')
    target = resolve(relativePath)
  } catch (error: unknown) {
    return new Response(error instanceof Error ? error.message : String(error), { status: 400 })
  }
  let files
  try {
    files = await listProductDeliverables(target.detailFolder)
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

/**
 * RFC 6266 attachment header for a non-ASCII product code.
 * @param name - archive base name, usually the published folder name.
 * @returns the `content-disposition` value.
 */
export function productZipDisposition(name: string): string {
  const fallback = name.replace(/[^\w.-]/gu, '_') || 'product-set'
  return `attachment; filename="${fallback}.zip"; filename*=UTF-8''${encodeURIComponent(`${name}.zip`)}`
}
