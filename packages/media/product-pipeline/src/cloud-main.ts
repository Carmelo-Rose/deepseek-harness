/**
 * Durable cloud main refinement with optional separate color references.
 * @module @deepseek-ai/dsh-product-pipeline/cloud-main
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { AttachmentStore, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {
  ImageGenerationService, ImageGenerationRun, ImageGenerationSlot, ImageQuality, ImageSize,
} from '@deepseek-ai/dsh-image-generation'
import { wait } from './abort.ts'
import type { AngleVisionConfig } from './vision-angle.ts'
import type { MainRecord, FailedMainFrame } from './main.ts'
import type { ProductPipelineMainFailureCode } from './types.ts'
import { selectMainSourceStems } from './main.ts'
import type { MainColorFrame } from './colors.ts'
import type { SourceImage } from './prepare.ts'
import { listSourceImages, partitionSources, runWithConcurrency } from './prepare.ts'
import { ProductFolderGate } from './scheduler.ts'
import { ProductPipelineStateFailure } from './job-state-error.ts'
import {
  classifyCloudMainSource, CLOUD_MAIN_CLASSIFIER_INSTRUCTION, cloudMainClassificationSchema,
} from './cloud-main-source.ts'
import type { CloudMainClassification } from './cloud-main-source.ts'

export { cloudMainClassificationSchema } from './cloud-main-source.ts'
export type { CloudMainClassification } from './cloud-main-source.ts'

/** Actual route, distinct from WhiteField pixel-preservation reports. */
export const CLOUD_MAIN_IMAGE_VERSION = 'cloud-reference-v1' as const

/** Approved hat trial prompt; the current original is its sole product reference. */
export const CLOUD_MAIN_HAT_PROMPT = '请对唯一参考图中的同一顶棒球帽做商业电商主图精修。严格保留原拍摄视角、朝向、帽型、帽檐曲率、扣带、金属件、真实颜色、刺绣图案与文字的字形和排布、缝线及织物纹理，不换款、不重设计，不主动修饰商品本身。只处理背景、地面阴影和边缘瑕疵，并将完整商品居中排入1:1正方形画面。背景为纯白，清除原图灰白摄影背景、大片投影、硬边阴影与背景杂点。重新生成真实自然的柔和接触阴影：沿帽檐和帽身靠近地面的位置贴合商品，接触处略深，向外逐渐变淡，阴影紧凑不过黑，保留自然落地感。不要灰色地板、明显地平线、椭圆黑块、悬浮感、重复阴影、硬截断、白色光边或反光镜面。保持一个完整帽子，主体约占画面80%到90%，帽檐、帽身和扣带全部可见，不裁断。不要新增文字、水印、道具、人或手。输出一张可作为白底商品主图的照片。'

/** Product-neutral refinement for supported categories without hat-specific structure words. */
export const CLOUD_MAIN_PRODUCT_PROMPT = '请对唯一参考图中的同一件商品做商业电商主图精修。严格保留原拍摄视角、朝向、商品外形、真实颜色、材质纹理、Logo、刺绣图案和文字的字形及排布、缝线、扣带与五金，不换款、不重设计，不主动修饰商品本身的真实褶皱或浮毛。只处理背景、地面阴影和边缘瑕疵，将完整商品居中排入1:1正方形画面，主体约占画面80%到90%，所有部件可见，不裁断、不补造新视角。背景为纯白，清除原图摄影背景、大片投影、硬边阴影与杂点。重新生成贴合商品落地位置的真实柔和接触阴影：接触处略深，向外逐渐变淡，阴影紧凑不过黑，保持自然落地感。不要灰色地板、明显地平线、椭圆黑块、悬浮感、重复阴影、硬截断、白色光边或反光镜面。不要新增文字、水印、道具、人或手。输出一张可作为白底商品主图的照片。'

const imageReferenceSchema = z.object({
  attachmentId: z.string().min(1).transform(value => AttachmentId(value)),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  bytes: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  name: z.string().optional(),
  originalDimensions: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).optional(),
}).strict().transform((value): ImageAttachmentRef => ({
  attachmentId: value.attachmentId, mediaType: value.mediaType, bytes: value.bytes,
  width: value.width, height: value.height,
  ...(value.name === undefined ? {} : { name: value.name }),
  ...(value.originalDimensions === undefined ? {} : { originalDimensions: value.originalDimensions }),
}))

const cloudMainRecordSchema = z.object({
  stem: z.string(), fileName: z.string(), attempts: z.number().int().nonnegative(),
  qa: z.string(), sha256: z.string(), actualVersion: z.literal(CLOUD_MAIN_IMAGE_VERSION),
  model: z.string(), promptVersion: z.string(), sourceHash: z.string(),
  sourceAttachment: imageReferenceSchema, resultAttachment: imageReferenceSchema,
  taskId: z.string().optional(), manualSelection: z.boolean().optional(),
}).strict()

