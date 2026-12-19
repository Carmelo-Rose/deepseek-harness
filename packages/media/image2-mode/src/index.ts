/**
 * Image2 composer-mode Host service: Typert Remote over the shared
 * image-generation kernel, ignorable `image2/job-*` session events, and
 * workspace-level history and saved inspiration templates in storage-domain.
 * @module @deepseek-ai/dsh-image2-mode
 */

import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { z } from 'zod'
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import { admitEncodedImages } from '@deepseek-ai/dsh-attachment'
import type { EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { entitlementOperationId } from '@deepseek-ai/dsh-entitlement-policy'
import type { EntitlementCharge, EntitlementPolicyService } from '@deepseek-ai/dsh-entitlement-policy'
import type { ImageGenerationRun, ImageGenerationSnapshot } from '@deepseek-ai/dsh-image-generation'
import { MAX_REFERENCE_IMAGES } from '@deepseek-ai/dsh-image-generation'
import { imageReferenceClarifyText, resolveImageReferenceDispatch } from '@deepseek-ai/dsh-image-generation/reference-dispatch'
import type {} from '@deepseek-ai/dsh-grsai-model-status'
import type { GrsaiModelStatusSnapshot } from '@deepseek-ai/dsh-grsai-model-status/types'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition, ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-title'
import type { DomainGlobal, KvTable } from '@deepseek-ai/dsh-storage-domain'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { backfillInspirationTemplateUsage, inspirationDispatchUse, jsonStorageRoot, recordInspirationTemplateUse } from './inspiration-usage.ts'
import { readCharacterCatalog, readCharacterReference } from './character-catalog.ts'
import { image2HistoryDomainSpec, image2TemplatesDomainSpec, imageRefSchema, parseImage2InspirationUse } from './spec.ts'
import { IMAGE2_MAX_PANELS } from './split-detect.ts'
import { cropPanels, detectPanels as measurePanels } from './split.ts'
import { addMinisoLogo } from './miniso-logo.ts'
import {
  IMAGE2_ACTIVE_MODEL_CHOICES, IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES, IMAGE2_ASPECT_RATIOS,
  IMAGE2_CHARACTER_VARIANT_COUNTS, IMAGE2_DEFAULT_MODEL,
  IMAGE2_HD_SIZES, IMAGE2_LAYER_SPLIT_INSTRUCTION, IMAGE2_MINISO_LOGO_OPERATION, IMAGE2_MINISO_LOGO_TEMPLATE_ID,
  IMAGE2_REMOVE_LOGO_OPERATION,
  IMAGE2_MODEL_CAPABILITIES, IMAGE2_MODEL_CHOICES,
  IMAGE2_REFERENCE_MODEL_CHOICES, image2ReferenceChoices, image2ReferenceSize,
  IMAGE2_TEMPLATE_TITLE_MAX, IMAGE2_TRANSPARENT_MODEL, IMAGE2_TRANSPARENT_TEMPLATE_ID, IMAGE2_VARIANT_COUNTS,
  image2JobEventDataOf, image2JobEventValueOf, image2SlotReferences, image2SelectionForNewRun,
  image2SupportsBackground, isImage2LogoOperation, isImage2ModelSelection, isImage2StoredModelSelection,
  resolveImage2Model, withDefaultImage2Effort,
} from './types.ts'
import type {
  Image2AspectRatio,
  Image2CancelRequest,
  Image2CharacterCatalogResult,
  Image2CharacterGenerateRequest,
  Image2CharacterGenerateResult,
  Image2CharacterReferenceRequest,
  Image2CharacterReferenceResult,
  Image2CancelResult,
  Image2CancelValue,
  Image2DeleteRequest,
  Image2DeleteResult,
  Image2DeleteTemplateRequest,
  Image2DeleteTemplateResult,
  Image2DeleteValue,
  Image2DetectPanelsRequest,
  Image2DetectPanelsResult,
  Image2DetectPanelsValue,
  Image2Failure,
  Image2GenerateImage,
  Image2GenerateRequest,
  Image2GenerateResult,
  Image2GenerateValue,
  Image2HdSize,
  Image2HistoryItem,
  Image2InspirationUse,
  Image2JobEventData,
  Image2JobId,
  Image2JobSlot,
  Image2JobSnapshot,
  Image2LayerSplit,
  Image2LayerTask,
  Image2LayerSplitRequest,
  Image2LayerSplitResult,
  Image2ListRequest,
  Image2ListResult,
  Image2ListTemplatesRequest,
  Image2ListTemplatesResult,
  Image2ListTemplatesValue,
  Image2ListValue,
  Image2LogoOperation,
  Image2ModelSelection,
  Image2ReferenceModelChoice,
  Image2ReferenceModelResult,
  Image2PanelBox,
  Image2RegenerateRequest,
  Image2RegenerateResult,
  Image2Rejected,
  Image2RenameTemplateRequest,
  Image2RenameTemplateResult,
  Image2RetrySlotRequest,
  Image2RetrySlotResult,
  Image2SavedTemplate,
  Image2SavedTemplateId,
  Image2SaveTemplateRequest,
  Image2SaveTemplateResult,
  Image2SessionNotFound,
  Image2SetFavoriteRequest,
  Image2SetFavoriteResult,
  Image2SetTemplateOrderRequest,
  Image2SetTemplateOrderResult,
  Image2SplitId,
  Image2SplitPanelsRequest,
  Image2SplitPanelsResult,
  Image2SplitPanelsValue,
  Image2Success,
  Image2TemplateOrder,
  Image2SlotCount,
  Image2VariantCount,
} from './types.ts'

export type * from './types.ts'
export {
  IMAGE2_ASPECT_RATIOS, IMAGE2_DEFAULT_MODEL, IMAGE2_EFFORT_MODELS, IMAGE2_EFFORT_TIERS,
  IMAGE2_EDGE_STYLES, IMAGE2_HD_SIZES, IMAGE2_MODEL_CHOICES,
  IMAGE2_MODEL_EFFORT_TIERS, IMAGE2_TEMPLATE_TITLE_MAX,
  IMAGE2_VARIANT_COUNTS, image2ReferenceChoices, image2SlotReferences, image2SupportsBackground, image2SupportsEffort,
  isImage2ModelSelection, resolveImage2Model,
} from './types.ts'
export {
  image2HistoryDomainSpec, image2HistoryItemSchema, image2SavedTemplateSchema,
  image2TemplatesDomainSpec,
} from './spec.ts'
export { detectImage2Panels, IMAGE2_MAX_PANELS } from './split-detect.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    image2: Image2ModeService
  }
}

/** Empty frozen list reused as an input to caller-owned copying. */
const EMPTY_REFS: readonly ImageAttachmentRef[] = Object.freeze([])

/** Prefix of the date-based title a standalone Image2 session carries. */
const IMAGE2_TITLE_PREFIX = '生成图片-'

/**
 * Zero-padded month-day of a POSIX timestamp, e.g. 2026-09-11 → `0911`.
 * @param now - POSIX millisecond timestamp.
 * @returns `MMDD` used in the Image2 session title.
 */
