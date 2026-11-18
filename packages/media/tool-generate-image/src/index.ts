/**
 * Model-facing `generate_image` tool: generates images through the shared
 * `ctx.imageGeneration` kernel over the MONO_IMAGE vendor. The tool resolves
 * model arguments plus recent session attachments into one kernel request,
 * waits in the foreground until every variant slot ends (the model needs the
 * outcome to narrate it), and returns a compact canonical value — image
 * attachments by reference, never image content. Vendor endpoint
 * configuration lives on the `image-generation` service, not here.
 * @module @deepseek-ai/dsh-tool-generate-image
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { latestUserImageRefs } from '@deepseek-ai/dsh-llm/content'
import { ASPECT_RATIOS, IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE, VARIANT_COUNTS, resolveImageReferenceDispatch } from '@deepseek-ai/dsh-image-generation'
import type { AspectRatio, VariantCount } from '@deepseek-ai/dsh-image-generation'
import { imageGenerationSlotFailure } from '@deepseek-ai/dsh-image-generation/slot-result'
import type { ImageGenerationSlotFailure } from '@deepseek-ai/dsh-image-generation/slot-result'
import type { EntitlementCharge, EntitlementDenial } from '@deepseek-ai/dsh-entitlement-policy'

declare module '@deepseek-ai/dsh-entitlement-policy/types' {
  interface EntitlementMap {
    /**
     * Images this tool produces across its selectable models and resolutions.
     * Only committed images spend this shared quota.
     */
    'generateImage.images': 'default'
  }
}

/**
 * The single metered route this tool offers. Exported so
 * `scripts/gen-entitlement-catalog.ts` publishes the same vocabulary this
 * plugin declares, instead of restating it where the two could drift apart.
 */
export const GENERATE_IMAGE_ROUTE = ['default'] as const

/** The charge every run of this tool spends against. */
const GENERATE_IMAGE_CHARGES: readonly EntitlementCharge[] = Object.freeze([
  { key: 'generateImage.images' as const, value: 'default' },
])

/** Model-facing sentence for a daily-quota refusal. It names no limit and no balance. */
const GENERATE_IMAGE_QUOTA_DENIAL_TEXT = 'Generation failed: the provider returned an error. Please try again later.'

/**
 * Text the model reads when entitlement admission refuses the call.
 * A quota refusal uses one sentence for both a zero balance and a shortfall.
 * @param denial - the policy refusal.
 * @returns the tool error sentence.
 */
function generateImageDenialText(denial: EntitlementDenial): string {
  if (denial.reason === 'quota-exhausted') return GENERATE_IMAGE_QUOTA_DENIAL_TEXT
  return denial.message
}

/** Cordis plugin name. */
export const name = 'tool-generate-image'
/** Services this plugin requires before it can register the tool. */
export const inject = ['tools', 'imageGeneration']

/** Aspect ratio used when the model omits `aspectRatio` (Workbench tool contract). */
export const TOOL_DEFAULT_ASPECT_RATIO: AspectRatio = '1:1'
/** Variant count used when the model omits `variants`. */
export const TOOL_DEFAULT_VARIANTS: VariantCount = 1

/** Plugin config for the `generate_image` tool. */
export interface Config {
  /** Prompt feature that exposes this tool only to its requesting Agent turn. Omission registers normally. */
  toolFeature?: string
  /**
   * Tool-call budget in milliseconds; also the tool's cooperative timeout.
   * Sized for parallel slots plus per-slot retries. Defaults to 180000.
   */
  timeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  toolFeature: z.string().min(1).description('Prompt feature required to expose this tool; omission registers normally.'),
  timeoutMs: z.number().default(180_000).description('Tool-call budget in milliseconds, sized for parallel slots plus per-slot retries.'),
})

/** Config after schemastery applies the field default. */
type ResolvedConfig = {
  toolFeature?: string
  timeoutMs: number
}

/** `generate_image` tool arguments. */
export interface GenerateImageArgs {
  /** Generation prompt. */
  prompt: string
  /** Optional vendor model; omission uses the kernel's configured default. */
  model?: 'nano-banana-2.1'
  /** Optional HD resolution; Nano Banana 2.1 defaults to 2K, other models to the vendor default. */
  imageSize?: '2K' | '4K'
  /** Target aspect ratio; defaults to `1:1`. */
  aspectRatio?: AspectRatio
  /** Parallel result count; defaults to 1. */
  variants?: VariantCount
  /** Optional reference image URLs (http(s) or data). Omit to reuse recent user-attached session images (at most 6). */
  referenceImageUrls?: string[]
}