/** One failed vendor task of an original, kept after a retry replaces it so the vendor's answer stays diagnosable. */
const cloudMainGenerationFailureSchema = z.object({
  attempt: z.number().int().positive(),
  at: z.number().int().nonnegative(),
  taskId: z.string().min(1).optional(),
  error: z.string(),
  errorSource: z.enum(['vendor', 'local']).optional(),
  errorCode: z.string().optional(),
  errorDetail: z.string().optional(),
  errorRaw: z.string().optional(),
}).strict()

/** Failure of one vendor task, with the vendor's extracted message in `errorDetail` and raw JSON body in `errorRaw`. */
export type CloudMainGenerationFailure = z.infer<typeof cloudMainGenerationFailureSchema>

/** Validated durable slot state; accepted tasks and saved images are never submitted again. */
export const cloudMainCheckpointSchema = z.object({
  stem: z.string().min(1), name: z.string().min(1), sourceHash: z.string().min(1),
  model: z.string().min(1), promptVersion: z.string().min(1), prompt: z.string().min(1),
  classificationVersion: z.string().min(1), classifierKey: z.string().min(1),
  deadline: z.number().int().positive(),
  state: z.enum(['admitted', 'classified', 'submitting', 'accepted', 'generated', 'written', 'published', 'failed', 'unknown']),
  sourceAttachment: imageReferenceSchema,
  structureReference: imageReferenceSchema.optional(),
  structureHash: z.string().optional(), colorHash: z.string().optional(), colorReference: imageReferenceSchema.optional(),
  classification: cloudMainClassificationSchema.optional(),
  taskId: z.string().min(1).optional(),
  resultAttachment: imageReferenceSchema.optional(),
  attempts: z.number().int().nonnegative().optional(),
  record: cloudMainRecordSchema.optional(),
  reason: z.string().optional(),
  failureLog: z.array(cloudMainGenerationFailureSchema).optional(),
  manualSelection: z.boolean().optional(),
}).strict().superRefine((value, context) => {
  if (Boolean(value.colorReference) !== Boolean(value.colorHash) || (value.colorReference && !value.structureHash)) {
    context.addIssue({ code: 'custom', message: 'missing colour reference identity' })
  }
  if (value.state !== 'admitted' && value.classification === undefined) {
    context.addIssue({ code: 'custom', message: 'cloud main execution requires its saved source classification' })
  }
  if (value.state === 'accepted' && value.taskId === undefined) {
    context.addIssue({ code: 'custom', message: 'accepted cloud main requires taskId' })
  }
  if ((value.state === 'generated' || value.state === 'written' || value.state === 'published')
    && value.resultAttachment === undefined) {
    context.addIssue({ code: 'custom', message: 'collected cloud main requires resultAttachment' })
  }
  if ((value.state === 'written' || value.state === 'published') && value.record === undefined) {
    context.addIssue({ code: 'custom', message: 'written cloud main requires record' })
  }
})

/** One original's frozen input, vendor task, native result and publication progress. */
export type CloudMainCheckpoint = z.infer<typeof cloudMainCheckpointSchema>

/** Owning product-job storage; save must commit before resolving. */
export interface CloudMainCheckpointStore {
  /** @param stem - admitted original stem. @returns its durable state, when present. */
  read(stem: string): Promise<CloudMainCheckpoint | undefined>
  /** @param checkpoint - replacement state. @returns after the state commits durably. */
  save(checkpoint: CloudMainCheckpoint): Promise<void>
}

/** Source-hash and classifier-version cache, separate from one job's frozen input. */
export interface CloudMainClassificationCache {
  /** @param sourceHash - original bytes identity. @param classifierKey - classifier revision. @returns a saved decision. */
  read(sourceHash: string, classifierKey: string): Promise<CloudMainClassification | undefined>
  /**
   * @param sourceHash - original bytes identity.
   * @param classifierKey - classifier revision.
   * @param classification - decision.
   * @returns after commit.
   */
  save(sourceHash: string, classifierKey: string, classification: CloudMainClassification): Promise<void>
}

/** Deployment-resolved cloud choices, frozen by the owning product job. */
export interface CloudMainConfig {
  readonly model: string
  /** Vendor size tier sent with new generate requests; omitted for models without an HD tier. */
  readonly imageSize?: ImageSize | undefined
  /** Vendor compute-quality tier sent with new generate requests; omitted sends none. */
  readonly quality?: ImageQuality | undefined
  /** Square delivery edge in pixels; jobs frozen before this field existed keep 800. */
  readonly outputSize?: number | undefined
  /**
   * New tasks submitted per original after the vendor reports one as `failed`; jobs frozen before this
   * field existed never retry. Each retry passes the owner check and model-input log of a fresh submission.
   */
  readonly failedTaskRetries?: number | undefined
  /** Wait in milliseconds before each such retry; jobs frozen before this field existed use 0. */
  readonly failedTaskRetryDelayMs?: number | undefined
  readonly promptVersion: string
  readonly prompt: string
  readonly concurrency: number
  readonly referenceMaxEdge: number
  readonly referenceJpegQuality: number
  readonly sourceVisionMaxTokens: number
  /** SKU comparison output budget; absent in jobs admitted before visual SKU grouping. */
  readonly skuVisionMaxTokens?: number | undefined
  /** Maximum original count admitted to one visual SKU comparison. */
  readonly skuVisionMaxImages?: number | undefined
  readonly classificationVersion: string
  readonly classifier: AngleVisionConfig
}

