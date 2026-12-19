/**
 * Durable storage-domain declarations for workspace-level Image2 history and
 * for the inspiration templates a reader saved.
 * @module @deepseek-ai/dsh-image2-mode/src/spec
 */

import { z } from 'zod'
import type { AttachmentId, ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  Image2AspectRatio, Image2HdSize, Image2HistoryItem, Image2InspirationUse, Image2JobId, Image2JobSlot,
  Image2JobSnapshot, Image2ModelChoice, Image2ModelSelection, Image2ReferenceModelChoice,
  Image2ReferenceModelResult, Image2SavedTemplate,
  Image2SavedTemplateId, Image2SlotCount, Image2TemplateOrder, Image2VariantCount,
} from './types.ts'
import {
  IMAGE2_HD_SIZES, IMAGE2_MODEL_CAPABILITIES, IMAGE2_MODEL_CHOICES,
  IMAGE2_REFERENCE_MODEL_CHOICES, IMAGE2_TEMPLATE_TITLE_MAX,
} from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

const imageMediaTypeSchema = z.union([
  z.literal('image/png'),
  z.literal('image/jpeg'),
  z.literal('image/webp'),
  z.literal('image/gif'),
]) satisfies z.ZodType<ImageMediaType>

/** Zod schema for one persisted image attachment reference, validated then projected as an `ImageAttachmentRef`. */
export const imageRefSchema = z.object({
  attachmentId: z.string().min(1).transform(value => value as AttachmentId),
  mediaType: imageMediaTypeSchema,
  bytes: nonNegativeSafeInteger,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  name: z.string().min(1).optional(),
}) as z.ZodType<ImageAttachmentRef>

/**
 * The optional axes every arm carries: `background` and the vendor `effort`
 * tier, validated by value only (support is model-dependent and provisional).
 */
const modelAxes = {
  background: z.literal('transparent').optional(),
  effort: z.union([
    z.literal('auto'), z.literal('low'), z.literal('medium'),
    z.literal('high'), z.literal('xhigh'), z.literal('max'),
  ]).optional(),
}

function modelSelectionArm(model: Image2ModelChoice): z.ZodType[] {
  const capability = IMAGE2_MODEL_CAPABILITIES[model]
  const arms: z.ZodType[] = []
  if (capability.supportsStandard || model === 'nano-banana-2.1') {
    arms.push(z.object({ model: z.literal(model), quality: z.literal('standard'), ...modelAxes }))
  }
  const sizes: readonly Image2HdSize[] = model === 'nano-banana-3' ? ['1K', ...capability.hdSizes] : capability.hdSizes
  for (const size of sizes) {
    arms.push(z.object({ model: z.literal(model), quality: z.literal('hd'), size: z.literal(size), ...modelAxes }))
  }
  return arms
}

/**
 * The model+quality routes any one history row — or, via `slotSchema`, any one
 * slot's model override — may hold.
 */
const modelSelectionSchema = z.union(
  IMAGE2_MODEL_CHOICES.flatMap(modelSelectionArm),
) as z.ZodType<Image2ModelSelection>

/** Image and failure fields one generated result carries, for job slots and reference models alike. */
const resultFields = {
  image: imageRefSchema.optional(),
  error: z.string().optional(),
  errorSource: z.union([z.literal('vendor'), z.literal('local'), z.literal('quota')]).optional(),
  errorDetail: z.string().optional(),
  errorCode: z.enum(['submission-outcome-unknown', 'task-checkpoint-failed', 'vendor-rejected',
    'vendor-task-failed', 'vendor-task-violation', 'query-auth-failed', 'deadline-exceeded', 'persistence-failed']).optional(),
  meteringId: z.string().min(1).optional(),
  meteringRequired: z.boolean().optional(),
  taskId: z.string().optional(),
}

