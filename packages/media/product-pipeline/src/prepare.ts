/**
 * Read `原图/`, drop `x_` macros from the article set, cut out, and flatten white masters.
 * @module @deepseek-ai/dsh-product-pipeline/prepare
 */

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { classifySources, isFullArticleShot, measureProductImage } from './classify.ts'
import type { SourceClassification, SourceMetric } from './classify.ts'
import { composeWhiteMaster, refineProductForeground, refineSkuForeground } from './compose.ts'
import type { CutoutClient } from './cutout.ts'
import { requestCutoutBytes } from './cutout.ts'
import type { CutoutScheduler } from './scheduler.ts'
import { passthroughScheduler } from './scheduler.ts'
import { timeStage } from './timing.ts'
import { originalImageType } from './original-image.ts'

const DETAIL_SHOT_PATTERN = /^x_(\d+)$/iu
/** Per-frame tries (cutout + compose) before the frame is skipped. */
const FRAME_ATTEMPTS = 2

/** One readable file under `原图/`. */
export interface SourceImage {
  readonly path: string
  readonly name: string
  readonly stem: string
  readonly size: number
  readonly mtimeMs: number
  readonly hash: string
}

/** Cutout, white master, metrics, and refined foregrounds for one article frame. */
export interface PreparedArticleSource {
  readonly source: SourceImage
  readonly master: string
  readonly metric: SourceMetric
  readonly foreground: Buffer
  readonly skuForeground: Buffer
}

/** Prepared article frames plus classification. */
export interface PrepareResult {
  readonly article: SourceImage[]
  readonly namedDetails: SourceImage[]
  readonly prepared: PreparedArticleSource[]
  readonly classification: SourceClassification
  /** Frames skipped after retries; the rest of the set still ran. */
  readonly warnings: readonly string[]
}

/**
 * Run a bounded number of independent jobs; the first failure stops new work.
 * @param values - items to process.
 * @param concurrency - maximum in flight.
 * @param worker - per-item worker.
 */