/** Exact source identity admitted by the persistent job. New files do not add paid slots on recovery. */
export interface CloudMainSourceIdentity {
  readonly stem: string
  readonly name: string
  readonly hash: string
}

/** Logged before a new classifier or generator request; resume only collects an existing task. */
export interface CloudMainModelInput {
  readonly stem: string
  readonly sourceHash: string
  readonly referenceImage: ImageAttachmentRef
  readonly structureHash?: string
  readonly colorReference?: ImageAttachmentRef
  readonly colorHash?: string
  readonly kind: 'classification' | 'generation'
  readonly model: string
  readonly prompt: string
}

/** Classified source count and new submissions admitted before any generation starts. */
export interface CloudMainPlan {
  readonly eligible: number
  readonly pending: number
  readonly model: string
  readonly sourceStems: readonly string[]
}

/** Cloud dependencies and durable hooks resolved by the owning product-set service. */
export interface CloudMainRun {
  readonly config: CloudMainConfig
  readonly vendor: Pick<ImageGenerationService, 'generate' | 'resume'>
  readonly attachments: Pick<AttachmentStore, 'saveImage' | 'readImage'>
  readonly checkpoint?: CloudMainCheckpointStore
  readonly classificationCache?: CloudMainClassificationCache
  readonly sourceManifest?: readonly CloudMainSourceIdentity[]
  readonly deadline: number
  readonly consume?: (stem: string, sourceHash: string) => Promise<void>
  readonly onModelInput?: (input: CloudMainModelInput) => Promise<void>
  readonly onPlan?: (plan: CloudMainPlan) => Promise<void>
  readonly onRecord?: (record: MainRecord) => Promise<void>
  /** Resolve the live credential provider's authoritative decision without persisting the key. Omission retains environment resolution. */
  readonly resolveClassifierCredential?: () => Promise<string | undefined>
  /** Reject an archived owner immediately before each new classifier or generation request. Resume collection does not call it. */
  readonly assertOwnerActive?: () => void
  readonly classify?: (source: SourceImage, bytes: Uint8Array, signal: AbortSignal) => Promise<CloudMainClassification>
}

/** Branch result; unknown inputs and slot failures remain visible beside completed mains. */
export interface CloudMainBranchResult {
  readonly records: MainRecord[]
  readonly failedMain: FailedMainFrame[]
  readonly warnings: string[]
}

/** Stable source-selection and generation diagnoses carried with failed originals. */
export type CloudMainFailureCode = ProductPipelineMainFailureCode

/** Expected per-source failure; other independent originals can still complete. */
export class CloudMainFailure extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** @param code - stable failure identity. @param message - affected original and safe next action. */
  constructor(
    readonly code: CloudMainFailureCode,
    message: string,
  ) {
    super(message)
    this.name = 'CloudMainFailure'
  }
}

function hash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Count saved generation submissions, including an accepted task not yet in the failure log.
 * @param checkpoint - durable original execution state.
 * @returns recorded attempt count, or zero before any generation submission.
 */
export function cloudMainAttemptCount(checkpoint: CloudMainCheckpoint | undefined): number {
  if (checkpoint === undefined) return 0
  if (checkpoint.attempts !== undefined) return checkpoint.attempts
  const failures = checkpoint.failureLog ?? []
  let current = 0
  if ((checkpoint.taskId !== undefined && !failures.some(failure => failure.taskId === checkpoint.taskId))
    || checkpoint.state === 'submitting' || checkpoint.state === 'unknown') current = 1
  return failures.length + current
}

/**
 * Whether a failed original has a confirmed failed vendor task that can be replaced.
 * @param checkpoint - retained source execution state.
 * @returns true only after the vendor declared its current task failed.
 */
export function canRetryCloudMain(checkpoint: CloudMainCheckpoint | undefined): boolean {
  return checkpoint?.state === 'failed' && checkpoint.failureLog?.at(-1)?.errorCode === 'vendor-task-failed'
}

