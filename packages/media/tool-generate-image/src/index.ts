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
import { ASPECT_RATIOS, VARIANT_COUNTS, imageReferenceClarifyText, resolveImageReferenceDispatch } from '@deepseek-ai/dsh-image-generation'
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
  /**
   * Source-image position when `perImage` is set. Absent on a joint reference.
   * Do not infer it from this array's own index: failures are not stored here.
   */
  sourceIndex?: number
}

/** One failed slot on the canonical value. */
export type FailedSlot = ImageGenerationSlotFailure

/**
 * One source image of an each-image edit, in source order.
 * `images` omits failures, so this list is the map those callers use.
 */
export interface GenerateImageSource {
  /** Zero-based source-image position. */
  sourceIndex: number
  /** `not-run` was not called, because an earlier image did not return a snapshot. */
  state: 'succeeded' | 'failed' | 'not-run'
  /** Present when `state` is `succeeded`. */
  attachmentId?: string
  /** Present when `state` is `succeeded`. */
  mediaType?: string
  /** Present when `state` is `succeeded`. */
  width?: number
  /** Present when `state` is `succeeded`. */
  height?: number
  /** Present when `state` is `succeeded`. */
  bytes?: number
  /** Present when `state` is `failed`. */
  error?: string
  /** Present when `state` is `failed` and the source is known. */
  errorSource?: 'vendor' | 'local'
  /** Present when the vendor returned a raw rejection. */
  errorDetail?: string
}