function monthDay(now: number): string {
  const date = new Date(now)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}${day}`
}

/** Copy a kernel snapshot into the client-safe event/history checkpoint. */
function snapshotOf(source: ImageGenerationSnapshot, jobId?: Image2JobId, meteringRequired?: boolean): Image2JobSnapshot {
  return Object.freeze({
    slots: Object.freeze(source.slots.map((slot) => {
      let errorField: Record<never, never> | { error: string } = {}
      if (slot.errorCode === 'submission-outcome-unknown') errorField = { error: '图片请求的接单结果未知，请先向供应商核查，避免重复扣费' }
      else if (slot.error !== undefined) errorField = { error: slot.error }
      return Object.freeze({
        index: slot.index,
        status: slot.taskId !== undefined && slot.status === 'failed'
          && slot.errorCode !== 'vendor-task-failed' && slot.errorCode !== 'vendor-task-violation'
          && slot.errorCode !== 'task-checkpoint-failed' ? 'generating' as const : slot.status,
        attempt: slot.attempt,
        ...slot.image === undefined ? {} : { image: slot.image },
        ...errorField,
        ...slot.errorSource === undefined ? {} : { errorSource: slot.errorSource },
        ...slot.errorDetail === undefined ? {} : { errorDetail: slot.errorDetail },
        ...slot.errorCode === undefined ? {} : { errorCode: slot.errorCode },
        ...slot.taskId === undefined ? {} : { taskId: slot.taskId },
        ...jobId === undefined ? {} : { meteringId: `image2:${jobId}:slot:${String(slot.index)}` },
        ...meteringRequired === undefined ? {} : { meteringRequired },
      })
    })),
    succeeded: source.succeeded,
    failed: source.slots.filter(slot => slot.status === 'failed' && (slot.taskId === undefined
      || slot.errorCode === 'vendor-task-failed' || slot.errorCode === 'vendor-task-violation'
      || slot.errorCode === 'task-checkpoint-failed')).length,
    stopped: source.stopped,
    model: source.model,
    // Image2 only requests the HD sizes it exposes (2K/4K), so a present kernel
    // imageSize within that set is the one HD size this checkpoint holds.
    ...(IMAGE2_HD_SIZES as readonly string[]).includes(String(source.imageSize))
      ? { imageSize: source.imageSize as Image2HdSize }
      : {},
  })
}

/**
 * Splice one single-slot re-run back into the job's whole-run checkpoint, so a
 * retried slot keeps the job's identity and its Conversation Node updates in
 * place instead of opening a second card.
 * @param base - the job's last checkpoint.
 * @param index - slot position the re-run owns.
 * @param run - the single-slot re-run checkpoint; its slot carries index 0.
 * @param slotModel - the model + quality selection this re-run actually used,
 * when the caller overrode the job's own model or a legacy standard route was
 * converted to HD 2K. Omit when the retry used the row's unchanged model.
 * @returns the merged checkpoint with recounted terminal totals.
 */
function mergeSlot(
  base: Image2JobSnapshot,
  index: number,
  run: Image2JobSnapshot,
  slotModel: Image2ModelSelection | undefined,
  meteringId?: string,
  meteringRequired?: boolean,
): Image2JobSnapshot {
  const replacement = run.slots[0]
  /* v8 ignore next -- a variants:1 run always checkpoints exactly one slot */
  if (replacement === undefined) return base
  const slots = base.slots.map((existing) => {
    if (existing.index !== index) return existing
    return Object.freeze({ ...replacement, index, ...slotModel === undefined ? {} : { model: slotModel },
      ...meteringId === undefined ? {} : { meteringId },
      ...meteringRequired === undefined ? {} : { meteringRequired } })
  })
  return Object.freeze({
    slots: Object.freeze(slots),
    succeeded: slots.filter(entry => entry.status === 'succeeded').length,
    failed: slots.filter(entry => entry.status === 'failed').length,
    // The re-run owns the live "still working" fact: a stop requested against
    // the retry is what the reader is watching now. The job's own model and
    // size stay put — a single slot's model override (see `slotModel` above)
    // must never flip what the whole batch is labeled as.
    stopped: run.stopped,
    model: base.model,
    ...base.imageSize === undefined ? {} : { imageSize: base.imageSize },
    ...base.referenceModels === undefined ? {} : { referenceModels: base.referenceModels },
  })
}

/**
 * Host-only projection state: the latest checkpoint of every job whose log
 * has no closing `image2/job-end` yet. After a restart these are the jobs no
 * process is driving any more; see {@link Image2ModeService.recoverSession}.
 */
export interface Image2OpenJobsState {
  readonly jobs: readonly Image2JobEventData[]
  readonly layerTasks: readonly Image2LayerTask[]
}

const EMPTY_OPEN_JOBS: Image2OpenJobsState = Object.freeze({ jobs: Object.freeze([]), layerTasks: Object.freeze([]) })

const layerTaskSchema = z.object({
  splitId: z.string().min(1).transform(id => id as Image2SplitId),
  source: imageRefSchema,
  attempt: z.number().int().positive(),
  status: z.enum(['running', 'failed', 'interrupted']),
  message: z.string().optional(),
  instruction: z.string().min(1).optional(),
})

const openJobsStateSchema = z.object({
  layerTasks: z.array(layerTaskSchema),
  // Tolerate historical job snapshots whose model vocabulary has since narrowed.
  jobs: z.array(z.custom<Image2JobEventData>(value => typeof value === 'object' && value !== null)),
}) as z.ZodType<Image2OpenJobsState>

/** Fold one committed event into the open-job set; unrelated events keep the reference. */
function foldOpenJobs(state: Image2OpenJobsState, event: SessionEvent): Image2OpenJobsState {
  if (event.type === 'image2/layer-task' || event.type === 'image2/layers') {
    const rest = state.layerTasks.filter(task => task.splitId !== event.data.splitId)
    if (event.type === 'image2/layers') {
      return rest.length === state.layerTasks.length ? state : { ...state, layerTasks: rest }
    }
    const parsedTask = layerTaskSchema.parse(event.data)
    const { message, instruction, ...taskFields } = parsedTask
    const task: Image2LayerTask = {
      ...taskFields,
      ...message === undefined ? {} : { message },
      ...instruction === undefined ? {} : { instruction },
    }
    return { ...state, layerTasks: [...rest, task] }
  }
  if (event.type !== 'image2/job-start' && event.type !== 'image2/job-progress' && event.type !== 'image2/job-end') {
    return state
  }
  const data: Image2JobEventData = event.data
  const rest = state.jobs.filter(job => job.jobId !== data.jobId)
  if (event.type === 'image2/job-end') {
    return rest.length === state.jobs.length ? state : Object.freeze({ ...state, jobs: Object.freeze(rest) })
  }
  return Object.freeze({ ...state, jobs: Object.freeze([...rest, data]) })
}

/** Open Image2 jobs projection used by restart recovery and tests. */
export const image2OpenJobsProjection = {
  key: 'image2OpenJobs',
  stateVersion: 3,
  stateSchema: openJobsStateSchema,
  init: () => EMPTY_OPEN_JOBS,
  apply: foldOpenJobs,
} satisfies ProjectionDefinition<'image2OpenJobs', Image2OpenJobsState>

/** True for a job slot no process has settled yet. */
function isOpenSlot(slot: Image2JobSlot): boolean {
  return slot.status === 'generating' || slot.status === 'retrying'
}

/** A checkpoint still needs a vendor result before it can be published as settled. */
function needsVendorRecovery(snapshot: Image2JobSnapshot): boolean {
  const unconfirmed = (item: { taskId?: string; errorCode?: string }): boolean =>
    item.taskId !== undefined && item.errorCode !== 'vendor-task-failed' && item.errorCode !== 'vendor-task-violation'
  return snapshot.slots.some(slot => isOpenSlot(slot) || (slot.status !== 'succeeded' && unconfirmed(slot)))
    || snapshot.referenceModels?.some(reference => reference.status === 'generating'
      || (reference.status !== 'succeeded' && unconfirmed(reference))) === true
}

/**
 * Settle one open job slot from a resumed kernel run, or from the error that
 * run rejected with. The slot keeps its position, attempt, and model override.
 */
function resumedSlotOf(open: Image2JobSlot, source: ImageGenerationSnapshot | undefined, failure?: unknown): Image2JobSlot {
  const settled = source?.slots[0]
  const kept = { index: open.index, attempt: open.attempt,
    ...open.model === undefined ? {} : { model: open.model },
    ...open.meteringId === undefined ? {} : { meteringId: open.meteringId },
    ...open.meteringRequired === undefined ? {} : { meteringRequired: open.meteringRequired } }
  if (settled?.status === 'succeeded' && settled.image !== undefined) {
    return Object.freeze({ ...kept, status: 'succeeded' as const, image: settled.image })
  }
  let message = '图片生成失败'
  if (failure instanceof Error) message = failure.message
  else if (typeof failure === 'string') message = failure
  else if (failure !== undefined) message = JSON.stringify(failure) || '图片生成失败'
  const taskId = settled?.taskId ?? open.taskId
  return Object.freeze({
    ...kept,
    status: 'failed' as const,
    error: settled?.error ?? message,
    errorSource: settled?.errorSource ?? 'local',
    ...settled?.errorDetail === undefined ? {} : { errorDetail: settled.errorDetail },
    ...settled?.errorCode !== undefined ? { errorCode: settled.errorCode } : {},
    ...settled === undefined && open.taskId === undefined ? { errorCode: 'submission-outcome-unknown' as const } : {},
    ...taskId === undefined ? {} : { taskId },
  })
}

/** Settle open slots without replacing images already committed by the job. */
function failOpenSlots(snapshot: Image2JobSnapshot, error: unknown): Image2JobSnapshot {
  const slots = snapshot.slots.map(slot => isOpenSlot(slot) ? resumedSlotOf(slot, undefined, error) : slot)
  return Object.freeze({
    ...snapshot,
    slots: Object.freeze(slots),
    succeeded: slots.filter(slot => slot.status === 'succeeded').length,
    failed: slots.filter(slot => slot.status === 'failed').length,
  })
}

/** A png, jpeg, or webp data URL the image kernel can fetch. */
function isCharacterImageDataUrl(value: string): boolean {
  return value.startsWith('data:image/png;base64,')
    || value.startsWith('data:image/jpeg;base64,')
    || value.startsWith('data:image/webp;base64,')
}

/**
 * Encode one character-desk result as a JPEG data URL for download and history.
 * @param data - stored attachment bytes.
 * @param mediaType - the attachment's verified media type.
 * @returns a `data:image/jpeg;base64,…` URL.
 */
async function characterJpegDataUrl(data: Uint8Array, mediaType: string): Promise<string> {
  const body = mediaType === 'image/jpeg'
    ? Buffer.from(data)
    : await sharp(data).jpeg({ quality: 92, mozjpeg: true }).toBuffer()
  return `data:image/jpeg;base64,${body.toString('base64')}`
}

/** Build a frozen success branch. */
function success<T>(value: T): Image2Success<T> {
  return Object.freeze({ ok: true, value })
}

/** Build a frozen business-failure branch. */
function rejected<E extends Image2Failure>(error: E): Image2Rejected<E> {
  return Object.freeze({ ok: false, error: Object.freeze(error) })
}

/**
 * The entitlement charges one Image2 run spends on: always the model, plus the
 * high-definition tier when the run asks for one. The parallel-slot count is
 * an admission cap rather than a charge, so it is judged separately and never
 * metered — a daily limit counts images produced, not menu widths.
 * @param selection - the resolved model + quality selection the run will use.
 * @returns the charges to admit and, on success, to consume against.
 */
function image2Charges(selection: Image2ModelSelection): readonly EntitlementCharge[] {
  return Object.freeze([
    { key: 'image2.model' as const, value: selection.model },
    ...selection.quality === 'hd' ? [{ key: 'image2.hdSize' as const, value: selection.size }] : [],
  ])
}

/** Hidden-model and HD-size charges for one reference image. */
function referenceModelCharges(model: Image2ReferenceModelChoice): readonly EntitlementCharge[] {
  const size = image2ReferenceSize(model)
  return Object.freeze([
    { key: 'image2.referenceModel' as const, value: model },
    ...size === undefined ? [] : [{ key: 'image2.hdSize' as const, value: size }],
  ])
}

/**
 * Prefer GPT Image 2.5 Standard when the account can run it. Otherwise choose
 * the first active model at its first permitted quality.
 * @param policy - the composition's entitlement policy, absent when unmounted.
 * @returns a selection the composition permits, or the shipped default when unrestricted.
 */
function resolveDefaultSelection(policy: EntitlementPolicyService | undefined): Image2ModelSelection {
  if (policy === undefined) return IMAGE2_DEFAULT_MODEL
  if (policy.isAllowed('image2.model', IMAGE2_DEFAULT_MODEL.model)) return IMAGE2_DEFAULT_MODEL
  const models = policy.allowedOf('image2.model')
  const hdSizes = policy.allowedOf('image2.hdSize')
  for (const model of IMAGE2_ACTIVE_MODEL_CHOICES) {
    if (!models.includes(model)) continue
    const capability = IMAGE2_MODEL_CAPABILITIES[model]
    if (capability.supportsStandard) return Object.freeze({ model, quality: 'standard' as const })
    const size = capability.hdSizes.find(candidate => hdSizes.includes(candidate))
    if (size !== undefined) return Object.freeze({ model, quality: 'hd' as const, size })
  }
  // Every model is forbidden, or every permitted model's only routes are HD
  // sizes this composition also forbids. There is no legal default to return,
  // and inventing one would be a value the next check refuses anyway.
  throw /* plain-error: resolveDefaultSelection throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: this account has no image model available')
}

/** Fixed failure sentence for a daily-quota refusal. It names no limit and no balance. */
const IMAGE2_QUOTA_DENIAL_TEXT = '生成失败：服务商报错，请稍后再试'

/**
 * The sentence a spent daily quota shows on its failed tiles.
 * Both a zero balance and a balance below the requested count use this sentence.
 * @returns the text for each failed slot.
 */
function quotaDenialText(): string {
  return IMAGE2_QUOTA_DENIAL_TEXT
}

/**
 * Render a spent daily quota as a fully failed checkpoint. Quota refusal is an
 * expected runtime condition rather than a malformed request, so it reaches the
 * user through the grid's existing failure presentation instead of a dedicated
 * quota surface: every requested slot lands failed carrying the fixed sentence.
 * `errorSource: 'quota'` is how later reads tell this refusal from a vendor
 * failure with the same sentence. Session events omit that source.
 * @param variants - slots the refused request asked for.
 * @param selection - the selection it asked to run.
 * @param message - the sentence to show on each slot.
 * @returns the terminal checkpoint to log and return.
 */
function quotaDeniedSnapshot(
  variants: number,
  selection: Image2ModelSelection,
  message: string,
): Image2JobSnapshot {
  const resolved = resolveImage2Model(selection)
  return Object.freeze({
    slots: Object.freeze(Array.from({ length: variants }, (_unused, index) => Object.freeze({
      index,
      status: 'failed' as const,
      attempt: 0,
      error: message,
      errorSource: 'quota' as const,
    }))),
    succeeded: 0,
    failed: variants,
    stopped: false,
    model: resolved.model,
    ...resolved.imageSize === undefined ? {} : { imageSize: resolved.imageSize },
  })
}

/** Initial all-generating main checkpoint used when reference models are enabled. */
function runningSnapshot(variants: number, selection: Image2ModelSelection): Image2JobSnapshot {
  const resolved = resolveImage2Model(selection)
  return Object.freeze({
    slots: Object.freeze(Array.from({ length: variants }, (_unused, index) => Object.freeze({
      index,
      status: 'generating' as const,
      attempt: 0,
    }))),
    succeeded: 0,
    failed: 0,
    stopped: false,
    model: resolved.model,
    ...resolved.imageSize === undefined ? {} : { imageSize: resolved.imageSize },
  })
}

/** Convert one reference kernel result to the model's three-state checkpoint. */
function referenceResultOf(
  model: Image2ReferenceModelChoice,
  snapshot: ImageGenerationSnapshot | undefined,
  failure?: unknown,
): Image2ReferenceModelResult {
  const slot = snapshot?.slots[0]
  if (slot?.image !== undefined) return Object.freeze({ model, status: 'succeeded', image: slot.image })
  let failureMessage = '图片生成失败'
  if (failure instanceof Error) failureMessage = failure.message
  else if (typeof failure === 'string') failureMessage = failure
  const error = slot?.error ?? failureMessage
  return Object.freeze({
    model,
    status: 'failed',
    error,
    errorSource: slot?.errorSource ?? 'local',
    ...slot?.errorDetail === undefined ? {} : { errorDetail: slot.errorDetail },
    ...slot?.errorCode === undefined ? {} : { errorCode: slot.errorCode },
    ...slot?.taskId === undefined ? {} : { taskId: slot.taskId },
  })
}

/**
 * Resolve the request's model selection, defaulting an omitted one and
 * rejecting anything outside the per-model legal routes (an unknown model, or a
 * quality/size pair the model cannot take) loudly. Either way the result is
 * completed with the model's product default effort tier, so a route that takes
 * no `auto` never reaches the session log or the kernel without one.
 * @param selection - the wire selection, possibly absent.
 * @param policy - the composition's entitlement policy, which narrows the default.
 * @returns the validated, effort-completed selection.
 */
function resolveSelection(
  selection: Image2ModelSelection | undefined,
  policy: EntitlementPolicyService | undefined,
): Image2ModelSelection {
  if (selection === undefined) return withDefaultImage2Effort(resolveDefaultSelection(policy))
  if (!isImage2StoredModelSelection(selection)) {
    throw /* plain-error: resolveSelection throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: model must be a supported model/quality pair')
  }
  const current = image2SelectionForNewRun(selection)
  if (!isImage2ModelSelection(current)) {
    throw /* plain-error: resolveSelection throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: model must be a supported model/quality pair')
  }
  return withDefaultImage2Effort(current)
}

/**
 * Validate an optional model selection arriving on the wire, rejecting an
 * out-of-route pair loudly. Absence is legal and means whatever the calling
 * operation documents: `retrySlot` replays the job's own model, and a saved
 * template without one leaves the composer's current selection alone.
 * @param model - the wire selection, possibly absent.
 * @returns the validated selection, or `undefined` when the request carried none.
 */
function resolveOptionalSelection(model: Image2ModelSelection | undefined): Image2ModelSelection | undefined {
  if (model === undefined) return undefined
  if (!isImage2StoredModelSelection(model)) {
    throw /* plain-error: resolveOptionalSelection throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: model must be a supported model/quality pair')
  }
  const current = image2SelectionForNewRun(model)
  if (!isImage2ModelSelection(current)) {
    throw /* plain-error: isTransparentTemplate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: model must be a supported model/quality pair')
  }
  return current
}

/** Test the built-in template identity used for transparent generation. */
function isTransparentTemplate(inspiration: Image2InspirationUse | undefined): boolean {
  return inspiration?.origin === 'builtin' && inspiration.id === IMAGE2_TRANSPARENT_TEMPLATE_ID
}

function isTransparent4K(selection: Image2ModelSelection): boolean {
  return selection.quality === IMAGE2_TRANSPARENT_MODEL.quality
    && selection.size === IMAGE2_TRANSPARENT_MODEL.size
    && selection.background === IMAGE2_TRANSPARENT_MODEL.background
    && image2SupportsBackground(selection)
}

/** The template grants only the native Nano Banana 3 transparent 4K route. */
function hasTransparentTemplateGrant(selection: Image2ModelSelection, inspiration: Image2InspirationUse | undefined): boolean {
  return isTransparentTemplate(inspiration) && selection.model === IMAGE2_TRANSPARENT_MODEL.model && isTransparent4K(selection)
}

/**
 * Bring a chosen model to the template's 4K transparent route before admission.
 * @param selection - a validated selection, or absence to use Nano Banana 3.
 * @returns the template selection sent to the kernel and stored with the job.
 */
function transparentTemplateSelection(selection: Image2ModelSelection | undefined): Image2ModelSelection {
  if (selection === undefined || selection.model === IMAGE2_TRANSPARENT_MODEL.model) return IMAGE2_TRANSPARENT_MODEL
  const candidate = Object.freeze({
    ...IMAGE2_TRANSPARENT_MODEL,
    model: selection.model,
    ...selection.effort === undefined ? {} : { effort: selection.effort },
  })
  if (!isImage2ModelSelection(candidate) || !image2SupportsBackground(candidate)) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: the transparent background template requires a model with 4K transparency')
  }
  return withDefaultImage2Effort(candidate)
}

/**
 * The kernel-call fields a resolved selection contributes beyond `model`:
 * `imageSize` for a high-definition route, and the vendor `quality` / `background`
 * fields when the selection carried an effort tier or a transparent background.
 * Spread into the `imageGeneration.generate` request.
 * @param resolved - the output of `resolveImage2Model`.
 * @returns an object with only the fields that are actually present.
 */
/**
 * Build the vendor request shared by single-slot and reference-model jobs.
 * @param input - admitted run parameters.
 * @param resolved - the output of `resolveImage2Model`.
 * @returns the `imageGeneration.generate` request fields.
 */
function generationRequest(input: {
  readonly generationPrompt: string
  readonly aspectRatio: Image2AspectRatio
  readonly variants: Image2SlotCount
  readonly references: readonly ImageAttachmentRef[]
  readonly slotMasterCount?: Image2VariantCount
  readonly eachImage?: true
}, resolved: ReturnType<typeof resolveImage2Model>) {
  return {
    prompt: input.generationPrompt,
    aspectRatio: input.aspectRatio,
    variants: input.variants,
    model: resolved.model,
    replyType: 'async' as const,
    ...kernelModelFields(resolved),
    ...kernelReferenceFields(input),
  }
}

function kernelModelFields(resolved: ReturnType<typeof resolveImage2Model>) {
  return {
    ...resolved.imageSize === undefined ? {} : { imageSize: resolved.imageSize },
    ...resolved.quality === undefined ? {} : { quality: resolved.quality },
    ...resolved.background === undefined ? {} : { background: resolved.background },
  }
}

/**
 * Leading per-slot images of one run: the stored master count, or every
 * reference when each slot edits its own source image.
 * @param input - the run's slot count, master count, and each-image flag.
 * @returns how many leading references map one-to-one onto slots; `undefined` shares the whole list.
 */
function slotMastersOf(input: {
  readonly variants: Image2SlotCount
  readonly slotMasterCount?: Image2VariantCount
  readonly eachImage?: true
}): number | undefined {
  return input.eachImage === true ? input.variants : input.slotMasterCount
}

/**
 * Kernel reference fields for one Image2 run: a shared list, or one list per
 * slot when the job stored leading masters or edits each source image.
 * @param input - admitted references, slot count, optional master count, and each-image flag.
 * @returns the kernel generate fields; empty when the run has no references.
 */
function kernelReferenceFields(input: {
  readonly references: readonly ImageAttachmentRef[]
  readonly variants: Image2SlotCount
  readonly slotMasterCount?: Image2VariantCount
  readonly eachImage?: true
}): { readonly referenceImages: readonly ImageAttachmentRef[] }
  | { readonly slotReferenceImages: readonly (readonly ImageAttachmentRef[])[] }
  | Record<string, never> {
  if (input.references.length === 0) return {}
  const masters = slotMastersOf(input)
  if (masters === undefined) return { referenceImages: input.references }
  if (masters !== input.variants) {
    throw /* plain-error: kernelReferenceFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: slotMasterCount must equal variants (${String(input.variants)}), got ${String(masters)}`)
  }
  if (input.references.length < masters) {
    throw /* plain-error: kernelReferenceFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: slotMasterCount ${String(masters)} needs at least that many images, got ${String(input.references.length)}`)
  }
  const perSlot = 1 + (input.references.length - masters)
  if (perSlot > MAX_REFERENCE_IMAGES) {
    throw /* plain-error: checkedTitle throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: each slot accepts at most ${String(MAX_REFERENCE_IMAGES)} reference images, got ${String(perSlot)}`)
  }
  return {
    slotReferenceImages: Array.from({ length: masters }, (_, index) =>
      image2SlotReferences(input.references, masters, index)),
  }
}

/**
 * Check one saved template's title. The composer enforces the same bounds
 * before it calls, so a blank or over-long title here is a caller defect
 * rather than a business outcome and is refused loudly.
 * @param title - the requested title.
 * @returns the trimmed title.
 */
function checkedTitle(title: string): string {
  const trimmed = title.trim()
  if (trimmed.length === 0 || trimmed.length > IMAGE2_TEMPLATE_TITLE_MAX) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: a template title is 1..${String(IMAGE2_TEMPLATE_TITLE_MAX)} characters, got ${String(trimmed.length)}`)
  }
  return trimmed
}

/**
 * Check the ids one arrangement was asked to store. The track shows each card
 * once, so a repeated id is a caller defect and is refused loudly.
 * @param ids - the requested display order.
 * @returns the frozen, copied ids.
 */
function checkedOrder(ids: readonly string[]): readonly string[] {
  if (new Set(ids).size !== ids.length) {
    throw /* plain-error: checkedBoxes throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: a template arrangement names each template at most once')
  }
  return Object.freeze([...ids])
}

/**
 * Check the boxes one split was asked to cut against the image it cuts.
 * A box outside the picture, or a count outside what a split may commit, is a
 * caller defect rather than a business outcome, so it is refused loudly.
 * @param boxes - the requested boxes, in panel order.
 * @param source - the stored image the boxes address.
 * @returns the frozen, copied boxes.
 */
function checkedBoxes(
  boxes: readonly Image2PanelBox[],
  source: ImageAttachmentRef,
): readonly Image2PanelBox[] {
  if (boxes.length < 1 || boxes.length > IMAGE2_MAX_PANELS) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: a split takes 1..${String(IMAGE2_MAX_PANELS)} panel boxes, got ${String(boxes.length)}`)
  }
  return Object.freeze(boxes.map((box) => {
    const whole = Number.isInteger(box.left) && Number.isInteger(box.top)
      && Number.isInteger(box.width) && Number.isInteger(box.height)
    if (!whole || box.left < 0 || box.top < 0 || box.width < 1 || box.height < 1
      || box.left + box.width > source.width || box.top + box.height > source.height) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: every panel box must be whole pixels inside the source image')
    }
    return Object.freeze({ left: box.left, top: box.top, width: box.width, height: box.height })
  }))
}

/**
 * Display-name stem the panels of one source are numbered under.
 * @param source - the stored image being split.
 * @returns its name without the extension, or `panel` when it carries none.
 */
