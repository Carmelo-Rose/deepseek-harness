/**
 * SKU WhiteField plate: divide out the contact shadow, recut, then 800×800 compose.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/sku
 */

import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { SourceClassification } from './classify.ts'
import type { ComfyClient } from './comfyui.ts'
import { downloadComfyOutput, loadComfyWorkflow, runComfyWorkflow, uploadComfyInput } from './comfyui.ts'
import { composeSkuFromField, composeSquareDeliverable } from './compose.ts'
import type { CutoutClient } from './cutout.ts'
import { requestCutoutBytes } from './cutout.ts'
import { parseWhiteFieldQaReport, WHITE_FIELD_MAIN_PARAMS } from './main.ts'
import type { WhiteFieldQaReport } from './main.ts'
import type { PreparedArticleSource, SourceImage } from './prepare.ts'
import { runWithConcurrency } from './prepare.ts'
import type { CutoutScheduler } from './scheduler.ts'
import { passthroughScheduler } from './scheduler.ts'
import { timeStage } from './timing.ts'

/** SKU field params: same as main except `SHADOW_GAIN` flattens the contact shadow. */
export const WHITE_FIELD_SKU_FIELD_PARAMS = {
  ...WHITE_FIELD_MAIN_PARAMS,
  SHADOW_GAIN: 64,
} as const

function sourceMimeType(file: string): string {
  const extension = path.extname(file).toLowerCase()
  if (extension === '.png') return 'image/png'
  if (extension === '.webp') return 'image/webp'
  return 'image/jpeg'
}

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
  let lastFailure = ''
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await timeStage('whitefield.sku', { stem: source.stem, attempt }, async () => {
        const extension = path.extname(source.path).toLowerCase() || '.jpg'
        const inputImage = await uploadComfyInput(
          comfy,
          await readFile(source.path),
          `${source.hash}${extension}`,
          sourceMimeType(source.path),
          signal,
        )
        const workflow = await loadComfyWorkflow(workflowsDir, 'product-sku-field', {
          INPUT_IMAGE: inputImage,
          OUTPUT_PREFIX: `dsh-product-pipeline/sku/${source.hash.slice(0, 16)}_field`,
          ...WHITE_FIELD_SKU_FIELD_PARAMS,
        })
        const result = await runComfyWorkflow(comfy, workflow, signal)
        const qa = parseWhiteFieldQaReport(result.nodeOutputs['9'])
        const field = result.outputs.find(output => output.nodeId === '15')
        if (field === undefined) throw new Error('product-pipeline: WhiteField node 15 did not return a SKU field')
        return { image: await downloadComfyOutput(comfy, field, signal), qa }
      })
    } catch (error: unknown) {
      if (signal.aborted) throw error
      lastFailure = error instanceof Error ? error.message : String(error)
    }
  }
  throw new Error(`product-pipeline: WhiteField SKU field failed three times: ${lastFailure}`)
}

/** One SKU deliverable in staging. */
export interface SkuRecord {
  readonly rank: number
  readonly fileName: string
}

/**
 * Render one SKU PNG per colourway into `stagingRoot/SKU`. Does not publish.
 * @param classification - colourways whose representatives are recut on the plate.
 * @param prepared - prepare-pass frames keyed by master path.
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
  classification: SourceClassification,
  prepared: readonly PreparedArticleSource[],
  stagingRoot: string,
  comfy: ComfyClient,
  workflowsDir: string | undefined,
  cutout: CutoutClient,
  folderKey: string,
  signal: AbortSignal,
  concurrency: number,
  scheduler: CutoutScheduler = passthroughScheduler,
): Promise<SkuRecord[]> {
  const byMaster = new Map(prepared.map(item => [item.master, item]))
  const stage = path.join(stagingRoot, 'SKU')
  await mkdir(stage, { recursive: true })
  const records: SkuRecord[] = []
  await runWithConcurrency(classification.colors, concurrency, async (color) => {
    if (signal.aborted) throw new Error('product-pipeline: aborted')
    const item = byMaster.get(color.representative.path)
    if (item === undefined) {
      throw new Error(`product-pipeline: missing SKU representative intermediates: ${color.representative.path}`)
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
      const fileName = `SKU${color.rank + 1}.png`
      await composeSquareDeliverable(foreground, box, path.join(stage, fileName))
      records.push({ rank: color.rank, fileName })
    })
  })
  records.sort((a, b) => a.rank - b.rank)
  return records
}