const slotSchema = z.object({
  index: z.number().int().nonnegative(),
  status: z.union([
    z.literal('generating'),
    z.literal('retrying'),
    z.literal('succeeded'),
    z.literal('failed'),
  ]),
  attempt: z.number().int().nonnegative(),
  ...resultFields,
  // Present only for a slot produced by a retry that overrode the job's own
  // model (a downgrade retry); absent slots used the job's model.
  model: modelSelectionSchema.optional(),
}) as z.ZodType<Image2JobSlot>

/** One accepted HD output size, from the HD sizes Image2 exposes. */
const hdSizeSchema = z.union(IMAGE2_HD_SIZES.map(size => z.literal(size))) satisfies z.ZodType<Image2HdSize>

/** Hidden comparison models never enter the main Image2 model-selection schema. */
const referenceModelSchema = z.union(
  IMAGE2_REFERENCE_MODEL_CHOICES.map(model => z.literal(model)),
) satisfies z.ZodType<Image2ReferenceModelChoice>

const referenceModelResultSchema = z.object({
  model: referenceModelSchema,
  status: z.union([z.literal('generating'), z.literal('succeeded'), z.literal('failed')]),
  ...resultFields,
}) as z.ZodType<Image2ReferenceModelResult>

const snapshotSchema = z.object({
  slots: z.array(slotSchema),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  stopped: z.boolean(),
  model: z.string().min(1),
  imageSize: hdSizeSchema.optional(),
  referenceModels: z.array(referenceModelResultSchema).optional(),
}) as z.ZodType<Image2JobSnapshot>

const aspectRatioSchema = z.union([
  z.literal('1:1'),
  z.literal('3:4'),
  z.literal('9:16'),
  z.literal('4:3'),
  z.literal('16:9'),
]) satisfies z.ZodType<Image2AspectRatio>

const variantsSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(4),
  z.literal(6),
  z.literal(8),
]) satisfies z.ZodType<Image2VariantCount>

const slotCountSchema = z.union([
  variantsSchema,
  z.literal(3),
  z.literal(5),
  z.literal(7),
]) satisfies z.ZodType<Image2SlotCount>

/** Runtime schema for the inspiration template a generate carried. */
export const image2InspirationUseSchema = z.object({
  id: z.string().min(1).max(200),
  origin: z.union([z.literal('builtin'), z.literal('saved')]),
  name: z.string().max(200).optional(),
}).strict() as z.ZodType<Image2InspirationUse>

/**
 * Read an inspiration template off a generate request.
 * @param value - the wire field. Callers pass a value that is present.
 * @returns the validated template identity.
 */
