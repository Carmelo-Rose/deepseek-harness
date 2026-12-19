/** Durable paid-submission budget and collection checkpoints for private template samples.
 * @module @deepseek-ai/dsh-product-pipeline/template-review
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { AttachmentId, type ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import { IMAGE_BACKGROUNDS, IMAGE_QUALITIES, IMAGE_SIZES } from '@deepseek-ai/dsh-image-generation'
import type { ImageGenerationRequest, ImageGenerationRun, ImageGenerationRunOptions, ImageGenerationSnapshot } from '@deepseek-ai/dsh-image-generation'
import type { ImageSlotVendor } from './images.ts'
import { ProductPipelineStateFailure } from './job-state-error.ts'

/** One campaign retains its original budget across template versions and source products. */
export interface TemplateReviewConfig {
  /** Single unsigned candidate bundle selected for this Host's current review. */
  readonly workflowId: string
  /** Stable campaign identity retaining the same paid budget across candidate versions and products. */
  readonly campaignId: string
  /** Total reserved paid submissions, including historical, failed and unknown submissions; immutable once recorded. */
  readonly paidLimit: number
  /** Paid submissions made before this ledger existed; immutable once the campaign is recorded. */
  readonly priorPaidSubmissions: number
}

/** Frozen bundle and original-product identities; an absent sample key reuses identical requests. */
export interface TemplateReviewContext {
  readonly workflowId: string
  readonly manifestHash: string
  readonly sourceHashes: readonly string[]
  readonly sampleKey?: string
}

const hashSchema = z.string().regex(/^[0-9a-f]{64}$/u)
// Both files shape an ImageAttachmentRef, but template-review enforces .strict() on originalDimensions while cloud-main does not;
// merging either schema would change validation.
/* jscpd:ignore-start */
const imageSchema = z.object({
  attachmentId: z.string().min(1).transform(value => AttachmentId(value)),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  bytes: z.number().int().nonnegative(), width: z.number().int().positive(), height: z.number().int().positive(),
  name: z.string().optional(),
  originalDimensions: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).strict().optional(),
}).strict().transform((image): ImageAttachmentRef => ({
  attachmentId: image.attachmentId, mediaType: image.mediaType, bytes: image.bytes, width: image.width, height: image.height,
  ...(image.name === undefined ? {} : { name: image.name }),
  ...(image.originalDimensions === undefined ? {} : { originalDimensions: image.originalDimensions }),
}))
/* jscpd:ignore-end */
const resultSchema = z.object({
  image: imageSchema, model: z.string().min(1), attempt: z.number().int().nonnegative(), stopped: z.boolean(),
  taskId: z.string().min(1).optional(), imageSize: z.enum(IMAGE_SIZES).optional(),
  quality: z.enum(IMAGE_QUALITIES).optional(), background: z.enum(IMAGE_BACKGROUNDS).optional(),
}).strict()
const sampleSchema = z.object({
  workflowId: z.string().min(1), manifestHash: hashSchema, sourceHashes: z.array(hashSchema).readonly(),
  sampleKey: z.string().optional(), requestHash: hashSchema,
  prompt: z.string().min(1), model: z.string().min(1), referenceHashes: z.array(hashSchema).readonly(),
  state: z.enum(['submitting', 'accepted', 'unknown', 'failed', 'generated']),
  deadline: z.number().int().positive().optional(), taskId: z.string().min(1).optional(),
  reason: z.string().optional(), result: resultSchema.optional(),
}).strict().superRefine((sample, context) => {
  if (sample.state === 'accepted' && (sample.taskId === undefined || sample.deadline === undefined)) {
    context.addIssue({ code: 'custom', message: 'accepted template sample requires taskId and original deadline' })
  }
  if (sample.state === 'generated' && sample.result === undefined) {
    context.addIssue({ code: 'custom', message: 'generated template sample requires a committed image' })
  }
})
const campaignSchema = z.object({
  workspaceId: z.string().min(1), campaignId: z.string().min(1),
  paidLimit: z.number().int().positive(), priorPaidSubmissions: z.number().int().nonnegative(),
  samples: z.record(hashSchema, sampleSchema),
}).strict().superRefine((campaign, context) => {
  if (campaign.priorPaidSubmissions + Object.keys(campaign.samples).length > campaign.paidLimit) {
    context.addIssue({ code: 'custom', message: 'template sample reservations exceed the campaign budget' })
  }
})
type Sample = z.infer<typeof sampleSchema>
type SampleResult = z.infer<typeof resultSchema>