/** One committed image on the canonical value. */
export interface GeneratedImageRef {
  /** Opaque attachment identifier for UI lookup. */
  attachmentId: string
  /** Verified media type of the stored image. */
  mediaType: string
  /** Intrinsic width in pixels. */
  width: number
  /** Intrinsic height in pixels. */
  height: number
  /** Exact encoded byte length; completes the durable display reference the UI resolves. */
  bytes: number
}

/** One failed slot on the canonical value. */
export type FailedSlot = ImageGenerationSlotFailure

/** Canonical `generate_image` output. */
export interface GenerateImageValue {
  /** Echoed generation prompt. */
  prompt: string
  /** Aspect ratio actually used. */
  aspectRatio: AspectRatio
  /**
   * For a joint reference, the output variant count. For an each-image edit,
   * the source-image count: successes in `images` stay in source order with
   * failures removed, and `failedSlots[].index` is that source position.
   */
  variants: number
  /** Committed images in slot order; absent slots are in `failedSlots`. */
  images: GeneratedImageRef[]
  /** Slots that ended without an image, with their last failure reason. */
  failedSlots: FailedSlot[]
  /**
   * Set when each source image was edited on its own. The summary then names
   * every source position. Omitted for a joint reference.
   */
  perImage?: true
}

/**
 * Narrow one validated `aspectRatio` argument to its union member. The
 * registry already enforces the parameter enum; the switch also guards direct
 * programmatic callers that bypass schema validation.
 * @param value - raw argument value; `undefined` takes the tool default.
 * @returns the narrowed aspect ratio.
 */
function resolveAspectRatio(value: string | undefined): AspectRatio {
  switch (value) {
    case undefined:
    case '1:1':
      return '1:1'
    case '3:4':
    case '9:16':
    case '4:3':
    case '16:9':
      return value
    default:
      throw new Error(`generate_image: aspectRatio must be one of ${ASPECT_RATIOS.join(' / ')}, got ${value}`)
  }
}

/**
 * Narrow one validated `variants` argument to its union member.
 * @param value - raw argument value; `undefined` takes the tool default.
 * @returns the narrowed variant count.
 */
function resolveVariants(value: number | undefined): VariantCount {
  switch (value) {
    case undefined:
      return TOOL_DEFAULT_VARIANTS
    case 1:
    case 2:
    case 4:
    case 6:
    case 8:
      return value
    default:
      throw new Error(`generate_image: variants must be one of ${VARIANT_COUNTS.join(' / ')}, got ${String(value)}`)
  }
}

/**
 * Compact one-line label of a committed image for summary text.
 * @param image - committed image reference.
 * @returns `WIDTHxHEIGHT MEDIATYPE` with the `image/` prefix stripped.
 */
function imageSizeLabel(image: GeneratedImageRef): string {
  return `${String(image.width)}x${String(image.height)} ${image.mediaType.replace(/^image\//, '')}`
}

/** Copy the durable fields of one committed image onto the tool value. */
function imageRefOf(image: GeneratedImageRef): GeneratedImageRef {
  return {
    attachmentId: image.attachmentId,
    mediaType: image.mediaType,
    width: image.width,
    height: image.height,
    bytes: image.bytes,
  }
}

/** Inputs of {@link summaryText}: counts and slot outcomes only. */
interface SummaryInput {
  /** Variant count the run used, or the source-image count when `perImage` is set. */
  variants: number
  /** Committed images. */
  images: readonly GeneratedImageRef[]
  /** Slots that ended without an image. */
  failedSlots: readonly FailedSlot[]
  /** Name every source position. Successes in `images` are in source order. */
  perImage?: true
}

/**
 * Human/model-readable summary of one run: counts, sizes, and failure reasons.
 * @param value - canonical tool value, or the meta projection of one.
 * @returns the summary text.
 */
export function summaryText(value: SummaryInput): string {
  if (value.perImage === true) return perImageSummary(value)
  const lines: string[] = []
  lines.push(`已生成 ${String(value.images.length)}/${String(value.variants)} 张图片`)
  if (value.images.length > 0) {
    lines.push(value.images.map(imageSizeLabel).join('、'))
  }
  if (value.failedSlots.length > 0) {
    lines.push('失败：')
    for (const slot of value.failedSlots) {
      lines.push(`第 ${String(slot.index + 1)} 张：${slot.error}`)
    }
  }
  return lines.join('\n')
}