/** Canonical `generate_image` output. */
export interface GenerateImageValue {
  /** Echoed generation prompt. */
  prompt: string
  /** Aspect ratio actually used. */
  aspectRatio: AspectRatio
  /**
   * For a joint reference, the output variant count. For an each-image edit,
   * the source-image count. Successes in `images` stay in source order with
   * failures removed; each success carries `sourceIndex`. `failedSlots[].index`
   * is that same source position.
   */
  variants: number
  /** Committed images in source order, with failures removed. */
  images: GeneratedImageRef[]
  /** Slots that ended without an image, with their last failure reason. */
  failedSlots: FailedSlot[]
  /**
   * Set when each source image was edited on its own. Omitted for a joint reference.
   */
  perImage?: true
  /**
   * One entry per source image, including failures and images that were not called.
   * Present only when `perImage` is set. This is the stable map; `images` is not.
   */
  sources?: GenerateImageSource[]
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
function imageRefOf(image: GeneratedImageRef, sourceIndex?: number): GeneratedImageRef {
  return {
    attachmentId: image.attachmentId,
    mediaType: image.mediaType,
    width: image.width,
    height: image.height,
    bytes: image.bytes,
    ...sourceIndex === undefined ? {} : { sourceIndex },
  }
}

/** One succeeded source entry. The image fields sit beside `state` so the tool schema stays one object. */
function succeededSource(sourceIndex: number, image: GeneratedImageRef): GenerateImageSource {
  return {
    sourceIndex,
    state: 'succeeded',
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
  perImage?: boolean
  /** Full source map when present. */
  sources?: readonly GenerateImageSource[]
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
  const lines = [`已生成 ${String(value.images.length)}/${String(value.variants)} 张图片`]
  if (value.sources !== undefined) {
    for (const source of value.sources) {
      const label = `第 ${String(source.sourceIndex + 1)} 张：`
      if (source.state === 'succeeded' && source.width !== undefined && source.height !== undefined && source.mediaType !== undefined) {
        lines.push(`${label}${String(source.width)}x${String(source.height)} ${source.mediaType.replace(/^image\//, '')}`)
      } else if (source.state === 'failed') lines.push(`${label}${source.error ?? '图片生成失败'}`)
      else lines.push(`${label}未执行`)
    }
    return lines.join('\n')
  }
  const failed = new Map(value.failedSlots.map(slot => [slot.index, slot]))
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
      + 'variants 可选（1/2/4/6/8，默认 1，这一次的总输出张数，不按原图相乘）；referenceImageUrls 可选（最多 6 张 http(s) 图片链接，'
      + '用户消息已附带图片时可省略，自动复用最近的用户附图）。多张图加一句普通修改时，每张原图各生成一张，总张数等于原图数；variants 必须等于原图数。'
      + '不相等时本工具直接失败且不调用生图，请用 ask_user_question 让用户把两者调成相同，不要挑图、重复或猜测。对应关系在 sources，不要用 images 的下标当原图序号。某一张在快照返回前失败时，后面的图记为未执行且不再调用。'
      + '明确合成、同一张海报或共同参考仍是一次联合参考，可以同时说出版本，variants 是该次的总输出张数，不要求等于原图数。'
      + '只说「分别出两版」，或普通修改再要求多个版本，以及同时要求逐张修改和合成，或给不同原图分配不同分工时，本工具直接失败且不调用生图；此时调用 ask_user_question，不要猜测。返回每张图的尺寸与失败原因，如实转述，不要编造图片内容。',
    parameters: {
      prompt: { type: 'string', required: true, description: 'Generation prompt; Chinese or English.' },
      model: { type: 'string', enum: ['nano-banana-2.1'], description: 'Optional image model. Omit to use the configured default model.' },
      imageSize: { type: 'string', enum: ['2K', '4K'], description: 'Optional HD resolution. Nano Banana 2.1 defaults to 2K.' },
      aspectRatio: { type: 'string', enum: ['1:1', '3:4', '9:16', '4:3', '16:9'], description: 'Target aspect ratio. Defaults to 1:1.' },
      variants: { type: 'number', enum: [1, 2, 4, 6, 8], description: 'Total images for this call. Defaults to 1. An ordinary edit of several sources must use a total equal to the source count. A joint poster uses this as its output count.' },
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
                sourceIndex: { type: 'number', description: 'Source-image position when perImage is set. Not this array index.' },
              },
            },
          },
          perImage: { type: 'boolean', description: 'True when each source image was edited on its own.' },
          sources: {
            type: 'array',
            description: 'One entry per source image, in source order, including failures and images that were not called.',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                sourceIndex: { type: 'number', required: true },
                state: { type: 'string', enum: ['succeeded', 'failed', 'not-run'], required: true },
                attachmentId: { type: 'string' },
                mediaType: { type: 'string' },
                width: { type: 'number' },
                height: { type: 'number' },
                bytes: { type: 'number' },
                error: { type: 'string' },
                errorSource: { type: 'string', enum: ['vendor', 'local'] },
                errorDetail: { type: 'string' },
              },
            },
          },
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
        ...value.sources === undefined ? {} : { sources: value.sources },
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
      const meta = result.meta as {
        images?: GeneratedImageRef[]
        failedSlots?: FailedSlot[]
        perImage?: boolean
        sources?: GenerateImageSource[]
      } | undefined
      const images = meta?.images ?? []
      const failedSlots = meta?.failedSlots ?? []
      return {
        card: 'generic',
        title: '生成图片结果',
        content: [{ type: 'text' as const, text: summaryText({
          variants: meta?.sources?.length ?? images.length + failedSlots.length,
          images,
          failedSlots,
          ...meta?.perImage === true ? { perImage: true as const } : {},
          ...meta?.sources === undefined ? {} : { sources: meta.sources },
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
      if (decision.kind === 'clarify') {
        throw new Error(imageReferenceClarifyText(
          'model', decision.reason, decision.reason === 'count' ? VARIANT_COUNTS : undefined,
        ))
      }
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
      const sources: GenerateImageSource[] = []
      const runs = decision.kind === 'each'
        ? referenceImages.map(reference => ({ references: [reference] as const, variants: 1 as const }))
        : [{ references: referenceImages, variants }]
      let stopped = false
      for (let index = 0; index < runs.length; index += 1) {
        const item = runs[index]
        if (item === undefined) continue
        if (stopped) {
          sources.push({ sourceIndex: index, state: 'not-run' })
          continue
        }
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
              images.push(imageRefOf(slot.image, index))
              sources.push(succeededSource(index, slot.image))
            } else {
              const failure = imageGenerationSlotFailure(
                index,
                slot?.error ?? '图片生成失败',
                slot?.errorSource,
                slot?.errorDetail,
              )
              failedSlots.push(failure)
              sources.push({
                sourceIndex: index,
                state: 'failed',
                error: failure.error,
                ...failure.errorSource === undefined ? {} : { errorSource: failure.errorSource },
                ...failure.errorDetail === undefined ? {} : { errorDetail: failure.errorDetail },
              })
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
          exec.signal.throwIfAborted()
          if (decision.kind !== 'each') throw error
          const message = error instanceof Error ? error.message : String(error)
          failedSlots.push(imageGenerationSlotFailure(index, message, 'local'))
          sources.push({ sourceIndex: index, state: 'failed', error: message, errorSource: 'local' })
          stopped = true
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
        ...decision.kind === 'each' ? { perImage: true as const, sources } : {},
      }
    },
  }), resolved.toolFeature === undefined ? undefined : { feature: resolved.toolFeature })
}
