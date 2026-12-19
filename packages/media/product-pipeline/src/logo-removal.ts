/**
 * Folder batches keep originals and repairs under `logoStoreDir`.
 * Image2 owns storage for its admitted attachments and returned results.
 * A flat surround is repaired in-process. A textured surround calls the
 * injected inpainter, which production wires to the LaMa workflow.
 * One configurable concurrency limit is shared by every batch in this process,
 * so logo repair does not pile onto the same ComfyUI GPU as product images.
 * Upload names keep relative paths directly under the export folder.
 * Both submission operations leave uncertain images unchanged and report them as failed.
 * @module @deepseek-ai/dsh-product-pipeline/logo-removal
 */

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import sharp from 'sharp'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { ImageLogoRemoval } from '@deepseek-ai/dsh-image-generation'
import { SessionId, type SessionId as SessionIdBrand } from '@deepseek-ai/dsh-session/types'
import type { ComfyClient } from './comfyui.ts'
import { runLogoInpaint } from './comfyui.ts'
import { productZipDisposition, streamProductDeliverablesZip, type ProductDeliverableFile } from './download.ts'
import { matchesIfNoneMatch, PREVIEW_REVALIDATE } from './preview-cache.ts'
import { logoRemovalPageHtml } from './logo-page.ts'
import { readLogoRemovalPublication } from './logo-removal-publication.ts'
import type { LogoRemovalPublication } from './types.ts'
import {
  boxesDisagree, countLogoRed, decodeLogoRaster, detectLogo, encodeLogoMask, encodeLogoRaster,
  pixelFromRelative, repairLogo,
  type LogoCrop, type LogoCropInpainter, type LogoRaster, type LogoRelativeBox,
} from './logo-pixels.ts'

/** Document path of the batch page and its JSON operations. */
export const LOGO_REMOVAL_PATH = '/api/product-pipeline/logo-removal'

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

const boxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
}).strict()

const itemSchema = z.object({
  id: z.string().regex(ID_PATTERN),
  name: z.string().min(1),
  index: z.number().int().nonnegative(),
  ignored: z.boolean(),
  uncertain: z.boolean(),
  manual: z.boolean(),
  verdict: z.enum(['has-logo', 'no-logo', 'needs-confirm', 'ignored']),
  box: boxSchema.nullable(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  format: z.enum(['png', 'jpeg']).nullable(),
  status: z.enum(['pending', 'queued', 'processing', 'done', 'failed', 'skipped']),
  error: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
}).strict()

const batchSchema = z.object({
  id: z.string().regex(ID_PATTERN),
  phase: z.enum(['draft', 'running', 'done']),
  items: z.array(itemSchema),
  image2Ids: z.array(z.string()),
}).strict()

type ItemRecord = z.infer<typeof itemSchema>
type BatchRecord = z.infer<typeof batchSchema>

/** Limits and the LaMa stand-in for one Host. */
export interface LogoRemovalOptions {
  /** Absolute directory of batch folders. Originals and results are written here. */
  readonly storeDir: string
  /** Optional absolute root; results export to <outputDir>/<relative upload name>. Omitted keeps only the stored result. */
  readonly outputDir?: string | undefined
  /** Logo repairs in flight in this process. Defaults belong to Config; 1 keeps the GPU serial. */
  readonly concurrency: number
  /** Seconds charged per repaired image before any image in the batch has finished. */
  readonly secondsPerImage: number
  /** Image files accepted in one batch. */
  readonly maxImages: number
  /** Bytes accepted for one uploaded file. */
  readonly maxFileBytes: number
  /**
   * Textured-surround filler. Omitted means a textured image fails that one
   * item and names the missing ComfyUI configuration. Tests pass a fake.
   */
  readonly inpaint?: LogoCropInpainter
}

/** One image as the page lists it. `needs-confirm` rows come first. */
export interface LogoRemovalItemView {
  readonly id: string
  readonly name: string
  readonly index: number
  readonly ignored: boolean
  readonly verdict: ItemRecord['verdict']
  readonly box: LogoRelativeBox | null
  readonly width: number
  readonly height: number
  readonly status: ItemRecord['status']
  readonly error?: string
}

/** Batch progress the page polls. */
export interface LogoRemovalBatchView {
  readonly id: string
  readonly phase: BatchRecord['phase']
  readonly items: readonly LogoRemovalItemView[]
  readonly processCount: number
  readonly estimateMinutes: number
  readonly completedCount: number
  readonly totalCount: number
  readonly remainingMinutes: number
  readonly watermark: 'reserved'
  readonly concurrency: number
  readonly secondsPerImage: number
  /** Export directory, or the batch store directory when export is not configured. */
  readonly outputDir: string
}

/** A rejected logo-removal request. */
export class LogoRemovalError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param message - reason safe to show a tenant. No Host path.
   * @param status - HTTP status.
   * @param code - stable code the page can translate.
   * @param limit - batch image ceiling, present for `too-many-images`.
   */
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413 | 500,
    readonly code: string,
    readonly limit?: number,
  ) {
    super(message)
    this.name = 'LogoRemovalError'
  }
}