/** Private sampling records are authoritative and fail closed when their durable data is invalid. */
export const productTemplateReviewDomain = defineDomain({
  name: 'product_template_review', version: 1,
  tables: { campaigns: domainTable(campaignSchema) },
})

/** A refused or failed sample; the campaign retains every reserved submission. */
export class TemplateReviewFailure extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param code - stable identity for operator recovery and admission handling.
   * @param message - affected sample and safe next action.
   * @param cause - original provider failure when present; absent for admission refusals.
   */
  constructor(readonly code: 'budget-exhausted' | 'campaign-config-mismatch' | 'sample-busy'
    | 'submission-outcome-unknown' | 'generation-failed' | 'invalid-request', message: string, cause?: unknown) {
    super('product-pipeline: ' + message, { cause })
    this.name = 'TemplateReviewFailure'
  }
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function matchesSampleIntent(sample: Sample, context: TemplateReviewContext, requestHash: string): boolean {
  return sample.workflowId === context.workflowId
    && sample.sourceHashes.length === context.sourceHashes.length
    && sample.sourceHashes.every((sourceHash, index) => sourceHash === context.sourceHashes[index])
    && sample.sampleKey === context.sampleKey
    && sample.requestHash === requestHash
}

function resultSnapshot(result: SampleResult): ImageGenerationSnapshot {
  return {
    slots: [{ index: 0, status: 'succeeded', attempt: result.attempt, image: result.image,
      ...(result.taskId === undefined ? {} : { taskId: result.taskId }) }],
    succeeded: 1, failed: 0, stopped: result.stopped, model: result.model,
    ...(result.imageSize === undefined ? {} : { imageSize: result.imageSize }),
    ...(result.quality === undefined ? {} : { quality: result.quality }),
    ...(result.background === undefined ? {} : { background: result.background }),
  }
}

/**
 * One service-owned ledger per open domain and campaign. Its owner must await outstanding runs
 * before closing the domain; initialization must not overlap another ledger for this campaign.
 * Reservations are atomic, precede vendor calls, and include failed or unknown submissions.
 * Known accepted tasks resume collection; unknown submissions require operator investigation.
 */
export class TemplateReviewLedger {
  private readonly campaignKey: string
  private readonly running = new Set<string>()
  private initialized: Promise<void> | undefined

  /**
   * @param domain - service-owned open review domain, retained until all samples settle.
   * @param config - validated campaign settings; changing either budget value is refused on use.
   * @param workspaceId - configured tenant identifier.
   */
  constructor(
    private readonly domain: Domain<typeof productTemplateReviewDomain>,
    private readonly config: TemplateReviewConfig,
    private readonly workspaceId: string,
  ) {
    this.campaignKey = hash([workspaceId, config.campaignId])
  }

  /**
   * Bind normal detail generation to a frozen bundle and product; no alternate renderer is used.
   * @param vendor - normal generation service, including accepted-task collection.
   * @param context - original source hashes and bundle manifest; optional sample key separates intentional samples.
   * @returns a one-variant vendor that submits at most once per logical sample.
   */
  vendor(vendor: Pick<ImageGenerationService, 'generate' | 'resume'>, context: TemplateReviewContext): ImageSlotVendor {
    return { generate: (request, options = {}) => this.generate(vendor, context, request, options) }
  }

  private initialize(): Promise<void> {
    this.initialized ??= this.committed('template review campaign initialization', async () => {
      const table = this.domain.table('campaigns')
      if (table.get(this.campaignKey) === undefined) {
        await table.put(this.campaignKey, {
          workspaceId: this.workspaceId, campaignId: this.config.campaignId,
          paidLimit: this.config.paidLimit, priorPaidSubmissions: this.config.priorPaidSubmissions, samples: {},
        })
      }
    })
    return this.initialized
  }