function failedFrame(source: SourceImage, error: unknown, checkpoint?: CloudMainCheckpoint): FailedMainFrame {
  return { stem: source.stem, name: source.name,
    reason: error instanceof Error ? error.message : String(error),
    reasonCode: error instanceof CloudMainFailure ? error.code : 'generation-failed',
    attempts: cloudMainAttemptCount(checkpoint),
    retryable: error instanceof CloudMainFailure && error.code === 'generation-failed' && canRetryCloudMain(checkpoint) }
}

function generationFailure(
  attempt: number,
  slot: ImageGenerationSlot | undefined,
  error: string,
  taskId: string | undefined,
): CloudMainGenerationFailure {
  return {
    attempt, at: Date.now(), error,
    ...(taskId === undefined ? {} : { taskId }),
    ...(slot?.errorSource === undefined ? {} : { errorSource: slot.errorSource }),
    ...(slot?.errorCode === undefined ? {} : { errorCode: slot.errorCode }),
    ...(slot?.errorDetail === undefined ? {} : { errorDetail: slot.errorDetail }),
    ...(slot?.errorRaw === undefined ? {} : { errorRaw: slot.errorRaw }),
  }
}

async function readOriginal(source: SourceImage): Promise<Buffer> {
  const bytes = await readFile(source.path)
  if (hash(bytes) !== source.hash) {
    throw new CloudMainFailure('source-changed', 'original changed after admission: ' + source.name + '; start a new job for the changed original')
  }
  return bytes
}

/**
 * Generate one same-view main per full original; reference, acceptance and native result
 * checkpoints precede their dependent operations. Classified fresh inputs share one
 * plan admission; accepted tasks collect while fresh inputs wait for their owner.
 * A submission intent without a task ID becomes outcome-unknown on recovery and
 * never starts another paid generation.
 * @param input - frozen cloud dependencies, original directory, staging, selection and cancellation.
 * @returns independent successes, failed sources and selection diagnostics.
 */
