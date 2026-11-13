/**
 * Batch logo removal. Original bytes and repaired bytes are stored as files
 * under `logoStoreDir`, never through the attachment normalizer.
 * A flat surround is repaired in-process. A textured surround calls the
 * injected inpainter, which production wires to the LaMa workflow.
 * One configurable concurrency limit is shared by every batch in this process,
 * so logo repair does not pile onto the same ComfyUI GPU as product images.
 * Upload names keep relative paths. `op=submit` still queues every boxed image,
 * including `needs-confirm`. `op=auto-submit` queues only confident `has-logo`.
 * @module @deepseek-ai/dsh-product-pipeline/logo-removal
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, copyFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import sharp from 'sharp'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { SessionId, type SessionId as SessionIdBrand } from '@deepseek-ai/dsh-session/types'
import type { ComfyClient } from './comfyui.ts'
import { runLogoInpaint } from './comfyui.ts'
import { streamProductDeliverablesZip, type ProductDeliverableFile } from './download.ts'
import { logoRemovalPageHtml } from './logo-page.ts'
import type { LogoRemovalPublication, LogoRemovalPublicationItem } from './types.ts'
import {
  boxesDisagree, countLogoRed, decodeLogoRaster, detectLogo, encodeLogoMask, encodeLogoRaster,
  pixelFromRelative, repairLogo,
  type LogoCrop, type LogoCropInpainter, type LogoRelativeBox,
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
  /** Host directory for this batch: originals, results, and `batch.json`. */
  readonly outputDir: string
}

/** A rejected logo-removal request. */
export class LogoRemovalError extends Error {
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
      throw new Error('product-pipeline: logo inpaint changed the crop size')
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
  private readonly ready: Promise<void>
  private readonly stopping = new AbortController()
  private inFlight = 0
  private closed = false

  /**
   * @param options - storage directory, concurrency, and optional LaMa stand-in.
   */
  constructor(private readonly options: LogoRemovalOptions) {
    this.ready = this.restore()
  }

  /** Stop taking work and put in-flight items back on the queue. */
  async close(): Promise<void> {
    this.closed = true
    this.stopping.abort()
    await this.ready
    for (const batch of this.batches.values()) {
      for (const item of batch.items) {
        if (item.status === 'processing') item.status = 'queued'
      }
      await this.persist(batch)
    }
  }

  /**
   * Answer the page and its JSON operations.
   * @param request - GET/HEAD/POST on {@link LOGO_REMOVAL_PATH}.
   * @returns the HTML page, a JSON snapshot, a file, or a ZIP.
   */
  async fetch(request: Request): Promise<Response> {
    await this.ready
    if (this.closed) return jsonError(new LogoRemovalError('product-pipeline: logo removal is stopping', 409, 'stopping'))
    const url = new URL(request.url)
    const op = url.searchParams.get('op') ?? 'page'
    try {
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
      if (request.method === 'POST' && op === 'update') {
        return jsonOk(await this.update(requireId(url, 'batch'), requireId(url, 'item'), request))
      }
      if (request.method === 'POST' && op === 'submit') return jsonOk(await this.submit(requireId(url, 'batch')))
      if (request.method === 'POST' && op === 'auto-submit') return jsonOk(await this.submitAuto(requireId(url, 'batch')))
      if (request.method === 'GET' && op === 'status') return jsonOk(this.view(this.batch(requireId(url, 'batch'))))
      if (request.method === 'POST' && op === 'retry') return jsonOk(await this.retry(requireId(url, 'batch'), requireId(url, 'item')))
      if (request.method === 'GET' && op === 'file') {
        return await this.file(requireId(url, 'batch'), requireId(url, 'item'), url.searchParams.get('kind') ?? '')
      }
      if (request.method === 'GET' && op === 'zip') return this.zip(requireId(url, 'batch'), url.searchParams.get('ids') ?? '', request.signal)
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
        for (const item of batch.items) {
          if (item.status === 'processing') item.status = 'queued'
        }
        this.batches.set(batch.id, batch)
      } catch (error: unknown) {
        // A damaged batch.json is skipped so one bad folder cannot block the page.
        /* v8 ignore next -- JSON.parse and zod throw Error instances */
        if (!(error instanceof Error)) throw error
      }
    }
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
      if (item.ignored || item.manual || item.format === null) continue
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

  private async update(batchId: string, itemId: string, request: Request): Promise<LogoRemovalBatchView> {
    const batch = this.batch(batchId)
    if (batch.phase !== 'draft') throw new LogoRemovalError('product-pipeline: this batch is already submitted', 409, 'already-submitted')
    const item = this.item(batch, itemId)
    if (item.ignored) throw new LogoRemovalError('product-pipeline: ignored files cannot be boxed', 400, 'invalid-request')
    const body = parseJson(z.object({
      verdict: z.enum(['has-logo', 'no-logo']),
      box: boxSchema.nullable().optional(),
    }).strict(), await readText(request, 64 * 1024))
    if (body.verdict === 'has-logo' && body.box === undefined && item.box === null) {
      throw new LogoRemovalError('product-pipeline: a logo box is required', 400, 'invalid-request')
    }
    item.manual = true
    item.verdict = body.verdict
    if (body.box !== undefined && body.box !== null) item.box = body.box
    if (body.verdict === 'no-logo') item.uncertain = false
    assignVerdicts(batch.items)
    await this.persist(batch)
    return this.view(batch)
  }

