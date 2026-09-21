/**
 * Read `原图/`, drop `x_` macros from the article set, cut out, and flatten white masters.
 * @module @deepseek-ai/dsh-product-pipeline/prepare
 */

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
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

/** Raster extensions `原图` may hold; everything else in the folder is ignored. */
export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png'])
/** `x_N` names a macro crop rather than a whole-article frame. */
export const DETAIL_SHOT_PATTERN = /^x_(\d+)$/iu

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
    throw failure instanceof Error ? failure : new Error('product-pipeline: concurrent worker failed')
  }
}

/**
 * List JPG/JPEG/PNG files under `原图/`. Damaged rasters are skipped.
 * @param originalDir - absolute `原图` directory.
 * @returns sources in filesystem order before partition sorting.
 */
export async function listSourceImages(originalDir: string): Promise<SourceImage[]> {
  const entries = await readdir(originalDir, { withFileTypes: true })
  const taken = new Set<string>()
  const result: SourceImage[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue
    const stem = path.basename(entry.name, path.extname(entry.name))
    if (taken.has(stem.toLocaleLowerCase())) {
      throw new Error(`product-pipeline: duplicate 原图 stem: ${stem}`)
    }
    const filePath = path.join(originalDir, entry.name)
    try {
      await sharp(filePath).metadata()
    } catch {
      // Unreadable raster (truncated or corrupt). Skip; listing must not abort the folder.
      continue
    }
    const [info, bytes] = await Promise.all([stat(filePath), readFile(filePath)])
    taken.add(stem.toLocaleLowerCase())
    result.push({
      path: filePath,
      name: entry.name,
      stem,
      size: info.size,
      mtimeMs: info.mtimeMs,
      hash: createHash('sha256').update(bytes).digest('hex'),
    })
  }
  if (result.length === 0) throw new Error('product-pipeline: 原图 has no usable JPG/JPEG/PNG files')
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
    const mask = await scheduler.run(
      folderKey,
      () => requestCutoutBytes(cutout, bytes, source.name, folderKey, signal),
      signal,
    )
    const rawForeground = await composeWhiteMaster(source.path, mask, output)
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
      throw new Error('product-pipeline: 原图 contains only x_ detail shots; missing whole-article frames')
    }
    await mkdir(mastersDir, { recursive: true })
    const prepared: Array<PreparedArticleSource | undefined> = Array.from({ length: article.length })
    await runWithConcurrency(article, perFolderCutouts, async (source, index) => {
      prepared[index] = await prepareArticleSource(
        source,
        path.join(mastersDir, `${source.stem}.jpg`),
        folderKey,
        cutout,
        signal,
        scheduler,
      )
    })
    const ready = prepared.filter((item): item is PreparedArticleSource => item !== undefined)
    const classification = classifySources(
      ready.map(item => ({ path: item.master, metric: item.metric })),
      { hasNamedDetailShots: details.length > 0 },
    )
    return { article, namedDetails: details, prepared: ready, classification }
  })
}

export { isFullArticleShot }
