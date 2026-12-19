/**
 * SKU WhiteField plate: divide out the contact shadow, recut, then 800×800 compose.
 * @module @deepseek-ai/dsh-product-pipeline/sku
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { SkuVariantPlan } from './sku-variants.ts'
import { isFullArticleShot } from './classify.ts'
import type { ComfyClient } from './comfyui.ts'
import { downloadComfyOutput } from './comfyui.ts'
import { composeSkuFromField, composeSquareDeliverable } from './compose.ts'
import type { CutoutClient } from './cutout.ts'
import { requestCutoutBytes } from './cutout.ts'
import { runWhiteFieldWorkflow, WHITE_FIELD_MAIN_PARAMS } from './main.ts'
import type { WhiteFieldQaReport } from './main.ts'
import type { PreparedArticleSource, SourceImage } from './prepare.ts'
import { listSourceImages, partitionSources, runWithConcurrency } from './prepare.ts'
import type { CutoutScheduler } from './scheduler.ts'
import { passthroughScheduler } from './scheduler.ts'
import { timeStage } from './timing.ts'
import { retryWhiteFieldRequest } from './whitefield-retry.ts'

/** SKU field params: same as main except `SHADOW_GAIN` flattens the contact shadow. */
export const WHITE_FIELD_SKU_FIELD_PARAMS = {
  ...WHITE_FIELD_MAIN_PARAMS,
  SHADOW_GAIN: 64,
} as const

/** Whole-frame deshadowed plate. */
export interface WhiteFieldSkuFieldResult {
  readonly image: Buffer
  readonly qa: WhiteFieldQaReport
}

/**
 * Run `product-sku-field` (no square-crop node) with three local retries.
 * @param comfy - resolved ComfyUI client.
 * @param workflowsDir - directory containing `product-sku-field.json`.
 * @param source - original colourway representative.
 * @param signal - cancellation.
 * @returns the whole-frame plate bytes.
 */
