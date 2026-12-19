/**
 * Main images: WhiteField V1 then calibrated-shadow v2 with `hat-ps-shadow-v2.5`.
 * @module @deepseek-ai/dsh-product-pipeline/main
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import {
  CALIBRATED_SHADOW_MAIN_IMAGE_VERSION,
  shadowAssignmentFromResolved,
  WHITEFIELD_MAIN_IMAGE_VERSION,
  type LoadedCalibratedShadowBundle,
  type MainImageActualVersion,
} from './calibrated-shadow.ts'
import {
  composeCalibratedShadowMainWithAutoGold,
  loadCalibratedShadowBundleWithAutoGold,
} from './auto-gold.ts'
import type { AngleSource } from './angle-resolve.ts'
import { resolveProductAngleAsync } from './angle-resolve.ts'
import { isFullArticleShot } from './classify.ts'
import type { SourceClassification } from './classify.ts'
import type { ComfyClient } from './comfyui.ts'
import type { ComfyWorkflowResult } from './comfyui.ts'
import { downloadComfyOutput, loadComfyWorkflow, runComfyWorkflow, uploadComfyInput } from './comfyui.ts'
import type { CutoutClient } from './cutout.ts'
import { requestCutoutBytes } from './cutout.ts'
import type { PreparedArticleSource, SourceImage } from './prepare.ts'
import { runWithConcurrency } from './prepare.ts'
import type { CutoutScheduler } from './scheduler.ts'
import { passthroughScheduler } from './scheduler.ts'
import { timeStage } from './timing.ts'
import type { AnglePrototypeBank } from './angle-prototype.ts'
import type { AnglePrototypeConfig } from './angle-reference.ts'
import type { AngleVisionConfig } from './vision-angle.ts'
import { DISABLED_ANGLE_PROTOTYPE_CONFIG } from './angle-reference.ts'
import { DISABLED_ANGLE_VISION_CONFIG } from './vision-angle.ts'
import { retryWhiteFieldRequest } from './whitefield-retry.ts'
import { ProductPipelineStateFailure } from './job-state-error.ts'
import type { CloudMainFailureCode } from './cloud-main.ts'

/** Fixed WhiteField production parameters for main V1 (keep shadow). */
export const WHITE_FIELD_MAIN_PARAMS = {
  MASK_LONG_EDGE: 2400,
  DELIVER_LONG_EDGE: 3000,
  EXCLUDE_PX: 40,
  DILATE_PX: 0,
  FEATHER_PX: 1,
  WHITE_AT: 0.965,
  SHADOW_GAIN: 1,
  HOLE_WHITE: 0,
  SQUARE_FILL: 0.90,
  SQUARE_SIDE: 800,
} as const

/** Parsed node-9 QA gate. */
export interface WhiteFieldQaReport {
  readonly text: string
  readonly productDeltaMax: number
}

function reportStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(reportStrings)
  return []
}

/**
 * Parse node 9 UI text and require `product_delta_max=0.000`.
 * @param nodeOutput - Comfy history output for node `9`.
 * @returns the QA report when the product pixels were preserved.
 */