export async function runWithConcurrency<T>(
  values: readonly T[],
  concurrency: number,
  worker: (value: T, index: number) => Promise<void>,
): Promise<void> {
  let nextIndex = 0
  let failure: unknown
  const run = async (): Promise<void> => {
    for (;;) {
      if (failure !== undefined) return
      const index = nextIndex
      nextIndex += 1
      if (index >= values.length) return
      const value = values[index]
      if (value === undefined) return
      try {
        await worker(value, index)
      } catch (error: unknown) {
        failure ??= error
        return
      }
    }
  }
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, values.length)) }, () => run())
  await Promise.all(workers)
  if (failure !== undefined) {
    throw failure instanceof Error ? failure : /* plain-error: runWithConcurrency constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('product-pipeline: concurrent worker failed')
  }
}

/**
 * List JPG/JPEG/PNG files under `原图/`. Damaged rasters are skipped.
 * @param originalDir - absolute `原图` directory.
 * @param preview - optional consumer of the same bytes used to identify each photo.
 * @returns sources in filesystem order before partition sorting.
 */
export async function listSourceImages(
  originalDir: string, preview?: (source: SourceImage, bytes: Buffer) => Promise<void>,
): Promise<SourceImage[]> {
  const entries = await readdir(originalDir, { withFileTypes: true })
  const candidates: SourceImage[] = []
  await runWithConcurrency(entries, preview ? 4 : 1, async (entry, index) => {
    if (!entry.isFile() || originalImageType(entry.name) === undefined) return
    const stem = path.basename(entry.name, path.extname(entry.name))
    const filePath = path.join(originalDir, entry.name)
    const [info, bytes] = await Promise.all([stat(filePath), readFile(filePath)])
    try {
      await sharp(bytes).metadata()
    } catch {
      // Skip corrupt rasters without losing the other photographs.
      return
    }
    const source = {
      path: filePath, name: entry.name, stem, size: info.size, mtimeMs: info.mtimeMs,
      hash: createHash('sha256').update(bytes).digest('hex'),
    }
    await preview?.(source, bytes)
    candidates[index] = source
  })
  const result = candidates.filter(Boolean)
  const taken = new Set<string>()
  for (const { stem } of result) {
    if (taken.has(stem.toLocaleLowerCase())) throw /* plain-error: listSourceImages throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: duplicate 原图 stem: ${stem}`)
    taken.add(stem.toLocaleLowerCase())
  }
  if (result.length === 0) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: 原图 has no usable JPG/JPEG/PNG files')
  return result
}

/**
 * Split `x_N` macros from whole-article frames; sort article names in camera order.
 * @param sources - files from {@link listSourceImages}.
 * @returns article frames and named detail shots.
 */
export function partitionSources(sources: SourceImage[]): { article: SourceImage[]; details: SourceImage[] } {
  const article: SourceImage[] = []
  const details: { order: number; source: SourceImage }[] = []
  for (const source of sources) {
    const match = DETAIL_SHOT_PATTERN.exec(source.stem)
    if (match !== null) details.push({ order: Number(match[1]), source })
    else article.push(source)
  }
  details.sort((first, second) => first.order - second.order)
  article.sort((first, second) => first.name.localeCompare(second.name, 'en', { numeric: true }))
  return { article, details: details.map(item => item.source) }
}

async function prepareArticleSource(
  source: SourceImage,
  output: string,
  folderKey: string,
  cutout: CutoutClient,
  signal: AbortSignal,
  scheduler: CutoutScheduler,
): Promise<PreparedArticleSource> {
  return await timeStage('prepare.frame', { folderKey, stem: source.stem, detail: source.name }, async () => {
    const bytes = await readFile(source.path)
    if (createHash('sha256').update(bytes).digest('hex') !== source.hash) throw /* plain-error: prepareArticleSource throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图已变化，请重试')
    const mask = await scheduler.run(
      folderKey,
      () => requestCutoutBytes(cutout, bytes, source.name, folderKey, signal),
      signal,
    )
    try {
      await sharp(mask).metadata()
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error)
      throw /* plain-error: prepareArticleSource throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: product_cutout returned an unreadable image for ${source.name} (${mask.length} bytes): ${reason}`)
    }
    const rawForeground = await composeWhiteMaster(bytes, mask, output)
    const [foreground, skuForeground, metric] = await Promise.all([
      refineProductForeground(rawForeground),
      refineSkuForeground(rawForeground),
      measureProductImage(output),
    ])
    return { source, master: output, metric, foreground, skuForeground }
  })
}

/**
 * Cut out every article frame, write white masters, and classify the set.
 * @param originalDir - absolute `原图` directory.
 * @param mastersDir - staging directory for JPEG masters.
 * @param folderKey - opaque cutout queue label.
 * @param cutout - Toolbox client.
 * @param signal - cancellation.
 * @param perFolderCutouts - in-flight cutout limit for this folder.
 * @param scheduler - shared cutout arbiter; tests may pass {@link passthroughScheduler}.
 * @returns prepared frames and classification.
 */
export async function prepareFolder(
  originalDir: string,
  mastersDir: string,
  folderKey: string,
  cutout: CutoutClient,
  signal: AbortSignal,
  perFolderCutouts: number,
  scheduler: CutoutScheduler = passthroughScheduler,
): Promise<PrepareResult> {
  return await timeStage('prepare', { folderKey }, async () => {
    const sources = await listSourceImages(originalDir)
    const { article, details } = partitionSources(sources)
    if (article.length === 0) {
      throw /* plain-error: prepareFolder throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: 原图 contains only x_ detail shots; missing whole-article frames')
    }
    await mkdir(mastersDir, { recursive: true })
    const prepared: Array<PreparedArticleSource | undefined> = Array.from({ length: article.length })
    const skipped: Array<{ source: SourceImage; error: Error }> = []
    await runWithConcurrency(article, perFolderCutouts, async (source, index) => {
      // One bad frame must not take the SKU and detail-page branches down with it: retry once, then skip it.
      let lastError: Error | undefined
      for (let attempt = 1; attempt <= FRAME_ATTEMPTS; attempt += 1) {
        try {
          prepared[index] = await prepareArticleSource(
            source,
            path.join(mastersDir, `${source.stem}.jpg`),
            folderKey,
            cutout,
            signal,
            scheduler,
          )
          return
        } catch (error: unknown) {
          signal.throwIfAborted()
          lastError = error instanceof Error
            ? error
            : /* plain-error: local failure; no coded HarnessError contract. */ new Error(String(error))
        }
      }
      skipped.push({ source, error: lastError ?? /* plain-error: prepareFolder constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('product-pipeline: frame preparation failed') })
    })
    const ready = prepared.filter((item): item is PreparedArticleSource => item !== undefined)
    if (ready.length === 0) {
      throw skipped[0]?.error ?? /* plain-error: prepareFolder constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('product-pipeline: no article frame could be prepared')
    }
    const classification = classifySources(
      ready.map(item => ({ path: item.master, metric: item.metric })),
      { hasNamedDetailShots: details.length > 0 },
    )
    const warnings = skipped
      .sort((first, second) => first.source.name.localeCompare(second.source.name, 'en', { numeric: true }))
      .map(item => `原图 ${item.source.name} 前处理失败（已重试 ${FRAME_ATTEMPTS - 1} 次），本次已跳过：${item.error.message}`)
    return { article, namedDetails: details, prepared: ready, classification, warnings }
  })
}

export { isFullArticleShot }

/** A service keeps the latest successful generation preparation until eviction or disposal. */
export class ProductPreparationCache {
  private current?: { key: string; result: PrepareResult; masters: Buffer[] }

  /**
   * Reuse only a complete, byte-identical folder. Copy masters into caller-owned staging.
   * @param key - tenant, absolute folder and source inventory.
   * @param root - private master directory.
   * @param create - cold preparation.
   * @returns frames and groups referring only to this caller's files.
   */
  async get(key: string, root: string, create: () => Promise<PrepareResult>): Promise<PrepareResult> {
    const cached = this.current
    if (cached?.key !== key) {
      const result = await create()
      if (result.warnings.length === 0) {
        const masters = await Promise.all(result.prepared.map(item => readFile(item.master)))
        this.current = { key, result, masters }
      }
      return result
    }
    await mkdir(root, { recursive: true })
    const relocate = (file: string): string => path.join(root, path.basename(file))
    const prepared = await Promise.all(cached.result.prepared.map(async (item, index) => {
      const bytes = cached.masters[index]
      if (!bytes) throw /* plain-error: get throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: missing cached master')
      const master = relocate(item.master)
      await writeFile(master, bytes)
      return { ...item, master }
    }))
    const move = (item: import('./classify.ts').MeasuredSource) => ({ ...item, path: relocate(item.path) })
    const { classification } = cached.result
    return { ...cached.result, prepared, classification: {
      warnings: classification.warnings, details: classification.details.map(move),
      colors: classification.colors.map(group => ({
        ...group, representative: move(group.representative), members: group.members.map(move),
      })),
    } }
  }
}