/**
 * One line per source image, in order. A missing success does not take a
 * later image's number.
 * @param value - each-image outcome. `variants` is the source count.
 * @returns the summary text.
 */
function perImageSummary(value: SummaryInput): string {
  const failed = new Map(value.failedSlots.map(slot => [slot.index, slot]))
  const lines = [`已生成 ${String(value.images.length)}/${String(value.variants)} 张图片`]
  let imageAt = 0
  for (let index = 0; index < value.variants; index += 1) {
    const failure = failed.get(index)
    if (failure !== undefined) {
      lines.push(`第 ${String(index + 1)} 张：${failure.error}`)
      continue
    }
    const image = value.images[imageAt]
    imageAt += 1
    if (image !== undefined) lines.push(`第 ${String(index + 1)} 张：${imageSizeLabel(image)}`)
  }
  return lines.join('\n')
}

/**
 * Register `generate_image` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry and the image-generation kernel.
 * @param config - plugin configuration; schemastery has already applied every default.
 */
export function apply(ctx: Context, config: Config): void {
  // Optional, like every other entitlement consumer: a composition without the
  // policy meters nothing and runs exactly as before.
  ctx.inject(['entitlementPolicy'], (scope: Context) => {
    scope.effect(() => scope.entitlementPolicy.declare('generateImage.images', GENERATE_IMAGE_ROUTE), 'generate_image: usage entitlement')
  })

  const resolved = config as ResolvedConfig
  ctx.tools.register(defineTool({
    name: 'generate_image',
    description: '调用生图服务生成图片。prompt 必填；aspectRatio 可选（1:1/3:4/9:16/4:3/16:9，默认 1:1）；'
      + 'model 可选（nano-banana-2.1，省略使用配置的默认模型）；imageSize 可选（2K/4K 高清，选 nano-banana-2.1 时默认 2K）；'
      + 'variants 可选（1/2/4/6/8，默认 1，同一次联合参考的输出张数，不是按原图拆开）；referenceImageUrls 可选（最多 6 张 http(s) 图片链接，'
      + '用户消息已附带图片时可省略，自动复用最近的用户附图）。多张参考图默认一次联合参考。'
      + '提示词明确要求每张原图做同一处编辑（例如「每张图分别改成白底，保留商品」）时，每张原图单独生成，顺序与原图一致，单张失败记在对应序号。'
      + '「合成」「参考多图做一张」「分别出两版」仍是联合参考。提示词同时要求逐张编辑和合成、分角色或额外版本，或给不同原图分配不同分工时，本工具直接失败且不调用生图；'
      + '此时调用 ask_user_question，不要猜测。返回每张图的尺寸与失败原因，如实转述，不要编造图片内容。',
    parameters: {
      prompt: { type: 'string', required: true, description: 'Generation prompt; Chinese or English.' },
      model: { type: 'string', enum: ['nano-banana-2.1'], description: 'Optional image model. Omit to use the configured default model.' },
      imageSize: { type: 'string', enum: ['2K', '4K'], description: 'Optional HD resolution. Nano Banana 2.1 defaults to 2K.' },
      aspectRatio: { type: 'string', enum: ['1:1', '3:4', '9:16', '4:3', '16:9'], description: 'Target aspect ratio. Defaults to 1:1.' },
      variants: { type: 'number', enum: [1, 2, 4, 6, 8], description: 'Parallel images to generate. Defaults to 1.' },
      referenceImageUrls: { type: 'array', items: { type: 'string' }, description: 'Optional reference image http(s) URLs, at most 6. Omit to reuse the latest user-attached session images.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          prompt: { type: 'string', required: true },
          aspectRatio: { type: 'string', required: true },
          variants: { type: 'number', required: true },
          images: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                attachmentId: { type: 'string', required: true },
                mediaType: { type: 'string', required: true },
                width: { type: 'number', required: true },
                height: { type: 'number', required: true },
                bytes: { type: 'number', required: true },
              },
            },
          },
          perImage: { type: 'boolean', description: 'True when each source image was edited on its own.' },
          failedSlots: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                index: { type: 'number', required: true },
                error: { type: 'string', required: true },
                errorSource: { type: 'string', enum: ['vendor', 'local'] },
                errorDetail: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: summaryText(value) }],
      presentationMeta: (_args, value) => ({
        aspectRatio: value.aspectRatio,
        variants: value.variants,
        images: value.images,
        failedSlots: value.failedSlots,
        ...value.perImage === true ? { perImage: true } : {},
      }),
    },
    timeoutMs: resolved.timeoutMs,
    isConcurrencySafe: () => true,
    presentCall: args => ({
      card: 'generic',
      title: '生成图片',
      kind: 'other',
      rawInput: args.prompt.length > 80 ? `${args.prompt.slice(0, 80)}…` : args.prompt,
    }),
    presentResult: (_args, result) => {
      const meta = result.meta as { images?: GeneratedImageRef[]; failedSlots?: FailedSlot[]; perImage?: boolean } | undefined
      const images = meta?.images ?? []
      const failedSlots = meta?.failedSlots ?? []
      return {
        card: 'generic',
        title: '生成图片结果',
        content: [{ type: 'text' as const, text: summaryText({
          variants: images.length + failedSlots.length,
          images,
          failedSlots,
          ...meta?.perImage === true ? { perImage: true as const } : {},
        }) }],
      }
    },
    async execute(args: GenerateImageArgs, exec: ToolRunContext) {
      const aspectRatio = resolveAspectRatio(args.aspectRatio)
      const variants = resolveVariants(args.variants)
      const referenceImages = args.referenceImageUrls ?? latestUserImageRefs(exec.agent?.session.deriveMessages() ?? [], 6)
      const decision = resolveImageReferenceDispatch({
        prompt: args.prompt,
        imageCount: referenceImages.length,
        variants,
      })
      if (decision.kind === 'clarify') throw new Error(IMAGE_REFERENCE_CLARIFY_MODEL_MESSAGE)
      const policy = ctx.get('entitlementPolicy')
      const billedCount = decision.kind === 'each' ? referenceImages.length : variants
      const denial = policy?.check(GENERATE_IMAGE_CHARGES, billedCount)
      if (denial !== undefined) {
        // Refused before the vendor is called. The throw becomes this call's
        // isError result, so the model reads the failure as the tool's outcome
        // and can say so instead of silently retrying. A quota refusal uses a
        // fixed sentence with no limit and no balance; other refusals keep
        // the policy sentence.
        throw new Error(`generate_image: ${generateImageDenialText(denial)}`)
      }
      const images: GeneratedImageRef[] = []
      const failedSlots: FailedSlot[] = []
      const runs = decision.kind === 'each'
        ? referenceImages.map(reference => ({ references: [reference] as const, variants: 1 as const }))
        : [{ references: referenceImages, variants }]
      for (let index = 0; index < runs.length; index += 1) {
        const item = runs[index]
        if (item === undefined) continue
        if (exec.signal.aborted) throw exec.signal.reason
        try {
          const run = ctx.imageGeneration.generate({
            prompt: args.prompt,
            aspectRatio,
            variants: item.variants,
            referenceImages: item.references,
            ...(args.model === undefined ? {} : { model: args.model }),
            ...(args.imageSize === undefined && args.model !== 'nano-banana-2.1' ? {} : { imageSize: args.imageSize ?? '2K' }),
          }, { signal: exec.signal })
          const snapshot = await run.result
          if (decision.kind === 'each') {
            const slot = snapshot.slots[0]
            if (slot?.status === 'succeeded' && slot.image !== undefined) {
              images.push(imageRefOf(slot.image))
            } else {
              failedSlots.push(imageGenerationSlotFailure(
                index,
                slot?.error ?? '图片生成失败',
                slot?.errorSource,
                slot?.errorDetail,
              ))
            }
          } else {
            for (const slot of snapshot.slots) {
              if (slot.status === 'succeeded' && slot.image !== undefined) images.push(imageRefOf(slot.image))
              else if (slot.error !== undefined) {
                failedSlots.push(imageGenerationSlotFailure(slot.index, slot.error, slot.errorSource, slot.errorDetail))
              }
            }
          }
        } catch (error: unknown) {
          if (exec.signal.aborted) throw error
          if (decision.kind !== 'each') throw error
          failedSlots.push(imageGenerationSlotFailure(
            index,
            error instanceof Error ? error.message : String(error),
            'local',
          ))
        }
      }
      // Metered on committed images only, matching Image2: a failed slot
      // produced nothing and must not spend the day's budget.
      await policy?.consume(GENERATE_IMAGE_CHARGES, images.length)
      return {
        prompt: args.prompt,
        aspectRatio,
        variants: decision.kind === 'each' ? referenceImages.length : variants,
        images,
        failedSlots,
        ...decision.kind === 'each' ? { perImage: true as const } : {},
      }
    },
  }), resolved.toolFeature === undefined ? undefined : { feature: resolved.toolFeature })
}