  private generate(
    vendor: Pick<ImageGenerationService, 'generate' | 'resume'>, context: TemplateReviewContext,
    request: ImageGenerationRequest, options: ImageGenerationRunOptions,
  ): ImageGenerationRun {
    let cancelled = false
    let active: ImageGenerationRun | undefined
    const result = this.run(vendor, context, request, options, () => cancelled, (run) => { active = run })
    return { result, cancel: () => { cancelled = true; active?.cancel() } }
  }

  private async run(
    vendor: Pick<ImageGenerationService, 'generate' | 'resume'>, context: TemplateReviewContext,
    request: ImageGenerationRequest, options: ImageGenerationRunOptions, cancelled: () => boolean,
    started: (run: ImageGenerationRun) => void,
  ): Promise<ImageGenerationSnapshot> {
    if (request.variants !== 1 || request.model === undefined || context.workflowId !== this.config.workflowId) {
      throw new TemplateReviewFailure('invalid-request', 'template review requires one variant, an explicit model and the configured workflow')
    }
    const normalized = { ...request, replyType: 'async' as const, maxAttempts: 1 }
    const requestHash = hash({
      prompt: request.prompt, aspectRatio: request.aspectRatio, variants: request.variants, model: request.model,
      referenceImages: request.referenceImages, slotReferenceImages: request.slotReferenceImages,
      imageSize: request.imageSize, quality: request.quality, background: request.background,
    })
    const requestedSampleKey = hash([context.workflowId, context.manifestHash, context.sourceHashes, context.sampleKey, requestHash])
    await this.initialize()
    options.signal?.throwIfAborted()
    if (cancelled()) throw new TemplateReviewFailure('generation-failed', 'template sample was cancelled before submission')
    const current = this.domain.table('campaigns').get(this.campaignKey)
    if (current === undefined) throw new ProductPipelineStateFailure('template review campaign lookup', /* plain-error: run constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('initialized campaign is absent'))
    let latestMatchingKey: string | undefined
    let latestGeneratedMatchingKey: string | undefined
    for (const [storedKey, sample] of Object.entries(current.samples)) {
      if (!matchesSampleIntent(sample, context, requestHash)) continue
      latestMatchingKey = storedKey
      if (sample.state === 'generated') latestGeneratedMatchingKey = storedKey
    }
    const sampleKey = current.samples[requestedSampleKey] === undefined
      ? latestGeneratedMatchingKey ?? latestMatchingKey ?? requestedSampleKey
      : requestedSampleKey
    const runningKey = hash([context.workflowId, context.sourceHashes, context.sampleKey, requestHash])
    if (this.running.has(runningKey)) throw new TemplateReviewFailure('sample-busy', 'this template sample is already running; wait for its original run')
    this.running.add(runningKey)
    try {
      const reservation = { created: false }
      const campaign = await this.committed('template review paid reservation', () => this.domain.table('campaigns').update(this.campaignKey, (previous) => {
        if (previous.paidLimit !== this.config.paidLimit || previous.priorPaidSubmissions !== this.config.priorPaidSubmissions) {
          throw new TemplateReviewFailure('campaign-config-mismatch', 'template review campaign budget changed; restore its recorded settings')
        }
        if (previous.samples[sampleKey] !== undefined) return previous
        if (previous.priorPaidSubmissions + Object.keys(previous.samples).length >= previous.paidLimit) {
          throw new TemplateReviewFailure('budget-exhausted', 'template review paid limit reached; review existing samples before requesting a new campaign')
        }
        const refs = request.referenceImages ?? request.slotReferenceImages?.flat() ?? []
        const sample: Sample = {
          ...context, sourceHashes: [...context.sourceHashes], requestHash, prompt: request.prompt, model: request.model ?? '',
          referenceHashes: refs.map(ref => hash(ref)), state: 'submitting',
          ...(options.deadline === undefined ? {} : { deadline: options.deadline }),
        }
        reservation.created = true
        return { ...previous, samples: { ...previous.samples, [sampleKey]: sample } }
      }))
      const storedSample = campaign.samples[sampleKey]
      if (storedSample === undefined) throw new ProductPipelineStateFailure('template review reserved sample read', /* plain-error: run constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('reservation is absent'))
      let sample: Sample = storedSample
      if (sample.state === 'generated' && sample.result !== undefined) {
        const snapshot = resultSnapshot(sample.result)
        options.onUpdate?.(snapshot)
        return snapshot
      }
      if (sample.state === 'failed') throw new TemplateReviewFailure('generation-failed', sample.reason ?? 'the previous template sample failed; revise its inputs before a new sample')
      if (sample.state === 'unknown' || (sample.state === 'submitting' && !reservation.created)) {
        throw new TemplateReviewFailure('submission-outcome-unknown', 'template sample acceptance is unknown; investigate the original task without resubmitting')
      }
      const save = async (next: Sample): Promise<void> => {
        await this.committed('template review sample checkpoint', async () => {
          await this.domain.table('campaigns').update(this.campaignKey, previous => ({ ...previous, samples: { ...previous.samples, [sampleKey]: next } }))
        })
        sample = next
      }
      let acceptance: Promise<void> | undefined
      const runOptions: ImageGenerationRunOptions = {
        ...options,
        ...(sample.deadline === undefined ? {} : { deadline: sample.deadline }),
        onTaskAccepted: (checkpoint) => {
          acceptance = (async () => {
            await save({ ...sample, state: 'accepted', taskId: checkpoint.taskId, model: checkpoint.model, deadline: checkpoint.deadline })
            await this.committed('template review downstream task checkpoint', async () => { await options.onTaskAccepted?.(checkpoint) })
          })()
          return acceptance
        },
      }
      let snapshot: ImageGenerationSnapshot
      try {
        options.signal?.throwIfAborted()
        if (cancelled()) throw new TemplateReviewFailure('generation-failed', 'template sample was cancelled before submission')
        const run = sample.taskId === undefined ? vendor.generate(normalized, runOptions)
          : vendor.resume({ taskId: sample.taskId, model: sample.model }, runOptions)
        started(run)
        try { snapshot = await run.result } finally { await acceptance }
      } catch (error) {
        if (error instanceof ProductPipelineStateFailure) throw error
        if (sample.state === 'submitting') {
          await save({ ...sample, state: 'unknown', reason: 'Submission ended without a confirmed task identifier' })
          throw new TemplateReviewFailure('submission-outcome-unknown', 'template sample acceptance is unknown; investigate the original task without resubmitting', error)
        }
        throw error
      }
      const slot = snapshot.slots[0]
      if (slot?.status === 'succeeded' && slot.image !== undefined) {
        const result: SampleResult = {
          image: slot.image, model: snapshot.model, attempt: slot.attempt, stopped: snapshot.stopped,
          ...(slot.taskId === undefined ? {} : { taskId: slot.taskId }),
          ...(snapshot.imageSize === undefined ? {} : { imageSize: snapshot.imageSize }),
          ...(snapshot.quality === undefined ? {} : { quality: snapshot.quality }),
          ...(snapshot.background === undefined ? {} : { background: snapshot.background }),
        }
        await save({ ...sample, state: 'generated', result })
        return snapshot
      }
      const reason = slot?.error ?? 'template sample returned no committed image'
      const taskId = slot?.taskId ?? sample.taskId
      if (slot?.errorCode === 'task-checkpoint-failed') {
        throw new ProductPipelineStateFailure('template review accepted-task checkpoint', /* plain-error: run constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(reason))
      }
      let state: 'unknown' | 'failed' | 'accepted' = 'accepted'
      if (slot?.errorCode === 'submission-outcome-unknown') state = 'unknown'
      else if (taskId === undefined || slot?.errorCode === 'vendor-task-failed' || slot?.errorCode === 'vendor-task-violation') state = 'failed'
      await save({ ...sample, state, ...(taskId === undefined ? {} : { taskId }), reason })
      if (state === 'unknown') throw new TemplateReviewFailure('submission-outcome-unknown', 'template sample acceptance is unknown; investigate the original task without resubmitting')
      throw new TemplateReviewFailure('generation-failed', reason)
    } finally {
      this.running.delete(runningKey)
    }
  }

  private async committed<T>(operation: string, action: () => Promise<T>): Promise<T> {
    try { return await action() } catch (error) {
      if (error instanceof TemplateReviewFailure || error instanceof ProductPipelineStateFailure) throw error
      throw new ProductPipelineStateFailure(operation, error)
    }
  }
}