  /**
   * Queue every boxed image, including `needs-confirm`. The standalone page uses this.
   * @param batchId - draft batch.
   * @returns the batch after queueing, or the current view when it was already submitted.
   */
  private async submit(batchId: string): Promise<LogoRemovalBatchView> {
    const batch = this.batch(batchId)
    if (batch.phase !== 'draft') return this.view(batch)
    for (const item of batch.items) {
      if (item.ignored) continue
      if (item.verdict === 'no-logo' || item.box === null) {
        await copyFile(this.originalPath(batch.id, item.id), await this.resultFile(batch.id, item.id))
        item.status = 'skipped'
        item.durationMs = 0
        continue
      }
      item.status = 'queued'
      item.error = undefined
    }
    batch.phase = batch.items.some(entry => entry.status === 'queued') ? 'running' : 'done'
    await this.persist(batch)
    this.kick()
    return this.view(batch)
  }

  /**
   * Queue only confident `has-logo` images. `needs-confirm` stays pending.
   * `no-logo` images are copied and marked skipped.
   * @param batchId - draft batch from the composer path.
   * @returns the batch after that split, or the current view when it was already submitted.
   */
  private async submitAuto(batchId: string): Promise<LogoRemovalBatchView> {
    const batch = this.batch(batchId)
    if (batch.phase !== 'draft') return this.view(batch)
    for (const item of batch.items) {
      if (item.ignored || item.verdict === 'needs-confirm') continue
      if (item.verdict !== 'has-logo' || item.box === null) {
        await copyFile(this.originalPath(batch.id, item.id), await this.resultFile(batch.id, item.id))
        item.status = 'skipped'
        item.durationMs = 0
        continue
      }
      item.status = 'queued'
      item.error = undefined
    }
    batch.phase = batch.items.some(entry => entry.status === 'queued') ? 'running' : 'done'
    await this.persist(batch)
    this.kick()
    return this.view(batch)
  }

  private async retry(batchId: string, itemId: string): Promise<LogoRemovalBatchView> {
    const batch = this.batch(batchId)
    const item = this.item(batch, itemId)
    if (item.ignored || item.box === null || item.verdict === 'no-logo') {
      throw new LogoRemovalError('product-pipeline: this image has no logo box to retry', 400, 'invalid-request')
    }
    if (item.status === 'processing' || item.status === 'queued') return this.view(batch)
    item.status = 'queued'
    item.error = undefined
    item.verdict = 'has-logo'
    batch.phase = 'running'
    await this.persist(batch)
    this.kick()
    return this.view(batch)
  }

  private async handToImage2(batchId: string, request: Request): Promise<{ readonly count: number }> {
    const batch = this.batch(batchId)
    const body = parseJson(z.object({ ids: z.array(z.string().regex(ID_PATTERN)).min(1) }).strict(), await readText(request, 256 * 1024))
    const ready = body.ids.filter((id) => {
      const item = batch.items.find(entry => entry.id === id)
      return item !== undefined && (item.status === 'done' || item.status === 'skipped')
    })
    if (ready.length === 0) throw new LogoRemovalError('product-pipeline: select a finished image first', 400, 'invalid-request')
    batch.image2Ids = ready
    await this.persist(batch)
    return { count: ready.length }
  }