export async function requestWhiteFieldSkuField(
  comfy: ComfyClient,
  workflowsDir: string | undefined,
  source: SourceImage,
  signal: AbortSignal,
): Promise<WhiteFieldSkuFieldResult> {
  return retryWhiteFieldRequest(signal, 'WhiteField SKU field', attempt =>
    timeStage('whitefield.sku', { stem: source.stem, attempt }, async () => {
      const { result, qa } = await runWhiteFieldWorkflow(
        comfy,
        workflowsDir,
        source,
        signal,
        'product-sku-field',
        `dsh-product-pipeline/sku/${source.hash.slice(0, 16)}_field`,
        WHITE_FIELD_SKU_FIELD_PARAMS,
      )
      const field = result.outputs.find(output => output.nodeId === '15')
      if (field === undefined) throw /* plain-error: requestWhiteFieldSkuField throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: WhiteField node 15 did not return a SKU field')
      return { image: await downloadComfyOutput(comfy, field, signal), qa }
    }),
  )
}

/** One SKU deliverable in staging. */
export interface SkuRecord {
  readonly rank: number
  readonly fileName: string
}

const skuCacheSchema = z.object({
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/u), fileName: z.string().regex(/^SKU[1-9]\d*\.png$/u),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u), rank: z.number().int().nonnegative(),
}).strict()

const skuBatchCacheSchema = z.object({
  sources: z.array(z.object({ name: z.string(), hash: z.string() }).strict()).min(1),
  records: z.array(skuCacheSchema).min(1),
}).strict()

async function savedSku(cacheRoot: string, fileName: string, sourceHash: string): Promise<Buffer | undefined> {
  let json: Buffer
  try {
    json = await readFile(path.join(cacheRoot, fileName + '.json'))
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
  const saved: unknown = JSON.parse(json.toString('utf8'))
  const state = skuCacheSchema.parse(saved)
  if (state.sourceHash !== sourceHash || state.fileName !== fileName) {
    throw /* plain-error: savedSku throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cached SKU refers to a changed original; start a new job')
  }
  let bytes: Buffer
  try {
    bytes = await readFile(path.join(cacheRoot, fileName))
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
  const metadata = await sharp(bytes).metadata()
  if (createHash('sha256').update(bytes).digest('hex') !== state.sha256
    || metadata.width !== 800 || metadata.height !== 800 || metadata.format !== 'png') {
    throw /* plain-error: savedSku throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cached SKU failed integrity or size verification; inspect its saved output before retrying')
  }
  return bytes
}

/**
 * Restore a fully completed SKU batch before resolving local credentials or preparation.
 * Changed originals or damaged cache data fail visibly; they never authorize a new submit.
 * @param stagingRoot - persistent product-job staging root.
 * @param originalDir - current originals for frozen-source validation.
 * @param signal - caller cancellation.
 * @returns restored records, or undefined when this job has no complete SKU batch.
 */
export async function restoreCompletedSku(
  stagingRoot: string, originalDir: string, signal: AbortSignal,
): Promise<SkuRecord[] | undefined> {
  signal.throwIfAborted()
  const cacheRoot = path.join(stagingRoot, '.sku-results')
  let bytes: Buffer
  try {
    bytes = await readFile(path.join(cacheRoot, 'complete.json'))
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
  const json: unknown = JSON.parse(bytes.toString('utf8'))
  const state = skuBatchCacheSchema.parse(json)
  const { article } = partitionSources(await listSourceImages(originalDir))
  if (article.length !== state.sources.length || article.some(source =>
    !state.sources.some(saved => saved.name === source.name && saved.hash === source.hash))) {
    throw /* plain-error: restoreCompletedSku throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: completed SKU originals changed; start a new job for the changed source set')
  }
  const stage = path.join(stagingRoot, 'SKU')
  await mkdir(stage, { recursive: true })
  for (const record of state.records) {
    signal.throwIfAborted()
    const png = await savedSku(cacheRoot, record.fileName, record.sourceHash)
    if (png === undefined) throw /* plain-error: restoreCompletedSku throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: completed SKU cache is missing an output; inspect its saved results')
    await writeFileAtomic(path.join(stage, record.fileName), png, { mode: 0o644 })
  }
  return state.records.map(({ rank, fileName }) => ({ rank, fileName }))
}

/**
 * Render one SKU PNG per visually identified variant into stagingRoot/SKU. Completed PNGs and original
 * hashes are also committed outside that publish directory, so restart and publication
 * retries restore them without ComfyUI or another matte request. Does not publish.
 * @param classification - validated variants whose representatives show their distinguishing design.
 * @param prepared - prepare-pass frames keyed by master path.
 * @param sources - complete frozen article set, including frames without prepared intermediates.
 * @param stagingRoot - per-run staging directory.
 * @param comfy - ComfyUI client.
 * @param workflowsDir - workflow JSON directory.
 * @param cutout - Toolbox client for the second matte.
 * @param folderKey - opaque cutout queue label.
 * @param signal - cancellation.
 * @param concurrency - in-flight SKU jobs.
 * @param scheduler - exclusive GPU for WhiteField and shared cutout arbiter.
 * @returns staging file names `SKU1.png`….
 */
export async function runSkuBranch(
  classification: {
    readonly groups: readonly Pick<SkuVariantPlan['groups'][number], 'rank' | 'representativeStem'>[]
    readonly excludedDetails: SkuVariantPlan['excludedDetails']
  },
  prepared: readonly PreparedArticleSource[],
  sources: readonly SourceImage[],
  stagingRoot: string,
  comfy: ComfyClient,
  workflowsDir: string | undefined,
  cutout: CutoutClient,
  folderKey: string,
  signal: AbortSignal,
  concurrency: number,
  scheduler: CutoutScheduler = passthroughScheduler,
): Promise<SkuRecord[]> {
  const byStem = new Map(prepared.map(item => [item.source.stem, item]))
  const excludedWhole = classification.excludedDetails.filter(({ stem }) => {
    const item = byStem.get(stem)
    return item === undefined || isFullArticleShot(item.metric)
  })
  if (excludedWhole.length > 0) {
    throw /* plain-error: runSkuBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: SKU classification excluded possible whole-product originals: '
      + excludedWhole.map(item => item.stem).join(', ') + '; confirm these variants before publishing SKU')
  }
  for (const variant of classification.groups) {
    const representative = byStem.get(variant.representativeStem)
    if (representative === undefined) {
      throw /* plain-error: runSkuBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: SKU representative preparation failed for ${variant.representativeStem}; existing SKU output was retained`)
    }
    if (!isFullArticleShot(representative.metric)) {
      throw /* plain-error: runSkuBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: SKU representative is a possible detail crop: ${variant.representativeStem}; select a complete identifying view`)
    }
  }
  const stage = path.join(stagingRoot, 'SKU')
  const cacheRoot = path.join(stagingRoot, '.sku-results')
  await mkdir(stage, { recursive: true })
  await mkdir(cacheRoot, { recursive: true })
  const records: SkuRecord[] = []
  await runWithConcurrency(classification.groups, concurrency, async (color) => {
    if (signal.aborted) throw /* plain-error: runSkuBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: aborted')
    const item = byStem.get(color.representativeStem)
    if (item === undefined) {
      throw /* plain-error: runSkuBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: missing SKU representative intermediates: ${color.representativeStem}`)
    }
    const fileName = `SKU${color.rank + 1}.png`
    const cached = await savedSku(cacheRoot, fileName, item.source.hash)
    if (cached !== undefined) {
      await writeFileAtomic(path.join(stage, fileName), cached, { mode: 0o644 })
      records.push({ rank: color.rank, fileName })
      return
    }
    await timeStage('sku.frame', { stem: item.source.stem, folderKey, detail: `SKU${color.rank + 1}` }, async () => {
      const field = await scheduler.runExclusive(
        () => requestWhiteFieldSkuField(comfy, workflowsDir, item.source, signal),
        signal,
      )
      const mask = await scheduler.run(
        folderKey,
        () => requestCutoutBytes(
          cutout,
          field.image,
          `${item.source.stem}_field.png`,
          folderKey,
          signal,
        ),
        signal,
      )
      const { foreground, box } = await composeSkuFromField(field.image, mask)
      await composeSquareDeliverable(foreground, box, path.join(stage, fileName))
      const bytes = await readFile(path.join(stage, fileName))
      await writeFileAtomic(path.join(cacheRoot, fileName), bytes, { mode: 0o644 })
      await writeFileAtomic(path.join(cacheRoot, fileName + '.json'), JSON.stringify({
        sourceHash: item.source.hash, fileName, rank: color.rank,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      }) + '\n', { mode: 0o644 })
      records.push({ rank: color.rank, fileName })
    })
  })
  records.sort((a, b) => a.rank - b.rank)
  const cached = await Promise.all(records.map(async (record) => {
    const json: unknown = JSON.parse((await readFile(path.join(cacheRoot, record.fileName + '.json'))).toString('utf8'))
    return skuCacheSchema.parse(json)
  }))
  await writeFileAtomic(path.join(cacheRoot, 'complete.json'), JSON.stringify({
    sources: sources.map(({ name, hash }) => ({ name, hash })), records: cached,
  }) + '\n', { mode: 0o644 })
  return records
}