export async function runCloudMainBranch(input: CloudMainRun & {
  readonly deferPublication?: boolean
  readonly includeUnbound?: boolean
  readonly frames?: readonly MainColorFrame[]
  readonly originalDir: string
  readonly stagingRoot: string
  readonly onlyMain: readonly string[] | undefined
  readonly signal: AbortSignal
}): Promise<CloudMainBranchResult> {
  const { config } = input
  const stop = new AbortController()
  const signal = AbortSignal.any([input.signal, stop.signal])
  let stateFailure: ProductPipelineStateFailure | undefined
  const preserveStateFailure = (error: unknown): void => {
    if (error instanceof ProductPipelineStateFailure) {
      stateFailure ??= error
      stop.abort(stateFailure)
      throw stateFailure
    }
  }
  const committed = async <T>(operation: string, work: () => Promise<T>): Promise<T> => {
    signal.throwIfAborted()
    try {
      return await work()
    } catch (error: unknown) {
      signal.throwIfAborted()
      const failure = error instanceof ProductPipelineStateFailure ? error : new ProductPipelineStateFailure(operation, error)
      stateFailure ??= failure
      stop.abort(stateFailure)
      throw stateFailure
    }
  }
  const saveCheckpoint = async (next: CloudMainCheckpoint): Promise<CloudMainCheckpoint> => {
    await committed('cloud ' + next.state + ' checkpoint for ' + next.name,
      async () => { await input.checkpoint?.save(next) })
    return next
  }
  signal.throwIfAborted()
  const scanned = await listSourceImages(input.originalDir)
  const manifest = input.sourceManifest
  const sources = manifest === undefined ? scanned : manifest.map((identity) => {
    const source = scanned.find(candidate => candidate.stem === identity.stem && candidate.name === identity.name)
    if (source === undefined || source.hash !== identity.hash) {
      throw new CloudMainFailure('source-changed', 'admitted original is missing or changed: ' + identity.name + '; start a new job for the changed source set')
    }
    return source
  })
  const { article, details } = partitionSources(sources)
  const explicitSelection = input.onlyMain !== undefined && input.onlyMain.length > 0
  const requested = new Set(selectMainSourceStems(sources.map(source => source.stem), input.onlyMain))
  if (explicitSelection && details.some(source => requested.has(source.stem))) {
    throw new CloudMainFailure('detail-source', 'onlyMain contains a named detail original; choose a complete article image')
  }
  const frames = new Map(input.frames?.map(frame => [frame.target.stem, frame]))
  const selected = article.filter(source => requested.has(source.stem)
    && (!input.frames || input.includeUnbound || frames.has(source.stem)))
  for (const frame of frames.values()) {
    for (const photo of [frame.target, frame.structure, frame.color]) {
      if (photo && !(photo === frame.color ? sources : article).some(item => item.name === photo.name && item.hash === photo.hash)) {
        throw new CloudMainFailure('source-changed', '颜色或角度参考图已变化，请重新选择')
      }
    }
  }
  const stage = path.join(input.stagingRoot, '主图')
  await mkdir(stage, { recursive: true })
  const records: MainRecord[] = []
  const failedMain: FailedMainFrame[] = []
  const warnings = details.map(source => 'excluded named detail original: ' + source.name)
  const classifierKey = hash(Buffer.from(JSON.stringify({
    version: config.classificationVersion, model: config.classifier.model,
    baseUrl: config.classifier.baseUrl, minConfidence: config.classifier.minConfidence,
    instruction: CLOUD_MAIN_CLASSIFIER_INSTRUCTION,
  })))
  const admitted = new Map<string, CloudMainCheckpoint>()
  const existing = new Map<string, CloudMainCheckpoint>()
  const invalid = new Set<string>()
  await runWithConcurrency(selected, config.concurrency, async (source) => {
    try {
      const saved = await committed('cloud checkpoint read for ' + source.name, async () => await input.checkpoint?.read(source.stem))
      if (saved === undefined) return
      const checkpoint = cloudMainCheckpointSchema.parse(saved)
      const frame = frames.get(source.stem)
      if (checkpoint.sourceHash !== source.hash || checkpoint.name !== source.name
        || (checkpoint.structureHash ?? source.hash) !== (frame?.structure.hash ?? source.hash)
        || checkpoint.colorHash !== frame?.color?.hash || Boolean(checkpoint.colorReference) !== Boolean(frame?.color)) {
        throw new CloudMainFailure('source-changed', 'checkpoint refers to another original revision: ' + source.name)
      }
      existing.set(source.stem, checkpoint)
    } catch (error: unknown) {
      preserveStateFailure(error)
      signal.throwIfAborted()
      invalid.add(source.stem)
      failedMain.push(failedFrame(source, error))
    }
  })
  const recoverable = selected.filter((source) => {
    const checkpoint = existing.get(source.stem)
    return checkpoint !== undefined && checkpoint.state !== 'unknown' && checkpoint.state !== 'failed'
      && (checkpoint.resultAttachment !== undefined || checkpoint.taskId !== undefined)
  })
  const recoveredStems = new Set(recoverable.map(source => source.stem))
  const generationGate = new ProductFolderGate(config.concurrency)
  let planFailure: string | undefined
  const needsSubmit = (checkpoint: CloudMainCheckpoint): boolean =>
    (checkpoint.state === 'admitted' || checkpoint.state === 'classified')
    && checkpoint.taskId === undefined && checkpoint.resultAttachment === undefined
  for (const source of recoverable) {
    const checkpoint = existing.get(source.stem)
    if (checkpoint !== undefined) admitted.set(source.stem, checkpoint)
  }
  const recovering = Promise.all(recoverable.map(source => generationGate.run(source.stem, () => collect(source), signal)))
  const freshSources = selected.filter(source => !invalid.has(source.stem) && !recoveredStems.has(source.stem))

  const fresh = (async () => {
    await runWithConcurrency(freshSources, config.concurrency, async (source) => {
      let checkpoint: CloudMainCheckpoint | undefined
      try {
        signal.throwIfAborted()
        checkpoint = existing.get(source.stem)
        const frame = frames.get(source.stem)
        const structure = frame?.structure ?? source
        const original = await readOriginal(structure)
        if (checkpoint === undefined) {
          const jpeg = await sharp(original).rotate().resize(config.referenceMaxEdge, config.referenceMaxEdge, {
            fit: 'inside', withoutEnlargement: true,
          }).flatten({ background: '#ffffff' }).jpeg({ quality: config.referenceJpegQuality }).toBuffer()
          const reference = await committed('source attachment for ' + source.name,
            async () => await input.attachments.saveImage({ data: jpeg, mediaType: 'image/jpeg', name: structure.name }))
          const color = frame?.color
          const targetJpeg = color && await sharp(await readOriginal(color)).rotate()
            .resize(config.referenceMaxEdge, config.referenceMaxEdge, { fit: 'inside', withoutEnlargement: true })
            .flatten({ background: '#ffffff' }).jpeg({ quality: config.referenceJpegQuality }).toBuffer()
          const colorReference = color && targetJpeg && await committed('colour reference for ' + source.name,
            () => input.attachments.saveImage({ data: targetJpeg, mediaType: 'image/jpeg', name: color.name }))
          // Keep the original for classification. Suppress the donor palette and fine print in generation.
          const neutral = color && await sharp(jpeg).greyscale().blur(Math.max(1, config.referenceMaxEdge / 320))
            .jpeg({ quality: config.referenceJpegQuality }).toBuffer()
          const structureReference = neutral && await committed('structure reference for ' + source.name,
            () => input.attachments.saveImage({ data: neutral, mediaType: 'image/jpeg', name: structure.name }))
          checkpoint = await saveCheckpoint({
            stem: source.stem, name: source.name, sourceHash: source.hash,
            model: config.model,
            ...(frame ? { structureHash: structure.hash } : {}),
            ...(color && colorReference ? {
              colorHash: color.hash, colorReference, structureReference, promptVersion: config.promptVersion + '-color-v2',
              prompt: '图一确定商品视角、结构、轮廓和部件位置。图二是指定的颜色参考实拍，严格匹配图二商品各部位的色相、饱和度和明暗关系，忽略背景色。保持图一的拍摄角度、商品款式、材质、图案、文字和 Logo 位置，不照搬图二的构图或背景，不补造遮挡的标识。完整单件居中，纯白背景，真实柔和接触阴影，主体占画面80%到90%，无道具、无水印。',
            } : { promptVersion: config.promptVersion, prompt: config.prompt }),
            classificationVersion: config.classificationVersion, classifierKey,
            deadline: input.deadline, sourceAttachment: reference, state: 'admitted',
          })
        }
        let classification = checkpoint.classification
        if (classification === undefined) {
          const saved = checkpoint
          classification = await committed('source classification cache read for ' + source.name,
            async () => await input.classificationCache?.read(structure.hash, saved.classifierKey))
          if (classification === undefined) {
            if (Date.now() >= checkpoint.deadline) {
              throw new CloudMainFailure('generation-failed', 'cloud main deadline expired: ' + source.name)
            }
            const stored = await committed('source attachment read for ' + source.name,
              async () => await input.attachments.readImage(saved.sourceAttachment, signal))
            await input.onModelInput?.({
              stem: source.stem, sourceHash: source.hash, referenceImage: checkpoint.sourceAttachment,
              ...(frame ? { structureHash: structure.hash } : {}),
              kind: 'classification', model: config.classifier.model,
              prompt: CLOUD_MAIN_CLASSIFIER_INSTRUCTION + '\n\n判断这张原图是完整商品、局部特写还是无法判断。',
            })
            if (input.classify !== undefined) {
              input.assertOwnerActive?.()
              classification = await input.classify(structure, stored.data, signal)
            } else if (input.resolveClassifierCredential === undefined) {
              input.assertOwnerActive?.()
              classification = await classifyCloudMainSource(config.classifier, stored.data, signal,
                config.sourceVisionMaxTokens, stored.ref.mediaType)
            } else {
              const key = await committed('source classifier credential resolution for ' + source.name, input.resolveClassifierCredential)
              input.assertOwnerActive?.()
              classification = await classifyCloudMainSource(config.classifier, stored.data, signal,
                config.sourceVisionMaxTokens, stored.ref.mediaType, key)
            }
            if (classification.kind !== 'unknown') {
              const decision = classification
              await committed('source classification cache save for ' + source.name,
                async () => { await input.classificationCache?.save(structure.hash, saved.classifierKey, decision) })
            }
          }
          checkpoint = await saveCheckpoint({ ...checkpoint, classification, state: 'classified' })
        }
        if (classification.kind === 'detail') {
          if (explicitSelection) throw new CloudMainFailure('detail-source', 'selected original is a detail crop: ' + source.name)
          warnings.push('excluded detail crop: ' + source.name + ' (' + classification.reason + ')')
          return
        }
        if (classification.kind === 'unknown' && !explicitSelection) {
          throw new CloudMainFailure('selection-required', 'source requires manual selection: ' + source.name + '; ' + classification.reason + '; choose this original explicitly with onlyMain to continue')
        }
        if (classification.kind === 'unknown' && checkpoint.manualSelection !== true) {
          checkpoint = await saveCheckpoint({ ...checkpoint, manualSelection: true })
          warnings.push('operator selected uncertain original: ' + source.name + '; inspect the generated product carefully')
        }
        admitted.set(source.stem, checkpoint)
      } catch (error: unknown) {
        preserveStateFailure(error)
        signal.throwIfAborted()
        if (error instanceof Error && error.name === 'ProductPipelineSuspended') throw error
        failedMain.push(failedFrame(source, error, checkpoint))
      }
    })
    const eligible = selected.filter(source => admitted.has(source.stem))
    try {
      await input.onPlan?.({
        eligible: eligible.length,
        pending: [...admitted.values()].filter(needsSubmit).length,
        model: config.model,
        sourceStems: eligible.map(source => source.stem),
      })
    } catch (error: unknown) {
      preserveStateFailure(error)
      signal.throwIfAborted()
      if (error instanceof Error && error.name === 'ProductPipelineSuspended') throw error
      planFailure = error instanceof Error ? error.message : String(error)
    }
    await runWithConcurrency(eligible.filter(source => !recoveredStems.has(source.stem)), config.concurrency,
      source => generationGate.run(source.stem, () => collect(source), signal))
  })()
  const settled = await Promise.allSettled([fresh, recovering])
  for (const result of settled) {
    if (result.status === 'fulfilled') continue
    const reason: unknown = result.reason
    throw reason instanceof Error ? reason : /* plain-error: runCloudMainBranch constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('product-pipeline: cloud main execution stopped')
  }

  async function collect(source: SourceImage): Promise<void> {
    let checkpoint = admitted.get(source.stem)
    try {
      signal.throwIfAborted()
      if (checkpoint === undefined) throw new CloudMainFailure('checkpoint-invalid', 'cloud main selection lost its input checkpoint')
      if (planFailure !== undefined && needsSubmit(checkpoint)) {
        throw new CloudMainFailure('generation-failed', planFailure)
      }
      if (checkpoint.state === 'unknown' || (checkpoint.state === 'submitting' && checkpoint.taskId === undefined)) {
        throw new CloudMainFailure('submission-outcome-unknown', 'vendor acceptance is unknown for ' + source.name + '; do not automatically resubmit; verify the original task before a manual retry')
      }
      if (checkpoint.state === 'failed') {
        throw new CloudMainFailure('generation-failed', checkpoint.reason ?? 'previous cloud task failed; start an explicit source retry')
      }
      let image = checkpoint.resultAttachment
      while (image === undefined) {
        signal.throwIfAborted()
        if (Date.now() >= checkpoint.deadline) {
          throw new CloudMainFailure('generation-failed', 'cloud main deadline expired: ' + source.name)
        }
        let acceptanceTail: Promise<void> | undefined
        const persistAcceptance = async (accepted: { readonly taskId: string }): Promise<void> => {
          if (checkpoint === undefined) throw new CloudMainFailure('checkpoint-invalid', 'cloud main acceptance has no input checkpoint')
          const next = { ...checkpoint, state: 'accepted' as const, taskId: accepted.taskId }
          try {
            await committed('accepted task ' + accepted.taskId + ' checkpoint for ' + source.name,
              async () => { await input.checkpoint?.save(next) })
          } catch (error: unknown) {
            // Retaining the accepted ID is idempotent; all dependent requests remain stopped.
            try {
              await input.checkpoint?.save(next)
              checkpoint = next
            } catch (checkpointError: unknown) {
              throw new ProductPipelineStateFailure('accepted task ' + accepted.taskId + ' checkpoint for ' + source.name,
                /* plain-error: persistAcceptance constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new AggregateError([error, checkpointError], 'The accepted task ID could not be persisted'))
            }
            throw error
          }
          checkpoint = next
        }
        const options = {
          signal,
          deadline: checkpoint.deadline,
          onTaskAccepted: (accepted: { readonly taskId: string }): Promise<void> => {
            acceptanceTail = persistAcceptance(accepted)
            return acceptanceTail
          },
        }
        let run: ImageGenerationRun
        if (checkpoint.taskId !== undefined) {
          run = input.vendor.resume({ taskId: checkpoint.taskId, model: checkpoint.model }, options)
        } else {
          const structure = checkpoint.structureReference ?? checkpoint.sourceAttachment
          await input.onModelInput?.({
            stem: source.stem, sourceHash: source.hash, referenceImage: structure,
            ...(checkpoint.structureHash ? { structureHash: checkpoint.structureHash } : {}),
            ...(checkpoint.colorReference && checkpoint.colorHash
              ? { colorReference: checkpoint.colorReference, colorHash: checkpoint.colorHash } : {}),
            kind: 'generation', model: checkpoint.model, prompt: checkpoint.prompt,
          })
          checkpoint = await saveCheckpoint({ ...checkpoint, state: 'submitting', attempts: cloudMainAttemptCount(checkpoint) + 1 })
          input.assertOwnerActive?.()
          // Size and quality belong to the model the checkpoint froze; a config edited mid-job must not mix them.
          const sameModel = checkpoint.model === config.model
          run = input.vendor.generate({
            prompt: checkpoint.prompt, model: checkpoint.model, aspectRatio: '1:1',
            ...(sameModel && config.imageSize !== undefined ? { imageSize: config.imageSize } : {}),
            ...(sameModel && config.quality !== undefined ? { quality: config.quality } : {}),
            variants: 1, referenceImages: checkpoint.colorReference
              ? [structure, checkpoint.colorReference] : [structure],
            replyType: 'async', maxAttempts: 1,
          }, options)
        }
        let snapshot: Awaited<ImageGenerationRun['result']>
        try {
          snapshot = await run.result
        } finally {
          // Vendor cancellation can settle before an accepted ID finishes its durable save.
          await acceptanceTail
        }
        const slot = snapshot.slots[0]
        image = slot?.status === 'succeeded' ? slot.image : undefined
        if (image === undefined) {
          const reason = slot?.error ?? 'cloud task returned no committed image'
          const taskId = slot?.taskId ?? checkpoint.taskId
          if (slot?.errorCode === 'task-checkpoint-failed') {
            if (taskId !== undefined) {
              const next = { ...checkpoint, state: 'accepted' as const, taskId, reason }
              try {
                await input.checkpoint?.save(next)
                checkpoint = next
              } catch (error: unknown) {
                preserveStateFailure(error)
                throw new ProductPipelineStateFailure('accepted task ' + taskId + ' checkpoint for ' + source.name, error)
              }
            }
            throw stateFailure ?? new ProductPipelineStateFailure('vendor task acceptance checkpoint for ' + source.name, reason)
          }
          if (slot?.errorCode === 'submission-outcome-unknown') {
            checkpoint = await saveCheckpoint({ ...checkpoint, state: 'unknown', reason })
            throw new CloudMainFailure('submission-outcome-unknown', 'cloud main acceptance is unknown: ' + source.name + '; ' + reason)
          }
          const failureLog = [...checkpoint.failureLog ?? [],
            generationFailure((checkpoint.failureLog?.length ?? 0) + 1, slot, reason, taskId)]
          const retryDelay = config.failedTaskRetryDelayMs ?? 0
          // Only a task the vendor itself declared failed is replaced; an expired budget keeps the vendor's reason.
          if (slot?.errorCode === 'vendor-task-failed' && failureLog.length <= (config.failedTaskRetries ?? 0)
            && Date.now() + retryDelay < checkpoint.deadline) {
            const next: CloudMainCheckpoint = { ...checkpoint, state: 'classified', failureLog }
            delete next.taskId
            delete next.reason
            checkpoint = await saveCheckpoint(next)
            await wait(retryDelay, signal)
            continue
          }
          checkpoint = await saveCheckpoint({
            ...checkpoint,
            state: taskId === undefined || slot?.errorCode === 'vendor-task-failed' || slot?.errorCode === 'vendor-task-violation'
              ? 'failed' : 'accepted',
            ...(taskId === undefined ? {} : { taskId }),
            reason,
            failureLog,
          })
          if (slot?.errorCode === 'query-auth-failed') {
            throw new ProductPipelineStateFailure('accepted cloud task ' + (taskId ?? 'without a confirmed ID')
              + ' query authorization for ' + source.name, reason)
          }
          const retried = failureLog.length - 1
          throw new CloudMainFailure('generation-failed',
            retried === 0 ? reason : reason + '（云端已自动重试 ' + String(retried) + ' 次仍失败）')
        }
        checkpoint = await saveCheckpoint({
          ...checkpoint, state: 'generated', resultAttachment: image,
          attempts: cloudMainAttemptCount(checkpoint),
        })
      }
      await committed('successful image quota for ' + source.name, async () => { await input.consume?.(source.stem, source.hash) })
      const native = image
      const stored = await committed('result attachment read for ' + source.name, async () => await input.attachments.readImage(native, signal))
      const edge = config.outputSize ?? 800
      const png = await sharp(stored.data).rotate().flatten({ background: '#ffffff' })
        .resize(edge, edge, { fit: 'contain', background: '#ffffff' }).png().toBuffer()
      await readOriginal(source)
      const fileName = source.stem + '.png'
      await committed('cloud staged PNG for ' + source.name,
        async () => { await writeFileAtomic(path.join(stage, fileName), png, { mode: 0o644 }) })
      const record: MainRecord = {
        stem: source.stem, fileName, attempts: checkpoint.attempts ?? 1,
        qa: 'review-required; product detail fidelity requires human comparison',
        sha256: hash(png), actualVersion: CLOUD_MAIN_IMAGE_VERSION,
        model: checkpoint.model, promptVersion: checkpoint.promptVersion, sourceHash: source.hash,
        sourceAttachment: checkpoint.sourceAttachment, resultAttachment: image,
        ...(checkpoint.taskId === undefined ? {} : { taskId: checkpoint.taskId }),
        ...(checkpoint.manualSelection === true ? { manualSelection: true } : {}),
      }
      checkpoint = await saveCheckpoint({ ...checkpoint, state: 'written', resultAttachment: image, record: cloudMainRecordSchema.parse(record) })
      await input.onRecord?.(record)
      if (!input.deferPublication) checkpoint = await saveCheckpoint({ ...checkpoint, state: 'published' })
      records.push(record)
    } catch (error: unknown) {
      preserveStateFailure(error)
      signal.throwIfAborted()
      if (error instanceof Error && error.name === 'ProductPipelineSuspended') throw error
      failedMain.push(failedFrame(source, error, checkpoint))
    }
  }
  records.sort((first, second) => selected.findIndex(source => source.stem === first.stem)
    - selected.findIndex(source => source.stem === second.stem))
  failedMain.sort((first, second) => selected.findIndex(source => source.stem === first.stem)
    - selected.findIndex(source => source.stem === second.stem))
  if (records.length === 0 && failedMain.length === 0) {
    throw new CloudMainFailure('detail-source', 'originals contain no complete article image; choose whole-product originals')
  }
  return { records, failedMain, warnings }
}