  private async file(batchId: string, itemId: string, kind: string): Promise<Response> {
    const batch = this.batch(batchId)
    const item = this.item(batch, itemId)
    if (item.ignored || item.format === null) throw new LogoRemovalError('product-pipeline: this file is not an image', 404, 'not-found')
    if (kind === 'preview') {
      const source = await readFile(this.originalPath(batch.id, item.id))
      const preview = await sharp(source, { autoOrient: false }).resize({ width: 360, height: 360, fit: 'inside' }).jpeg({ quality: 80 }).toBuffer()
      return new Response(new Uint8Array(preview), { status: 200, headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } })
    }
    if (kind !== 'original' && kind !== 'result') throw new LogoRemovalError('product-pipeline: unknown file kind', 400, 'invalid-request')
    if (kind === 'result' && item.status !== 'done' && item.status !== 'skipped') {
      throw new LogoRemovalError('product-pipeline: this image has no result yet', 404, 'not-found')
    }
    const bytes = await readFile(kind === 'original' ? this.originalPath(batch.id, item.id) : this.resultPath(batch.id, item.id))
    const type = item.format === 'png' ? 'image/png' : 'image/jpeg'
    return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': type, 'cache-control': 'no-store' } })
  }

  private zip(batchId: string, ids: string, signal: AbortSignal): Response {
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
      'content-disposition': 'attachment; filename="logo-removal.zip"',
      'cache-control': 'no-store',
    }
    return new Response(streamProductDeliverablesZip(files, signal), { status: 200, headers })
  }

  private kick(): void {
    if (this.closed) return
    while (this.inFlight < this.options.concurrency) {
      const job = this.claim()
      if (job === undefined) return
      this.inFlight += 1
      void this.runOne(job.batch, job.item).finally(() => {
        this.inFlight -= 1
        this.kick()
      })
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
    try {
      /* v8 ignore start -- submit and retry only queue an image that already has a box and a format */
      if (item.box === null || item.format === null) throw new Error('product-pipeline: logo box is missing')
      /* v8 ignore stop */
      const source = await readFile(this.originalPath(batch.id, item.id))
      const raster = await decodeLogoRaster(source)
      const box = pixelFromRelative(item.box, raster.width, raster.height)
      const repaired = await repairLogo(raster.rgba, raster.width, raster.height, box, this.inpaint, this.stopping.signal)
      if (this.closed || this.stopping.signal.aborted) throw new Error('product-pipeline: logo removal stopped')
      if (countLogoRed(repaired.rgba, raster.width, raster.height, box) > 0) {
        throw new Error('product-pipeline: logo red remains inside the box')
      }
      const encoded = await encodeLogoRaster(repaired.rgba, raster.width, raster.height, raster.format)
      await writeFileAtomic(await this.resultFile(batch.id, item.id), encoded, { mode: 0o644 })
      item.status = 'done'
      item.durationMs = Date.now() - started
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

  private get inpaint(): LogoCropInpainter {
    return this.options.inpaint ?? (() => Promise.reject(new Error('product-pipeline: comfyUrl is not configured')))
  }

  private view(batch: BatchRecord): LogoRemovalBatchView {
    const active = batch.items.filter(item => !item.ignored)
    const processing = batch.items.filter(item => item.verdict === 'has-logo' || item.verdict === 'needs-confirm')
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
      outputDir: path.join(this.options.storeDir, batch.id),
    }
  }

  private batch(id: string): BatchRecord {
    const batch = this.batches.get(id)
    if (batch === undefined) throw new LogoRemovalError('product-pipeline: logo batch was not found', 404, 'not-found')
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

  private async persist(batch: BatchRecord): Promise<void> {
    await writeFileAtomic(path.join(this.directory(batch.id), 'batch.json'), JSON.stringify(batch), { mode: 0o644 })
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
  const normalized = name.replaceAll('\\', '/').replace(/^\/+/u, '')
  if (normalized.length === 0 || normalized.length > MAX_RELATIVE_PATH || /^[a-zA-Z]:/u.test(normalized)) {
    throw new LogoRemovalError('product-pipeline: file name is not usable', 400, 'invalid-request')
  }
  const segments = normalized.split('/').map(segment => segment.trim())
  if (segments.some(segment => segment.length === 0 || segment === '.' || segment === '..' || segment.length > MAX_NAME_SEGMENT)) {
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

const PUBLICATION_VERDICTS = ['has-logo', 'needs-confirm', 'no-logo', 'ignored'] as const
const PUBLICATION_STATUSES = ['pending', 'queued', 'processing', 'done', 'failed', 'skipped'] as const
const PUBLICATION_PHASES = ['draft', 'running', 'done'] as const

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && allowed.some(item => item === value)
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * Read an auto-submit JSON body into the conversation snapshot.
 * @param payload - parsed `{ ok, value }` body.
 * @returns the snapshot, or undefined when the body is not that snapshot.
 */
export function readLogoRemovalPublication(payload: unknown): LogoRemovalPublication | undefined {
  if (!isRecord(payload) || !isRecord(payload.value)) return undefined
  const value = payload.value
  if (typeof value.id !== 'string' || value.id.length === 0 || !isOneOf(value.phase, PUBLICATION_PHASES)) return undefined
  if (typeof value.outputDir !== 'string' || value.outputDir.length === 0) return undefined
  if (!finiteNumber(value.processCount) || !finiteNumber(value.estimateMinutes) || !finiteNumber(value.completedCount)
    || !finiteNumber(value.totalCount) || !finiteNumber(value.remainingMinutes) || !finiteNumber(value.concurrency)
    || !finiteNumber(value.secondsPerImage) || !Array.isArray(value.items)) return undefined
  const items: LogoRemovalPublicationItem[] = []
  for (const item of value.items) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.ignored !== 'boolean') return undefined
    if (!isOneOf(item.verdict, PUBLICATION_VERDICTS) || !isOneOf(item.status, PUBLICATION_STATUSES)) return undefined
    if (item.error !== undefined && typeof item.error !== 'string') return undefined
    items.push({
      id: item.id, name: item.name, verdict: item.verdict, status: item.status, ignored: item.ignored,
      ...(typeof item.error === 'string' ? { error: item.error } : {}),
    })
  }
  return {
    id: value.id, phase: value.phase, outputDir: value.outputDir, processCount: value.processCount,
    estimateMinutes: value.estimateMinutes, completedCount: value.completedCount, totalCount: value.totalCount,
    remainingMinutes: value.remainingMinutes, concurrency: value.concurrency, secondsPerImage: value.secondsPerImage,
    items,
  }
}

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