/**
 * Build the production inpainter. It uploads the crop the repair step already
 * cut to about three times the box, runs `logo-inpaint.json`, and returns RGBA
 * of that same crop.
 * @param client - resolved ComfyUI client. The caller fails first when `comfyUrl` is missing.
 * @param workflowsDir - directory containing `logo-inpaint.json`.
 * @returns a crop inpainter.
 */
export function comfyLogoInpainter(client: ComfyClient, workflowsDir: string): LogoCropInpainter {
  return async (crop: LogoCrop, signal: AbortSignal): Promise<Uint8Array> => {
    const image = await encodeLogoRaster(crop.rgba, crop.width, crop.height, 'png')
    const mask = await encodeLogoMask(crop.mask, crop.width, crop.height)
    const bytes = await runLogoInpaint(client, workflowsDir, image, mask, signal)
    const decoded = await decodeLogoRaster(bytes)
    if (decoded.width !== crop.width || decoded.height !== crop.height) {
      throw /* plain-error: comfyLogoInpainter throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo inpaint changed the crop size')
    }
    return decoded.rgba
  }
}

/**
 * In-process batch queue. State is rewritten to `batch.json` before a tenant
 * can observe it, so leaving the page and opening it again reads the same batch.
 */
export class LogoRemovalService {
  private readonly batches = new Map<string, BatchRecord>()
  private readonly published = new Map<string, BatchRecord>()
  private readonly writes = new Map<string, Promise<void>>()
  private readonly workers = new Set<Promise<void>>()
  private readonly imageJobs = new Set<() => Promise<void>>()
  // Batch originals are immutable after upload. Keep only small JPEG previews in this service.
  private readonly previews = new Map<string, Promise<{ jpeg: Buffer; etag: string }>>()
  private readonly requests = new Set<Promise<Response>>()
  private readonly mutations = new Map<string, Promise<Response>>()
  private readonly ready: Promise<void>
  private readonly stopping = new AbortController()
  private failure: LogoRemovalError | undefined
  private closed = false

  /**
   * @param options - storage directory, concurrency, and optional LaMa stand-in.
   */
  constructor(private readonly options: LogoRemovalOptions) {
    this.ready = this.restore().catch((error: unknown) => { this.fail(error) })
  }

  /** Abort work, await requests and workers, then persist resumable items. Storage failure rejects close. */
  async close(): Promise<void> {
    this.closed = true
    this.stopping.abort()
    await this.ready
    await Promise.allSettled([...this.requests, ...this.workers])
    this.previews.clear()
    await Promise.allSettled(this.writes.values())
    if (this.failure !== undefined) throw this.failure
    for (const batch of this.batches.values()) await this.persist(batch)
  }

  /** Process an Image2 attachment through the same worker limit as folder batches. */
  readonly removeImage: ImageLogoRemoval['remove'] = async (input, callerSignal) => {
    const signal = AbortSignal.any([this.stopping.signal, callerSignal])
    await this.ready
    if (this.failure !== undefined) throw this.failure
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const cancel = (): void => {
        if (this.imageJobs.delete(run)) reject(this.failure ?? (signal.reason instanceof Error ? signal.reason : new DOMException('Logo removal aborted', 'AbortError')))
      }
      const run = async (): Promise<void> => {
        signal.removeEventListener('abort', cancel)
        try {
          signal.throwIfAborted()
          const needsPng = input.mediaType !== 'image/png' && input.mediaType !== 'image/jpeg'
          const source = needsPng ? await sharp(input.data).png().toBuffer() : input.data
          const raster = await decodeLogoRaster(source)
          signal.throwIfAborted()
          const detected = detectLogo(raster.rgba, raster.width, raster.height)
          if (detected?.uncertain === true) {
            throw new LogoRemovalError('Logo location is uncertain; image was not changed', 400, 'needs-confirm')
          }
          const data = detected === null ? source : await this.repairRaster(raster, detected.box, signal)
          signal.throwIfAborted()
          resolve({ data, mediaType: raster.format === 'png' ? 'image/png' : 'image/jpeg' })
        } catch (error: unknown) {
          reject(this.failure ?? (error instanceof LogoRemovalError
            ? error
            : /* plain-error: local failure; no coded HarnessError contract. */ new Error(
              safeReason(error),
              { cause: error },
            )))
        }
      }
      this.imageJobs.add(run)
      signal.addEventListener('abort', cancel, { once: true })
      this.kick()
    })
  }

  /**
   * Answer the page and its JSON operations.
   * @param request - GET/HEAD/POST on {@link LOGO_REMOVAL_PATH}.
   * @returns the HTML page, a committed JSON snapshot, an image file, or a ZIP.
   */
  fetch(request: Request): Promise<Response> {
    const batchId = request.method === 'POST' ? new URL(request.url).searchParams.get('batch') : null
    const previous = batchId === null ? undefined : this.mutations.get(batchId)
    const task = previous === undefined ? this.handle(request) : previous.then(() => this.handle(request))
    if (batchId !== null) this.mutations.set(batchId, task)
    this.requests.add(task)
    const release = (): void => {
      this.requests.delete(task)
      if (batchId !== null && this.mutations.get(batchId) === task) this.mutations.delete(batchId)
    }
    void task.then(release, release)
    return task
  }

  private async handle(request: Request): Promise<Response> {
    try {
      await this.ready
      if (this.failure !== undefined) throw this.failure
      if (this.closed) throw new LogoRemovalError('product-pipeline: logo removal is stopping', 409, 'stopping')
      const url = new URL(request.url)
      const op = url.searchParams.get('op') ?? 'page'
      if (request.method === 'HEAD' && op === 'page') {
        return new Response(null, {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'x-dsh-logo-max-images': String(this.options.maxImages),
          },
        })
      }
      if (request.method === 'GET' && op === 'page') {
        return new Response(logoRemovalPageHtml(LOGO_REMOVAL_PATH), { status: 200, headers: htmlHeaders() })
      }
      if (request.method === 'POST' && op === 'create') return jsonOk({ id: await this.create() })
      if (request.method === 'POST' && op === 'upload') {
        return jsonOk(await this.upload(requireId(url, 'batch'), url.searchParams.get('name') ?? '', request))
      }
      if (request.method === 'POST' && op === 'prepare') return jsonOk(await this.prepare(requireId(url, 'batch')))
      if (request.method === 'POST' && (op === 'submit' || op === 'auto-submit')) return jsonOk(await this.submit(requireId(url, 'batch')))
      if (request.method === 'GET' && op === 'status') return jsonOk(this.view(this.batch(requireId(url, 'batch'))))
      if (request.method === 'POST' && op === 'retry') return jsonOk(await this.retry(requireId(url, 'batch'), requireId(url, 'item')))
      if (request.method === 'GET' && op === 'file') {
        return await this.file(request, requireId(url, 'batch'), requireId(url, 'item'), url.searchParams.get('kind') ?? '')
      }
      if (request.method === 'GET' && op === 'zip') return this.zip(requireId(url, 'batch'), url.searchParams.get('ids') ?? '', request)
      if (request.method === 'POST' && op === 'image2') return jsonOk(await this.handToImage2(requireId(url, 'batch'), request))
      return jsonError(new LogoRemovalError('product-pipeline: unknown logo removal operation', 400, 'invalid-request'))
    } catch (error: unknown) {
      if (error instanceof LogoRemovalError) return jsonError(error)
      return jsonError(new LogoRemovalError('product-pipeline: logo removal failed on the Host', 500, 'host-failed'))
    }
  }

  private async restore(): Promise<void> {
    await mkdir(this.options.storeDir, { recursive: true })
    const entries = await readdir(this.options.storeDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue
      try {
        const raw = await readFile(path.join(this.options.storeDir, entry.name, 'batch.json'), 'utf8')
        const batch = batchSchema.parse(JSON.parse(raw))
        if (batch.id !== entry.name) throw /* plain-error: restore throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo batch id does not match its folder')
        for (const item of batch.items) {
          item.name = fileName(item.name)
          if (item.status === 'processing') item.status = 'queued'
          if (batch.phase !== 'draft' && item.verdict === 'needs-confirm' && item.status !== 'done') {
            item.status = 'failed'
            item.error = 'Logo location is uncertain; image was not changed'
          }
        }
        if (batch.phase !== 'draft') {
          batch.phase = batch.items.some(item => item.status === 'queued') ? 'running' : 'done'
        }
        this.batches.set(batch.id, batch)
      } catch (error: unknown) {
        // A damaged batch.json is skipped so one bad folder cannot block the page.
        /* v8 ignore next -- JSON.parse and zod throw Error instances */
        if (!(error instanceof Error)) throw error
      }
    }
    for (const batch of this.batches.values()) await this.persist(batch)
    this.kick()
  }

  private async create(): Promise<string> {
    const id = randomUUID()
    const batch: BatchRecord = { id, phase: 'draft', items: [], image2Ids: [] }
    this.batches.set(id, batch)
    await this.persist(batch)
    return id
  }

  private async upload(batchId: string, name: string, request: Request): Promise<{ readonly id: string; readonly ignored: boolean }> {
    const batch = this.batch(batchId)
    if (batch.phase !== 'draft') throw new LogoRemovalError('product-pipeline: this batch is already submitted', 409, 'already-submitted')
    const safe = fileName(name)
    if (batch.items.some(item => item.name.toLowerCase() === safe.toLowerCase())) {
      throw new LogoRemovalError('product-pipeline: file name is already in this batch', 409, 'duplicate-file')
    }
    const bytes = await readLimited(request, this.options.maxFileBytes)
    if (bytes.byteLength === 0) throw new LogoRemovalError('product-pipeline: upload is empty', 400, 'invalid-request')
    const kind = imageKind(bytes)
    const images = batch.items.filter(item => !item.ignored).length
    if (kind !== null && images >= this.options.maxImages) {
      throw new LogoRemovalError(
        `product-pipeline: a batch accepts at most ${String(this.options.maxImages)} images; split the upload`,
        413, 'too-many-images', this.options.maxImages,
      )
    }
    const item: ItemRecord = {
      id: randomUUID(), name: safe, index: batch.items.length, ignored: kind === null, uncertain: false,
      manual: false, verdict: kind === null ? 'ignored' : 'no-logo', box: null,
      width: 0, height: 0, format: kind, status: 'pending',
    }
    await mkdir(path.join(this.directory(batch.id), 'original'), { recursive: true })
    await writeFileAtomic(this.originalPath(batch.id, item.id), bytes, { mode: 0o644 })
    batch.items.push(item)
    await this.persist(batch)
    return { id: item.id, ignored: item.ignored }
  }

  private async prepare(batchId: string): Promise<LogoRemovalBatchView> {
    const batch = this.batch(batchId)
    if (batch.phase !== 'draft') return this.view(batch)
    for (const item of batch.items) {
      if (item.ignored || item.manual || item.format === null || (item.width > 0 && item.height > 0)) continue
      const bytes = await readFile(this.originalPath(batch.id, item.id))
      let raster
      try {
        raster = await decodeLogoRaster(bytes)
      } catch (error: unknown) {
        // A mislabeled file is ignored rather than failing the whole batch.
        // sharp rejects an unreadable image with Error.
        /* v8 ignore next -- sharp rejects an unreadable image with Error */
        if (!(error instanceof Error)) throw error
        item.ignored = true
        item.verdict = 'ignored'
        item.format = null
        continue
      }
      item.width = raster.width
      item.height = raster.height
      item.format = raster.format
      const found = detectLogo(raster.rgba, raster.width, raster.height)
      item.box = found?.box ?? null
      item.uncertain = found?.uncertain === true
      item.verdict = found === null ? 'no-logo' : 'has-logo'
    }
    assignVerdicts(batch.items)
    await this.persist(batch)
    return this.view(batch)
  }

  /**
   * Detect unprepared uploads, reject uncertain repairs, and queue repair or copy/export work.
   * @param batchId - draft batch from either submission operation.
   * @returns the committed batch after queueing, or its current view if already submitted.
   */
  private async submit(batchId: string): Promise<LogoRemovalBatchView> {
    const batch = this.batch(batchId)
    if (batch.phase !== 'draft') return this.view(batch)
    await this.prepare(batchId)
    for (const item of batch.items) {
      if (item.ignored) continue
      item.status = item.verdict === 'needs-confirm' ? 'failed' : 'queued'
      item.error = item.verdict === 'needs-confirm' ? 'Logo location is uncertain; image was not changed' : undefined
    }
    batch.phase = batch.items.some(entry => entry.status === 'queued') ? 'running' : 'done'
    await this.persist(batch)
    this.kick()
    return this.view(batch)
  }

  private async retry(batchId: string, itemId: string): Promise<LogoRemovalBatchView> {
    const batch = this.batch(batchId)
    const item = this.item(batch, itemId)
    if (item.verdict === 'needs-confirm') {
      throw new LogoRemovalError('Logo location is uncertain; image was not changed', 400, 'needs-confirm')
    }
    if (item.ignored || batch.phase === 'draft' || (item.status !== 'failed' && item.status !== 'processing' && item.status !== 'queued')) {
      throw new LogoRemovalError('product-pipeline: only failed images can be retried', 400, 'invalid-request')
    }
    if (item.status === 'processing' || item.status === 'queued') return this.view(batch)
    item.status = 'queued'
    item.error = undefined
    batch.phase = 'running'
    await this.persist(batch)
    this.kick()
    return this.view(batch)
  }

  private async handToImage2(batchId: string, request: Request): Promise<{ readonly count: number }> {
    const batch = this.batch(batchId)
    const body = parseJson(z.object({ ids: z.array(z.string().regex(ID_PATTERN)).min(1) }).strict(), await readText(request, 256 * 1024))
    const ready = body.ids.filter((id) => {
      const item = this.committed(batch.id).items.find(entry => entry.id === id)
      return item !== undefined && (item.status === 'done' || item.status === 'skipped')
    })
    if (ready.length === 0) throw new LogoRemovalError('product-pipeline: select a finished image first', 400, 'invalid-request')
    batch.image2Ids = ready
    await this.persist(batch)
    return { count: ready.length }
  }

  private async file(request: Request, batchId: string, itemId: string, kind: string): Promise<Response> {
    const batch = this.committed(this.batch(batchId).id)
    const item = this.item(batch, itemId)
    if (item.ignored || item.format === null) throw new LogoRemovalError('product-pipeline: this file is not an image', 404, 'not-found')
    if (kind === 'preview') {
      const file = this.originalPath(batch.id, item.id)
      const info = await stat(file, { bigint: true })
      const key = [batch.id, item.id, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
      let pending = this.previews.get(key)
      if (!pending) {
        pending = this.encodePreview(file)
        if (this.previews.size >= 32) this.previews.delete(this.previews.keys().next().value ?? '')
      }
      this.previews.delete(key)
      this.previews.set(key, pending)
      try {
        const { jpeg, etag } = await pending
        const headers = { 'content-type': 'image/jpeg', 'cache-control': PREVIEW_REVALIDATE, etag }
        if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers })
        return new Response(new Uint8Array(jpeg), { headers })
      } catch (error) {
        if (this.previews.get(key) === pending) this.previews.delete(key)
        throw error
      }
    }
    if (kind !== 'original' && kind !== 'result') throw new LogoRemovalError('product-pipeline: unknown file kind', 400, 'invalid-request')
    if (kind === 'result' && item.status !== 'done' && item.status !== 'skipped') {
      throw new LogoRemovalError('product-pipeline: this image has no result yet', 404, 'not-found')
    }
    const bytes = await readFile(kind === 'original' ? this.originalPath(batch.id, item.id) : this.resultPath(batch.id, item.id))
    const type = item.format === 'png' ? 'image/png' : 'image/jpeg'
    return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': type, 'cache-control': 'no-store' } })
  }

  private async encodePreview(file: string) {
    const source = await readFile(file)
    const jpeg = await sharp(source, { autoOrient: false }).resize({ width: 360, height: 360, fit: 'inside' })
      .jpeg({ quality: 80 }).toBuffer()
    return { jpeg, etag: '"' + createHash('sha256').update(jpeg).digest('hex') + '"' }
  }

  private kick(): void {
    if (this.closed || this.failure !== undefined) return
    while (this.workers.size < this.options.concurrency) {
      const imageJob = this.imageJobs.values().next().value
      const folderJob = imageJob === undefined ? this.claim() : undefined
      if (imageJob !== undefined) this.imageJobs.delete(imageJob)
      const work = folderJob === undefined ? imageJob?.() : this.runOne(folderJob.batch, folderJob.item)
      if (work === undefined) return
      const task = work.catch((error: unknown) => { this.fail(error) }).finally(() => {
        this.workers.delete(task)
        this.kick()
      })
      this.workers.add(task)
    }
  }

  private claim(): { batch: BatchRecord; item: ItemRecord } | undefined {
    for (const batch of this.batches.values()) {
      if (batch.phase !== 'running') continue
      const item = batch.items.find(entry => entry.status === 'queued')
      if (item === undefined) continue
      item.status = 'processing'
      return { batch, item }
    }
    return undefined
  }

  private async runOne(batch: BatchRecord, item: ItemRecord): Promise<void> {
    const started = Date.now()
    await this.persist(batch)
    try {
      this.stopping.signal.throwIfAborted()
      if (item.verdict === 'needs-confirm') throw /* plain-error: runOne throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo location is uncertain')
      if (!await this.hasResult(batch.id, item.id)) {
        const source = await readFile(this.originalPath(batch.id, item.id))
        let encoded: Uint8Array = source
        if (item.verdict !== 'no-logo') {
          if (item.box === null || item.format === null) throw /* plain-error: runOne throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo box is missing')
          const raster = await decodeLogoRaster(source)
          encoded = await this.repairRaster(raster, item.box, this.stopping.signal)
        }
        this.stopping.signal.throwIfAborted()
        await writeFileAtomic(await this.resultFile(batch.id, item.id), encoded, { mode: 0o644 })
      }
      this.stopping.signal.throwIfAborted()
      await this.exportResult(batch, item)
      this.stopping.signal.throwIfAborted()
      item.status = item.verdict === 'no-logo' ? 'skipped' : 'done'
      item.durationMs = item.verdict === 'no-logo' ? 0 : Date.now() - started
      item.error = undefined
    } catch (error: unknown) {
      if (this.closed || this.stopping.signal.aborted) {
        item.status = 'queued'
      } else {
        item.status = 'failed'
        item.error = safeReason(error)
        item.durationMs = Date.now() - started
      }
    }
    if (!batch.items.some(entry => entry.status === 'queued' || entry.status === 'processing')) batch.phase = 'done'
    await this.persist(batch)
  }

  private async repairRaster(raster: LogoRaster, relativeBox: LogoRelativeBox, signal: AbortSignal): Promise<Uint8Array> {
    signal.throwIfAborted()
    const box = pixelFromRelative(relativeBox, raster.width, raster.height)
    const repaired = await repairLogo(raster.rgba, raster.width, raster.height, box, this.inpaint, signal)
    signal.throwIfAborted()
    if (countLogoRed(repaired.rgba, raster.width, raster.height, box) > 0) {
      throw /* plain-error: inpaint throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo red remains inside the box')
    }
    return encodeLogoRaster(repaired.rgba, raster.width, raster.height, raster.format)
  }

  private get inpaint(): LogoCropInpainter {
    return this.options.inpaint ?? (() => Promise.reject(/* plain-error: view constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('product-pipeline: comfyUrl is not configured')))
  }

  private view(current: BatchRecord): LogoRemovalBatchView {
    const batch = this.committed(current.id)
    const active = batch.items.filter(item => !item.ignored)
    const processing = active.filter(item => item.verdict === 'has-logo')
    const remaining = batch.items.filter(item => item.status === 'queued' || item.status === 'processing').length
    const pace = observedSeconds(batch) ?? this.options.secondsPerImage
    const order = { 'needs-confirm': 0, 'has-logo': 1, 'no-logo': 2, ignored: 3 }
    const items = [...batch.items].sort((left, right) => order[left.verdict] - order[right.verdict] || left.index - right.index)
    return {
      id: batch.id,
      phase: batch.phase,
      items: items.map(item => ({
        id: item.id, name: item.name, index: item.index, ignored: item.ignored, verdict: item.verdict,
        box: item.box, width: item.width, height: item.height, status: item.status,
        ...(item.error === undefined ? {} : { error: item.error }),
      })),
      processCount: processing.length,
      estimateMinutes: minutesFor(processing.length, this.options.secondsPerImage, this.options.concurrency),
      completedCount: active.filter(item => item.status === 'done' || item.status === 'skipped' || item.status === 'failed').length,
      totalCount: active.length,
      remainingMinutes: minutesFor(remaining, pace, this.options.concurrency),
      watermark: 'reserved',
      concurrency: this.options.concurrency,
      secondsPerImage: this.options.secondsPerImage,
      outputDir: this.exportDirectory(batch.id),
    }
  }

  private batch(id: string): BatchRecord {
    const batch = this.batches.get(id)
    if (batch === undefined) throw new LogoRemovalError('product-pipeline: logo batch was not found', 404, 'not-found')
    return batch
  }

  private committed(id: string): BatchRecord {
    if (this.failure !== undefined) throw this.failure
    const batch = this.published.get(id)
    if (batch === undefined) throw new LogoRemovalError('product-pipeline: logo batch is not ready', 409, 'not-ready')
    return batch
  }

  private item(batch: BatchRecord, id: string): ItemRecord {
    const item = batch.items.find(entry => entry.id === id)
    if (item === undefined) throw new LogoRemovalError('product-pipeline: logo image was not found', 404, 'not-found')
    return item
  }

  private directory(batchId: string): string {
    return path.join(this.options.storeDir, batchId)
  }

  private originalPath(batchId: string, itemId: string): string {
    return path.join(this.directory(batchId), 'original', itemId)
  }

  private resultPath(batchId: string, itemId: string): string {
    return path.join(this.directory(batchId), 'result', itemId)
  }

  private async resultFile(batchId: string, itemId: string): Promise<string> {
    const directory = path.join(this.directory(batchId), 'result')
    await mkdir(directory, { recursive: true })
    return path.join(directory, itemId)
  }

  private async hasResult(batchId: string, itemId: string): Promise<boolean> {
    try {
      return (await stat(this.resultPath(batchId, itemId))).isFile()
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
      throw error
    }
  }

  private exportDirectory(batchId: string): string {
    return this.options.outputDir || path.join(this.options.storeDir, batchId)
  }

  private zip(batchId: string, ids: string, request: Request): Response {
    const batch = this.batch(batchId)
    const wanted = new Set(ids.split(',').map(id => id.trim()).filter(id => ID_PATTERN.test(id)))
    const files: ProductDeliverableFile[] = []
    const used = new Set<string>()
    for (const item of batch.items) {
      if (!wanted.has(item.id)) continue
      if (item.status !== 'done' && item.status !== 'skipped') continue
      files.push({ entry: uniqueZipName(item.name, used), absolute: this.resultPath(batch.id, item.id) })
    }
    if (files.length === 0) throw new LogoRemovalError('product-pipeline: nothing selected is ready to download', 404, 'not-found')
    const headers = {
      'content-type': 'application/zip',
      'content-disposition': productZipDisposition('logo-removal'),
      'cache-control': 'no-store',
    }
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
    return new Response(streamProductDeliverablesZip(files, request.signal), { status: 200, headers })
  }

  private async exportResult(batch: BatchRecord, item: ItemRecord): Promise<void> {
    if (!this.options.outputDir) return
    const target = path.join(this.exportDirectory(batch.id), fileName(item.name))
    try {
      const bytes = await readFile(this.resultPath(batch.id, item.id))
      this.stopping.signal.throwIfAborted()
      await writeFileAtomic(target, bytes, { mode: 0o644 })
    } catch (error: unknown) {
      if (this.stopping.signal.aborted) throw error
      console.error(`product-pipeline: logo export failed for batch ${batch.id}, item ${item.id}`, error)
      throw new LogoRemovalError('Could not export image; check output directory and retry', 500, 'export-failed')
    }
  }

  private persist(batch: BatchRecord): Promise<void> {
    const snapshot = structuredClone(batch)
    const previous = this.writes.get(batch.id) ?? Promise.resolve()
    const write = previous.then(async () => {
      if (this.failure !== undefined) throw this.failure
      await writeFileAtomic(path.join(this.directory(batch.id), 'batch.json'), JSON.stringify(snapshot), { mode: 0o644 })
      this.published.set(batch.id, snapshot)
    }).catch((error: unknown) => {
      throw this.fail(error)
    })
    this.writes.set(batch.id, write)
    return write
  }

  private fail(error: unknown): LogoRemovalError {
    if (this.failure !== undefined) return this.failure
    this.failure = new LogoRemovalError('Logo removal stopped: state could not be saved; check storage and restart', 500, 'storage-failed')
    this.stopping.abort()
    console.error('product-pipeline: logo state is untrusted; queue stopped; check storage before restarting', error)
    return this.failure
  }
}

function assignVerdicts(items: readonly ItemRecord[]): void {
  const reference = items.find(item => !item.ignored)
  const referenceBox = reference?.box ?? null
  for (const item of items) {
    if (item.manual || item.ignored) continue
    if (item.box === null) {
      item.verdict = 'no-logo'
      continue
    }
    const disagree = reference !== undefined && item !== reference && referenceBox !== null && boxesDisagree(referenceBox, item.box)
    item.verdict = item.uncertain || disagree ? 'needs-confirm' : 'has-logo'
  }
}

function minutesFor(count: number, secondsEach: number, concurrency: number): number {
  if (count <= 0) return 0
  const seconds = count * secondsEach / Math.max(1, concurrency)
  return Math.max(1, Math.round(seconds / 60))
}

function observedSeconds(batch: BatchRecord): number | undefined {
  const samples = batch.items.flatMap(item => item.status === 'done' && item.durationMs !== undefined && item.durationMs > 0
    ? [item.durationMs] : [])
  if (samples.length === 0) return undefined
  return samples.reduce((sum, value) => sum + value, 0) / samples.length / 1000
}

function imageKind(bytes: Uint8Array): 'png' | 'jpeg' | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  return null
}

const MAX_RELATIVE_PATH = 500
const MAX_NAME_SEGMENT = 200

/** Keep a browser relative path. Reject absolute paths, `..`, and empty segments. */
function fileName(name: string): string {
  const normalized = name.replaceAll('\\', '/')
  if (normalized.length === 0 || normalized.length > MAX_RELATIVE_PATH || normalized.startsWith('/') || /^[a-zA-Z]:/u.test(normalized)) {
    throw new LogoRemovalError('product-pipeline: file name is not usable', 400, 'invalid-request')
  }
  const segments = normalized.split('/').map(segment => segment.trim())
  if (segments.some(segment => segment.length === 0 || segment === '.' || segment === '..' || segment.length > MAX_NAME_SEGMENT
    || /[<>:"|?*\u0000-\u001f]/u.test(segment) || segment.endsWith('.')
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment))) {
    throw new LogoRemovalError('product-pipeline: file name is not usable', 400, 'invalid-request')
  }
  return segments.join('/')
}

function requireId(url: URL, key: string): string {
  const value = url.searchParams.get(key) ?? ''
  if (!ID_PATTERN.test(value)) throw new LogoRemovalError(`product-pipeline: ${key} must be a UUID`, 400, 'invalid-request')
  return value
}

function uniqueZipName(name: string, used: Set<string>): string {
  const cleaned = name.replaceAll('\\', '/')
  let candidate = cleaned
  let suffix = 2
  while (used.has(candidate)) {
    const slash = cleaned.lastIndexOf('/')
    const dir = slash >= 0 ? cleaned.slice(0, slash + 1) : ''
    const base = slash >= 0 ? cleaned.slice(slash + 1) : cleaned
    const dot = base.lastIndexOf('.')
    candidate = dot > 0
      ? `${dir}${base.slice(0, dot)}-${String(suffix)}${base.slice(dot)}`
      : `${dir}${base}-${String(suffix)}`
    suffix += 1
  }
  used.add(candidate)
  return candidate
}

function safeReason(error: unknown): string {
  if (error instanceof LogoRemovalError) return error.message
  const message = error instanceof Error ? error.message : 'logo removal failed'
  if (message.includes('comfyUrl') || message.includes('not configured')) return 'ComfyUI is not configured for logo removal'
  const line = message.split('\n')[0] as string
  if (line.startsWith('product-pipeline:')) return line
  return 'logo removal failed'
}

async function readLimited(request: Request, maxBytes: number): Promise<Uint8Array> {
  const reader = request.body?.getReader()
  if (reader === undefined) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const step = await reader.read()
      if (step.done) break
      total += step.value.byteLength
      if (total > maxBytes) {
        throw new LogoRemovalError(`product-pipeline: upload exceeds ${String(maxBytes)} bytes`, 413, 'too-large')
      }
      chunks.push(step.value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function parseJson<T>(schema: { safeParse(data: unknown): { success: true; data: T } | { success: false } }, raw: string): T {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch (error: unknown) {
    // Invalid JSON is a tenant input error, not a Host failure.
    // JSON.parse throws SyntaxError for a string.
    /* v8 ignore next -- JSON.parse throws SyntaxError for a string */
    if (!(error instanceof SyntaxError)) throw error
    throw new LogoRemovalError('product-pipeline: request JSON is invalid', 400, 'invalid-request')
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new LogoRemovalError('product-pipeline: request JSON is invalid', 400, 'invalid-request')
  return parsed.data
}

async function readText(request: Request, maxBytes: number): Promise<string> {
  const bytes = await readLimited(request, maxBytes)
  return new TextDecoder().decode(bytes)
}

function jsonOk(value: unknown): Response {
  return new Response(JSON.stringify({ ok: true, value }), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function jsonError(error: LogoRemovalError): Response {
  return new Response(JSON.stringify({
    ok: false,
    error: { code: error.code, message: error.message, ...(error.limit === undefined ? {} : { limit: error.limit }) },
  }), {
    status: error.status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function htmlHeaders(): HeadersInit {
  return { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
}

/** A session log that can receive the logo-removal conversation event. */
export interface LogoRemovalSessionLog {
  /**
   * @param id - session named by the auto-submit request.
   * @returns the session, or undefined when it is not open.
   */
  get(id: SessionIdBrand): {
    /**
     * @param type - logo-removal event name.
     * @param data - card snapshot.
     */
    append(type: 'productPipeline/logo-removal', data: LogoRemovalPublication): void
  } | undefined
}

export { readLogoRemovalPublication } from './logo-removal-publication.ts'

/**
 * Append `productPipeline/logo-removal` after a successful composer auto-submit.
 * Other operations, a missing session, and a body that is not the snapshot do not append.
 * @param request - the route request. Only `POST` `op=auto-submit` with `session` is recorded.
 * @param response - the service response. The body is cloned and left readable.
 * @param sessions - open sessions.
 * @param log - host log for a missing session or a body that cannot be recorded.
 * @returns after the event is appended or the request is skipped.
 */
export async function publishLogoRemovalResult(
  request: Request,
  response: Response,
  sessions: LogoRemovalSessionLog,
  log: { warn(message: string): void; error(message: string, cause?: unknown): void },
): Promise<void> {
  if (response.status !== 200 || request.method !== 'POST') return
  const url = new URL(request.url)
  if (url.searchParams.get('op') !== 'auto-submit') return
  const sessionId = url.searchParams.get('session')
  if (sessionId === null || sessionId.length === 0) return
  let payload: unknown
  try {
    payload = await response.clone().json()
  } catch (error: unknown) {
    // A non-JSON success body is not a card snapshot.
    log.error('Logo removal auto-submit did not return JSON', error)
    return
  }
  const publication = readLogoRemovalPublication(payload)
  if (publication === undefined) {
    log.error('Logo removal auto-submit JSON did not match the result card')
    return
  }
  const session = sessions.get(SessionId(sessionId))
  if (session === undefined) {
    log.warn(`Logo removal batch ${publication.id} has no session`)
    return
  }
  session.append('productPipeline/logo-removal', publication)
}