function panelBaseName(source: ImageAttachmentRef): string {
  const name = source.name
  if (name === undefined || name === '') return 'panel'
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

/** True when the value is an already-admitted attachment reference. */
function isAttachmentRef(image: Image2GenerateImage): image is ImageAttachmentRef {
  return 'attachmentId' in image
}

/** Live cancel handle for one in-flight generate. */
interface LiveJob {
  cancel(): void
}

interface BackgroundRun {
  controller: AbortController
  session: Session
  failure?: { error: unknown; jobId?: Image2JobId }
}

interface UnresolvedJobFailure {
  error: unknown
  unregister: () => void
}

/** Optional directory that holds the character-desk catalogs. */
interface Image2ModeConfig {
  /**
   * Absolute directory containing `skills/costume-reference`,
   * `skills/pose-reference-standard`, and `skills/pose-reference-upper`.
   * Empty or omitted leaves the desk catalogs empty; uploads still work.
   */
  characterReferenceRoot?: string
}

/** Loader schema for {@link Image2ModeConfig}. An omitted config leaves the catalogs empty. */
const Image2ModeConfig = z.object({
  characterReferenceRoot: z.string().optional().describe('Absolute directory of the character-desk catalogs. Empty leaves the lists empty.'),
}).default({})

/**
 * Image2 Host Remote. Generation publishes ignorable Session events and can
 * return either when the job starts or when the kernel result settles.
 */
export class Image2ModeService extends TypertRemoteService {
  static inject = ['storageDomain', 'sessions', 'imageGeneration', 'attachments']

  /** Loader validation for {@link Image2ModeConfig}. */
  static Config = Image2ModeConfig

  /** Configured catalog directory, or unset when the desk has no catalogs. */
  private readonly characterReferenceRoot: string | undefined

  /**
   * Read vendor maintenance announcements when the deployment mounts its monitor.
   * @returns the latest observation, or null when monitoring is not configured.
   */
  @Remote('modelStatus')
  modelStatus(): GrsaiModelStatusSnapshot | null {
    return this.ctx.get('grsaiModelStatus')?.snapshot() ?? null
  }

  /**
   * List costume and pose rows for the character desk.
   * Portrait catalogs are not read. An unconfigured directory returns empty lists.
   * @returns the three allowed lists.
   */
  @Remote('characterCatalog')
  async characterCatalog(): Promise<Image2CharacterCatalogResult> {
    try {
      return success(await readCharacterCatalog(this.characterReferenceRoot))
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '人物参考目录读取失败'
      return rejected({ code: 'character-desk-failed', message })
    }
  }

  /**
   * Read one catalog image for the character desk.
   * @param request - catalog kind and row id.
   * @returns the image data URL, or why it could not be read.
   */
  @Remote('characterReference')
  async characterReference(request: Image2CharacterReferenceRequest): Promise<Image2CharacterReferenceResult> {
    try {
      const image = await readCharacterReference(this.characterReferenceRoot, request.kind, request.id)
      return success({ image })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : '参考图读取失败'
      return rejected({ code: 'character-desk-failed', message })
    }
  }

  /**
   * Generate for the in-workbench character desk through the configured image vendor.
   * The call does not open a conversation job, write a session event, or add a history card.
   * Successful images are always returned as JPEG data URLs for download and history.
   * @param request - prompt, ratio, count, and reference-image data URLs.
   * @returns the result images, or why none were produced.
   */
  @Remote('characterGenerate')
  async characterGenerate(request: Image2CharacterGenerateRequest): Promise<Image2CharacterGenerateResult> {
    if (!this.mutationAdmissionOpen) throw /* plain-error: characterGenerate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: service is disposing')
    const refused = this.characterRequestRefusal(request)
    if (refused !== undefined) return rejected({ code: 'character-desk-failed', message: refused })
    const prompt = request.prompt.trim()
    let quota: string | undefined
    try {
      quota = this.admitEntitlements(IMAGE2_DEFAULT_MODEL, request.variants)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'image2: character generation was refused'
      return rejected({ code: 'character-desk-failed', message })
    }
    if (quota !== undefined) return rejected({ code: 'character-desk-failed', message: quota })
    let snapshot: ImageGenerationSnapshot
    try {
      snapshot = await this.ctx.imageGeneration.generate({
        prompt,
        aspectRatio: request.aspectRatio,
        variants: request.variants,
        ...request.images.length === 0 ? {} : { referenceImages: [...request.images] },
      }).result
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'image2: character generation failed'
      return rejected({ code: 'character-desk-failed', message })
    }
    const images: string[] = []
    for (const slot of snapshot.slots) {
      if (slot.status !== 'succeeded' || slot.image === undefined) continue
      const stored = await this.ctx.attachments.readImage(slot.image)
      images.push(await characterJpegDataUrl(stored.data, stored.ref.mediaType))
    }
    if (images.length === 0) {
      const reason = snapshot.slots.find(slot => slot.error !== undefined)?.error ?? '没有生成出图片'
      return rejected({ code: 'character-desk-failed', message: reason })
    }
    if (this.entitlements !== undefined) {
      const charges = image2Charges(IMAGE2_DEFAULT_MODEL)
      for (const [index] of images.entries()) {
        await this.meterOutput(`image2:character:${randomUUID()}:${String(index)}`, charges)
      }
    }
    return success({ images: Object.freeze(images), model: snapshot.model })
  }

  private openJobs: Promise<ProjectionHandle<Image2OpenJobsState>> | undefined
  private readonly activeLayerSplits = new Map<string, {
    readonly splitId: Image2SplitId
    readonly receipt: Promise<Image2LayerSplitResult>
    readonly result: Promise<Image2LayerSplitResult>
  }>()

  /** Json storage directory that holds `image_inspiration_template_usage.json`. */
  private usageDirectory = ''
  private table?: KvTable<Image2JobId, Image2HistoryItem>
  private templates?: KvTable<Image2SavedTemplateId, Image2SavedTemplate>
  private templateOrder?: DomainGlobal<Image2TemplateOrder>
  private readonly liveJobs = new Map<string, LiveJob>()
  private readonly storedRecoveries = new Map<Image2JobId, { controller: AbortController; work: Promise<void> }>()
  private readonly backgroundRuns = new Map<Promise<void>, BackgroundRun>()
  private readonly unresolvedJobFailures = new Map<Session, Map<Image2JobId, UnresolvedJobFailure>>()
  private readonly writtenSessions = new Set<Session>()
  private mutationAdmissionOpen = true
  private readonly operationTails = new Map<string, Promise<void>>()

  /**
   * @param ctx - Host context carrying the kernel, sessions, attachments, and storage-domain.
   * @param config - optional catalog directory. Omitted leaves the character desk catalogs empty.
   */
  constructor(ctx: Context, config: Image2ModeConfig = {}) {
    super(ctx, 'image2')
    const root = config.characterReferenceRoot?.trim() ?? ''
    this.characterReferenceRoot = root === '' ? undefined : root
    ctx.on('app-boot/before-shutdown', () => this.stopBackgroundRuns(), { global: true })
    ctx.on('session/disposed', (session) => {
      this.writtenSessions.delete(session)
      this.clearSessionFailures(session)
    }, { global: true })
    ctx.on('session/created', (session) => {
      queueMicrotask(() => { if (this.ctx.sessions.get(session.id) === session) this.syncStoredSession(session) })
    }, { global: true })
    // Entitlements are optional: a composition without the policy runs every
    // model, size, and slot count, which is what headless and CLI profiles do.
    ctx.inject(['entitlementPolicy'], (scope: Context) => {
      scope.effect(() => scope.entitlementPolicy.declare('image2.model', IMAGE2_MODEL_CHOICES), 'image2: model entitlement')
      scope.effect(() => scope.entitlementPolicy.declare('image2.referenceModel', IMAGE2_REFERENCE_MODEL_CHOICES), 'image2: reference-model entitlement')
      scope.effect(() => scope.entitlementPolicy.declare('image2.hdSize', IMAGE2_HD_SIZES), 'image2: hd-size entitlement')
      scope.effect(() => scope.entitlementPolicy.declare('image2.variants', IMAGE2_VARIANT_COUNTS), 'image2: variant-count entitlement')
      queueMicrotask(() => {
        if (this.table === undefined) return
        for (const [, row] of this.table.entries()) this.startStoredRecovery(row)
      })
    })
    // Restart recovery is optional too: without projections a job a restart
    // cut off simply stays open, which is the behavior before recovery existed.
    ctx.inject(['sessionProjections'], (scope: Context) => {
      // Open Image2 jobs of one Session; host-only, never sent to clients.
      const openJobs = scope.sessionProjections.register(image2OpenJobsProjection)
      this.openJobs = openJobs
      scope.effect(() => () => { if (this.openJobs === openJobs) this.openJobs = undefined })
      scope.on('session/created', (session) => {
        void openJobs.then(
          (handle) => { this.recoverSession(handle, session) },
          (error: unknown) => { this.ctx.logger.warn(`image2: open-job projection unavailable: ${String(error)}`) },
        )
      })
    })
  }

  /**
   * The composition's entitlement policy, or `undefined` when none is mounted.
   * Read through `ctx.get` because the policy is optional rather than injected:
   * every profile that does not compose it must keep working unrestricted.
   */
  private get entitlements(): EntitlementPolicyService | undefined {
    return this.ctx.get('entitlementPolicy')
  }

  /**
   * Refuse a character-desk request the image kernel would reject.
   * @param request - prompt, ratio, count, and reference images from the desk.
   * @returns the message to show, or `undefined` when the request can be sent.
   */
  private characterRequestRefusal(request: Image2CharacterGenerateRequest): string | undefined {
    const prompt = typeof request.prompt === 'string' ? request.prompt.trim() : ''
    if (prompt.length === 0 || prompt.length > 8000) return '提示词需要 1 到 8000 个字符'
    const ratios: readonly string[] = IMAGE2_ASPECT_RATIOS
    if (!ratios.includes(request.aspectRatio)) return '画面比例不受支持'
    const counts: readonly number[] = IMAGE2_CHARACTER_VARIANT_COUNTS
    if (!counts.includes(request.variants)) return '生成张数只接受 1、2、4'
    if (!Array.isArray(request.images) || request.images.length > MAX_REFERENCE_IMAGES) return '参考图最多 6 张'
    if (!request.images.every(image => typeof image === 'string' && isCharacterImageDataUrl(image))) {
      return '参考图必须是 png、jpeg 或 webp'
    }
    return undefined
  }

  /**
   * Admit one run against the composition's entitlements. A value the
   * composition forbids throws: the client never offers it, so a request
   * carrying one is malformed rather than merely unlucky. A spent daily quota
   * instead returns the text to render on failed slots, because hitting a limit
   * is ordinary use.
   * @param selection - the resolved model + quality selection.
   * @param variants - slots the request asks for.
   * @param eachImage - the slot count is the source-image count, not a chosen
   *   `image2.variants` value, so only the quota applies to it.
   * @param inspiration - the built-in template identity when its grant applies to this run.
   * @returns the quota text when the daily limit is spent, otherwise `undefined`.
   */
  private admitEntitlements(
    selection: Image2ModelSelection,
    variants: number,
    eachImage = false,
    inspiration?: Image2InspirationUse,
  ): string | undefined {
    const policy = this.entitlements
    if (policy === undefined) return undefined
    if (!eachImage && !policy.isAllowed('image2.variants', variants as Image2VariantCount)) {
      throw /* plain-error: meterOutput throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: ${variants} images per run is not available on this account`)
    }
    const charges = image2Charges(selection)
    if (hasTransparentTemplateGrant(selection, inspiration)) {
      if (!policy.allowedOf('image2.model').some(model => IMAGE2_ACTIVE_MODEL_CHOICES.includes(model))) {
        throw /* plain-error: checkpointSubmission throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: this account has no image model available')
      }
      return charges.some(charge => (policy.remainingOf(charge) ?? Infinity) < variants)
        ? quotaDenialText()
        : undefined
    }
    const denial = policy.check(charges, variants)
    if (denial === undefined) return undefined
    if (denial.reason === 'not-allowed') throw /* plain-error: checkpointSubmission throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: ${denial.message}`)
    return quotaDenialText()
  }

  /** Commit one output's quota exactly once, including after process recovery. */
  private async meterOutput(id: string, charges: readonly EntitlementCharge[], required = this.entitlements !== undefined): Promise<void> {
    if (!required) return
    const policy = this.entitlements
    if (policy === undefined) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: entitlement metering is unavailable')
    await policy.consumeOnce(entitlementOperationId(id), charges, 1)
  }

  /** Record an attempt before its vendor request can be sent. */
  private async checkpointSubmission(jobId: Image2JobId, index: number, attempt: number, model?: Image2ModelSelection): Promise<void> {
    await this.requireTable().update(jobId, (row) => {
      if (!row.snapshot.slots.some(slot => slot.index === index)) throw /* plain-error: checkpointReferenceSubmission throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: submission slot is missing from history')
      const slots = row.snapshot.slots.map((slot) => {
        if (slot.index !== index) return slot
        return Object.freeze({ index, status: 'generating' as const, attempt, meteringId: `image2:${jobId}:slot:${String(index)}`,
          ...row.meteringRequired === undefined ? {} : { meteringRequired: row.meteringRequired },
          ...model === undefined ? {} : { model } })
      })
      return Object.freeze({ ...row, needsSessionSync: true as const, snapshot: Object.freeze({ ...row.snapshot,
        slots: Object.freeze(slots), succeeded: slots.filter(slot => slot.status === 'succeeded').length,
        failed: slots.filter(slot => slot.status === 'failed').length }) })
    })
  }

  /** Record an independent reference-model attempt before submission. */
  private async checkpointReferenceSubmission(jobId: Image2JobId, model: Image2ReferenceModelChoice): Promise<void> {
    await this.requireTable().update(jobId, (row) => {
      if (!row.snapshot.referenceModels?.some(reference => reference.model === model)) throw /* plain-error: checkpointTask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: submission reference is missing from history')
      const references = row.snapshot.referenceModels.map((reference) => {
        if (reference.model !== model) return reference
        return Object.freeze({ model, status: 'generating' as const, meteringId: `image2:${jobId}:reference:${model}`,
          ...row.meteringRequired === undefined ? {} : { meteringRequired: row.meteringRequired } })
      })
      return Object.freeze({ ...row, needsSessionSync: true as const, snapshot: Object.freeze({
        ...row.snapshot, referenceModels: Object.freeze(references),
      }) })
    })
  }

  /** Save acceptance independently of the session log before collecting the vendor task. */
  private async checkpointTask(jobId: Image2JobId, index: number, taskId: string, model?: Image2ModelSelection): Promise<void> {
    await this.requireTable().update(jobId, (row) => {
      if (!row.snapshot.slots.some(slot => slot.index === index)) throw /* plain-error: checkpointReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: accepted slot is missing from history')
      const slots = row.snapshot.slots.map((slot) => {
        if (slot.index !== index) return slot
        return Object.freeze({ index, status: 'generating' as const, attempt: Math.max(1, slot.attempt), taskId,
          meteringId: `image2:${jobId}:slot:${String(index)}`,
          meteringRequired: slot.meteringRequired ?? row.meteringRequired ?? false,
          ...model === undefined ? {} : { model } })
      })
      return Object.freeze({ ...row, needsSessionSync: true as const, snapshot: Object.freeze({
        ...row.snapshot,
        slots: Object.freeze(slots),
        succeeded: slots.filter(slot => slot.status === 'succeeded').length,
        failed: slots.filter(slot => slot.status === 'failed').length,
      }) })
    })
  }

  /** Save an accepted reference task while preserving sibling results. */
  private async checkpointReference(jobId: Image2JobId, model: Image2ReferenceModelChoice, taskId: string): Promise<void> {
    await this.requireTable().update(jobId, (row) => {
      if (!row.snapshot.referenceModels?.some(reference => reference.model === model)) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: accepted reference is missing from history')
      const references = row.snapshot.referenceModels.map(reference => reference.model === model
        ? Object.freeze({ model, status: 'generating' as const, taskId, meteringId: `image2:${jobId}:reference:${model}`,
          meteringRequired: reference.meteringRequired ?? row.meteringRequired ?? false })
        : reference)
      return Object.freeze({ ...row, needsSessionSync: true as const, snapshot: Object.freeze({
        ...row.snapshot, referenceModels: Object.freeze(references),
      }) })
    })
  }

  /** Persist and meter an output as soon as its image is available. */
  private async checkpointCompletedSlot(
    jobId: Image2JobId, slot: Image2JobSlot, selection: Image2ModelSelection, required: boolean,
  ): Promise<void> {
    await this.updateRecoveredSlot(jobId, slot, false)
    if (slot.meteringId !== undefined) await this.meterOutput(slot.meteringId, image2Charges(selection), required)
  }

  /**
   * Persist every newly succeeded slot of a running job once its opening row
   * write settles. Each slot is written at most once, and a failed write is
   * only logged: the terminal path awaits the same promises before closing.
   * @param jobId - the job whose history row receives each slot image.
   * @param snapshot - checkpoint read for its succeeded slots.
   * @param selection - model selection the job meters these images with.
   * @param meteringRequired - whether this job meters its outputs.
   * @param opened - the opening history write every slot write waits for.
   * @param completedWrites - slot writes already started, keyed by slot index.
   */
  private checkpointSucceededSlots(
    jobId: Image2JobId, snapshot: Image2JobSnapshot, selection: Image2ModelSelection,
    meteringRequired: boolean, opened: Promise<void>, completedWrites: Map<number, Promise<void>>,
  ): void {
    for (const slot of snapshot.slots) {
      if (slot.status !== 'succeeded' || completedWrites.has(slot.index)) continue
      const write = opened.then(() => this.checkpointCompletedSlot(jobId, slot, selection, meteringRequired))
      completedWrites.set(slot.index, write)
      void write.catch((error: unknown) => { this.ctx.logger.warn(`image2: output checkpoint ${jobId} failed: ${String(error)}`) })
    }
  }

  /**
   * Build one stored row's Session event payload at a given checkpoint, so a
   * retried slot publishes the event its own run would have appended.
   * @param jobId - the addressed job the event names.
   * @param row - the stored run fields the event replays.
   * @param snapshot - checkpoint to publish with the event.
   * @returns the immutable event payload.
   */
  private storedJobEventData(jobId: Image2JobId, row: Image2HistoryItem, snapshot: Image2JobSnapshot): Image2JobEventData {
    return image2JobEventDataOf({
      jobId,
      prompt: row.prompt,
      ...row.generationPrompt === row.prompt ? {} : { generationPrompt: row.generationPrompt },
      model: row.model,
      ...row.includeReferenceModels === true ? { includeReferenceModels: true } : {},
      ...row.referenceModels === undefined ? {} : { referenceModels: row.referenceModels },
      aspectRatio: row.aspectRatio,
      variants: row.variants,
      ...row.eachImage === true ? { eachImage: true as const } : {},
      snapshot,
    })
  }

  /** Open and own the workspace-level Image2 history and saved-template domains. */
  protected async [Service.init](): Promise<void> {
    const history = await this.ctx.storageDomain.open(image2HistoryDomainSpec)
    const templates = await this.ctx.storageDomain.open(image2TemplatesDomainSpec)
    this.ctx.effect(() => async () => {
      try { await this.stopBackgroundRuns() } finally {
        for (const session of this.unresolvedJobFailures.keys()) this.clearSessionFailures(session)
        await Promise.all([history.close(), templates.close()])
      }
    }, 'image2-mode.domainClose')
    const jobsTable = history.table('jobs')
    const templatesTable = templates.table('templates')
    this.table = jobsTable
    this.templates = templatesTable
    this.templateOrder = templates.global
    this.usageDirectory = jsonStorageRoot(this.ctx.get('storage'))
    const jobs = [...jobsTable.entries()].map(([, row]) => row)
    const saved = [...templatesTable.entries()].map(([, item]) => ({
      id: item.id, name: item.title, prompt: item.prompt,
    }))
    const report = await backfillInspirationTemplateUsage({ directory: this.usageDirectory, jobs, saved })
    this.ctx.logger.info(
      `image2: inspiration template usage backfill counted ${String(report.counted)}, skipped ${String(report.skippedUnidentified)} unidentified and ${String(report.skippedNotDispatched)} not dispatched`,
    )
    for (const row of jobs) this.startStoredRecovery(row)
    for (const session of this.ctx.sessions.list()) this.syncStoredSession(session)
  }

  /** Stop admitted jobs while their session and storage resources are still live. */
  private async stopBackgroundRuns(): Promise<void> {
    this.mutationAdmissionOpen = false
    const running = [...this.backgroundRuns.entries()]
    const recoveries = [...this.storedRecoveries.values()]
    for (const recovery of recoveries) recovery.controller.abort('image2 service disposed')
    for (const [, state] of running) state.controller.abort('image2 service disposed')
    await Promise.all(running.map(([work]) => work))
    await Promise.all(recoveries.map(recovery => recovery.work))
    await Promise.all(this.operationTails.values())
    const failures = running.flatMap(([, state]) =>
      state.failure === undefined || state.failure.jobId !== undefined ? [] : [state.failure.error])
    for (const jobs of this.unresolvedJobFailures.values()) {
      for (const failure of jobs.values()) failures.push(failure.error)
    }
    const sessions = [...this.writtenSessions].filter(session => this.ctx.sessions.get(session.id) === session)
    const flushes = await Promise.allSettled(sessions.map(session => this.ctx.sessions.flush(session)))
    for (const result of flushes) if (result.status === 'rejected') failures.push(result.reason)
    if (failures.length > 0) throw /* plain-error: finishSessionWork throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new AggregateError(failures, 'image2 background jobs failed during shutdown')
  }

  /** Keep an acknowledged job's unrecorded outcome visible until its own terminal state is durable. */
  private retainJobFailure(session: Session, jobId: Image2JobId, error: unknown, unregister: () => void): void {
    let jobs = this.unresolvedJobFailures.get(session)
    if (jobs === undefined) {
      jobs = new Map()
      this.unresolvedJobFailures.set(session, jobs)
    }
    jobs.get(jobId)?.unregister()
    jobs.set(jobId, { error, unregister })
  }

  /** Release failure listeners when their session or service ends. */
  private clearSessionFailures(session: Session): void {
    const jobs = this.unresolvedJobFailures.get(session)
    if (jobs === undefined) return
    for (const failure of jobs.values()) failure.unregister()
    this.unresolvedJobFailures.delete(session)
  }

  /** Clear only a fully settled job after its corrected events are flushed. */
  private async clearJobFailure(session: Session, jobId: Image2JobId, snapshot: Image2JobSnapshot): Promise<void> {
    const jobs = this.unresolvedJobFailures.get(session)
    const failure = jobs?.get(jobId)
    if (failure === undefined || snapshot.slots.some(isOpenSlot)
      || snapshot.referenceModels?.some(reference => reference.status === 'generating') === true) return
    if (!await this.ctx.sessions.flush(session)) return
    failure.unregister()
    jobs?.delete(jobId)
    if (jobs?.size === 0) this.unresolvedJobFailures.delete(session)
  }

  /** Flush one session after its admitted work has stopped. */
  private async finishSessionWork(state: BackgroundRun, completed: Promise<void>): Promise<void> {
    state.controller.abort('image2 session disposed')
    await completed
    const failures: unknown[] = []
    if (state.failure !== undefined) {
      const { jobId, error } = state.failure
      if (jobId !== undefined) {
        // A terminal event can be visible before recovery has flushed and
        // cleared its failure. Disposal must observe that handoff as well.
        const recovery = this.storedRecoveries.get(jobId)
        if (recovery !== undefined) {
          // Stop retrying publication on disposal. A settled checkpoint gets
          // one final publication attempt before the recovery stops.
          recovery.controller.abort('image2 session disposed')
          await recovery.work
        }
      }
      if (jobId === undefined || this.unresolvedJobFailures.get(state.session)?.has(jobId) === true) failures.push(error)
    }
    try { await this.ctx.sessions.flush(state.session) } catch (error: unknown) { failures.push(error) }
    if (failures.length > 0) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new AggregateError(failures, 'image2 session work failed during shutdown')
  }

  /** Retain a session and its work until a foreground operation settles. */
  private trackOperation<T>(session: Session, run: (signal: AbortSignal) => Promise<T>, backgroundJobId?: Image2JobId): Promise<T> {
    if (!this.mutationAdmissionOpen) throw /* plain-error: generate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: service is disposing')
    const controller = new AbortController()
    const state: BackgroundRun = { controller, session }
    this.writtenSessions.add(session)
    const completed = Promise.withResolvers<void>()
    const unregister = session.registerDisposalTask(() => this.finishSessionWork(state, completed.promise))
    const pending = Promise.resolve().then(() => {
      controller.signal.throwIfAborted()
      return run(controller.signal)
    })
    let retained = false
    const owned = pending.then(() => {}, (error: unknown) => {
      if (!controller.signal.aborted || error !== controller.signal.reason) {
        state.failure = { error }
        if (backgroundJobId !== undefined) {
          state.failure = { error, jobId: backgroundJobId }
          this.retainJobFailure(session, backgroundJobId, error, unregister)
          retained = true
        }
      }
    })
      .finally(() => { if (!retained) unregister(); completed.resolve() })
    this.backgroundRuns.set(owned, state)
    void owned.then(() => { this.backgroundRuns.delete(owned) })
    return pending
  }

  /**
   * Start one generation and publish its progress and terminal snapshot.
   * @param request - live Session, prompt, aspect ratio, variants, optional reference models, images, and per-slot masters.
   * @returns the terminal snapshot, or the opening snapshot when `returnOnStart` is set; a missing Session is rejected.
   *   An ordinary edit of several images opens one slot per source image when `variants` is 1 or already equals the source count:
   *   slot `i` sends only image `i`, and the job records `eachImage`.
   *   Any other `variants` is that many joint outputs of the same images.
   *   A prompt whose use of several images is ambiguous throws {@link IMAGE_REFERENCE_CLARIFY_USER_MESSAGE}
   *   before any job or charge.
   */
  @Remote('generate')
  async generate(request: Image2GenerateRequest): Promise<Image2GenerateResult> {
    if (!this.mutationAdmissionOpen) throw /* plain-error: generate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: service is disposing')

    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return this.sessionNotFound(request.sessionId)
    const logoTemplate = request.inspiration?.origin === 'builtin'
      && request.inspiration.id === IMAGE2_MINISO_LOGO_TEMPLATE_ID
    if (request.logoOperation !== undefined && (!logoTemplate || !isImage2LogoOperation(request.logoOperation))) {
      throw /* plain-error: onStart throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: logo operation requires the batch logo template')
    }
    const logoOperation = logoTemplate ? request.logoOperation ?? IMAGE2_MINISO_LOGO_OPERATION : undefined
    if (logoOperation === IMAGE2_REMOVE_LOGO_OPERATION) this.requireLogoRemoval()
    const imageCount = request.images?.length ?? 0
    const dispatch = logoTemplate ? { kind: 'each' as const } : resolveImageReferenceDispatch({
      prompt: request.generationPrompt ?? request.prompt,
      imageCount,
      // A built-in template's prompt and base images were written for one joint
      // call. A saved template is only a prompt the user typed earlier, so it
      // reads like the same words typed now. The composer trims the compiled
      // prompt, so only a real compile (an `@主体` note) differs after trimming.
      locked: request.slotMasterCount !== undefined
        || request.inspiration?.origin === 'builtin'
        || (request.generationPrompt !== undefined && request.generationPrompt.trim() !== request.prompt.trim()),
      includeReferenceModels: request.includeReferenceModels === true,
    })
    if (dispatch.kind === 'clarify') throw /* plain-error: requireLogoRemoval throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(imageReferenceClarifyText('user', dispatch.reason))
    // Default 1, or a count equal to the sources, stays one output per source.
    const perSource = dispatch.kind === 'each' && (request.variants === 1 || request.variants === imageCount)
    const receipt = Promise.withResolvers<Image2GenerateResult>()
    const controller = new AbortController()
    const state: BackgroundRun = { controller, session }
    this.writtenSessions.add(session)
    const completed = Promise.withResolvers<void>()
    const unregister = session.registerDisposalTask(() => this.finishSessionWork(state, completed.promise))
    let startedJob: Image2JobId | undefined
    const onStart = (value: Image2GenerateValue): void => {
      startedJob = value.jobId
      if (request.returnOnStart === true) receipt.resolve(success(value))
    }
    const pending = logoOperation !== undefined
      ? this.generateLogoJobs(request, logoOperation, onStart, controller.signal)
      : this.generateJob(request, perSource, onStart, controller.signal)
    let retained = false
    const owned = pending.then(
      (result) => { receipt.resolve(result) },
      (error: unknown) => {
        if (!controller.signal.aborted) state.failure = { error }
        if (!controller.signal.aborted && startedJob !== undefined && request.returnOnStart === true) {
          state.failure = { error, jobId: startedJob }
          this.retainJobFailure(session, startedJob, error, unregister)
          retained = true
        }
        if (startedJob === undefined || request.returnOnStart !== true) receipt.reject(error)
        else this.ctx.logger.error(`image2: background job ${startedJob} failed after creation: ${String(error)}`)
      },
    ).finally(() => { if (!retained) unregister(); completed.resolve() })
    this.backgroundRuns.set(owned, state)
    void owned.then(() => { this.backgroundRuns.delete(owned) })
    return receipt.promise
  }

  private requireLogoRemoval() {
    const removal = this.ctx.get('imageLogoRemoval')
    if (removal === undefined) throw /* plain-error: generateLogoJobs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: logo removal is unavailable on this host')
    return removal
  }

  /** Forward admitted reference images to the optional media-library Host service for auto-indexing. */
  private indexReferenceImages(sessionId: SessionId, references: readonly ImageAttachmentRef[]): void {
    const mediaLibrary = this.ctx.get('mediaLibrary') as {
      autoIndexAttachment?: (req: {
        readonly storage: { readonly kind: 'image-attachment'; readonly ref: ImageAttachmentRef }
        readonly role?: 'reference'
        readonly origin?: 'chat-upload'
        readonly originMeta?: { readonly sessionId?: SessionId }
      }) => Promise<void>
    } | undefined
    if (mediaLibrary?.autoIndexAttachment === undefined) return
    for (const ref of references) {
      void mediaLibrary.autoIndexAttachment({
        storage: { kind: 'image-attachment', ref },
        role: 'reference',
        origin: 'chat-upload',
        originMeta: { sessionId },
      }).catch((error: unknown) => {
        // Auto-indexing is best-effort and never blocks image generation.
        void error
      })
    }
  }

  /** Admit and process the source images for the batch logo template. */
  private async generateLogoJobs(
    request: Image2GenerateRequest,
    logoOperation: Image2LogoOperation,
    onStart: (value: Image2GenerateValue) => void,
    signal: AbortSignal,
  ): Promise<Image2GenerateResult> {
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return this.sessionNotFound(request.sessionId)
    if (request.images === undefined || request.images.length === 0) throw /* plain-error: startLogoJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: the logo template needs an image')
    const inspiration = request.inspiration === undefined ? undefined : parseImage2InspirationUse(request.inspiration)
    const parts = request.images.map(image => isAttachmentRef(image)
      ? { type: 'image' as const, attachment: image, encodedBytes: image.bytes }
      : { type: 'image' as const, ...image })
    const admitted = await this.ctx.attachments.admitPromptContent(parts)
    const references = admitted.map((part) => {
      if (part.type !== 'image') throw /* plain-error: checkpoint throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: expected an image attachment')
      return part.attachment
    })
    this.indexReferenceImages(request.sessionId, references)
    await this.recordInspiration(inspiration)
    // Each stored Image2 job has at most eight slots. Several jobs still come
    // from one submit, and the shared gallery can select across their cards.
    const width = Math.max(...IMAGE2_VARIANT_COUNTS)
    const jobs: Array<Promise<Image2Success<Image2GenerateValue>>> = []
    for (let start = 0; start < references.length; start += width) {
      jobs.push(this.startLogoJob({
        session, sessionId: request.sessionId, prompt: request.prompt,
        aspectRatio: request.aspectRatio, references: references.slice(start, start + width), logoOperation,
        ...inspiration === undefined ? {} : { inspiration },
      }, onStart, signal))
    }
    const results = await Promise.allSettled(jobs)
    const failure = results.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    const first = results[0]
    if (first?.status !== 'fulfilled') throw /* plain-error: startLogoJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: no logo job started')
    return first.value
  }

  /** Publish one bounded set of logo results through ordinary Image2 jobs. */
  private async startLogoJob(input: {
    session: Session
    sessionId: SessionId
    prompt: string
    aspectRatio: Image2AspectRatio
    references: readonly ImageAttachmentRef[]
    logoOperation: Image2LogoOperation
    inspiration?: Image2InspirationUse
  }, onStart: ((value: Image2GenerateValue) => void) | undefined, parentSignal: AbortSignal): Promise<Image2Success<Image2GenerateValue>> {
    const { session, references, logoOperation } = input
    const removal = logoOperation === IMAGE2_REMOVE_LOGO_OPERATION ? this.requireLogoRemoval() : undefined
    const cancellation = new AbortController()
    const signal = AbortSignal.any([parentSignal, cancellation.signal])
    const variants = references.length as Image2SlotCount
    const jobId = randomUUID() as Image2JobId
    const createdAt = Date.now()
    const slots: Image2JobSlot[] = references.map((_image, index) => ({ index, status: 'generating', attempt: 0 }))
    const checkpoint = (): Image2JobSnapshot => Object.freeze({
      slots: Object.freeze([...slots]),
      succeeded: slots.filter(slot => slot.status === 'succeeded').length,
      failed: slots.filter(slot => slot.status === 'failed').length,
      stopped: cancellation.signal.aborted,
      model: logoOperation,
    })
    const payload = (snapshot: Image2JobSnapshot): Image2JobEventData => image2JobEventDataOf({
      jobId, prompt: input.prompt, aspectRatio: input.aspectRatio, variants, eachImage: true, snapshot,
    })
    const row = {
      ...input, generationPrompt: input.prompt, selection: IMAGE2_DEFAULT_MODEL, variants, eachImage: true as const,
    }
    const record = (snapshot: Image2JobSnapshot): Promise<void> => this.recordJobRow(row, jobId, createdAt, snapshot, false)
    const opening = checkpoint()
    session.append('image2/job-start', payload(opening))
    await this.titleSessionIfUntitled(session)
    const opened = this.openRow(jobId, record(opening))
    this.liveJobs.set(jobId, { cancel: () => { cancellation.abort(/* plain-error: generateJob constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Logo processing stopped')) } })
    onStart?.(Object.freeze({ jobId, snapshot: opening }))
    try {
      for (const [index, reference] of references.entries()) {
        try {
          signal.throwIfAborted()
          const stored = await this.ctx.attachments.readImage(reference, signal)
          const name = stored.ref.name?.replace(/\.[^.]+$/, '') ?? `image-${String(index + 1)}`
          const rendered = removal === undefined
            ? { data: await addMinisoLogo(stored.data, stored.ref.width, stored.ref.height), mediaType: 'image/png' as const }
            : await removal.remove({ data: stored.data, mediaType: stored.ref.mediaType }, signal)
          signal.throwIfAborted()
          const suffix = removal === undefined ? 'miniso' : 'no-logo'
          const extension = rendered.mediaType === 'image/jpeg' ? 'jpg' : 'png'
          const images = await this.ctx.attachments.saveImages([{
            ...rendered, name: `${name}-${suffix}.${extension}`,
          }])
          const image = images.at(0)
          if (image === undefined) throw /* plain-error: generateJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: logo output could not be saved')
          slots[index] = { index, status: 'succeeded', attempt: 1, image }
        } catch (error: unknown) {
          slots[index] = { index, status: 'failed', attempt: 1, errorSource: 'local', error: error instanceof Error ? error.message : String(error) }
        }
        session.append('image2/job-progress', payload(checkpoint()))
      }
      const terminal = checkpoint()
      session.append('image2/job-end', payload(terminal))
      await opened
      await record(terminal)
      await this.ackStoredSession(jobId, session)
      return success<Image2GenerateValue>(Object.freeze({ jobId, snapshot: terminal }))
    } finally {
      await opened
      this.liveJobs.delete(jobId)
    }
  }

  /** Admit a request and run its job to completion; `eachImage` gives every source image its own slot. */
  private async generateJob(
    request: Image2GenerateRequest,
    eachImage: boolean,
    onStart?: (value: Image2GenerateValue) => void,
    signal?: AbortSignal,
  ): Promise<Image2GenerateResult> {
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return this.sessionNotFound(request.sessionId)
    if (request.slotMasterCount !== undefined && request.slotMasterCount !== request.variants) {
      throw /* plain-error: regenerate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: slotMasterCount must equal variants (${String(request.variants)}), got ${String(request.slotMasterCount)}`)
    }
    if (request.referenceModels !== undefined && (!Array.isArray(request.referenceModels)
      || !request.referenceModels.every(model => IMAGE2_REFERENCE_MODEL_CHOICES.some(choice => choice === model)))) {
      throw /* plain-error: regenerate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: invalid reference model selection')
    }
    const inspiration = request.inspiration === undefined ? undefined : parseImage2InspirationUse(request.inspiration)
    const transparent = isTransparentTemplate(inspiration)
    const selection = transparent
      ? transparentTemplateSelection(resolveOptionalSelection(request.model))
      : resolveSelection(request.model, this.entitlements)
    const references = await this.admitImages(request.images, request.slotMasterCount)
    signal?.throwIfAborted()
    this.indexReferenceImages(request.sessionId, references)
    return this.startJob({
      session,
      sessionId: request.sessionId,
      prompt: request.prompt,
      generationPrompt: request.generationPrompt ?? request.prompt,
      selection,
      aspectRatio: request.aspectRatio,
      // admitImages caps the list at MAX_REFERENCE_IMAGES, inside Image2SlotCount.
      variants: eachImage ? references.length as Image2SlotCount : request.variants,
      ...eachImage ? { eachImage: true as const } : {},
      references,
      ...inspiration === undefined ? {} : { inspiration },
      ...(!transparent && request.includeReferenceModels === true ? { includeReferenceModels: true } : {}),
      ...(!transparent && request.referenceModels !== undefined ? { referenceModels: request.referenceModels } : {}),
      ...request.slotMasterCount === undefined ? {} : { slotMasterCount: request.slotMasterCount },
    }, onStart, signal)
  }

  /**
   * Re-roll one already-recorded job: a fresh job id, its own Conversation
   * Node, and the same prompt, references, model, ratio, and slot count the
   * row holds, including whether to run the reference models. The original job
   * keeps its images, which is the whole point of a re-roll — the in-place fill
   * is `retrySlot`. The row's own model is judged against this account's
   * entitlements again, so a downgraded tenant cannot keep running a model off
   * an old row.
   * @param request - live Session and the job to replay.
   * @returns the new job's terminal snapshot, or the addressed miss.
   */
  @Remote('regenerate')
  async regenerate(request: Image2RegenerateRequest): Promise<Image2RegenerateResult> {
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return this.sessionNotFound(request.sessionId)
    const row = this.requireTable().get(request.jobId)
    if (row === undefined) return rejected({ code: 'job-not-found', jobId: request.jobId })
    if (this.liveJobs.has(request.jobId) || row.snapshot.slots.some(slot => isOpenSlot(slot)
      || slot.errorCode === 'submission-outcome-unknown'
      || slot.error?.includes('接单结果未知') === true
      || (slot.taskId !== undefined && slot.errorCode !== 'vendor-task-failed' && slot.errorCode !== 'vendor-task-violation'))
      || row.snapshot.referenceModels?.some(reference => reference.status === 'generating'
        || reference.errorCode === 'submission-outcome-unknown'
        || (reference.taskId !== undefined && reference.errorCode !== 'vendor-task-failed'
          && reference.errorCode !== 'vendor-task-violation')) === true) {
      throw /* plain-error: startJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图片任务的结果尚未确认，请先查询结果，避免重复扣费')
    }
    const inspiration = row.inspiration
    if (inspiration?.origin === 'builtin' && inspiration.id === IMAGE2_MINISO_LOGO_TEMPLATE_ID) {
      const logoOperation = row.snapshot.model === IMAGE2_REMOVE_LOGO_OPERATION
        ? IMAGE2_REMOVE_LOGO_OPERATION : IMAGE2_MINISO_LOGO_OPERATION
      return this.trackOperation(session, signal => this.startLogoJob({
        session, sessionId: request.sessionId, prompt: row.prompt, aspectRatio: row.aspectRatio,
        references: row.references, inspiration, logoOperation,
      }, undefined, signal))
    }
    return this.trackOperation(session, signal => this.startJob({
      session,
      sessionId: request.sessionId,
      prompt: row.prompt,
      generationPrompt: row.generationPrompt,
      selection: image2SelectionForNewRun(row.model),
      aspectRatio: row.aspectRatio,
      variants: row.variants,
      references: row.references,
      ...(row.includeReferenceModels === true ? { includeReferenceModels: true } : {}),
      ...row.referenceModels === undefined ? {} : { referenceModels: row.referenceModels },
      ...row.slotMasterCount === undefined ? {} : { slotMasterCount: row.slotMasterCount },
      ...row.eachImage === true ? { eachImage: true as const } : {},
      ...row.inspiration === undefined ? {} : { inspiration: row.inspiration },
    }, undefined, signal))
  }

  /**
   * Open one job, drive the kernel to its terminal snapshot, and record the
   * history row. Shared by the composer's own `generate` and by `regenerate`,
   * which replays a recorded row rather than the composer.
   * @param input - the live Session and the already-resolved run parameters.
   * @returns the terminal snapshot of the new job.
   */
  private async startJob({ referenceModels, ...job }: {
    session: Session
    sessionId: SessionId
    prompt: string
    generationPrompt: string
    selection: Image2ModelSelection
    aspectRatio: Image2AspectRatio
    variants: Image2SlotCount
    references: readonly ImageAttachmentRef[]
    slotMasterCount?: Image2VariantCount
    eachImage?: true
    includeReferenceModels?: boolean
    referenceModels?: readonly Image2ReferenceModelChoice[]
    inspiration?: Image2InspirationUse
  }, onStart?: (value: Image2GenerateValue) => void, signal?: AbortSignal): Promise<Image2Success<Image2GenerateValue>> {
    const activeReferences = referenceModels?.filter(model => IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES.includes(model))
    const input = { ...job, ...activeReferences === undefined ? {} : { referenceModels: activeReferences } }
    if (input.includeReferenceModels === true) return this.startJobWithReferenceModels(input, onStart, signal)
    const { session, selection, generationPrompt } = input
    let titleEnsured = await this.sessionHasTitle(session)
    const ensureTitle = (): void => {
      if (titleEnsured) return
      this.appendSessionTitle(session, IMAGE2_TITLE_PREFIX)
      titleEnsured = true
    }
    const meteringRequired = this.entitlements !== undefined
    const quotaDenial = this.admitEntitlements(selection, input.variants, input.eachImage === true, input.inspiration)
    const resolved = resolveImage2Model(selection)
    const jobId = randomUUID() as Image2JobId
    const createdAt = Date.now()
    const payload = (snapshot: Image2JobSnapshot): Image2JobEventData => image2JobEventDataOf({
      jobId,
      prompt: input.prompt,
      ...generationPrompt === input.prompt ? {} : { generationPrompt },
      model: selection,
      aspectRatio: input.aspectRatio,
      variants: input.variants,
      ...input.eachImage === true ? { eachImage: true as const } : {},
      ...input.includeReferenceModels === true ? { includeReferenceModels: true } : {},
      ...input.referenceModels === undefined ? {} : { referenceModels: input.referenceModels },
      snapshot,
    })
    const record = (snapshot: Image2JobSnapshot): Promise<void> => this.recordJobRow(
      input, jobId, createdAt, snapshot, false, meteringRequired,
    )
    if (quotaDenial !== undefined) {
      // The run never reaches the vendor: the job opens and closes on the same
      // fully-failed checkpoint, so the grid shows the limit where the images
      // would have been, and the row stays retryable once the day rolls over.
      const denied = quotaDeniedSnapshot(input.variants, selection, quotaDenial)
      session.append('image2/job-start', payload(denied))
      ensureTitle()
      session.append('image2/job-end', payload(denied))
      await record(denied)
      await this.ackStoredSession(jobId, session)
      return success<Image2GenerateValue>(Object.freeze({ jobId, snapshot: denied }))
    }
    await this.recordInspiration(input.inspiration)
    const started = { value: false }
    let opened: Promise<void> = Promise.resolve()
    let latest: Image2JobSnapshot | undefined
    const completedWrites = new Map<number, Promise<void>>()
    const run = this.ctx.imageGeneration.generate(generationRequest(input, resolved), {
      ...signal === undefined ? {} : { signal },
      keepCollectingAccepted: true,
      onBeforeSubmit: async (slotIndex, attempt) => {
        await opened
        await this.checkpointSubmission(jobId, slotIndex, attempt)
      },
      onTaskAccepted: async ({ slotIndex, taskId }) => {
        await opened
        await this.checkpointTask(jobId, slotIndex, taskId)
      },
      onUpdate: (kernelSnapshot) => {
        const checkpoint = snapshotOf(kernelSnapshot, jobId, meteringRequired)
        latest = checkpoint
        if (!started.value) {
          started.value = true
          session.append('image2/job-start', payload(checkpoint))
          ensureTitle()
          opened = record(checkpoint)
          void opened.catch((error: unknown) => { this.ctx.logger.warn(`image2: opening history row ${jobId} failed: ${String(error)}`) })
          onStart?.(Object.freeze({ jobId, snapshot: checkpoint }))
          return
        }
        session.append('image2/job-progress', payload(checkpoint))
        this.checkpointSucceededSlots(jobId, checkpoint, selection, meteringRequired, opened, completedWrites)
      },
    })
    this.liveJobs.set(jobId, run)
    let finalized = false
    try {
      let terminal: Image2JobSnapshot
      try {
        terminal = snapshotOf(await run.result, jobId, meteringRequired)
      } catch (error: unknown) {
        if (signal?.aborted) throw signal.reason
        if (latest === undefined) throw error
        terminal = failOpenSlots(latest, error)
      }
      // Metered at the commit point, not at admission: only slots that
      // actually produced an image are billed, so a failed slot costs nothing
      // and its later `retrySlot` bills exactly the image it finally makes.
      await opened
      await Promise.allSettled(completedWrites.values())
      await record(terminal)
      for (const slot of terminal.slots) {
        if (slot.status === 'succeeded' && slot.meteringId !== undefined) {
          await this.meterOutput(slot.meteringId, image2Charges(selection), meteringRequired)
        }
      }
      // A kernel that never calls onUpdate still opens the job from its terminal snapshot.
      if (!started.value) {
        session.append('image2/job-start', payload(terminal))
        ensureTitle()
        onStart?.(Object.freeze({ jobId, snapshot: terminal }))
      }
      session.append('image2/job-end', payload(terminal))
      await this.ackStoredSession(jobId, session)
      finalized = true
      return success<Image2GenerateValue>(Object.freeze({ jobId, snapshot: terminal }))
    } finally {
      try {
        await opened
      } finally {
        await Promise.allSettled(completedWrites.values())
        this.liveJobs.delete(jobId)
        this.recoverAfterRun(jobId, !finalized)
      }
    }
  }

  /** Run the primary model and the reference list for that primary. */
  private async startJobWithReferenceModels(input: {
    session: Session
    sessionId: SessionId
    prompt: string
    generationPrompt: string
    selection: Image2ModelSelection
    aspectRatio: Image2AspectRatio
    variants: Image2SlotCount
    references: readonly ImageAttachmentRef[]
    slotMasterCount?: Image2VariantCount
    eachImage?: true
    referenceModels?: readonly Image2ReferenceModelChoice[]
    inspiration?: Image2InspirationUse
  }, onStart?: (value: Image2GenerateValue) => void, signal?: AbortSignal): Promise<Image2Success<Image2GenerateValue>> {
    const { session, selection, generationPrompt } = input
    const meteringRequired = this.entitlements !== undefined
    const mainDenial = this.admitEntitlements(selection, input.variants)
    const policy = this.entitlements
    const referenceChoices = image2ReferenceChoices(selection.model).filter((model) => {
      const size = image2ReferenceSize(model)
      return (input.referenceModels === undefined || input.referenceModels.includes(model))
        && (policy === undefined || (policy.isAllowed('image2.referenceModel', model)
          && (size === undefined || policy.isAllowed('image2.hdSize', size))))
    })
    // Primary slots and comparisons can draw from the same size quota.
    const reservedSizes = new Map<Image2HdSize, number>()
    if (mainDenial === undefined && selection.quality === 'hd') reservedSizes.set(selection.size, input.variants)
    const referenceModels: Image2ReferenceModelResult[] = referenceChoices.map((model): Image2ReferenceModelResult => {
      const size = image2ReferenceSize(model)
      const sizeCount = size === undefined ? 0 : (reservedSizes.get(size) ?? 0) + 1
      const modelDenial = policy?.check([{ key: 'image2.referenceModel', value: model }], 1)
      const denial = modelDenial ?? (size === undefined ? undefined
        : policy?.check([{ key: 'image2.hdSize', value: size }], sizeCount))
      if (denial === undefined) {
        if (size !== undefined) reservedSizes.set(size, sizeCount)
        return { model, status: 'generating' as const }
      }
      // `quota` is not shown as a vendor or local tag. A forbidden model is config.
      return denial.reason === 'quota-exhausted'
        ? { model, status: 'failed' as const, error: quotaDenialText(), errorSource: 'quota' as const }
        : { model, status: 'failed' as const, error: denial.message, errorSource: 'local' as const }
    })
    const partOfBatch = referenceModels.filter(model => model.status === 'generating').length
      + (mainDenial === undefined ? input.variants : 0) > 1
    let main = mainDenial === undefined
      ? runningSnapshot(input.variants, selection)
      : quotaDeniedSnapshot(input.variants, selection, mainDenial)
    const jobId = randomUUID() as Image2JobId
    const createdAt = Date.now()
    const payload = (snapshot: Image2JobSnapshot): Image2JobEventData => image2JobEventDataOf({
      jobId,
      prompt: input.prompt,
      ...generationPrompt === input.prompt ? {} : { generationPrompt },
      model: selection,
      includeReferenceModels: true,
      ...input.referenceModels === undefined ? {} : { referenceModels: input.referenceModels },
      aspectRatio: input.aspectRatio,
      variants: input.variants,
      snapshot,
    })
    const record = (snapshot: Image2JobSnapshot): Promise<void> => this.recordJobRow(
      input, jobId, createdAt, snapshot, true, meteringRequired,
    )
    const checkpoint = (): Image2JobSnapshot => Object.freeze({
      ...main,
      referenceModels: Object.freeze([...referenceModels]),
    })
    const progress = (): void => { session.append('image2/job-progress', payload(checkpoint())) }
    const initial = checkpoint()
    session.append('image2/job-start', payload(initial))
    await this.titleSessionIfUntitled(session)
    // See `startJob`: the row opens with the job so a restart can retry it.
    const activeRuns = new Set<ImageGenerationRun>()
    let cancelledBeforeStart = false
    this.liveJobs.set(jobId, { cancel: () => { cancelledBeforeStart = true; for (const run of activeRuns) run.cancel() } })
    const opened = record(initial)
    try {
      await opened
      signal?.throwIfAborted()
    } catch (error: unknown) {
      this.liveJobs.delete(jobId)
      this.recoverAfterRun(jobId, true)
      throw error
    }
    let finalized = false
    onStart?.(Object.freeze({ jobId, snapshot: initial }))
    let meterTail: Promise<void> = Promise.resolve()
    const meterFailures: unknown[] = []
    const consume = (id: string, charges: readonly EntitlementCharge[]): Promise<void> => {
      const next = meterTail.then(async () => { await this.meterOutput(id, charges, meteringRequired) })
      meterTail = next.catch((error: unknown) => { meterFailures.push(error) })
      return meterTail
    }
    const resolved = resolveImage2Model(selection)
    let recorded: Promise<void> | undefined
    const recordOnce = (): Promise<void> => {
      recorded ??= this.recordInspiration(input.inspiration)
      return recorded
    }
    const mainTask = async (): Promise<void> => {
      if (mainDenial !== undefined) return
      await recordOnce()
      let run: ImageGenerationRun | undefined
      let terminal: Image2JobSnapshot
      const completedWrites = new Map<number, Promise<void>>()
      try {
        run = this.ctx.imageGeneration.generate(generationRequest(input, resolved), {
          partOfBatch,
          keepCollectingAccepted: true,
          onBeforeSubmit: async (slotIndex, attempt) => {
            await this.checkpointSubmission(jobId, slotIndex, attempt)
          },
          onTaskAccepted: async ({ slotIndex, taskId }) => {
            await opened
            await this.checkpointTask(jobId, slotIndex, taskId)
          },
          ...signal === undefined ? {} : { signal },
          onUpdate: (source) => {
            main = snapshotOf(source, jobId, meteringRequired)
            progress()
            this.checkpointSucceededSlots(jobId, main, selection, meteringRequired, opened, completedWrites)
          },
        })
        activeRuns.add(run)
        if (cancelledBeforeStart) run.cancel()
        terminal = snapshotOf(await run.result, jobId, meteringRequired)
      } catch (error) {
        await Promise.allSettled(completedWrites.values())
        if (signal?.aborted) throw signal.reason
        main = failOpenSlots(main, error)
        progress()
        if (run !== undefined) activeRuns.delete(run)
        return
      }
      activeRuns.delete(run)
      await Promise.allSettled(completedWrites.values())
      main = terminal
      progress()
      for (const slot of terminal.slots) {
        if (slot.status === 'succeeded' && slot.meteringId !== undefined) await consume(slot.meteringId, image2Charges(selection))
      }
    }
    const referenceTasks = referenceChoices.map((model, index) => async (): Promise<void> => {
      const initialResult = referenceModels[index]
      if (initialResult === undefined || initialResult.status === 'failed') return
      await recordOnce()
      const slotRefs = image2SlotReferences(input.references, input.slotMasterCount, 0)
      const imageSize = image2ReferenceSize(model)
      let run: ImageGenerationRun | undefined
      let terminal: ImageGenerationSnapshot
      try {
        run = this.ctx.imageGeneration.generate({
          prompt: generationPrompt,
          aspectRatio: input.aspectRatio,
          variants: 1,
          model,
          replyType: 'async',
          ...imageSize === undefined ? {} : { imageSize },
          ...(slotRefs.length === 0 ? {} : { referenceImages: slotRefs }),
        }, {
          partOfBatch,
          keepCollectingAccepted: true,
          onBeforeSubmit: async () => { await this.checkpointReferenceSubmission(jobId, model) },
          onTaskAccepted: async ({ taskId }) => {
            await opened
            await this.checkpointReference(jobId, model, taskId)
          },
          ...signal === undefined ? {} : { signal },
          // Only the vendor task id is worth a checkpoint here: it is what a
          // restart needs to collect this image instead of losing it.
          onUpdate: (source) => {
            const taskId = source.slots[0]?.taskId
            if (taskId === undefined || referenceModels[index]?.taskId === taskId) return
            referenceModels[index] = Object.freeze({ model, status: 'generating' as const, taskId,
              meteringId: `image2:${jobId}:reference:${model}`, meteringRequired })
            progress()
          },
        })
        activeRuns.add(run)
        if (cancelledBeforeStart) run.cancel()
        terminal = await run.result
      } catch (error) {
        if (signal?.aborted) throw signal.reason
        if (run !== undefined) activeRuns.delete(run)
        const current = referenceModels[index]
        referenceModels[index] = Object.freeze({ ...referenceResultOf(model, undefined, error),
          ...current?.taskId === undefined ? {} : { taskId: current.taskId },
          ...current?.meteringId === undefined ? {} : { meteringId: current.meteringId },
          ...current?.meteringRequired === undefined ? {} : { meteringRequired: current.meteringRequired },
          ...current?.taskId === undefined ? { errorCode: 'submission-outcome-unknown' as const } : {} })
        progress()
        return
      }
      activeRuns.delete(run)
      const result = Object.freeze({ ...referenceResultOf(model, terminal), meteringId: `image2:${jobId}:reference:${model}`, meteringRequired })
      referenceModels[index] = result
      progress()
      if (result.status === 'succeeded') {
        await opened
        await this.updateRecoveredReference(jobId, result, false)
        await consume(result.meteringId, referenceModelCharges(model))
      }
    })
    try {
      const results = await Promise.allSettled([mainTask(), ...referenceTasks.map(task => task())])
      const primary = results[0]
      if (primary.status === 'rejected') main = failOpenSlots(main, primary.reason)
      for (const [index, result] of results.slice(1).entries()) {
        const reference = referenceModels[index]
        if (result.status === 'rejected' && reference?.status === 'generating') {
          referenceModels[index] = referenceResultOf(reference.model, undefined, result.reason)
        }
      }
      await meterTail
      const terminal = checkpoint()
      // Close the job before rethrowing a rejected task, including a failed progress write.
      session.append('image2/job-end', payload(terminal))
      await opened
      await record(terminal)
      await this.ackStoredSession(jobId, session)
      if (signal?.aborted) throw signal.reason
      if (meterFailures.length > 0) throw meterFailures[0]
      const failure = results.find(result => result.status === 'rejected')
      if (failure !== undefined) throw failure.reason
      finalized = true
      return success<Image2GenerateValue>(Object.freeze({ jobId, snapshot: terminal }))
    } finally {
      await opened
      this.liveJobs.delete(jobId)
      this.recoverAfterRun(jobId, !finalized)
    }
  }

  /**
   * Collect an unconfirmed accepted task or re-run a failed slot in place:
   * merged back into that job's own snapshot, session events, and history row,
   * so a hole in the grid fills instead of a second card appearing. Serialized
   * per job id, so two retries of one job never interleave checkpoints. An
   * optional `model` override runs a new attempt on a different model+quality
   * than the job's own (a downgrade retry away from an unstable model); the
   * merged slot then carries that override so the grid can show which model
   * actually produced it.
   * @param request - live Session, job identity, slot position, and optional model override.
   * @returns the merged terminal snapshot, or the addressed miss.
   */
  @Remote('retrySlot')
  async retrySlot(request: Image2RetrySlotRequest): Promise<Image2RetrySlotResult> {
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return this.sessionNotFound(request.sessionId)
    const override = resolveOptionalSelection(request.model)
    return this.trackOperation(session, signal => this.enqueue(request.jobId, async (): Promise<Image2RetrySlotResult> => {
      signal.throwIfAborted()
      const table = this.requireTable()
      // Recovery may have appended the terminal event but still be flushing it.
      // Wait for that owner before deciding whether this retry can start.
      const recovery = this.storedRecoveries.get(request.jobId)
      const checkpoint = table.get(request.jobId)
      if (recovery !== undefined && checkpoint !== undefined && !needsVendorRecovery(checkpoint.snapshot)) {
        recovery.controller.abort('image2 retry will publish the next checkpoint')
        await recovery.work
      }
      signal.throwIfAborted()
      const row = table.get(request.jobId)
      if (row === undefined) return rejected({ code: 'job-not-found', jobId: request.jobId })
      const meteringRequired = row.meteringRequired === true || this.entitlements !== undefined
      if (isImage2LogoOperation(row.snapshot.model)) {
        throw /* plain-error: retrySlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: use the logo template to process the image again')
      }
      if (!row.snapshot.slots.some(slot => slot.index === request.index)) {
        return rejected({ code: 'slot-not-found', jobId: request.jobId, index: request.index })
      }
      const prior = row.snapshot.slots.find(slot => slot.index === request.index)
      if (prior === undefined) return rejected({ code: 'slot-not-found', jobId: request.jobId, index: request.index })
      if (prior.errorCode === 'submission-outcome-unknown' || prior.error?.includes('接单结果未知') === true) {
        throw /* plain-error: retrySlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('图片请求的接单结果未知，请先向供应商核查，避免重复扣费')
      }
      if (prior.status !== 'succeeded' && prior.taskId !== undefined
        && prior.errorCode !== 'vendor-task-failed' && prior.errorCode !== 'vendor-task-violation') {
        this.liveJobs.set(request.jobId, { cancel: () => {} })
        let recover = false
        try {
          const selection = prior.model ?? row.model
          const model = prior.model === undefined ? row.snapshot.model : resolveImage2Model(selection).model
          const priorRequired = prior.meteringRequired ?? row.meteringRequired ?? meteringRequired
          await table.update(request.jobId, current => Object.freeze({ ...current, meteringRequired, needsSessionSync: true as const }))
          await this.checkpointTask(request.jobId, request.index, prior.taskId, prior.model)
          const pendingRow = table.get(request.jobId)
          if (pendingRow !== undefined) await this.publishStoredRow(pendingRow)
          const result = await this.ctx.imageGeneration.resume({ taskId: prior.taskId, model }, { signal }).result
          const slot = result.slots[0]
          const meteringId = prior.meteringId ?? `image2:${request.jobId}:slot:${String(prior.index)}`
          const terminalFailure = slot?.errorCode === 'vendor-task-failed' || slot?.errorCode === 'vendor-task-violation'
          let replacement: Image2JobSlot
          if (slot?.status === 'succeeded' && slot.image !== undefined) {
            replacement = Object.freeze({ index: prior.index, attempt: prior.attempt, status: 'succeeded' as const, image: slot.image, meteringId, meteringRequired: priorRequired, ...prior.model === undefined ? {} : { model: prior.model } })
          } else if (terminalFailure) {
            replacement = Object.freeze({ ...prior, status: 'failed' as const, meteringId, meteringRequired: priorRequired,
              ...slot.error === undefined ? {} : { error: slot.error },
              ...slot.errorCode === undefined ? {} : { errorCode: slot.errorCode } })
          } else {
            replacement = Object.freeze({
              index: prior.index, attempt: prior.attempt, status: 'generating' as const, taskId: prior.taskId,
              meteringId, meteringRequired: priorRequired, ...prior.model === undefined ? {} : { model: prior.model },
            })
          }
          const slots = row.snapshot.slots.map(entry => entry.index === prior.index ? replacement : entry)
          const snapshot: Image2JobSnapshot = Object.freeze({
            ...row.snapshot,
            slots: Object.freeze(slots),
            succeeded: slots.filter(entry => entry.status === 'succeeded').length,
            failed: slots.filter(entry => entry.status === 'failed').length,
          })
          const data = this.storedJobEventData(request.jobId, row, snapshot)
          await table.put(request.jobId, Object.freeze({ ...row, snapshot, needsSessionSync: true as const, meteringRequired }))
          if (replacement.status === 'succeeded') await this.meterOutput(meteringId, image2Charges(selection), priorRequired)
          session.append(replacement.status === 'generating' ? 'image2/job-progress' : 'image2/job-end', data)
          if (replacement.status !== 'generating') await this.ackStoredSession(request.jobId, session)
          await this.clearJobFailure(session, request.jobId, snapshot)
          recover = replacement.status === 'generating'
          return success<Image2GenerateValue>(Object.freeze({ jobId: request.jobId, snapshot }))
        } catch (error: unknown) {
          recover = true
          throw error
        } finally {
          this.liveJobs.delete(request.jobId)
          if (recover) this.recoverAfterRun(request.jobId, true)
        }
      }
      // Both retry routes are judged, because both can name a selection this
      // account may no longer run: an override picks one directly, and a plain
      // replay inherits the row's, which a downgraded tenant must not keep
      // running off an old history row.
      const selection = override !== undefined && isTransparentTemplate(row.inspiration) && isTransparent4K(row.model)
        ? transparentTemplateSelection(override)
        : image2SelectionForNewRun(override ?? row.model)
      const slotModel = override !== undefined || selection !== row.model ? selection : undefined
      const inspiration = hasTransparentTemplateGrant(row.model, row.inspiration) ? row.inspiration : undefined
      const resolved = resolveImage2Model(selection)
      const payload = (snapshot: Image2JobSnapshot): Image2JobEventData => this.storedJobEventData(request.jobId, row, snapshot)
      const quotaDenial = this.admitEntitlements(selection, 1, false, inspiration)
      if (quotaDenial !== undefined) {
        const denied = mergeSlot(row.snapshot, request.index, quotaDeniedSnapshot(1, selection, quotaDenial), slotModel)
        session.append('image2/job-end', payload(denied))
        await table.put(request.jobId, Object.freeze({ ...row, snapshot: denied }))
        await this.clearJobFailure(session, request.jobId, denied)
        return success<Image2GenerateValue>(Object.freeze({ jobId: request.jobId, snapshot: denied }))
      }
      if (this.liveJobs.has(request.jobId)) {
        return success<Image2GenerateValue>(Object.freeze({ jobId: request.jobId, snapshot: row.snapshot }))
      }
      // The retry replays the row, never the composer: the prompt, resolution,
      // and references it re-runs with are the ones that produced the hole in
      // this grid. The model is the row's own, unless `override` names a
      // downgrade target for this one slot.
      const slotRefs = image2SlotReferences(row.references, slotMastersOf(row), request.index)
      const meteringId = `image2:${request.jobId}:slot:${String(request.index)}`
      const opening = mergeSlot(row.snapshot, request.index, runningSnapshot(1, selection), slotModel, meteringId, meteringRequired)
      let cancelledBeforeStart = false
      this.liveJobs.set(request.jobId, { cancel: () => { cancelledBeforeStart = true } })
      try {
        await table.put(request.jobId, Object.freeze({ ...row, snapshot: opening, needsSessionSync: true as const, meteringRequired }))
        session.append('image2/job-progress', payload(opening))
        signal.throwIfAborted()
      } catch (error: unknown) {
        this.liveJobs.delete(request.jobId)
        this.recoverAfterRun(request.jobId, true)
        throw error
      }
      const run = this.ctx.imageGeneration.generate({
        prompt: row.generationPrompt,
        aspectRatio: row.aspectRatio,
        variants: 1,
        model: resolved.model,
        replyType: 'async',
        ...kernelModelFields(resolved),
        ...slotRefs.length === 0 ? {} : { referenceImages: slotRefs },
      }, {
        signal,
        keepCollectingAccepted: true,
        onBeforeSubmit: async (_slotIndex, attempt) => {
          await this.checkpointSubmission(request.jobId, request.index, attempt, slotModel)
        },
        onTaskAccepted: async ({ taskId }) => { await this.checkpointTask(request.jobId, request.index, taskId, slotModel) },
        onUpdate: (kernelSnapshot) => {
          const checkpoint = mergeSlot(row.snapshot, request.index, snapshotOf(kernelSnapshot), slotModel, meteringId, meteringRequired)
          // Progress only: the job already opened with its own start event, and
          // a second start would fork the Conversation Node.
          session.append('image2/job-progress', payload(checkpoint))
        },
      })
      this.liveJobs.set(request.jobId, run)
      // cancel() can run during the checkpoint awaits above and set this flag.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- The flag is set from the live-job cancel closure.
      if (cancelledBeforeStart) run.cancel()
      let finalized = false
      try {
        let merged: Image2JobSnapshot
        try {
          merged = mergeSlot(row.snapshot, request.index, snapshotOf(await run.result), slotModel, meteringId, meteringRequired)
        } catch (error: unknown) {
          if (signal.aborted) throw signal.reason
          throw error
        }
        const retried = merged.slots.find(slot => slot.index === request.index)
        await table.put(request.jobId, Object.freeze({ ...row, snapshot: merged, needsSessionSync: true as const, meteringRequired }))
        if (retried?.status === 'succeeded') await this.meterOutput(meteringId, image2Charges(selection), meteringRequired)
        session.append('image2/job-end', payload(merged))
        await this.ackStoredSession(request.jobId, session)
        await this.clearJobFailure(session, request.jobId, merged)
        finalized = true
        return success<Image2GenerateValue>(Object.freeze({ jobId: request.jobId, snapshot: merged }))
      } finally {
        this.liveJobs.delete(request.jobId)
        this.recoverAfterRun(request.jobId, !finalized)
      }
    }))
  }

  /**
   * Soft-cancel one live job. In-flight vendor requests are not aborted.
   * @param request - Session and job identity.
   * @returns whether a live run accepted the stop, or `session-not-found`.
   */
  @Remote('cancel')
  cancel(request: Image2CancelRequest): Promise<Image2CancelResult> {
    if (this.ctx.sessions.get(request.sessionId) === undefined) {
      return Promise.resolve(this.sessionNotFound(request.sessionId))
    }
    const live = this.liveJobs.get(request.jobId)
    if (live === undefined) {
      return Promise.resolve(success<Image2CancelValue>(Object.freeze({ cancelled: false })))
    }
    live.cancel()
    return Promise.resolve(success<Image2CancelValue>(Object.freeze({ cancelled: true })))
  }

  /**
   * List workspace-level history, newest first.
   * @param _request - empty; history is not scoped to a Session.
   * @returns immutable item snapshots.
   */
  @Remote('list')
  list(_request: Image2ListRequest): Promise<Image2ListResult> {
    const items = [...this.requireTable().entries()]
      .map(([, row]) => row)
      .sort((left, right) => right.createdAt - left.createdAt || left.jobId.localeCompare(right.jobId))
    return Promise.resolve(success<Image2ListValue>(Object.freeze({
      items: Object.freeze(items.map(item => Object.freeze({ ...item }))),
    })))
  }

  /**
   * Set or clear the favorite flag on one history row.
   * @param request - job identity and desired flag.
   * @returns the updated row or `job-not-found`.
   */
  @Remote('setFavorite')
  setFavorite(request: Image2SetFavoriteRequest): Promise<Image2SetFavoriteResult> {
    return this.enqueue(request.jobId, async () => {
      const table = this.requireTable()
      const existing = table.get(request.jobId)
      if (existing === undefined) {
        return rejected({ code: 'job-not-found', jobId: request.jobId })
      }
      if (existing.favorite === request.favorite) return success(Object.freeze({ ...existing }))
      const next = Object.freeze({ ...existing, favorite: request.favorite })
      await table.put(request.jobId, next)
      return success(next)
    })
  }

  /**
   * Delete one history row. Absence is successful.
   * @param request - job identity.
   * @returns the stable absent postcondition.
   */
  @Remote('delete')
  delete(request: Image2DeleteRequest): Promise<Image2DeleteResult> {
    return this.enqueue(request.jobId, async () => {
      if (this.liveJobs.has(request.jobId)) throw /* plain-error: renameTemplate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('图片任务仍在收取结果，请稍后再删除')
      await this.requireTable().delete(request.jobId)
      return success<Image2DeleteValue>(Object.freeze({ absent: true }))
    })
  }

  /**
   * List the saved inspiration templates, newest first, with the reader's card
   * arrangement. The arrangement is returned as stored: the Web client owns
   * the built-in template ids it also names, so only the client can tell a
   * retired built-in from a saved template.
   * @param _request - empty; saved templates are not scoped to a Session.
   * @returns immutable template snapshots and the stored arrangement.
   */
  @Remote('listTemplates')
  listTemplates(_request: Image2ListTemplatesRequest): Promise<Image2ListTemplatesResult> {
    const items = [...this.requireTemplates().entries()]
      .map(([, row]) => row)
      .sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id))
    return Promise.resolve(success<Image2ListTemplatesValue>(Object.freeze({
      items: Object.freeze(items.map(item => Object.freeze({ ...item }))),
      order: Object.freeze({ ids: Object.freeze([...this.requireTemplateOrder().get().ids]) }),
      ...(this.ctx.get('imageLogoRemoval') === undefined ? {} : { logoRemovalAvailable: true }),
    })))
  }

  /**
   * Save one prompt as an inspiration template. The thumbnail is an image this
   * workspace already stored, so a template shows the picture its prompt made
   * without copying any bytes.
   * @param request - title, prompt, and the optional settings and thumbnail the card keeps.
   * @returns the stored template.
   */
  @Remote('saveTemplate')
  async saveTemplate(request: Image2SaveTemplateRequest): Promise<Image2SaveTemplateResult> {
    const prompt = request.prompt.trim()
    if (prompt.length === 0 || prompt.length > 8000) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: a template prompt is 1..8000 characters, got ${String(prompt.length)}`)
    }
    const model = resolveOptionalSelection(request.model)
    const item: Image2SavedTemplate = Object.freeze({
      id: randomUUID() as Image2SavedTemplateId,
      createdAt: Date.now(),
      title: checkedTitle(request.title),
      prompt,
      ...model === undefined ? {} : { model },
      ...request.aspectRatio === undefined ? {} : { aspectRatio: request.aspectRatio },
      ...request.thumbnail === undefined ? {} : { thumbnail: request.thumbnail },
    })
    await this.requireTemplates().put(item.id, item)
    return success<Image2SavedTemplate>(item)
  }

  /**
   * Rename one saved template.
   * @param request - template identity and the new title.
   * @returns the updated template or `template-not-found`.
   */
  @Remote('renameTemplate')
  renameTemplate(request: Image2RenameTemplateRequest): Promise<Image2RenameTemplateResult> {
    return this.enqueue(request.id, async () => {
      const table = this.requireTemplates()
      const existing = table.get(request.id)
      if (existing === undefined) return rejected({ code: 'template-not-found', id: request.id })
      const title = checkedTitle(request.title)
      if (existing.title === title) return success(Object.freeze({ ...existing }))
      const next = Object.freeze({ ...existing, title })
      await table.put(request.id, next)
      return success(next)
    })
  }

  /**
   * Delete one saved template and drop it from the stored arrangement, so a
   * deleted card cannot come back as a gap the next drag has to step over.
   * Absence is successful.
   * @param request - template identity.
   * @returns the stable absent postcondition.
   */
  @Remote('deleteTemplate')
  deleteTemplate(request: Image2DeleteTemplateRequest): Promise<Image2DeleteTemplateResult> {
    return this.enqueue(request.id, async () => {
      await this.requireTemplates().delete(request.id)
      const order = this.requireTemplateOrder()
      const kept = order.get().ids.filter(id => id !== request.id)
      if (kept.length !== order.get().ids.length) {
        await order.set(Object.freeze({ ids: Object.freeze(kept) }))
      }
      return success<Image2DeleteValue>(Object.freeze({ absent: true }))
    })
  }

  /**
   * Replace the reader's card arrangement. The ids are stored without being
   * interpreted: the client decides what a built-in id means, and an id no
   * build knows simply never matches a card.
   * @param request - template ids in display order.
   * @returns the stored arrangement.
   */
  @Remote('setTemplateOrder')
  async setTemplateOrder(request: Image2SetTemplateOrderRequest): Promise<Image2SetTemplateOrderResult> {
    const next = Object.freeze({ ids: checkedOrder(request.ids) })
    await this.requireTemplateOrder().set(next)
    return success<Image2TemplateOrder>(next)
  }

  /**
   * Propose the panels of one already-stored image, without committing
   * anything. A collage of several shots is one attachment until a reader asks
   * for the shots themselves; this is the question that asks.
   * @param request - live Session and the stored image to measure.
   * @returns the proposed boxes — empty when the picture carries no separator —
   * or `session-not-found`.
   */
  @Remote('detectPanels')
  async detectPanels(request: Image2DetectPanelsRequest): Promise<Image2DetectPanelsResult> {
    if (this.ctx.sessions.get(request.sessionId) === undefined) {
      return this.sessionNotFound(request.sessionId)
    }
    const stored = await this.ctx.attachments.readImage(request.image)
    const boxes = await measurePanels(stored.data)
    return success<Image2DetectPanelsValue>(Object.freeze({
      boxes: Object.freeze(boxes.map(box => Object.freeze({ ...box }))),
    }))
  }

  /**
   * Cut confirmed panels out of one already-stored image and commit each as its
   * own attachment, so a panel is downloadable, re-usable as a reference, and
   * survives a reload exactly as a generated image does.
   * @param request - live Session, the stored image, and the boxes to cut.
   * @returns the committed panels in box order, or `session-not-found`.
   */
  @Remote('splitPanels')
  async splitPanels(request: Image2SplitPanelsRequest): Promise<Image2SplitPanelsResult> {
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return this.sessionNotFound(request.sessionId)
    const stored = await this.ctx.attachments.readImage(request.image)
    const boxes = checkedBoxes(request.boxes, stored.ref)
    const panels = await this.ctx.attachments.saveImages(
      await cropPanels(stored.data, stored.ref.mediaType, boxes, panelBaseName(stored.ref)),
    )
    const splitId = randomUUID() as Image2SplitId
    session.append('image2/split', Object.freeze({
      splitId,
      source: stored.ref,
      boxes,
      panels: Object.freeze([...panels]),
    }))
    return success<Image2SplitPanelsValue>(Object.freeze({
      splitId,
      panels: Object.freeze([...panels]),
    }))
  }

  /** Persist a terminal event without turning a committed outcome into a second submission. */
  private async flushLayerOutcome(session: Session, splitId: Image2SplitId): Promise<void> {
    try {
      await this.ctx.sessions.flush(session)
    } catch (error: unknown) {
      this.ctx.logger.warn(`image2: could not flush layer outcome ${splitId}: ${String(error)}`)
    }
  }

  /**
   * Decompose an existing or uploaded image and commit one layer stack to the Session.
   * @param request - owning Session, the image to split, and an optional instruction.
   * @returns a start receipt when requested, the stack in back-to-front order, or a failure.
   */
  @Remote('splitLayers')
  async splitLayers(request: Image2LayerSplitRequest): Promise<Image2LayerSplitResult> {
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return this.sessionNotFound(request.sessionId)
    const selection = { model: 'nano-banana-3', quality: 'hd', size: '4K' } as const
    const charges = image2Charges(selection)
    const denial = this.entitlements?.check(charges, 1)
    if (denial !== undefined) return rejected({ code: 'layer-split-failed', message: denial.message })
    let source: ImageAttachmentRef
    let recordedInstruction: string | undefined
    const retry = request.retry
    if (retry !== undefined) {
      const handle = await this.openJobs
      if (this.ctx.sessions.get(session.id) !== session) return this.sessionNotFound(session.id)
      const prior = handle?.stateOf(session).layerTasks.find(task => task.splitId === retry.splitId)
      if (prior === undefined || prior.status === 'running' || prior.attempt !== retry.attempt
        || !isAttachmentRef(request.image) || prior.source.attachmentId !== request.image.attachmentId) {
        return rejected({ code: 'layer-split-failed', message: '图层任务已更新，请刷新后再试。' })
      }
      source = prior.source
      recordedInstruction = prior.instruction
    } else if (isAttachmentRef(request.image)) {
      source = request.image
    } else {
      const [upload] = await admitEncodedImages(this.ctx.attachments, [request.image])
      if (upload === undefined) return rejected({ code: 'layer-split-failed', message: '无法保存上传图片' })
      source = upload
    }
    const vendorPrompt = retry !== undefined && recordedInstruction === undefined
      ? { useLegacyPrompt: true as const }
      : { instruction: recordedInstruction ?? request.instruction?.trim() ?? IMAGE2_LAYER_SPLIT_INSTRUCTION }
    if (!('useLegacyPrompt' in vendorPrompt) && vendorPrompt.instruction === '') {
      return rejected({ code: 'layer-split-failed', message: '图层拆分说明不能为空' })
    }
    if (this.ctx.sessions.get(session.id) !== session) return this.sessionNotFound(session.id)
    const key = `${request.sessionId}:${source.attachmentId}`
    const active = this.activeLayerSplits.get(key)
    if (active !== undefined) {
      if (retry && active.splitId !== retry.splitId) {
        return rejected({ code: 'layer-split-failed', message: '该图片正在拆分，请稍后再试。' })
      }
      return request.returnOnStart ? active.receipt : active.result
    }
    const splitId = retry?.splitId ?? (randomUUID() as Image2SplitId)
    const receipt = Promise.withResolvers<Image2LayerSplitResult>()
    const operation = this.trackOperation(session, async (signal): Promise<Image2LayerSplitResult> => {
      const currentDenial = this.entitlements?.check(charges, 1)
      if (currentDenial !== undefined) return rejected({ code: 'layer-split-failed', message: currentDenial.message })
      const task: Image2LayerTask = {
        splitId,
        attempt: (retry?.attempt ?? 0) + 1,
        source,
        status: 'running',
        ...'useLegacyPrompt' in vendorPrompt ? {} : { instruction: vendorPrompt.instruction },
      }
      if (request.returnOnStart && retry === undefined && !isAttachmentRef(request.image)) {
        await this.titleSessionIfUntitled(session, '拆分图层-')
      }
      session.appendIgnorable('image2/layer-task', task)
      let result: Awaited<ReturnType<typeof this.ctx.imageGeneration.splitNanoLayers>>
      try {
        await this.ctx.sessions.flush(session)
        signal.throwIfAborted()
        receipt.resolve(success(task))
        result = await this.ctx.imageGeneration.splitNanoLayers(source, signal, vendorPrompt)
        signal.throwIfAborted()
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : '拆分图层失败'
        session.appendIgnorable('image2/layer-task', signal.aborted
          ? { ...task, status: 'interrupted' }
          : { ...task, status: 'failed', message })
        await this.flushLayerOutcome(session, splitId)
        return rejected({ code: 'layer-split-failed', message, recorded: true })
      }
      const stack: Image2LayerSplit = Object.freeze({
        splitId: task.splitId,
        attempt: task.attempt,
        source,
        layers: Object.freeze([...result.layers]),
        provider: result.provider,
      })
      session.appendIgnorable('image2/layers', stack)
      await this.flushLayerOutcome(session, splitId)
      try {
        await this.meterOutput(`image2:layers:${task.splitId}`, charges)
      } catch (error: unknown) {
        // The result is already visible. A metering failure must never invite another vendor request.
        this.ctx.logger.warn(`image2: layer metering failed for ${task.splitId}: ${String(error)}`)
      }
      return success(stack)
    }).finally(() => { this.activeLayerSplits.delete(key) })
    // A denial or disposal can settle the operation before the start receipt.
    const accepted = Promise.race([receipt.promise, operation]).catch(() => {
      // The tracked operation reports its original error even after early acknowledgement.
      return rejected({ code: 'layer-split-failed', message: '图层任务未能启动，请稍后重试。' })
    })
    void operation.catch((error: unknown) => {
      this.ctx.logger.warn(`image2: layer operation ${splitId} failed: ${String(error)}`)
    })
    this.activeLayerSplits.set(key, { splitId, receipt: accepted, result: operation })
    return request.returnOnStart ? accepted : operation
  }

  /**
   * Count one dispatched generate that carried an inspiration template.
   * Preview, quota refusal, and slot retry never call this.
   * @param use - template the request carried, when it carried one.
   * @returns resolution after the tenant file includes the new count.
   */
  private recordInspiration(use: Image2InspirationUse | undefined): Promise<void> {
    const decision = inspirationDispatchUse({
      kind: 'generate',
      dispatched: true,
      ...use === undefined ? {} : { template: use },
    })
    if (decision === undefined) return Promise.resolve()
    return recordInspirationTemplateUse(this.usageDirectory, decision).then(() => {})
  }

  /**
   * Settle the opening history write of one job without ever failing the job:
   * the row only matters to a restart, and the closing write still runs.
   * @param jobId - the job the write belongs to, for the log line.
   * @param write - the pending opening put.
   * @returns a promise that always resolves once the write settled.
   */
  private openRow(jobId: Image2JobId, write: Promise<void>): Promise<void> {
    return write.catch((error: unknown) => {
      this.ctx.logger.warn(`image2: opening history row for job ${jobId} failed: ${String(error)}`)
    })
  }

  /**
   * Write one started job's history row. Both start routes call this so the
   * persisted field order stays a single definition: `image2/job-*` payloads
   * and the row are read back by the grid and by `retrySlot`.
   * @param input - the resolved run parameters the job started with.
   * @param jobId - the id minted for this run.
   * @param createdAt - the epoch when the run opened.
   * @param snapshot - the checkpoint to persist.
   * @param referenceModels - whether this row carries a reference-model run.
   * @returns the table write.
   */
  private recordJobRow(input: {
    sessionId: SessionId
    prompt: string
    generationPrompt: string
    selection: Image2ModelSelection
    aspectRatio: Image2AspectRatio
    variants: Image2SlotCount
    references: readonly ImageAttachmentRef[]
    slotMasterCount?: Image2VariantCount
    eachImage?: true
    referenceModels?: readonly Image2ReferenceModelChoice[]
    inspiration?: Image2InspirationUse
  }, jobId: Image2JobId, createdAt: number, snapshot: Image2JobSnapshot, referenceModels: boolean,
  meteringRequired = false): Promise<void> {
    return this.requireTable().put(jobId, Object.freeze({
      jobId,
      createdAt,
      sessionId: input.sessionId,
      needsSessionSync: true as const,
      meteringRequired,
      prompt: input.prompt,
      generationPrompt: input.generationPrompt,
      model: input.selection,
      aspectRatio: input.aspectRatio,
      variants: input.variants,
      ...referenceModels ? { includeReferenceModels: true } : {},
      ...input.referenceModels === undefined ? {} : { referenceModels: input.referenceModels },
      snapshot,
      references: input.references,
      ...input.slotMasterCount === undefined ? {} : { slotMasterCount: input.slotMasterCount },
      ...input.inspiration === undefined ? {} : { inspiration: input.inspiration },
      ...input.eachImage === true ? { eachImage: true as const } : {},
      favorite: false,
    }))
  }

  /** Resume unconfirmed work after a run exits without a durable completion. */
  private recoverAfterRun(jobId: Image2JobId, force: boolean): void {
    const row = this.table?.get(jobId)
    if (row === undefined || !this.mutationAdmissionOpen) return
    const unconfirmed = row.snapshot.slots.some(slot => slot.status === 'failed' && slot.taskId !== undefined
      && slot.errorCode !== 'vendor-task-failed' && slot.errorCode !== 'vendor-task-violation')
      || row.snapshot.referenceModels?.some(reference => reference.status === 'failed' && reference.taskId !== undefined
        && reference.errorCode !== 'vendor-task-failed' && reference.errorCode !== 'vendor-task-violation') === true
    if (force || unconfirmed) this.startStoredRecovery(row)
  }

  /** Start collection from durable history even when its session is not open. */
  private startStoredRecovery(row: Image2HistoryItem): void {
    const pendingSlot = row.snapshot.slots.some(slot => isOpenSlot(slot) || (slot.taskId !== undefined
      && (row.needsSessionSync === true || slot.errorCode !== undefined)
      && slot.errorCode !== 'vendor-task-failed' && slot.errorCode !== 'vendor-task-violation'))
    const pendingReference = row.snapshot.referenceModels?.some(reference => reference.status === 'generating'
      || (reference.taskId !== undefined && reference.errorCode !== 'vendor-task-failed'
        && (row.needsSessionSync === true || reference.errorCode !== undefined)
        && reference.errorCode !== 'vendor-task-violation')) === true
    if ((!pendingSlot && !pendingReference && row.needsSessionSync !== true)
      || this.liveJobs.has(row.jobId) || !this.mutationAdmissionOpen
      || (this.entitlements === undefined && (row.meteringRequired === true
        || row.snapshot.slots.some(slot => slot.meteringRequired === true)
        || row.snapshot.referenceModels?.some(reference => reference.meteringRequired === true) === true))) return
    const controller = new AbortController()
    this.liveJobs.set(row.jobId, { cancel: () => {} })
    const work = Promise.resolve().then(async () => {
      const aborted = (): boolean => controller.signal.aborted
      for (;;) {
        try {
          await this.recoverStoredJob(row.jobId, controller.signal)
          return
        } catch (error: unknown) {
          if (aborted()) throw error
          this.ctx.logger.warn(`image2: history recovery ${row.jobId} will retry: ${String(error)}`)
          try {
            await delay(this.ctx.imageGeneration.collectionRetryDelayMs, undefined, { signal: controller.signal })
          } catch (error: unknown) {
            // A stop during backoff still permits one final publication of a
            // settled checkpoint. Unconfirmed vendor work must stop here.
            const current = this.table?.get(row.jobId)
            if (!aborted() || current === undefined || needsVendorRecovery(current.snapshot)) throw error
          }
        }
      }
    })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) this.ctx.logger.warn(`image2: history recovery ${row.jobId} failed: ${String(error)}`)
      }).finally(() => {
        this.liveJobs.delete(row.jobId)
        this.storedRecoveries.delete(row.jobId)
      })
    this.storedRecoveries.set(row.jobId, { controller, work })
  }

  /** Reconcile accepted tasks and metering without submitting another generation. */
  private async recoverStoredJob(jobId: Image2JobId, signal: AbortSignal): Promise<void> {
    const table = this.requireTable()
    const initial = table.get(jobId)
    if (initial === undefined) return
    if (signal.aborted && needsVendorRecovery(initial.snapshot)) throw signal.reason
    const meteringRequired = initial.meteringRequired ?? (this.entitlements !== undefined)
    if (initial.meteringRequired === undefined) {
      await table.update(jobId, row => Object.freeze({ ...row, meteringRequired, needsSessionSync: true as const }))
    }
    const slots = initial.snapshot.slots.map(async (slot) => {
      const selection = slot.model ?? initial.model
      const id = slot.meteringId ?? `image2:${jobId}:slot:${String(slot.index)}`
      const slotRequired = slot.meteringRequired ?? meteringRequired
      if (slot.status === 'succeeded') {
        if (slot.meteringId !== undefined && initial.needsSessionSync === true) {
          await this.meterOutput(id, image2Charges(selection), slotRequired)
        }
        return
      }
      if (slot.taskId === undefined) {
        if (!isOpenSlot(slot)) return
        await this.updateRecoveredSlot(jobId, Object.freeze({ ...slot, status: 'failed',
          error: '服务中断，接单结果未知，请核查原任务，勿重复提交', errorSource: 'local', errorCode: 'submission-outcome-unknown' }))
        return
      }
      if (slot.errorCode === 'vendor-task-failed' || slot.errorCode === 'vendor-task-violation') return
      const pending: Image2JobSlot = Object.freeze({ index: slot.index, status: 'generating', attempt: slot.attempt,
        taskId: slot.taskId, meteringId: id, meteringRequired: slotRequired, ...slot.model === undefined ? {} : { model: slot.model } })
      await this.updateRecoveredSlot(jobId, pending)
      const model = slot.model === undefined ? initial.snapshot.model : resolveImage2Model(slot.model).model
      const result = await this.ctx.imageGeneration.resume({ taskId: slot.taskId, model }, { signal, keepCollectingAccepted: true }).result
      const settled = resumedSlotOf(pending, result)
      await this.updateRecoveredSlot(jobId, settled, false)
      if (settled.status === 'succeeded') await this.meterOutput(id, image2Charges(selection), slotRequired)
      const current = table.get(jobId)
      if (current !== undefined) await this.publishStoredRow(current)
    })
    const references = (initial.snapshot.referenceModels ?? []).map(async (reference) => {
      const id = reference.meteringId ?? `image2:${jobId}:reference:${reference.model}`
      const referenceRequired = reference.meteringRequired ?? meteringRequired
      if (reference.status === 'succeeded') {
        if (reference.meteringId !== undefined && initial.needsSessionSync === true) {
          await this.meterOutput(id, referenceModelCharges(reference.model), referenceRequired)
        }
        return
      }
      if (reference.taskId === undefined) {
        if (reference.status !== 'generating') return
        await this.updateRecoveredReference(jobId, Object.freeze({ ...reference, status: 'failed',
          error: '服务中断，接单结果未知，请核查原任务，勿重复提交', errorSource: 'local', errorCode: 'submission-outcome-unknown' }))
        return
      }
      if (reference.errorCode === 'vendor-task-failed' || reference.errorCode === 'vendor-task-violation') return
      const pending: Image2ReferenceModelResult = Object.freeze({ model: reference.model, status: 'generating', taskId: reference.taskId, meteringId: id, meteringRequired: referenceRequired })
      await this.updateRecoveredReference(jobId, pending)
      const result = await this.ctx.imageGeneration.resume(
        { taskId: reference.taskId, model: reference.model },
        { signal, keepCollectingAccepted: true },
      ).result
      const settled = Object.freeze({ ...referenceResultOf(reference.model, result), meteringId: id, meteringRequired: referenceRequired })
      await this.updateRecoveredReference(jobId, settled, false)
      if (settled.status === 'succeeded') await this.meterOutput(id, referenceModelCharges(reference.model), referenceRequired)
      const current = table.get(jobId)
      if (current !== undefined) await this.publishStoredRow(current)
    })
    const results = await Promise.allSettled([...slots, ...references])
    const current = table.get(jobId)
    // Cancellation must not discard a terminal checkpoint that still needs
    // publishing and flushing to its Session.
    if (signal.aborted && (current === undefined || needsVendorRecovery(current.snapshot))) throw signal.reason
    const failure = results.find(result => result.status === 'rejected')
    if (failure !== undefined) throw failure.reason
    if (current !== undefined) {
      await this.publishStoredRow(current, true)
      const session = this.ctx.sessions.get(current.sessionId)
      if (session !== undefined) await this.clearJobFailure(session, jobId, current.snapshot)
    }
  }

  /** Commit a single recovery result without overwriting sibling results. */
  private async updateRecoveredSlot(jobId: Image2JobId, replacement: Image2JobSlot, publish = true): Promise<void> {
    const row = await this.requireTable().update(jobId, (current) => {
      const slots = current.snapshot.slots.map(slot => slot.index === replacement.index ? replacement : slot)
      return Object.freeze({ ...current, needsSessionSync: true as const, snapshot: Object.freeze({ ...current.snapshot,
        slots: Object.freeze(slots), succeeded: slots.filter(slot => slot.status === 'succeeded').length,
        failed: slots.filter(slot => slot.status === 'failed').length }) })
    })
    if (publish) await this.publishStoredRow(row)
  }

  /** Commit one recovered reference without overwriting sibling results. */
  private async updateRecoveredReference(jobId: Image2JobId, replacement: Image2ReferenceModelResult, publish = true): Promise<void> {
    const row = await this.requireTable().update(jobId, current => Object.freeze({ ...current, needsSessionSync: true as const,
      snapshot: Object.freeze({ ...current.snapshot, referenceModels: Object.freeze((current.snapshot.referenceModels ?? [])
        .map(reference => reference.model === replacement.model ? replacement : reference)) }) }))
    if (publish) await this.publishStoredRow(row)
  }

  /** Publish a durable history checkpoint when its original session is live. */
  private async publishStoredRow(row: Image2HistoryItem, settled = false): Promise<void> {
    const current = this.requireTable().get(row.jobId)
    if (current === undefined) return
    row = current
    const session = this.ctx.sessions.get(row.sessionId)
    if (session === undefined || row.needsSessionSync !== true) return
    const pending = row.snapshot.slots.some(isOpenSlot)
      || row.snapshot.referenceModels?.some(reference => reference.status === 'generating') === true
    const data = image2JobEventDataOf({ jobId: row.jobId, prompt: row.prompt,
      ...row.generationPrompt === row.prompt ? {} : { generationPrompt: row.generationPrompt },
      model: row.model, aspectRatio: row.aspectRatio, variants: row.variants,
      ...row.includeReferenceModels === true ? { includeReferenceModels: true } : {},
      ...row.referenceModels === undefined ? {} : { referenceModels: row.referenceModels },
      ...row.eachImage === true ? { eachImage: true as const } : {}, snapshot: row.snapshot })
    session.append(pending ? 'image2/job-progress' : 'image2/job-end', data)
    if (pending || (!settled && this.liveJobs.has(row.jobId))) return
    await this.ackStoredSession(row.jobId, session, row.snapshot)
  }

  /** Clear the sync marker only after the matching Session checkpoint is durable. */
  private async ackStoredSession(jobId: Image2JobId, session: Session, expected?: Image2JobSnapshot): Promise<void> {
    const snapshot = expected ?? this.requireTable().get(jobId)?.snapshot
    if (snapshot === undefined || !await this.ctx.sessions.flush(session)) return
    await this.requireTable().update(jobId, (current) => {
      if (current.snapshot !== snapshot) return current
      const { needsSessionSync: _needsSessionSync, ...synced } = current
      return Object.freeze(synced)
    })
  }

  /** Publish any recovered checkpoints when a session is opened later. */
  private syncStoredSession(session: Session): void {
    if (this.table === undefined || !this.mutationAdmissionOpen) return
    for (const [, row] of this.table.entries()) {
      if (row.sessionId !== session.id || row.needsSessionSync !== true) continue
      this.startStoredRecovery(row)
      if (row.meteringRequired === true && this.entitlements === undefined) continue
      void this.publishStoredRow(row).catch((error: unknown) => {
        this.ctx.logger.warn(`image2: history sync ${row.jobId} failed: ${String(error)}`)
      })
    }
  }

  /**
   * Pick up the jobs a process restart cut off in one Session that just came
   * back. A job whose log never reached `image2/job-end` and that no live run
   * in this process owns was abandoned mid-flight; left alone its tiles would
   * spin forever. Runs after the creation announcement settles, never inside it.
   * @param projections - the reader of the `image2OpenJobs` fold.
   * @param session - the Session just published in the store.
   */
  private recoverSession(projections: ProjectionHandle<Image2OpenJobsState>, session: Session): void {
    queueMicrotask(() => {
      if (this.ctx.sessions.get(session.id) !== session) return
      const { jobs: open, layerTasks } = projections.stateOf(session)
      for (const task of layerTasks) {
        const active = this.activeLayerSplits.get(`${session.id}:${task.source.attachmentId}`)
        if (task.status !== 'running' || active?.splitId === task.splitId) continue
        // The layer provider has no resumable task id. Replay never dispatches or charges.
        session.appendIgnorable('image2/layer-task', { ...task, status: 'interrupted' })
        void this.flushLayerOutcome(session, task.splitId)
      }
      for (const { jobId } of open) {
        if (this.liveJobs.has(jobId)) continue
        if (this.table?.get(jobId)?.needsSessionSync === true) continue
        if (!this.mutationAdmissionOpen) return
        try {
          void this.trackOperation(session, signal => this.enqueue(jobId, async () => {
            signal.throwIfAborted()
            await this.recoverJob(projections, session, jobId, signal)
          }), jobId).catch((error: unknown) => {
            this.ctx.logger.warn(`image2: recovering job ${jobId} failed: ${String(error)}`)
          })
        } catch (error: unknown) {
          this.ctx.logger.warn(`image2: recovering job ${jobId} could not start: ${String(error)}`)
        }
      }
    })
  }

  /**
   * Recover an abandoned job. Open slots with a vendor task id are collected
   * without submitting another generation. A slot without an id retains an
   * unknown outcome and must be checked before another submission.
   * @param projections - the reader of the `image2OpenJobs` fold.
   * @param session - the live Session the job belongs to.
   * @param jobId - the abandoned job.
   * @returns nothing, once the job is closed.
   */
  private async recoverJob(
    projections: ProjectionHandle<Image2OpenJobsState>, session: Session, jobId: Image2JobId, signal: AbortSignal,
  ): Promise<void> {
    // Re-checked under the per-job queue: a retry or an earlier recovery may
    // have closed or taken the job while this one waited its turn.
    if (this.liveJobs.has(jobId) || this.ctx.sessions.get(session.id) !== session) return
    const stored = projections.stateOf(session).jobs.find(job => job.jobId === jobId)
    if (stored === undefined) return
    const data = image2JobEventValueOf(stored)
    const slots: Image2JobSlot[] = [...data.snapshot.slots]
    const references: Image2ReferenceModelResult[] | undefined = data.snapshot.referenceModels === undefined
      ? undefined
      : [...data.snapshot.referenceModels]
    const checkpoint = (): Image2JobSnapshot => Object.freeze({
      ...data.snapshot,
      slots: Object.freeze([...slots]),
      succeeded: slots.filter(slot => slot.status === 'succeeded').length,
      failed: slots.filter(slot => slot.status === 'failed').length,
      ...references === undefined ? {} : { referenceModels: Object.freeze([...references]) },
    })
    const payload = (snapshot: Image2JobSnapshot): Image2JobEventData => image2JobEventDataOf({ ...data, snapshot })
    const progress = (): void => { session.append('image2/job-progress', payload(checkpoint())) }
    const tasks: Promise<void>[] = []
    slots.forEach((open, position) => {
      if (open.status === 'succeeded' && open.meteringId !== undefined && data.model !== undefined) {
        tasks.push(this.meterOutput(open.meteringId, image2Charges(open.model ?? data.model)))
      }
      if (!isOpenSlot(open)) return
      const taskId = open.taskId
      if (taskId === undefined) {
        slots[position] = Object.freeze({ ...open, status: 'failed', error: '服务中断，接单结果未知，请核查原任务，勿重复提交',
          errorSource: 'local', errorCode: 'submission-outcome-unknown' })
        return
      }
      const selection = open.model ?? data.model
      const model = open.model === undefined ? data.snapshot.model : resolveImage2Model(open.model).model
      tasks.push((async () => {
        const meteringId = open.meteringId ?? `image2:${jobId}:slot:${String(open.index)}`
        const pending = Object.freeze({ ...open, meteringId })
        slots[position] = pending
        progress()
        const resumed = await this.ctx.imageGeneration.resume(
          { taskId, model }, { signal, keepCollectingAccepted: true },
        ).result
        const settled = resumedSlotOf(pending, resumed)
        if (settled.status === 'succeeded' && selection !== undefined) await this.meterOutput(meteringId, image2Charges(selection))
        slots[position] = settled
        progress()
      })())
    })
    references?.forEach((open, position) => {
      if (open.status === 'succeeded' && open.meteringId !== undefined) {
        tasks.push(this.meterOutput(open.meteringId, referenceModelCharges(open.model)))
      }
      if (open.status !== 'generating') return
      const taskId = open.taskId
      if (taskId === undefined) {
        references[position] = Object.freeze({ ...open, status: 'failed', error: '服务中断，接单结果未知，请核查原任务，勿重复提交',
          errorSource: 'local', errorCode: 'submission-outcome-unknown' })
        return
      }
      tasks.push((async () => {
        const meteringId = open.meteringId ?? `image2:${jobId}:reference:${open.model}`
        references[position] = Object.freeze({ ...open, meteringId })
        progress()
        const resumed = await this.ctx.imageGeneration.resume(
          { taskId, model: open.model }, { signal, keepCollectingAccepted: true },
        ).result
        const settled = Object.freeze({ ...referenceResultOf(open.model, resumed), meteringId })
        if (settled.status === 'succeeded') await this.meterOutput(meteringId, referenceModelCharges(open.model))
        references[position] = settled
        progress()
      })())
    })
    // Owning the job id keeps a second recovery or a `cancel` from treating it
    // as abandoned while its tasks are still being collected.
    this.liveJobs.set(jobId, { cancel: () => {} })
    try {
      progress()
      const results = await Promise.allSettled(tasks)
      if (signal.aborted) throw signal.reason
      const failure = results.find(result => result.status === 'rejected')
      if (failure !== undefined) throw failure.reason
      const terminal = checkpoint()
      // A job started before rows opened with their job has no row; writing
      // one now would have to invent its references, so it stays row-less.
      const table = this.requireTable()
      const row = table.get(jobId)
      if (row !== undefined) {
        await table.put(jobId, Object.freeze({ ...row, snapshot: terminal, needsSessionSync: true as const }))
      }
      session.append('image2/job-end', payload(terminal))
      if (row !== undefined) {
        await this.ackStoredSession(jobId, session)
        await this.clearJobFailure(session, jobId, terminal)
      }
    } finally {
      this.liveJobs.delete(jobId)
    }
  }

  /** Admit uploads and pass through already-admitted attachment references. */
  private async admitImages(
    images: readonly Image2GenerateImage[] | undefined,
    slotMasterCount?: Image2VariantCount,
  ): Promise<readonly ImageAttachmentRef[]> {
    if (images === undefined || images.length === 0) {
      if (slotMasterCount !== undefined) {
        throw /* plain-error: requireTemplateOrder throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: slotMasterCount ${String(slotMasterCount)} needs at least that many images, got 0`)
      }
      return EMPTY_REFS
    }
    const max = slotMasterCount === undefined
      ? MAX_REFERENCE_IMAGES
      : slotMasterCount + (MAX_REFERENCE_IMAGES - 1)
    if (images.length > max) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: at most ${String(max)} reference images, got ${String(images.length)}`)
    }
    if (slotMasterCount !== undefined && images.length < slotMasterCount) {
      throw /* plain-error: titleSessionIfUntitled throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: slotMasterCount ${String(slotMasterCount)} needs at least that many images, got ${String(images.length)}`)
    }
    const refs: ImageAttachmentRef[] = []
    const uploads: EncodedImageAttachment[] = []
    const uploadAt: number[] = []
    for (const [index, image] of images.entries()) {
      if (isAttachmentRef(image)) refs[index] = image
      else {
        uploadAt.push(index)
        uploads.push(image)
      }
    }
    if (uploads.length > 0) {
      const admitted = await admitEncodedImages(this.ctx.attachments, uploads)
      uploadAt.forEach((slot, order) => {
        const ref = admitted[order]
        if (ref !== undefined) refs[slot] = ref
      })
    }
    return Object.freeze(refs)
  }

  private sessionNotFound(sessionId: Image2GenerateRequest['sessionId']): Image2Rejected<Image2SessionNotFound> {
    return rejected({ code: 'session-not-found', sessionId })
  }

  /**
   * Serialize the mutations addressed at one durable record, so two writes to
   * one job or template never interleave.
   * @param key - the record's own id, job or template.
   * @param operation - the mutation to run once the previous one settled.
   * @returns the operation's own result.
   */
  private enqueue<T>(key: string, operation: () => Promise<T>): Promise<T> {
    if (!this.mutationAdmissionOpen) {
      return Promise.reject(/* plain-error: module constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('image2: service is disposing'))
    }
    const previous = this.operationTails.get(key) ?? Promise.resolve()
    const result = previous.then(operation)
    const tail = result.then(() => undefined, () => undefined)
    this.operationTails.set(key, tail)
    return result.finally(() => {
      if (this.operationTails.get(key) === tail) this.operationTails.delete(key)
    })
  }

  private requireTable(): KvTable<Image2JobId, Image2HistoryItem> {
    if (this.table === undefined) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: durable domain is not initialized')
    }
    return this.table
  }

  private requireTemplates(): KvTable<Image2SavedTemplateId, Image2SavedTemplate> {
    if (this.templates === undefined) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: durable domain is not initialized')
    }
    return this.templates
  }

  private requireTemplateOrder(): DomainGlobal<Image2TemplateOrder> {
    if (this.templateOrder === undefined) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: durable domain is not initialized')
    }
    return this.templateOrder
  }

  /**
   * Give a still-untitled Image2 session a stable date-based title on its first
   * job start, so a standalone gen-image conversation shows `生成图片-MMDD`
   * instead of falling back to the workspace directory name. Existing titles
   * (a prompt-derived fallback or an explicit user rename) are left alone, and
   * repeat generations never overwrite the first date.
   */
  private async sessionHasTitle(session: Session): Promise<boolean> {
    const events = await session.readEvents()
    return events.some(event => event.type === 'session/title')
  }

  private async titleSessionIfUntitled(session: Session, prefix = IMAGE2_TITLE_PREFIX): Promise<void> {
    if (await this.sessionHasTitle(session)) return
    this.appendSessionTitle(session, prefix)
  }

  private appendSessionTitle(session: Session, prefix: string): void {
    session.append('session/title', {
      title: `${prefix}${monthDay(Date.now())}`,
      messageSeqs: [],
      // A message-less title is only valid as a user rename; the date name is
      // fixed on purpose, so it also pins against automatic regeneration.
      source: { kind: 'user' },
    })
  }
}

export default Image2ModeService