export function parseWhiteFieldQaReport(nodeOutput: Record<string, unknown> | undefined): WhiteFieldQaReport {
  const text = [...reportStrings(nodeOutput?.text), ...reportStrings(nodeOutput?.report)].join('\n').trim()
  const matches = [...text.matchAll(/product_delta_max=([0-9]+(?:\.[0-9]+)?)/gu)]
  if (text.length === 0 || matches.length !== 1) {
    throw /* plain-error: parseWhiteFieldQaReport throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: WhiteField node 9 did not return a valid QA report')
  }
  const raw = matches[0]?.[1]
  if (raw === undefined) throw /* plain-error: parseWhiteFieldQaReport throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: WhiteField node 9 did not return a valid QA report')
  const productDeltaMax = Number(raw)
  if (raw !== '0.000' || productDeltaMax !== 0) {
    throw /* plain-error: parseWhiteFieldQaReport throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: WhiteField QA failed: product_delta_max=${raw}`)
  }
  return { text, productDeltaMax }
}

function sourceMimeType(file: string): string {
  const extension = path.extname(file).toLowerCase()
  if (extension === '.png') return 'image/png'
  if (extension === '.webp') return 'image/webp'
  return 'image/jpeg'
}

/**
 * Upload a source and run one WhiteField workflow with its QA report.
 * @param comfy - resolved ComfyUI client.
 * @param workflowsDir - directory containing the workflow JSON.
 * @param source - original product frame.
 * @param signal - caller cancellation.
 * @param workflowKind - workflow filename stem.
 * @param outputPrefix - ComfyUI output prefix.
 * @param parameters - fixed WhiteField workflow parameters.
 * @returns completed workflow result and its product-pixel QA report.
 */
export async function runWhiteFieldWorkflow(
  comfy: ComfyClient,
  workflowsDir: string | undefined,
  source: SourceImage,
  signal: AbortSignal,
  workflowKind: string,
  outputPrefix: string,
  parameters: Record<string, unknown>,
): Promise<{ result: ComfyWorkflowResult; qa: WhiteFieldQaReport }> {
  const stableKey = `${workflowKind}:${source.hash}`
  let hasCheckpoint: boolean
  try {
    hasCheckpoint = await comfy.checkpoint?.read(stableKey) !== undefined
  } catch (error: unknown) {
    if (error instanceof ProductPipelineStateFailure) throw error
    throw new ProductPipelineStateFailure('WhiteField checkpoint read for ' + stableKey, error)
  }
  if (hasCheckpoint) {
    const result = await runComfyWorkflow(comfy, {}, signal, stableKey)
    return { result, qa: parseWhiteFieldQaReport(result.nodeOutputs['9']) }
  }
  const extension = path.extname(source.path).toLowerCase() || '.jpg'
  const sourceBytes = await readFile(source.path)
  if (createHash('sha256').update(sourceBytes).digest('hex') !== source.hash) {
    throw /* plain-error: runWhiteFieldWorkflow throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: original changed after admission; start a new job for the changed original')
  }
  const inputImage = await uploadComfyInput(
    comfy,
    sourceBytes,
    `${source.hash}${extension}`,
    sourceMimeType(source.path),
    signal,
  )
  const workflow = await loadComfyWorkflow(workflowsDir, workflowKind, {
    INPUT_IMAGE: inputImage,
    OUTPUT_PREFIX: outputPrefix,
    ...parameters,
  })
  const result = await runComfyWorkflow(comfy, workflow, signal, stableKey)
  const qa = parseWhiteFieldQaReport(result.nodeOutputs['9'])
  return { result, qa }
}

/** Successful WhiteField main render. */
export interface WhiteFieldMainResult {
  readonly image: Buffer
  readonly qa: WhiteFieldQaReport
  readonly attempts: number
}

/**
 * Run `product-main-image` with three local retries. Compose failures fall back to these bytes.
 * @param comfy - resolved ComfyUI client.
 * @param workflowsDir - directory containing `product-main-image.json`.
 * @param source - original article frame.
 * @param signal - cancellation.
 * @returns 800×800 PNG bytes and QA text.
 */
export async function requestWhiteFieldMain(
  comfy: ComfyClient,
  workflowsDir: string | undefined,
  source: SourceImage,
  signal: AbortSignal,
): Promise<WhiteFieldMainResult> {
  return retryWhiteFieldRequest(signal, 'WhiteField main', attempt =>
    timeStage('whitefield.main', { stem: source.stem, attempt }, async () => {
      const { result, qa } = await runWhiteFieldWorkflow(
        comfy,
        workflowsDir,
        source,
        signal,
        'product-main-image',
        `dsh-product-pipeline/main/${source.hash.slice(0, 16)}_main`,
        WHITE_FIELD_MAIN_PARAMS,
      )
      const main = result.outputs.find(output => output.nodeId === '15')
      if (main === undefined || !/_main/iu.test(main.filename)) {
        throw /* plain-error: requestWhiteFieldMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: WhiteField node 15 did not return a _main image')
      }
      const image = await downloadComfyOutput(comfy, main, signal)
      const metadata = await sharp(image).metadata()
      if (metadata.width !== WHITE_FIELD_MAIN_PARAMS.SQUARE_SIDE
        || metadata.height !== WHITE_FIELD_MAIN_PARAMS.SQUARE_SIDE) {
        throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(
          `product-pipeline: WhiteField main is not 800×800 (got ${metadata.width}\u00d7${metadata.height})`,
        )
      }
      return { image, qa, attempts: attempt }
    }),
  )
}

/**
 * Narrow a main-image retry to requested stems.
 * @param available - eligible whole-article stems.
 * @param onlyMain - optional caller filter; omitted or empty means every stem.
 * @returns stems in requested order (or all available).
 */
export function selectMainSourceStems(
  available: readonly string[],
  onlyMain: readonly string[] | undefined,
): string[] {
  if (onlyMain === undefined || onlyMain.length === 0) return [...available]
  const byStem = new Map(available.map(stem => [stem.toLocaleLowerCase(), stem]))
  const wanted = [...new Set(onlyMain.map(stem => stem.trim().toLocaleLowerCase()))]
  const invalid = wanted.filter(stem => !byStem.has(stem))
  if (invalid.length > 0) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: onlyMain names stems that are not eligible mains: ${invalid.join(', ')}`)
  }
  return wanted.flatMap((stem) => {
    const matched = byStem.get(stem)
    return matched === undefined ? [] : [matched]
  })
}

/** One published-to-staging main frame. */
export interface MainRecord {
  readonly stem: string
  readonly fileName: string
  readonly attempts: number
  readonly qa: string
  readonly sha256: string
  readonly actualVersion: MainImageActualVersion
  readonly presetId?: string
  readonly angleSlot?: number
  readonly angleSource?: AngleSource
  readonly detectedAngleLabel?: string
  readonly angleConfidence?: number
  readonly fallbackReason?: string
  /** Actual cloud model; absent for local WhiteField records. */
  readonly model?: string
  /** Frozen cloud prompt revision; no pixel-preservation guarantee is implied. */
  readonly promptVersion?: string
  /** Original encoded bytes that supplied this product reference. */
  readonly sourceHash?: string
  /** Durable orientation-corrected reference and committed native result. */
  readonly sourceAttachment?: ImageAttachmentRef
  readonly resultAttachment?: ImageAttachmentRef
  /** Accepted cloud task collected without submitting another generation. */
  readonly taskId?: string
  /** True when onlyMain explicitly selected an otherwise unknown original. */
  readonly manualSelection?: boolean
}

/** One WhiteField failure that did not abort the rest of the mains. */
export interface FailedMainFrame {
  readonly stem: string
  readonly name: string
  readonly reason: string
  /** Stable cloud selection, source or generation diagnosis. Local failures may omit it. */
  readonly reasonCode?: CloudMainFailureCode
  /** Number of generation submissions, when recorded by the renderer. */
  readonly attempts?: number
  /** True only when a fresh generation is known to be safe. */
  readonly retryable?: boolean
}

/** Staging result of the main branch (no atomic publish). */
export interface MainBranchResult {
  readonly records: MainRecord[]
  readonly failedMain: FailedMainFrame[]
}

/**
 * Render mains into `stagingRoot/主图`: WhiteField V1, then v2.5 compose.
 * WhiteField three-strike failures go to `failedMain`. Compose/slot failures
 * write V1 bytes and record `fallbackReason`.
 * @param prepared - article frames with metrics.
 * @param frames - optional position to same-view photograph bindings.
 * @param _classification - colourways for SKU/images; main V2.5 uses per-frame angle resolution.
 * @param onlyMain - optional stem filter.
 * @param stagingRoot - per-run staging directory.
 * @param comfy - ComfyUI client.
 * @param workflowsDir - workflow JSON directory.
 * @param shadowsDir - pinned `hat-ps-shadow-v2.5` directory.
 * @param cutout - Toolbox client for the second V1 matte.
 * @param folderKey - same-article scheduler id (`relativePath`).
 * @param signal - cancellation.
 * @param concurrency - in-flight WhiteField submissions.
 * @param scheduler - cutout ceiling plus exclusive GPU for WhiteField.
 * @param angleVision - optional Ark vision classifier for low-margin prototype matches.
 * @param anglePrototype - optional local prototype matcher config.
 * @param prototypeBank - pre-built reference centroids when prototype matching is enabled.
 * @returns successful records and per-frame WhiteField failures.
 */
export async function runMainBranch(
  prepared: readonly PreparedArticleSource[],
  _classification: SourceClassification,
  onlyMain: readonly string[] | undefined,
  stagingRoot: string,
  comfy: ComfyClient,
  workflowsDir: string | undefined,
  shadowsDir: string,
  cutout: CutoutClient,
  folderKey: string,
  signal: AbortSignal,
  concurrency: number,
  scheduler: CutoutScheduler = passthroughScheduler,
  angleVision: AngleVisionConfig = DISABLED_ANGLE_VISION_CONFIG,
  anglePrototype: AnglePrototypeConfig = DISABLED_ANGLE_PROTOTYPE_CONFIG,
  prototypeBank?: AnglePrototypeBank,
  frames?: readonly import('./colors.ts').MainColorFrame[],
): Promise<MainBranchResult> {
  const eligibleShots = prepared.filter(item => isFullArticleShot(item.metric))
  if (eligibleShots.length === 0) {
    throw /* plain-error: runMainBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: no usable whole-article shot for 主图')
  }
  const selectedStems = selectMainSourceStems(eligibleShots.map(item => item.source.stem), onlyMain)
  const byStem = new Map(eligibleShots.map(item => [item.source.stem, item]))
  const shots = selectedStems.flatMap((stem) => {
    const frame = frames?.find(entry => entry.target.stem === stem)
    const item = byStem.get(frame?.structure.stem ?? stem)
    return item === undefined || (frames && !frame) ? [] : [{ item, target: frame?.target ?? item.source }]
  })
  let bundle: LoadedCalibratedShadowBundle | undefined
  let bundleFailure: string | undefined
  try {
    bundle = await loadCalibratedShadowBundleWithAutoGold(shadowsDir)
  } catch (error: unknown) {
    if (error instanceof ProductPipelineStateFailure) throw error
    bundleFailure = error instanceof Error ? error.message : String(error)
  }
  const stage = path.join(stagingRoot, '主图')
  await mkdir(stage, { recursive: true })
  const records: MainRecord[] = []
  const failedMain: FailedMainFrame[] = []
  await runWithConcurrency(shots, concurrency, async ({ item, target }) => {
    if (signal.aborted) throw /* plain-error: runMainBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: aborted')
    try {
      await timeStage('main.frame', { stem: item.source.stem, folderKey }, async () => {
        const fileName = `${target.stem}.png`
        const sourceBytes = await readFile(item.source.path)
        const resolved = await resolveProductAngleAsync({
          masterPath: item.master,
          stem: item.source.stem,
          originalName: item.source.name,
        }, {
          ...(anglePrototype.enabled && prototypeBank !== undefined
            ? { prototype: { config: anglePrototype, bank: prototypeBank } }
            : {}),
          ...(angleVision.enabled ? { vision: angleVision } : {}),
          imageBytes: sourceBytes,
          mimeType: sourceMimeType(item.source.path),
          signal,
        })
        const assignment = shadowAssignmentFromResolved(resolved, bundle?.presets ?? [])
        const frame = await scheduler.runExclusive(
          () => requestWhiteFieldMain(comfy, workflowsDir, item.source, signal),
          signal,
        )
        let image = frame.image
        let actualVersion: MainImageActualVersion = WHITEFIELD_MAIN_IMAGE_VERSION
        let fallbackReason: string | undefined
        if (bundleFailure !== undefined) {
          fallbackReason = `product-pipeline: V2 preset validation failed: ${bundleFailure}`
        } else if (assignment.presetId === undefined) {
          fallbackReason = assignment.fallbackReason
            ?? 'product-pipeline: product angle could not be matched to an approved shadow preset'
        } else {
          const preset = bundle?.presets.find(candidate => candidate.id === assignment.presetId)
          if (bundle === undefined || preset === undefined) {
            fallbackReason = 'product-pipeline: approved shadow preset is missing'
          } else {
            try {
              const mask = await scheduler.run(
                folderKey,
                () => requestCutoutBytes(
                  cutout,
                  frame.image,
                  `${item.source.stem}-whitefield-v1.png`,
                  folderKey,
                  signal,
                ),
                signal,
              )
              const composed = await composeCalibratedShadowMainWithAutoGold(
                shadowsDir,
                bundle,
                frame.image,
                mask,
                preset,
                item.source.stem,
              )
              bundle = composed.bundle
              image = composed.result.image
              actualVersion = CALIBRATED_SHADOW_MAIN_IMAGE_VERSION
            } catch (error: unknown) {
              if (error instanceof ProductPipelineStateFailure) throw error
              if (signal.aborted) throw error
              fallbackReason = `product-pipeline: V2 native render failed: ${error instanceof Error ? error.message : String(error)}`
            }
          }
        }
        await writeFile(path.join(stage, fileName), image)
        records.push({
          stem: target.stem,
          fileName,
          attempts: frame.attempts,
          qa: frame.qa.text,
          sha256: createHash('sha256').update(image).digest('hex'),
          actualVersion,
          ...assignment.presetId === undefined ? {} : { presetId: assignment.presetId },
          ...assignment.angleSlot === undefined ? {} : { angleSlot: assignment.angleSlot },
          ...assignment.angleSource === undefined ? {} : { angleSource: assignment.angleSource },
          ...assignment.detectedAngleLabel === undefined ? {} : { detectedAngleLabel: assignment.detectedAngleLabel },
          ...assignment.angleConfidence === undefined ? {} : { angleConfidence: assignment.angleConfidence },
          ...fallbackReason === undefined ? {} : { fallbackReason },
        })
      })
    } catch (error: unknown) {
      if (error instanceof ProductPipelineStateFailure) throw error
      if (signal.reason !== undefined) throw error
      failedMain.push({
        stem: target.stem,
        name: target.name,
        reason: error instanceof Error ? error.message : String(error),
      })
    }
  })
  return { records, failedMain }
}