export function parseImage2InspirationUse(value: Image2InspirationUse): Image2InspirationUse {
  const parsed = image2InspirationUseSchema.safeParse(value)
  if (!parsed.success) throw /* plain-error: parseImage2InspirationUse throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: inspiration template is invalid')
  return Object.freeze({
    id: parsed.data.id,
    origin: parsed.data.origin,
    ...parsed.data.name === undefined || parsed.data.name === '' ? {} : { name: parsed.data.name },
  })
}

/** Runtime schema for one workspace history row. */
export const image2HistoryItemSchema = z.object({
  jobId: z.uuid().transform(value => value as Image2JobId),
  createdAt: nonNegativeSafeInteger,
  sessionId: z.string().min(1).transform(value => value as SessionId),
  needsSessionSync: z.literal(true).optional(),
  meteringRequired: z.boolean().optional(),
  prompt: z.string().min(1).max(8000),
  generationPrompt: z.string().min(1).max(8000),
  model: modelSelectionSchema,
  aspectRatio: aspectRatioSchema,
  variants: slotCountSchema,
  includeReferenceModels: z.boolean().optional(),
  referenceModels: z.array(z.enum(IMAGE2_REFERENCE_MODEL_CHOICES)).optional(),
  snapshot: snapshotSchema,
  references: z.array(imageRefSchema),
  slotMasterCount: variantsSchema.optional(),
  inspiration: image2InspirationUseSchema.optional(),
  eachImage: z.literal(true).optional(),
  favorite: z.boolean(),
}) as z.ZodType<Image2HistoryItem>

/** Workspace-level history keyed by job id. */
export const image2HistoryDomainSpec = defineDomain({
  name: 'image2_history',
  // v1 adds sessionId, the compiled generation prompt, and the model
  // selection. v2 drops Nano Banana Pro and the 1K/2K HD sizes, so a v1 row
  // that used either no longer satisfies the model or size schemas.
  // v2 then widened in place (optional `background` / `effort`, per-slot
  // `errorSource` / `errorDetail` / `model` override) while keeping version 2:
  // every prior v2 row stayed legal and merely lacked the new optional fields.
  // v3 drops flare, nano-banana-2, the reverted Seedream models, and `3K`, so a
  // v2 row that names one of those retired selections fails the schema. v3 then
  // widened in place (optional `slotMasterCount` for per-slot
  // masters, and optional reference-model settings/results) while keeping
  // version 3: every prior v3 row stayed legal and merely lacked the new
  // optional fields. A later in-place widening added the optional per-slot
  // and per-reference-model vendor `taskId`. A later in-place widening
  // accepts `nano-banana-2.1` on the model and reference-model unions; older
  // rows stay legal. A later in-place widening accepts `gpt-image-2.6` at HD
  // 1K, on the reference-model union, and as `1K` on snapshot `imageSize`.
  // Other models' stored
  // quality arms stay on their own capability lists, so a 1K size on those
  // models still fails the row schema. A later in-place widening accepts optional
  // `inspiration` (template id, origin, and display name). Older rows stay legal.
  // A later in-place widening accepts `errorSource: 'quota'` on a slot or
  // reference result. Older rows stay legal. The value marks a daily-quota
  // refusal and carries no limit or balance.
  // A later in-place widening accepts optional `eachImage` and a `variants`
  // of 3, 5, or 7 on that row. Older rows stay legal and are shared-reference jobs.
  // Optional task outcomes, metering identities and recovery flags leave prior v3 rows readable.
  // Nano Banana 3 is an additional model selection at 1K, 2K, and 4K.
  // Accept v2 containers so valid records remain readable. Retired selections
  // that no longer satisfy the current row schema are backed up and skipped.
  version: 3,
  compatibleVersions: [2],
  // Retired selections from a local Seedream trial (or any other dropped UI
  // model) are disposable history: move them aside and open the rest.
  invalidRecords: 'backup-and-skip',
  tables: {
    jobs: domainTable<Image2JobId, Image2HistoryItem>(image2HistoryItemSchema),
  },
})

/** Runtime schema for one saved inspiration template. */
export const image2SavedTemplateSchema = z.object({
  id: z.uuid().transform(value => value as Image2SavedTemplateId),
  createdAt: nonNegativeSafeInteger,
  title: z.string().min(1).max(IMAGE2_TEMPLATE_TITLE_MAX),
  prompt: z.string().min(1).max(8000),
  model: modelSelectionSchema.optional(),
  aspectRatio: aspectRatioSchema.optional(),
  thumbnail: imageRefSchema.optional(),
}) as z.ZodType<Image2SavedTemplate>

/**
 * Runtime schema for the reader's card arrangement. The ids are opaque here:
 * built-in template ids belong to the Web client, so this domain stores what
 * the reader dragged without being able to tell a retired built-in from a
 * saved template.
 */
const image2TemplateOrderSchema = z.object({
  ids: z.array(z.string().min(1).max(200)).max(500),
}) as z.ZodType<Image2TemplateOrder>

/**
 * Workspace-level saved templates keyed by template id, with the reader's card
 * arrangement in the global slot. Separate from `image2_history`: a template
 * outlives the run it was saved from, and deleting that run's history row must
 * not take the template with it.
 */
export const image2TemplatesDomainSpec = defineDomain({
  name: 'image2_templates',
  version: 1,
  global: {
    schema: image2TemplateOrderSchema,
    initial: Object.freeze({ ids: Object.freeze([]) }),
  },
  tables: {
    templates: domainTable<Image2SavedTemplateId, Image2SavedTemplate>(image2SavedTemplateSchema),
  },
})
