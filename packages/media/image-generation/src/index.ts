/**
 * Image-generation kernel (`ctx.imageGeneration`): validates one generation
 * request, expands it into parallel variant slots, drives the MONO_IMAGE HTTP
 * vendor (generate + optional result polling) with per-slot retries, supports
 * soft cancellation that never aborts an in-flight vendor request, and commits
 * each result image through the attachment store. Consumers — the
 * `generate_image` tool and the Image2 mode — share this one vendor face.
 * @module @deepseek-ai/dsh-image-generation
 */

import { Buffer } from 'node:buffer'
import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationErrorSource as SlotFailureSource } from './slot-result.ts'
import {
  generateNanoNative, isNanoRouteUnsupported, MAX_NANO_RASTER_LAYERS, NanoNativeFailure,
  type NanoNativeProvider, type NanoNativeRequest,
} from './nano-native.ts'
import { composeNanoLayerPrompt, LEGACY_NANO_LAYER_PROMPT } from './nano-layer-prompt.ts'

/** Aspect ratios the vendor accepts, in UI display order. */
export const ASPECT_RATIOS = ['1:1', '3:4', '9:16', '4:3', '16:9'] as const

/** One accepted aspect-ratio tag. */
export type AspectRatio = (typeof ASPECT_RATIOS)[number]

/** Variant counts the vendor accepts. */
export const VARIANT_COUNTS = [1, 2, 4, 6, 8] as const

/** One accepted parallel-slot count. */
export type VariantCount = (typeof VARIANT_COUNTS)[number]

/**
 * Slot counts a request with {@link ImageGenerationRequest.slotReferenceImages}
 * accepts. Each slot is its own vendor call, so one slot per source image may
 * take any count up to the largest {@link VARIANT_COUNTS} member.
 */
const SLOT_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8] as const

/** One accepted slot count for a per-slot reference request. */
export type SlotCount = (typeof SLOT_COUNTS)[number]

/**
 * High-definition output sizes the vendor accepts, in UI display order. Only
 * the HD models take one; the standard models omit the field entirely.
 */
export const IMAGE_SIZES = ['1K', '2K', '4K'] as const

/** One accepted high-definition output size. */
export type ImageSize = (typeof IMAGE_SIZES)[number]

/**
 * Vendor compute-quality tiers, in ascending order. Higher tiers spend more
 * model effort for more fidelity, at more latency and cost; `auto` lets the
 * vendor choose. Which tiers a model honors is model-dependent, so the kernel
 * forwards the value as-is and never infers one.
 */
export const IMAGE_QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/** One accepted compute-quality tier. */
export type ImageQuality = (typeof IMAGE_QUALITIES)[number]

/**
 * The only `background` value the vendor accepts: render the subject on a
 * transparent alpha background. Nano Banana 3 uses the native Gemini route.
 */
export const IMAGE_BACKGROUNDS = ['transparent'] as const

/** One accepted background treatment. */
export type ImageBackground = (typeof IMAGE_BACKGROUNDS)[number]

/**
 * Where a slot failure traces to: `vendor` when the MONO_IMAGE vendor itself
 * answered with a rejection (an HTTP error status, a parseable rejection body,
 * an unreachable endpoint, or a processing timeout) versus `local` when this
 * service's own code, configuration, or downstream I/O (persisting the result)
 * is what failed. Surfaced so a consumer can tell an operator-visible
 * misconfiguration apart from a vendor outage or content rejection.
 */
export type ImageGenerationErrorSource = SlotFailureSource

/**
 * Vendor models that carry output size as pixel dimensions inside `aspectRatio`
 * instead of a ratio tag: they reject ratio tags like `3:4` / `9:16` and want a
 * `WIDTHxHEIGHT` string. `gpt-image-2-vip` has no `imageSize` field;
 * `gpt-image-2.5-flare` / `-sunburst` ignore it. The kernel drops `imageSize`
 * for all of them. Verified against the live MONO_IMAGE vendor on 2026-09-09;
 * `gpt-image-2.6-flare` / `-sunburst` follow the vendor doc's "Group B" rule
 * (1K–4K pixel values, ratio strings rejected), added 2026-11-08.
 */
const PIXEL_DIMENSION_MODELS: ReadonlySet<string> = new Set([
  'gpt-image-2-vip',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
])

/**
 * `gpt-image-2-vip` output dimensions per accepted aspect ratio and size, from
 * the vendor's published `gpt-image-2-vip` reference table. Used to translate a
 * ratio tag plus `imageSize` into the `WIDTHxHEIGHT` string that model needs.
 */
const PIXEL_DIMENSIONS: Readonly<Record<AspectRatio, Readonly<Record<ImageSize, string>>>> = {
  '1:1': { '1K': '1024x1024', '2K': '2048x2048', '4K': '2880x2880' },
  '3:4': { '1K': '864x1152', '2K': '1728x2304', '4K': '2448x3264' },
  '9:16': { '1K': '720x1280', '2K': '1152x2048', '4K': '2160x3840' },
  '4:3': { '1K': '1152x864', '2K': '2304x1728', '4K': '3264x2448' },
  '16:9': { '1K': '1280x720', '2K': '2048x1152', '4K': '3840x2160' },
}

/** Maximum reference images one request may carry. */
export const MAX_REFERENCE_IMAGES = 6

/** Maximum prompt length in UTF-16 code units. */
export const MAX_PROMPT_LENGTH = 8000

/** Persist retries per slot; persistence failures never re-bill the vendor. */
const PERSIST_ATTEMPTS = 3

/** Default vendor generate path. */
const DEFAULT_GENERATE_PATH = '/v1/api/generate'
/** Default vendor result-polling path. */
const DEFAULT_RESULT_PATH = '/v1/api/result'
/** Default environment variable holding the vendor API key. */
const DEFAULT_API_KEY_ENV = 'MONO_IMAGE_API_KEY'
/**
 * Vendor `replyType` for the generate call. `json` holds the HTTP connection
 * until the image is ready — simplest, but a slow high-quality render can
 * outlast a proxy's read timeout. `async` returns a task id at once and the
 * kernel polls {@link DEFAULT_RESULT_PATH} on its own clock (that poll loop
 * already runs for any response without a direct URL). The vendor also has a
 * `stream` SSE mode, while this kernel reads one JSON body.
 */
const REPLY_TYPES = ['json', 'async'] as const
/** One accepted vendor `replyType`. */
export type ReplyType = (typeof REPLY_TYPES)[number]
/** Deployment strategy; `auto` resolves to a vendor reply type per run. */
const REPLY_STRATEGIES = ['auto', ...REPLY_TYPES] as const
/** Default vendor model. */
export const DEFAULT_MODEL = 'gpt-image-2.5'
/** Default whole-run budget in milliseconds. */
const DEFAULT_TIMEOUT_MS = 180_000
/** Layer stacks can outlast the ordinary image generation deadline. */
const NANO_LAYER_DEFAULT_TIMEOUT_MS = 360_000
/** Default poll interval in milliseconds. */
const DEFAULT_POLL_INTERVAL_MS = 3_000
/** Default maximum interval after transient result-poll failures. */
const DEFAULT_POLL_BACKOFF_MAX_MS = 30_000
/** Default vendor attempts per slot. */
const DEFAULT_MAX_ATTEMPTS = 3

/** Plugin config for the image-generation kernel. */
export interface Config {
  /**
   * MONO_IMAGE vendor base URL. No default: a composition without it loads
   * successfully and the first `generate` call fails loud. Deployments derive
   * it from `MONO_IMAGE_BASE_URL` in cordis.yml.
   */
  baseUrl?: string
  /** Vendor generate path under `baseUrl`. Defaults to `/v1/api/generate`. */
  generatePath?: string
  /** Vendor result-polling path under `baseUrl`. Defaults to `/v1/api/result`. */
  resultPath?: string
  /**
   * Literal vendor API key. A non-empty value wins over `apiKeyEnv`. Omit to
   * use the environment variable; there is no built-in key.
   */
  apiKey?: string
  /** Environment variable holding the vendor API key. Defaults to `MONO_IMAGE_API_KEY`. */
  apiKeyEnv?: string
  /** Vendor model used when a request omits `model`. Defaults to `gpt-image-2.5`. */
  model?: string
  /**
   * Reply strategy. `auto` (default) polls for 4K or batched output and uses
   * synchronous JSON for other single images. `json` and `async` pin the
   * vendor mode unless the caller supplies a per-request override.
   */
  replyType?: (typeof REPLY_STRATEGIES)[number]
  /** Whole-run budget in milliseconds across every slot and attempt. Defaults to 180000. */
  timeoutMs?: number
  /** Interval between vendor result polls in milliseconds. Defaults to 3000. */
  pollIntervalMs?: number
  /** Maximum interval after transient poll failures in milliseconds. Defaults to 30000; never shorter than pollIntervalMs. */
  pollBackoffMaxMs?: number
  /** Vendor attempts per slot. Defaults to 3. */
  maxAttempts?: number
  /** Provider selection for Nano Banana 3 transparent output. */
  nanoAlphaProvider?: NanoNativeProvider
  /** Provider selection for Nano Banana 3 raster layers. */
  nanoLayersProvider?: NanoNativeProvider
  /** Model name exposed by the Grsai Gemini-compatible endpoint. */
  nanoGrsaiModel?: string
  /** Google Cloud project for Nano Banana 3 on Vertex AI, using Application Default Credentials. */
  nanoGoogleProject?: string
  /** Optional Google Cloud Storage bucket for Vertex AI layer output. */
  nanoGoogleOutputBucket?: string
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  baseUrl: z.string().description('MONO_IMAGE vendor base URL. No default: unset loads fine and the first generate call fails loud.'),
  generatePath: z.string().default(DEFAULT_GENERATE_PATH).description('Vendor generate path under baseUrl.'),
  resultPath: z.string().default(DEFAULT_RESULT_PATH).description('Vendor result-polling path under baseUrl.'),
  apiKey: z.string().description('Literal vendor API key. Non-empty wins over apiKeyEnv. No built-in fallback key.'),
  apiKeyEnv: z.string().default(DEFAULT_API_KEY_ENV).description('Environment variable holding the vendor API key.'),
  model: z.string().default(DEFAULT_MODEL).description('Vendor model used when a request omits model.'),
  replyType: z.union([...REPLY_STRATEGIES]).default('auto').description('Reply strategy: auto (async for 4K or batches), json or async.'),
  timeoutMs: z.number().default(DEFAULT_TIMEOUT_MS).description('Whole-run budget in milliseconds.'),
  pollIntervalMs: z.number().default(DEFAULT_POLL_INTERVAL_MS).description('Interval between vendor result polls in milliseconds.'),
  pollBackoffMaxMs: z.number().min(1).default(DEFAULT_POLL_BACKOFF_MAX_MS).description('Maximum interval after transient result-poll failures, never shorter than pollIntervalMs.'),
  maxAttempts: z.number().step(1).min(1).max(10).default(DEFAULT_MAX_ATTEMPTS).description('Vendor attempts per slot.'),
  nanoAlphaProvider: z.union(['auto', 'grsai', 'google']).default('auto').description('Native Nano Banana 3 transparency provider.'),
  nanoLayersProvider: z.union(['auto', 'grsai', 'google']).default('auto').description('Native Nano Banana 3 raster layer provider.'),
  nanoGrsaiModel: z.string().default('gemini-nano-banana-3').description('Nano Banana 3 name on the Grsai Gemini-compatible endpoint.'),
  nanoGoogleProject: z.string().description('Google Cloud project for the Vertex AI Nano Banana 3 route.'),
  nanoGoogleOutputBucket: z.string().description('Cloud Storage bucket for Vertex AI raster layer output.'),
})

/** {@link Config} after defaults are applied; `baseUrl` and `apiKey` stay optional. */
export interface ResolvedConfig {
  readonly baseUrl: string | undefined
  readonly generatePath: string
  readonly resultPath: string
  readonly apiKey: string | undefined
  readonly apiKeyEnv: string
  readonly model: string
  readonly replyType: NonNullable<Config['replyType']>
  readonly timeoutMs: number
  readonly pollIntervalMs: number
  readonly pollBackoffMaxMs: number
  readonly maxAttempts: number
  readonly nanoAlphaProvider: NanoNativeProvider
  readonly nanoLayersProvider: NanoNativeProvider
  readonly nanoGrsaiModel: string
  readonly nanoGoogleProject: string | undefined
  readonly nanoGoogleOutputBucket: string | undefined
}

/** One reference image: a vendor-fetchable URL, an absolute local image path, or an already-admitted attachment. */
export type ReferenceImage = string | ImageAttachmentRef

/** One validated generation request; consumers own the defaulting. */
export interface ImageGenerationRequest {
  /** Generation prompt, 1..8000 characters, not blank. */
  readonly prompt: string
  /** Target aspect ratio. */
  readonly aspectRatio: AspectRatio
  /**
   * Parallel result slots: a {@link VariantCount} with shared references, or
   * any {@link SlotCount} with {@link slotReferenceImages}.
   */
  readonly variants: SlotCount
  /**
   * Reference images shared by every slot, at most {@link MAX_REFERENCE_IMAGES};
   * never deduplicated here. Omit when {@link slotReferenceImages} is set.
   */
  readonly referenceImages?: readonly ReferenceImage[]
  /**
   * Per-slot reference lists, one list per variant, each at most
   * {@link MAX_REFERENCE_IMAGES}. When set, {@link referenceImages} must be
   * omitted; slot `i` sends `slotReferenceImages[i]`.
   */
  readonly slotReferenceImages?: readonly (readonly ReferenceImage[])[]
  /** Vendor model override; defaults to the service config's `model`. */
  readonly model?: string
  /** Vendor reply mode for this request; omitted uses the service configuration. */
  readonly replyType?: ReplyType
  /** Maximum submissions per slot; omitted uses the service configuration. Accepted tasks are never re-submitted. */
  readonly maxAttempts?: number
  /**
   * High-definition output size. Omission selects the vendor default except
   * for Nano Banana 2.1, which defaults to 2K. `gpt-image-2-vip` has no
   * `imageSize` field, so the kernel converts this plus `aspectRatio` into that
   * model's required `WIDTHxHEIGHT` string; every other HD model receives
   * `imageSize` in the body directly.
   */
  readonly imageSize?: ImageSize
  /**
   * Vendor compute-quality tier. Omit to send no `quality` at all, which is
   * what selects the vendor's own default. Support is model-dependent; the
   * kernel forwards the value without checking the model.
   */
  readonly quality?: ImageQuality
  /**
   * Background treatment. Omit for an ordinary opaque scene; `transparent`
   * asks for an alpha background on a model that supports it.
   */
  readonly background?: ImageBackground
}

/** Live state of one variant slot. */
export interface ImageGenerationSlot {
  /** Zero-based slot position. */
  readonly index: number
  /** `generating` while the first attempt runs, `retrying` on later attempts. */
  status: 'generating' | 'retrying' | 'succeeded' | 'failed'
  /** Attempt number the slot is on; 0 before the first attempt starts. */
  attempt: number
  /** Durable reference to the committed result image on success. */
  image?: ImageAttachmentRef
  /** Last failure reason of this slot. */
  error?: string
  /** Whether {@link error} traces to the vendor's own response or to this service's own code/config/I-O. */
  errorSource?: ImageGenerationErrorSource
  /** The vendor's own raw rejection text, present only when its response body carried one. */
  errorDetail?: string
  /**
   * The vendor's raw failure response body as JSON, truncated to 2000 UTF-16 code units;
   * present only when the vendor answered with a JSON body.
   */
  errorRaw?: string
  /** Machine-readable failure identity; an unknown submission must not be automatically re-submitted. */
  errorCode?: ImageGenerationErrorCode
  /**
   * Vendor async task id of the attempt in flight, present from the moment the
   * vendor accepted it until the image is committed. Failed slots retain it. A consumer that
   * checkpoints it can hand it to {@link ImageGenerationService.resume} after a
   * process restart instead of re-billing a fresh generate.
   */
  taskId?: string
}

/** Immutable progress view of one whole run. */
export interface ImageGenerationSnapshot {
  /** Every slot, in index order. */
  readonly slots: readonly ImageGenerationSlot[]
  /** Terminal slot count with a committed image. */
  readonly succeeded: number
  /** Terminal slot count without an image. */
  readonly failed: number
  /** True once soft cancellation was requested. */
  readonly stopped: boolean
  /** Model actually sent to the vendor. */
  readonly model: string
  /**
   * Effective high-definition output size, echoed for the UI and
   * history. The vendor body may encode it differently: `gpt-image-2-vip`
   * sends pixel dimensions in `aspectRatio` and no `imageSize`.
   */
  readonly imageSize?: ImageSize
  /** Compute-quality tier sent to the vendor, echoed when the request carried one. */
  readonly quality?: ImageQuality
  /** Background treatment sent to the vendor, echoed when the request carried one. */
  readonly background?: ImageBackground
}

/** Options for one run. */
export interface ImageGenerationRunOptions {
  /** This generation runs alongside other image requests in the same job. In auto mode it uses async collection. */
  readonly partOfBatch?: boolean
  /** Keep querying an accepted task after a collection timeout until it settles or the caller aborts. */
  readonly keepCollectingAccepted?: boolean
  /** Hard cancellation; aborts in-flight vendor requests and rejects `result`. */
  readonly signal?: AbortSignal
  /** Progress callback; called with a fresh snapshot after every slot change, starting with the all-`generating` view. */
  readonly onUpdate?: (snapshot: ImageGenerationSnapshot) => void
  /**
   * Absolute epoch-millisecond deadline for generation and resume polling.
   * After expiry, resume makes one result query and bounds any image download
   * by a fresh configured timeout. Omission uses the run budget.
   */
  readonly deadline?: number
  /** Awaited before each vendor submission so consumers can durably record an in-flight attempt. */
  readonly onBeforeSubmit?: (slotIndex: number, attempt: number) => Promise<void>
  /**
   * Awaited after acceptance and before polling or downloading. A rejection
   * retains taskId and stops this slot without another submission.
   */
  readonly onTaskAccepted?: (checkpoint: ImageGenerationTaskCheckpoint) => Promise<void>
}

/** Facts a durable consumer must commit before collecting an accepted task. */
export interface ImageGenerationTaskCheckpoint {
  /** Zero-based variant slot. */
  readonly slotIndex: number
  /** Vendor-assigned task identifier. */
  readonly taskId: string
  /** Model used for this task. */
  readonly model: string
  /**
   * Original epoch-millisecond collection deadline. After expiry, resume
   * makes one result query and bounds any image download by a fresh configured
   * timeout.
   */
  readonly deadline: number
}

/** Failure identities callers use to choose collection, manual retry, or termination. */
export type ImageGenerationErrorCode = 'submission-outcome-unknown' | 'task-checkpoint-failed'
  | 'vendor-rejected' | 'vendor-task-failed' | 'vendor-task-violation' | 'query-auth-failed' | 'deadline-exceeded' | 'persistence-failed'

/** One vendor task a previous process submitted and never collected. */
export interface ImageGenerationResumeRequest {
  /** Vendor async task id the earlier attempt checkpointed. */
  readonly taskId: string
  /** Model that task was submitted with, echoed on the snapshot. */
  readonly model: string
}

/** Handle over one started run. */
export interface ImageGenerationRun {
  /**
   * Resolves with the terminal snapshot once every slot ended. Rejects with
   * the caller's abort reason on hard cancellation.
   */
  readonly result: Promise<ImageGenerationSnapshot>
  /**
   * Soft cancellation: blocks the next attempt or unstarted slot, while
   * in-flight vendor requests run to completion (they are likely billable).
   */
  cancel(): void
}

/** Optional processor for the fixed red corner logo on admitted images. */
export interface ImageLogoRemoval {
  /**
   * Remove the corner logo, or reject if it cannot be removed confidently.
   * @param input - verified attachment bytes and their media type.
   * @param signal - cancels queued or in-flight repair.
   * @returns encoded image bytes and their media type.
   */
  remove(input: { readonly data: Uint8Array; readonly mediaType: ImageMediaType }, signal: AbortSignal): Promise<{
    readonly data: Uint8Array
    readonly mediaType: 'image/png' | 'image/jpeg'
  }>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    imageGeneration: ImageGenerationService
    imageLogoRemoval: ImageLogoRemoval
  }
  interface Events {
    /**
     * Admit a new generation before reference-image loading or vendor submission.
     * A rejected admission sends no generation request; resume is unaffected.
     * @mode waterfall
     * @param model - resolved vendor model name.
     * @param baseUrl - configured vendor base URL.
     * @param next - delegates admission to remaining listeners.
     */
    'image-generation/admit': (model: string, baseUrl: string, next: () => Promise<void>) => Promise<void>
  }
}

/** A slot whose fields the run mutates before freezing each snapshot copy. */
type MutableSlot = ImageGenerationSlot

/** Bundle of per-run facts every slot shares. */
interface SlotRun {
  readonly prompt: string
  /** Vendor `aspectRatio` body value: a ratio tag, or `WIDTHxHEIGHT` for `gpt-image-2-vip`. */
  readonly aspectRatio: string
  /** Vendor `images` body value for each slot, indexed like the run's variants. */
  readonly slotImages: readonly (readonly string[])[]
  readonly model: string
  readonly replyType: ReplyType
  readonly maxAttempts: number
  /** Vendor `imageSize` body value; `undefined` when the size is encoded in `aspectRatio` or the run is standard. */
  readonly imageSize: ImageSize | undefined
  /** Vendor `quality` body value; `undefined` sends no `quality` field. */
  readonly quality: ImageQuality | undefined
  /** Vendor `background` body value; `undefined` sends no `background` field. */
  readonly background: ImageBackground | undefined
  readonly apiKey: string
  readonly baseUrl: string
  readonly deadline: number
  readonly signal: AbortSignal | undefined
  readonly transportSignal: AbortSignal
  readonly cancelRequested: () => boolean
  readonly notify: () => void
  readonly onTaskAccepted: ImageGenerationRunOptions['onTaskAccepted']
  readonly onBeforeSubmit: ImageGenerationRunOptions['onBeforeSubmit']
  readonly keepCollectingAccepted: boolean
}

/** The vendor endpoint and budget facts result polling needs. */
type PollRun = Pick<SlotRun, 'apiKey' | 'baseUrl' | 'deadline' | 'signal' | 'transportSignal'>

/** Payload shared by ordinary generation and Grsai layer decomposition. */
type VendorImagePayload = Pick<SlotRun, 'model' | 'prompt' | 'aspectRatio' | 'replyType'> &
  Partial<Pick<SlotRun, 'imageSize' | 'quality' | 'background'>> & { readonly images: readonly string[] | undefined }

/**
 * Vendor `aspectRatio` and `imageSize` body fields for one model. Most models
 * take the ratio tag as-is with `imageSize` beside it; a pixel-dimension model
 * (see {@link PIXEL_DIMENSION_MODELS}) takes the `WIDTHxHEIGHT` string in
 * `aspectRatio` and no `imageSize`.
 * @param model - vendor model id being called.
 * @param aspectRatio - the requested ratio tag.
 * @param imageSize - the requested HD size, if any.
 * @returns the `aspectRatio` string to send and the `imageSize` to send, if any.
 */
function vendorSizing(
  model: string,
  aspectRatio: AspectRatio,
  imageSize: ImageSize | undefined,
): { readonly aspectRatio: string; readonly imageSize: ImageSize | undefined } {
  if (!PIXEL_DIMENSION_MODELS.has(model)) return { aspectRatio, imageSize }
  /* v8 ignore next -- validateRequest already rejects a pixel-dimension model without imageSize */
  if (imageSize === undefined) throw /* plain-error: vendorSizing throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: model ${model} requires imageSize`)
  return { aspectRatio: PIXEL_DIMENSIONS[aspectRatio][imageSize], imageSize: undefined }
}

/** True when `url` is a vendor-fetchable image reference (http(s) or data URL). */
function isFetchableImageUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://') || url.startsWith('data:')
}

/** Media types accepted for an absolute local reference path, keyed by extension. */
const LOCAL_IMAGE_MEDIA: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

/** True when `filePath` is an absolute png, jpeg, or webp path. Existence is checked at read time. */
function isLocalImagePath(filePath: string): boolean {
  return isAbsolute(filePath) && LOCAL_IMAGE_MEDIA[extname(filePath).toLowerCase()] !== undefined
}

/**
 * Read one absolute local reference into a data URL.
 * The caller has already required an absolute png, jpeg, or webp path.
 * @param filePath - absolute image path.
 * @param maxBytes - attachment byte ceiling for one image.
 * @param signal - hard-cancel signal forwarded to the file read.
 * @returns a data URL the vendor request can carry.
 */
async function readLocalImageReference(filePath: string, maxBytes: number, signal: AbortSignal | undefined): Promise<string> {
  const mediaType = LOCAL_IMAGE_MEDIA[extname(filePath).toLowerCase()]
  /* v8 ignore next -- assertReferenceList already rejects a non-image path */
  if (mediaType === undefined) throw /* plain-error: readLocalImageReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: reference image must be an http(s) or data URL or an absolute png, jpeg, or webp path, got ${shortRef(filePath)}`)
  let info: { isFile(): boolean; size: number }
  try {
    info = await stat(filePath)
  } catch (error: unknown) {
    /* v8 ignore next -- missing files use a stable message; other stat failures propagate */
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      throw /* plain-error: readLocalImageReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: reference image file is missing: ${filePath}`)
    }
    /* v8 ignore next -- other stat failures keep their original error */
    throw error
  }
  if (!info.isFile()) throw /* plain-error: readLocalImageReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: reference image path is not a file: ${filePath}`)
  if (info.size === 0) throw /* plain-error: readLocalImageReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: reference image file is empty: ${filePath}`)
  if (info.size > maxBytes) throw /* plain-error: isAbortError throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: reference image exceeds ${String(maxBytes)} bytes: ${filePath}`)
  const data = await readFile(filePath, signal === undefined ? undefined : { signal })
  return `data:${mediaType};base64,${Buffer.from(data).toString('base64')}`
}

/** True for a fetch/`AbortSignal` abort that must not be rewritten as a vendor failure. */
function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** The error a caller-aborted run rejects with. */
function callerAbortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('image generation aborted', 'AbortError')
}

/**
 * A slot failure attributable to the vendor: an HTTP-level rejection, an
 * unreachable endpoint, or a processing timeout. Carries the vendor's own raw
 * rejection text when the response body had one, kept separate from the
 * friendly `message` a caller shows first.
 */
class VendorFailure extends /* plain-error: VendorFailure is a package-local error class without a coded public error contract. */ Error {
  readonly detail?: string
  readonly raw?: string
  constructor(
    message: string,
    detail?: string,
    readonly code: ImageGenerationErrorCode = 'vendor-rejected',
    raw?: string,
    readonly unacceptedStatus?: number,
  ) {
    super(message)
    this.name = 'VendorFailure'
    if (detail !== undefined) this.detail = detail
    if (raw !== undefined) this.raw = raw
  }
}

/** A durable acceptance checkpoint failed; the accepted task remains collectible. */
class TaskCheckpointFailure extends /* plain-error: package-local error class; no coded public contract. */ Error {
  constructor(cause: unknown) {
    super('图片任务已接单，但任务记录保存失败；请恢复已有任务', { cause })
  }
}

/** Bound every vendor request and response body to the run's original deadline. */
function deadlineSignal(deadline: number, caller: AbortSignal | undefined): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController()
  const expire = (): void => { controller.abort(new VendorFailure('图片生成任务超时', undefined, 'deadline-exceeded')) }
  const remaining = deadline - Date.now()
  const timer = remaining > 0 ? setTimeout(expire, remaining) : undefined
  if (remaining <= 0) expire()
  return {
    signal: caller === undefined ? controller.signal : AbortSignal.any([caller, controller.signal]),
    dispose: (): void => { if (timer !== undefined) clearTimeout(timer) },
  }
}

/** One slot failure, classified by source, ready to land on a terminal slot. */
interface ClassifiedFailure {
  readonly message: string
  readonly source: ImageGenerationErrorSource
  readonly detail?: string
  readonly raw?: string
  readonly code?: ImageGenerationErrorCode
}

/**
 * Classify one caught error into the shape a terminal slot records. A
 * {@link VendorFailure} carries its own classification; anything else is this
 * service's own code, configuration, or I/O — `local` by default rather than
 * guessing the vendor is at fault.
 * @param error - the error caught from one vendor attempt.
 * @returns the message, source, and optional vendor detail to record.
 */
function classifyFailure(error: unknown): ClassifiedFailure {
  if (error instanceof VendorFailure) {
    return {
      message: error.message, source: 'vendor', code: error.code,
      ...error.detail === undefined ? {} : { detail: error.detail },
      ...error.raw === undefined ? {} : { raw: error.raw },
    }
  }
  if (error instanceof TaskCheckpointFailure) return { message: error.message, source: 'local', code: 'task-checkpoint-failed' }
  return { message: error instanceof Error ? error.message : String(error), source: 'local' }
}

/** Join a possibly-absolute path onto a base URL. */
function endpointUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return new URL(path, base).toString()
}

/** Normalize a response content type to an accepted attachment media type. */
function mediaTypeFromContentType(contentType: string | null): ImageMediaType | undefined {
  const normalized = contentType?.split(';', 1)[0]?.trim().toLowerCase()
  if (normalized === 'image/jpg') return 'image/jpeg'
  if (normalized === 'image/png' || normalized === 'image/jpeg' || normalized === 'image/webp'
    || normalized === 'image/gif') return normalized
  return undefined
}

/** A short, log-safe label for a reference that failed validation. */
function shortRef(value: string): string {
  return value.length <= 100 ? value : `${value.slice(0, 100)}…`
}

/** Display name for a persisted result image, derived from the vendor URL. */
function displayNameFromUrl(url: string): string | undefined {
  const basename = new URL(url, 'http://image.invalid').pathname.split('/').pop()
  return basename === undefined || basename.length === 0 ? undefined : basename
}

/**
 * Reject after `ms`, or earlier with the caller signal's abort reason.
 * @param ms - delay in milliseconds.
 * @param signal - caller cancellation; its reason rejects the wait.
 */
function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) {
    return new Promise((resolve) => { setTimeout(() => { resolve(undefined) }, ms) })
  }
  const owned = signal
  return new Promise((resolve, reject) => {
    if (owned.aborted) {
      reject(callerAbortError(owned))
      return
    }
    const timer = setTimeout(() => {
      owned.removeEventListener('abort', onAbort)
      resolve(undefined)
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(callerAbortError(owned))
    }
    owned.addEventListener('abort', onAbort, { once: true })
  })
}

/** Read one string field out of a vendor JSON object. */
function stringAt(value: Record<string, unknown>, key: string): string | undefined {
  const candidate = value[key]
  return typeof candidate === 'string' ? candidate : undefined
}

/** Read one string field nested under a parent object. */
function nestedString(value: Record<string, unknown>, parent: string, key: string): string | undefined {
  const candidate = value[parent]
  return typeof candidate === 'object' && candidate !== null
    ? stringAt(candidate as Record<string, unknown>, key)
    : undefined
}

/** Extract the result image URL from one vendor response, across its documented field spellings. */
function extractImageUrl(data: Record<string, unknown>): string | undefined {
  const results = data.results
  if (Array.isArray(results) && typeof results[0] === 'object' && results[0] !== null) {
    const result = results[0] as Record<string, unknown>
    const value = result.url ?? result.imageUrl ?? result.image_url
    if (typeof value === 'string') return value
  }
  return stringAt(data, 'url') ?? stringAt(data, 'imageUrl') ?? nestedString(data, 'data', 'url')
}

/** Read every image in a completed Grsai layer stack in vendor order. */
function extractLayerUrls(data: Record<string, unknown>): readonly string[] | undefined {
  if (data.status !== 'succeeded') return undefined
  const results = data.results
  if (!Array.isArray(results) || results.length < 2 || results.length > MAX_NANO_RASTER_LAYERS) {
    throw new NanoNativeFailure('供应商未返回完整图层', 'result')
  }
  return results.map((part: unknown) => {
    let url: string | undefined
    if (typeof part === 'string') url = part
    else if (typeof part === 'object' && part !== null) url = stringAt(part as Record<string, unknown>, 'url')
    if (!url) throw new NanoNativeFailure('供应商未返回完整图层地址', 'result')
    return url
  })
}

/** Restrict credential-free layer downloads to the configured provider and Grsai's media CDN. */
function grsaiLayerUrl(value: string, providerOrigin: string): URL {
  const url = URL.parse(value)
  if (url === null || url.username !== '' || url.password !== ''
    || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
    throw new NanoNativeFailure('供应商返回了无法读取的图层地址', 'result')
  }
  const grsaiCdn = url.protocol === 'https:' && url.port === '' && /^file[0-9]+\.aitohumanize\.com$/iu.test(url.hostname)
  if (url.origin !== providerOrigin && !grsaiCdn) {
    throw new NanoNativeFailure('供应商返回了不受支持的图层下载域名', 'result')
  }
  return url
}

/** Extract the async task id from one vendor generate response. */
function extractTaskId(data: Record<string, unknown>): string | undefined {
  const value = stringAt(data, 'id') ?? stringAt(data, 'task_id') ?? nestedString(data, 'data', 'id')
  return value === undefined || value.trim().length === 0 ? undefined : value
}

/** Extract the vendor's own rejection text from an error response body, across its documented field spellings. */
function extractVendorErrorMessage(data: Record<string, unknown>): string | undefined {
  return stringAt(data, 'error') ?? stringAt(data, 'message') ?? nestedString(data, 'error', 'message')
}

/** Longest raw vendor failure body kept on a slot, in UTF-16 code units. */
const RAW_FAILURE_LIMIT = 2000

/**
 * Keep one vendor failure response body verbatim for diagnosis, bounded in size.
 * @param data - parsed JSON object the vendor answered with.
 * @returns its JSON text, cut at 2000 UTF-16 code units with a trailing `…` when longer.
 */
function rawVendorBody(data: Record<string, unknown>): string {
  const text = JSON.stringify(data)
  return text.length <= RAW_FAILURE_LIMIT ? text : `${text.slice(0, RAW_FAILURE_LIMIT)}…`
}

/** Decode terminal task responses returned by either vendor endpoint. */
function vendorTaskFailure(response: Response, data: Record<string, unknown> | null) {
  if (data === null || (!response.ok && response.status !== 400)) return undefined
  const { status } = data
  if (status !== 'failed' && status !== 'violation') return undefined
  const detail = extractVendorErrorMessage(data)
  const violation = status === 'violation'
  const message = violation ? '图片生成任务未通过供应商内容审核' : '图片生成任务失败'
  const code = violation ? 'vendor-task-violation' : 'vendor-task-failed'
  return { taskId: extractTaskId(data), error: new VendorFailure(message, detail, code, rawVendorBody(data)) }
}

/** Substrings that mark a vendor rejection as a content-safety block, matched case-insensitively. */
const SAFETY_REJECTION_MARKERS = ['safety', 'blocked', 'polic'] as const

/**
 * A friendly Chinese summary for one vendor-attributed HTTP failure. The
 * vendor's own text (if any) rides along separately as {@link VendorFailure.detail}
 * for a caller that wants to show it; this is only the first line.
 * @param status - HTTP status the vendor responded with.
 * @param vendorMessage - the vendor's own rejection text, when the body had one.
 * @returns a Chinese one-line summary.
 */
function vendorFailureMessage(status: number, vendorMessage: string | undefined): string {
  if (vendorMessage === undefined) return `图片生成服务返回 HTTP ${String(status)}`
  const normalized = vendorMessage.toLowerCase()
  if (SAFETY_REJECTION_MARKERS.some(marker => normalized.includes(marker))) {
    return '内容被供应商安全策略拦截，请调整描述后重试'
  }
  return `图片生成请求被供应商拒绝（HTTP ${String(status)}）`
}

/**
 * Validate one vendor-bound reference list.
 * @param references - http(s)/data URLs, absolute png/jpeg/webp paths, or admitted attachments.
 * @param label - field name used in the thrown message.
 * @returns nothing; throws on the first violation.
 */
function assertReferenceList(references: readonly ReferenceImage[], label: string): void {
  if (!Array.isArray(references)) {
    throw /* plain-error: assertReferenceList throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: ${label} must be an array`)
  }
  if (references.length > MAX_REFERENCE_IMAGES) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: ${label} accepts at most ${String(MAX_REFERENCE_IMAGES)} images, got ${String(references.length)}`)
  }
  for (const reference of references) {
    if (typeof reference === 'string' && !isFetchableImageUrl(reference) && !isLocalImagePath(reference)) {
      throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: reference image must be an http(s) or data URL or an absolute png, jpeg, or webp path, got ${shortRef(reference)}`)
    }
  }
}

/** Validate one request at the service boundary; throws on the first violation. */
function validateRequest(request: ImageGenerationRequest): ImageGenerationRequest {
  if (typeof request.prompt !== 'string' || request.prompt.trim().length === 0
    || request.prompt.length > MAX_PROMPT_LENGTH) {
    throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: prompt must be 1..${String(MAX_PROMPT_LENGTH)} characters and not blank`)
  }
  if (!(ASPECT_RATIOS as readonly string[]).includes(request.aspectRatio)) {
    throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: aspectRatio must be one of ${ASPECT_RATIOS.join(' / ')}`)
  }
  const shared = request.referenceImages
  const perSlot = request.slotReferenceImages
  const counts: readonly number[] = perSlot === undefined ? VARIANT_COUNTS : SLOT_COUNTS
  if (!counts.includes(request.variants)) {
    throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: variants must be one of ${counts.join(' / ')}`)
  }
  if (shared !== undefined && perSlot !== undefined) {
    throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image-generation: pass either referenceImages or slotReferenceImages, not both')
  }
  if (shared !== undefined) assertReferenceList(shared, 'referenceImages')
  if (perSlot !== undefined) {
    if (!Array.isArray(perSlot)) {
      throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image-generation: slotReferenceImages must be an array')
    }
    if (perSlot.length !== request.variants) {
      throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: slotReferenceImages length must equal variants (${String(request.variants)}), got ${String(perSlot.length)}`)
    }
    perSlot.forEach((list, index) => {
      assertReferenceList(list as readonly ReferenceImage[], `slotReferenceImages[${String(index)}]`)
    })
  }
  if (request.model !== undefined && (typeof request.model !== 'string' || request.model.length === 0)) {
    throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image-generation: model must be a non-empty string when provided')
  }
  if (request.replyType !== undefined && !(REPLY_TYPES as readonly string[]).includes(request.replyType)) {
    throw /* plain-error: validateRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image-generation: replyType must be json or async')
  }
  if (request.maxAttempts !== undefined
    && (!Number.isInteger(request.maxAttempts) || request.maxAttempts < 1 || request.maxAttempts > 10)) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image-generation: maxAttempts must be an integer from 1 to 10')
  }
  if (request.imageSize !== undefined && !(IMAGE_SIZES as readonly string[]).includes(request.imageSize)) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: imageSize must be one of ${IMAGE_SIZES.join(' / ')}`)
  }
  if (request.model !== undefined && PIXEL_DIMENSION_MODELS.has(request.model) && request.imageSize === undefined) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: model ${request.model} requires imageSize (one of ${IMAGE_SIZES.join(' / ')})`)
  }
  if (request.quality !== undefined && !(IMAGE_QUALITIES as readonly string[]).includes(request.quality)) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: quality must be one of ${IMAGE_QUALITIES.join(' / ')}`)
  }
  if (request.background !== undefined && !(IMAGE_BACKGROUNDS as readonly string[]).includes(request.background)) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: background must be one of ${IMAGE_BACKGROUNDS.join(' / ')}`)
  }
  return request
}

/** Apply config defaults for hand-mounted instances; the Loader path already defaulted them. */
function resolveConfig(config: Config): ResolvedConfig {
  return {
    baseUrl: config.baseUrl,
    generatePath: config.generatePath ?? DEFAULT_GENERATE_PATH,
    resultPath: config.resultPath ?? DEFAULT_RESULT_PATH,
    apiKey: config.apiKey,
    apiKeyEnv: config.apiKeyEnv ?? DEFAULT_API_KEY_ENV,
    model: config.model ?? DEFAULT_MODEL,
    replyType: config.replyType ?? 'auto',
    timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    pollIntervalMs: config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    pollBackoffMaxMs: Math.max(config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS, config.pollBackoffMaxMs ?? DEFAULT_POLL_BACKOFF_MAX_MS),
    maxAttempts: config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    nanoAlphaProvider: config.nanoAlphaProvider ?? 'auto',
    nanoLayersProvider: config.nanoLayersProvider ?? 'auto',
    nanoGrsaiModel: config.nanoGrsaiModel?.trim() || 'gemini-nano-banana-3',
    nanoGoogleProject: config.nanoGoogleProject?.trim() || undefined,
    nanoGoogleOutputBucket: config.nanoGoogleOutputBucket?.trim() || undefined,
  }
}

/**
 * The image-generation kernel. One instance serves both model-facing and
 * UI-facing consumers; every run is independent and keeps its state in the
 * returned handle, so the service itself owns no mutable cross-run data.
 */
export class ImageGenerationService extends Service {
  /** The attachment store commits result images and re-encodes attachment references. */
  static inject = ['attachments']

  /** Loader validation for {@link Config}. */
  static Config: Schema<Config> = Config

  private readonly resolved: ResolvedConfig

  /**
   * @param ctx - Host context carrying the attachment store.
   * @param config - plugin configuration; defaults apply for omitted fields.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'imageGeneration')
    this.resolved = resolveConfig(config)
  }

  /** Configured upper backoff used between failed result-collection attempts, in milliseconds. */
  get collectionRetryDelayMs(): number {
    return this.resolved.pollBackoffMaxMs
  }

  /**
   * Start one generation run.
   * @param request - validated request; consumers own defaulting (`generate_image` defaults `aspectRatio` to `1:1`, Image2 to `9:16`).
   * @param options - hard cancellation, progress, original deadline, and an awaited durable acceptance checkpoint.
   * @returns a handle: await `result` for the terminal snapshot, call `cancel()` for soft stop.
   * @throws the result rejects when an admission listener refuses the resolved vendor route, before any vendor submission.
   */
  generate(request: ImageGenerationRequest, options: ImageGenerationRunOptions = {}): ImageGenerationRun {
    let cancelRequested = false
    const result = this.runGeneration(request, options, () => cancelRequested)
    return {
      result,
      cancel: (): void => {
        cancelRequested = true
      },
    }
  }

  /**
   * Collect one vendor task an earlier process submitted but never collected:
   * poll its result and commit the image, without ever submitting a new
   * generate. The run has one slot; a task the vendor no longer answers ends
   * failed when its collection budget runs out unless continuous collection
   * was requested. An expired original deadline permits one bounded query per
   * collection attempt.
   * @param request - the checkpointed task id and the model it ran with.
   * @param options - hard cancellation, progress and the original deadline.
   *   An expired deadline permits one result query and an image download under
   *   a fresh configured timeout; no polling follows. Omit deadline to use the
   *   configured collection budget.
   * @returns a handle like {@link generate}'s; `cancel()` has nothing left to stop.
   */
  resume(request: ImageGenerationResumeRequest, options: ImageGenerationRunOptions = {}): ImageGenerationRun {
    return {
      result: options.keepCollectingAccepted === true
        ? this.collectAccepted(request, options)
        : this.runResume(request, options),
      cancel: (): void => {},
    }
  }

  /** Re-query only the accepted task, with bounded requests and abortable backoff. */
  private async collectAccepted(
    request: ImageGenerationResumeRequest,
    options: ImageGenerationRunOptions,
  ): Promise<ImageGenerationSnapshot> {
    while (true) {
      options.signal?.throwIfAborted()
      let result: ImageGenerationSnapshot
      try {
        const { onUpdate: _onUpdate, ...bounded } = options
        result = await this.runResume(request, { ...bounded, keepCollectingAccepted: false })
      } catch (_error: unknown) {
        if (options.signal?.aborted) throw options.signal.reason
        await wait(this.resolved.pollBackoffMaxMs, options.signal)
        continue
      }
      const slot = result.slots[0]
      if (slot?.status === 'succeeded' || slot?.errorCode === 'vendor-task-failed'
        || slot?.errorCode === 'vendor-task-violation') return result
      options.onUpdate?.(Object.freeze({
        ...result,
        slots: Object.freeze([{ index: 0, status: 'generating' as const, attempt: 1, taskId: request.taskId }]),
        failed: 0,
      }))
      await wait(this.resolved.pollBackoffMaxMs, options.signal)
    }
  }

  /** Poll one checkpointed task to a terminal single-slot snapshot. */
  private async runResume(
    request: ImageGenerationResumeRequest,
    options: ImageGenerationRunOptions,
  ): Promise<ImageGenerationSnapshot> {
    options.signal?.throwIfAborted()
    const apiKey = this.resolveApiKey()
    const baseUrl = this.requireBaseUrl()
    const expired = options.deadline !== undefined && options.deadline <= Date.now()
    // A completed accepted task stays collectible after expiry, but polling does not continue.
    const deadline = expired ? Date.now() + this.resolved.timeoutMs : options.deadline ?? Date.now() + this.resolved.timeoutMs
    const budget = deadlineSignal(deadline, options.signal)
    const run: PollRun = {
      apiKey,
      baseUrl,
      deadline,
      signal: options.signal,
      transportSignal: budget.signal,
    }
    const slot: MutableSlot = { index: 0, status: 'generating', attempt: 1, taskId: request.taskId }
    const snapshot = (): ImageGenerationSnapshot => {
      const copy: ImageGenerationSlot = { ...slot }
      return Object.freeze({
        slots: Object.freeze([copy]),
        succeeded: copy.status === 'succeeded' ? 1 : 0,
        failed: copy.status === 'failed' ? 1 : 0,
        stopped: false,
        model: request.model,
      })
    }
    const notify = (): void => {
      options.onUpdate?.(snapshot())
    }
    try {
      notify()
      let providerUrl: string
      try {
        providerUrl = await this.pollResult(request.taskId, run, extractImageUrl, expired)
      } catch (error: unknown) {
        if (run.signal?.aborted) throw error
        this.recordSlotFailure(slot, classifyFailure(error))
        notify()
        return snapshot()
      }
      await this.persistSlot(slot, () => this.persistImage(providerUrl, run.transportSignal), run, notify)
      return snapshot()
    } finally {
      budget.dispose()
    }
  }

  /** Validate, resolve references, then drive every slot in parallel to a terminal state. */
  private async runGeneration(
    request: ImageGenerationRequest,
    options: ImageGenerationRunOptions,
    cancelRequested: () => boolean,
  ): Promise<ImageGenerationSnapshot> {
    validateRequest(request)
    const model = request.model ?? this.resolved.model
    const nativeAlpha = model === 'nano-banana-3' && request.background === 'transparent'
    const baseUrl = nativeAlpha ? '' : this.requireBaseUrl()
    const apiKey = nativeAlpha ? '' : this.resolveApiKey()
    if (!nativeAlpha) await this.admit(model, baseUrl)
    const imageSize = request.imageSize ?? (model === 'nano-banana-2.1' ? '2K' : undefined)
    const quality = request.quality
    const background = request.background
    const sizing = vendorSizing(model, request.aspectRatio, imageSize)
    const strategy = request.replyType ?? this.resolved.replyType
    const useAsync = imageSize === '4K' || request.variants > 1 || options.partOfBatch === true
    const autoReplyType = useAsync ? 'async' : 'json'
    const replyType = strategy === 'auto' ? autoReplyType : strategy
    const deadline = options.deadline ?? Date.now() + this.resolved.timeoutMs
    const slotImages = await this.resolveSlotImages(request, options.signal)
    const slots: MutableSlot[] = Array.from({ length: request.variants }, (_, index): MutableSlot => ({
      index,
      status: 'generating',
      attempt: 0,
    }))
    const snapshot = (): ImageGenerationSnapshot => {
      const copies: ImageGenerationSlot[] = slots.map(slot => ({ ...slot }))
      return Object.freeze({
        slots: Object.freeze(copies),
        succeeded: copies.filter(slot => slot.status === 'succeeded').length,
        failed: copies.filter(slot => slot.status === 'failed').length,
        stopped: cancelRequested(),
        model,
        ...imageSize === undefined ? {} : { imageSize },
        ...quality === undefined ? {} : { quality },
        ...background === undefined ? {} : { background },
      })
    }
    const notify = (): void => {
      options.onUpdate?.(snapshot())
    }
    const budget = deadlineSignal(deadline, options.signal)
    const run: SlotRun = {
      prompt: request.prompt,
      aspectRatio: sizing.aspectRatio,
      slotImages,
      model,
      replyType,
      maxAttempts: request.maxAttempts ?? this.resolved.maxAttempts,
      imageSize: sizing.imageSize,
      quality,
      background,
      apiKey,
      baseUrl,
      deadline,
      signal: options.signal,
      transportSignal: budget.signal,
      cancelRequested,
      notify,
      onTaskAccepted: options.onTaskAccepted,
      onBeforeSubmit: options.onBeforeSubmit,
      keepCollectingAccepted: options.keepCollectingAccepted === true,
    }
    try {
      notify()
      await Promise.all(slots.map(slot => nativeAlpha ? this.runNativeAlphaSlot(slot, run) : this.runSlot(slot, run)))
      return snapshot()
    } finally {
      budget.dispose()
    }
  }

  /** Clear a slot's prior failure fields before a fresh attempt. */
  private clearSlotFailure(slot: MutableSlot): void {
    delete slot.error
    delete slot.errorSource
    delete slot.errorDetail
    delete slot.errorRaw
    delete slot.errorCode
  }

  /** Record a terminal failure on a slot from one classified failure. */
  private recordSlotFailure(slot: MutableSlot, failure: ClassifiedFailure): void {
    slot.status = 'failed'
    slot.error = failure.message
    slot.errorSource = failure.source
    if (failure.code !== undefined) slot.errorCode = failure.code
    else delete slot.errorCode
    if (failure.detail !== undefined) slot.errorDetail = failure.detail
    else delete slot.errorDetail
    if (failure.raw !== undefined) slot.errorRaw = failure.raw
    else delete slot.errorRaw
  }

  /** Drive one slot through vendor attempts and persistence to a terminal state. */
  private async runSlot(slot: MutableSlot, run: SlotRun): Promise<void> {
    let lastFailure: ClassifiedFailure = { message: '图片生成失败', source: 'local' }
    let providerUrl: string | undefined
    for (let attempt = 1; attempt <= run.maxAttempts; attempt += 1) {
      if (run.signal?.aborted) throw callerAbortError(run.signal)
      if (run.cancelRequested()) {
        this.recordSlotFailure(slot, { message: '已停止，未再重试', source: 'local' })
        run.notify()
        return
      }
      if (Date.now() >= run.deadline) {
        this.recordSlotFailure(slot, { message: '图片生成任务超时', source: 'vendor', code: 'deadline-exceeded' })
        run.notify()
        return
      }
      slot.status = attempt === 1 ? 'generating' : 'retrying'
      slot.attempt = attempt
      delete slot.taskId
      this.clearSlotFailure(slot)
      run.notify()
      try {
        await run.onBeforeSubmit?.(slot.index, attempt)
        providerUrl = await this.runSingleGeneration(run, slot.index, async (taskId) => {
          slot.taskId = taskId
          run.notify()
          try {
            await run.onTaskAccepted?.({ slotIndex: slot.index, taskId, model: run.model, deadline: run.deadline })
          } catch (error: unknown) {
            throw new TaskCheckpointFailure(error)
          }
        })
        break
      } catch (error: unknown) {
        if (run.signal?.aborted) throw error
        lastFailure = classifyFailure(error)
        if (!this.canResubmit(slot, lastFailure)) break
      }
    }
    if (providerUrl === undefined) {
      this.recordSlotFailure(slot, lastFailure)
      if (run.keepCollectingAccepted && slot.taskId !== undefined
        && lastFailure.code !== 'vendor-task-failed' && lastFailure.code !== 'vendor-task-violation'
        && lastFailure.code !== 'task-checkpoint-failed') {
        await this.continueAcceptedSlot(slot, run)
      } else run.notify()
      return
    }
    const acceptedUrl = providerUrl
    await this.persistSlot(slot, () => this.persistImage(acceptedUrl, run.transportSignal), run, run.notify)
    if (run.keepCollectingAccepted && slot.status === 'failed' && slot.taskId !== undefined) {
      await this.continueAcceptedSlot(slot, run)
    } else if (run.keepCollectingAccepted && slot.status === 'failed' && slot.taskId === undefined) {
      slot.errorCode = 'submission-outcome-unknown'
      run.notify()
    }
  }

  /** Continue an accepted slot without repeating its generate request. */
  private async continueAcceptedSlot(slot: MutableSlot, run: SlotRun): Promise<void> {
    const taskId = slot.taskId
    if (taskId === undefined) return
    slot.status = 'generating'
    this.clearSlotFailure(slot)
    run.notify()
    const result = await this.collectAccepted({ taskId, model: run.model }, {
      ...run.signal === undefined ? {} : { signal: run.signal },
    })
    const settled = result.slots[0]
    if (settled === undefined) throw /* plain-error: splitGrsaiLayers throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image-generation: resumed task returned no slot')
    Object.assign(slot, settled, { index: slot.index, attempt: slot.attempt })
    if (settled.status === 'succeeded') {
      delete slot.taskId
      this.clearSlotFailure(slot)
    }
    run.notify()
  }

  private admit(model: string, baseUrl: string): Promise<void> {
    return this.ctx.waterfall('image-generation/admit', model, baseUrl, async () => {})
  }

  private nanoNative(request: NanoNativeRequest, deadline: number, transportSignal: AbortSignal, signal?: AbortSignal) {
    const { baseUrl, nanoAlphaProvider, nanoLayersProvider, nanoGrsaiModel, nanoGoogleProject, nanoGoogleOutputBucket } = this.resolved
    const provider = request.operation === 'transparent' ? nanoAlphaProvider : nanoLayersProvider
    const apiKey = this.configuredApiKey()
    return generateNanoNative({
      provider,
      grsaiModel: nanoGrsaiModel,
      ...baseUrl && apiKey ? {
        grsai: {
          baseUrl, apiKey,
          splitLayers: () => this.splitGrsaiLayers(request, { baseUrl, apiKey, deadline, signal, transportSignal }),
        },
      } : {},
      ...nanoGoogleProject === undefined ? {} : { googleProject: nanoGoogleProject },
      ...nanoGoogleOutputBucket === undefined ? {} : { googleOutputBucket: nanoGoogleOutputBucket },
    }, request, transportSignal, endpoint => this.admit('nano-banana-3', endpoint))
  }

  /** Submit one Grsai stack and collect every layer before publishing any attachments. */
  private async splitGrsaiLayers(request: NanoNativeRequest, run: PollRun): Promise<readonly Buffer[]> {
    let urls: readonly string[]
    try {
      urls = await this.runVendorRequest({
        model: 'nano-banana-3',
        prompt: request.prompt,
        images: request.images,
        aspectRatio: request.aspectRatio ?? 'auto',
        imageSize: request.imageSize,
        replyType: 'async',
      }, run, extractLayerUrls)
    } catch (error: unknown) {
      if (error instanceof VendorFailure && error.unacceptedStatus !== undefined
        && isNanoRouteUnsupported(error.unacceptedStatus, error.detail)) {
        throw new NanoNativeFailure(error.message, 'unsupported')
      }
      throw error
    }
    const origin = new URL(run.baseUrl).origin
    const layerUrls = urls.map(url => grsaiLayerUrl(url, origin))
    const images: Buffer[] = []
    for (const url of layerUrls) {
      images.push(await this.downloadGrsaiLayer(url, run.transportSignal))
    }
    return images
  }

  private async downloadGrsaiLayer(url: URL, signal: AbortSignal): Promise<Buffer> {
    const response = await fetch(url, { redirect: 'error', signal })
    if (!response.ok || response.body === null) {
      throw new NanoNativeFailure(`图层文件无法读取（HTTP ${response.status}）`, 'result')
    }
    const maxBytes = this.ctx.attachments.imageLimits.maxImageBytes
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return Buffer.concat(chunks, total)
        total += value.byteLength
        if (total > maxBytes) {
          const failure = new NanoNativeFailure('供应商返回的图层文件超出大小限制', 'result')
          await reader.cancel(failure).catch((_error: unknown) => {
            // Report the detected byte limit even if stream cancellation fails.
          })
          throw failure
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
  }

  private async runNativeAlphaSlot(slot: MutableSlot, run: SlotRun): Promise<void> {
    if (run.cancelRequested()) {
      this.recordSlotFailure(slot, { message: '已停止，未提交请求', source: 'local' })
      run.notify()
      return
    }
    slot.attempt = 1
    run.notify()
    const slotImage = run.slotImages[slot.index]
    if (slotImage === undefined) {
      this.recordSlotFailure(slot, { message: '缺少槽位参考图', source: 'local' })
      run.notify()
      return
    }
    try {
      await run.onBeforeSubmit?.(slot.index, slot.attempt)
    } catch (error: unknown) {
      if (run.signal?.aborted) throw callerAbortError(run.signal)
      this.recordSlotFailure(slot, classifyFailure(error))
      run.notify()
      return
    }
    let data: Uint8Array
    try {
      const result = await this.nanoNative({
        operation: 'transparent',
        prompt: run.prompt,
        images: slotImage,
        aspectRatio: run.aspectRatio,
        imageSize: run.imageSize ?? '1K',
      }, run.deadline, run.transportSignal, run.signal)
      const image = result.images[0]
      if (image === undefined) {
        this.recordSlotFailure(slot, { message: '供应商未返回图片，接单结果未知，请先核查原任务', source: 'vendor', code: 'submission-outcome-unknown' })
        run.notify()
        return
      }
      data = image
    } catch (error: unknown) {
      if (run.signal?.aborted) throw callerAbortError(run.signal)
      let failure: ClassifiedFailure
      if (error instanceof NanoNativeFailure) {
        const code = error.kind === 'unknown' || error.kind === 'result' ? 'submission-outcome-unknown' : 'vendor-task-failed'
        failure = classifyFailure(new VendorFailure(error.message, undefined, code))
      } else {
        failure = { ...classifyFailure(error), code: 'submission-outcome-unknown' as const }
      }
      this.recordSlotFailure(slot, failure)
      run.notify()
      return
    }
    await this.persistSlot(slot, () => this.ctx.attachments.saveImage({
      data, mediaType: 'image/png', name: 'nano-banana-3-transparent.png',
    }), run, run.notify)
    if (slot.status === 'failed') {
      slot.errorCode = 'submission-outcome-unknown'
      run.notify()
    }
  }

  /**
   * Split one stored image into an opaque background and aligned transparent foregrounds.
   * Wait for the whole stack before saving any layers. Caller cancellation also ends result collection.
   * @param source - admitted source image to send to Nano Banana 3.
   * @param signal - optional cancellation for the request and attachment read.
   * @param prompt - caller instruction to wrap, or the pre-wrapping English vendor prompt.
   * @returns committed layers in back-to-front order and the provider that rendered them.
   */
  async splitNanoLayers(
    source: ImageAttachmentRef,
    signal?: AbortSignal,
    prompt: { readonly instruction: string } | { readonly useLegacyPrompt: true } = { useLegacyPrompt: true },
  ): Promise<{
    readonly layers: readonly ImageAttachmentRef[]
    readonly provider: 'grsai' | 'google'
  }> {
    const timeoutMs = this.resolved.timeoutMs === DEFAULT_TIMEOUT_MS ? NANO_LAYER_DEFAULT_TIMEOUT_MS : this.resolved.timeoutMs
    const deadline = Date.now() + timeoutMs
    const budget = deadlineSignal(deadline, signal)
    try {
      const stored = await this.ctx.attachments.readImage(source, budget.signal)
      const result = await this.nanoNative({
        operation: 'layers',
        prompt: 'useLegacyPrompt' in prompt ? LEGACY_NANO_LAYER_PROMPT : composeNanoLayerPrompt(prompt.instruction),
        images: [`data:${stored.ref.mediaType};base64,${Buffer.from(stored.data).toString('base64')}`],
        imageSize: '4K',
      }, deadline, budget.signal, signal)
      budget.signal.throwIfAborted()
      const layers = await this.ctx.attachments.saveImages(result.images.map((data, index) => ({
        data,
        mediaType: 'image/png',
        name: `layer-${String(index).padStart(2, '0')}.png`,
      })))
      const background = layers[0]
      if (background === undefined) throw /* plain-error: persistSlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('供应商未返回背景图层')
      if (layers.some(layer => layer.width !== background.width || layer.height !== background.height)) {
        throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('保存后的图层尺寸不一致')
      }
      return { layers, provider: result.provider }
    } finally {
      budget.dispose()
    }
  }

  /** Only retry unaccepted requests without definitive task results. */
  private canResubmit(slot: MutableSlot, failure: ClassifiedFailure): boolean {
    return slot.taskId === undefined && failure.code !== 'submission-outcome-unknown' && failure.code !== 'deadline-exceeded'
      && failure.code !== 'vendor-task-failed' && failure.code !== 'vendor-task-violation'
  }

  /**
   * Commit one vendor result onto its slot. The vendor call may already be
   * billable: persist failures retry without ever submitting another image. A
   * persist failure is always this service's own downstream I/O, never the
   * vendor's.
   */
  private async persistSlot(
    slot: MutableSlot,
    persist: () => Promise<ImageAttachmentRef>,
    run: PollRun,
    notify: () => void,
  ): Promise<void> {
    let lastPersistMessage = ''
    for (let persistAttempt = 1; persistAttempt <= PERSIST_ATTEMPTS; persistAttempt += 1) {
      try {
        slot.image = await persist()
        slot.status = 'succeeded'
        delete slot.taskId
        this.clearSlotFailure(slot)
        notify()
        return
      } catch (error: unknown) {
        if (run.signal?.aborted) throw error
        if (run.transportSignal.aborted) {
          this.recordSlotFailure(slot, classifyFailure(run.transportSignal.reason))
          notify()
          return
        }
        lastPersistMessage = error instanceof Error ? error.message : String(error)
      }
    }
    this.recordSlotFailure(slot, { message: `生成成功，但保存失败：${lastPersistMessage}`, source: 'local', code: 'persistence-failed' })
    notify()
  }

  /**
   * One vendor attempt: submit, extract a direct URL or poll the async result.
   * @param onTask - told the async task id the moment the vendor accepts one, before polling starts.
   */
  private runSingleGeneration(
    run: SlotRun,
    slotIndex: number,
    onTask: (taskId: string) => Promise<void>,
  ): Promise<string> {
    return this.runVendorRequest({
      model: run.model,
      prompt: run.prompt,
      images: run.slotImages[slotIndex],
      aspectRatio: run.aspectRatio,
      imageSize: run.imageSize,
      quality: run.quality,
      background: run.background,
      replyType: run.replyType,
    }, run, extractImageUrl, onTask)
  }

  private async runVendorRequest<Result>(
    payload: VendorImagePayload,
    run: PollRun,
    extractResult: (data: Record<string, unknown>) => Result | undefined,
    onTask?: (taskId: string) => Promise<void>,
  ): Promise<Result> {
    const generateUrl = endpointUrl(run.baseUrl, this.resolved.generatePath)
    let response: Response
    try {
      response = await fetch(generateUrl, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${run.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: run.transportSignal,
      })
    } catch (error: unknown) {
      if (run.signal?.aborted) throw error
      if (payload.replyType === 'async') {
        throw new VendorFailure('图片请求接单结果未知；请检查已有任务后手动重试', undefined, 'submission-outcome-unknown')
      }
      if (run.transportSignal.aborted) throw run.transportSignal.reason
      if (isAbortError(error)) throw error
      throw new VendorFailure(`图片生成请求失败：${String(error)}`)
    }
    let data: Record<string, unknown> | null
    try {
      data = await this.readJson(response)
    } catch (error: unknown) {
      if (run.signal?.aborted) throw error
      if (payload.replyType === 'async') throw new VendorFailure('图片请求接单结果未知；供应商响应未能读取', undefined, 'submission-outcome-unknown')
      throw error
    }
    if (response.ok && data === null && payload.replyType === 'async') {
      throw new VendorFailure('图片请求接单结果未知；供应商未返回有效任务记录', undefined, 'submission-outcome-unknown')
    }
    if (payload.replyType === 'async' && (response.status >= 500 || response.status === 408)) {
      throw new VendorFailure('图片请求接单结果未知；供应商或代理未能确认接单', undefined, 'submission-outcome-unknown')
    }
    const terminal = vendorTaskFailure(response, data)
    if (terminal !== undefined) {
      if (terminal.taskId !== undefined) await onTask?.(terminal.taskId)
      throw terminal.error
    }
    if (!response.ok || data === null) {
      const vendorMessage = data === null ? undefined : extractVendorErrorMessage(data)
      throw new VendorFailure(vendorFailureMessage(response.status, vendorMessage), vendorMessage, 'vendor-rejected',
        data === null ? undefined : rawVendorBody(data),
        data === null || extractTaskId(data) === undefined ? response.status : undefined)
    }
    const taskId = extractTaskId(data)
    if (taskId !== undefined) await onTask?.(taskId)
    const result = extractResult(data)
    if (result !== undefined) return result
    if (taskId === undefined) {
      if (payload.replyType === 'async') throw new VendorFailure('图片请求接单结果未知；供应商未返回图片或任务 ID', undefined, 'submission-outcome-unknown')
      throw /* plain-error: pollResult throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('图片生成服务没有返回图片或任务 ID')
    }
    return await this.pollResult(taskId, run, extractResult)
  }

  /** Poll until the selected result appears or the budget ends. Expired resumes make one final query. */
  private async pollResult<Result>(
    taskId: string,
    run: PollRun,
    extractResult: (data: Record<string, unknown>) => Result | undefined,
    once = false,
  ): Promise<Result> {
    const resultEndpoint = endpointUrl(run.baseUrl, this.resolved.resultPath)
    const pollDeadline = run.deadline
    let failures = 0
    let queryAuthStatus: number | undefined
    while (Date.now() < pollDeadline) {
      const interval = Math.min(this.resolved.pollBackoffMaxMs, this.resolved.pollIntervalMs * 2 ** failures)
      if (!once) {
        try {
          await wait(Math.min(interval, pollDeadline - Date.now()), run.transportSignal)
        } catch (error: unknown) {
          if (run.signal?.aborted) throw error
          if (run.transportSignal.aborted && Date.now() >= pollDeadline) break
          throw error
        }
      }
      if (Date.now() >= pollDeadline) break
      const pollUrl = new URL(resultEndpoint)
      pollUrl.searchParams.set('id', taskId)
      let response: Response
      try {
        response = await fetch(pollUrl, {
          headers: { authorization: `Bearer ${this.resolveApiKey()}` },
          redirect: 'error',
          signal: run.transportSignal,
        })
      } catch (error: unknown) {
        // A transient poll failure never re-submits generate; keep polling.
        if (run.transportSignal.aborted) throw run.transportSignal.reason
        if (isAbortError(error)) throw error
        if (once) break
        failures += 1
        continue
      }
      const result = await this.readJson(response)
      if (response.status === 401 || response.status === 403) {
        queryAuthStatus = response.status
        if (once) break
        failures += 1
        continue
      }
      const terminal = vendorTaskFailure(response, result)
      if (terminal !== undefined) throw terminal.error
      if (!response.ok || result === null) {
        if (once) break
        failures += 1
        continue
      }
      failures = 0
      queryAuthStatus = undefined
      const selected = extractResult(result)
      if (selected !== undefined) return selected
      if (once) break
    }
    if (queryAuthStatus !== undefined) {
      throw new VendorFailure(`云端任务查询鉴权失败（HTTP ${String(queryAuthStatus)}），已到原收取时限；接单任务未确认失败，请修复凭据后核查原任务，勿重复提交`, undefined, 'query-auth-failed')
    }
    const message = once
      ? '原收取时限已过；最后一次查询未返回图片，接单任务仍可能执行，请核查原任务，勿重复提交'
      : '云端任务已到原收取时限，结果尚未收取；接单任务仍可能执行，请核查原任务，勿重复提交'
    throw new VendorFailure(message, undefined, 'deadline-exceeded')
  }

  /** Decode one JSON body; non-JSON and aborts map to `null` and rethrow respectively. */
  private async readJson(response: Response): Promise<Record<string, unknown> | null> {
    try {
      const data: unknown = await response.json()
      return typeof data === 'object' && data !== null && !Array.isArray(data) ? data as Record<string, unknown> : null
    } catch (error: unknown) {
      if (isAbortError(error) || error instanceof VendorFailure) throw error
      return null
    }
  }

  /** Download one vendor image and commit it through the attachment store. */
  private async persistImage(providerUrl: string, signal: AbortSignal | undefined): Promise<ImageAttachmentRef> {
    const response = await fetch(providerUrl, {
      redirect: 'error',
      ...signal === undefined ? {} : { signal },
    })
    if (!response.ok) throw /* plain-error: resolveSlotImages throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`图片下载失败：HTTP ${String(response.status)}`)
    const data = new Uint8Array(await response.arrayBuffer())
    if (data.byteLength === 0) throw /* plain-error: requireBaseUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('图片下载失败：内容为空')
    const mediaType = mediaTypeFromContentType(response.headers.get('content-type')) ?? 'image/png'
    const name = displayNameFromUrl(providerUrl)
    return await this.ctx.attachments.saveImage({
      data,
      mediaType,
      ...name === undefined ? {} : { name },
    })
  }

  /**
   * Resolve shared or per-slot references to vendor-ready URLs. Attachment
   * bytes are encoded once per `attachmentId` and reused across slots.
   * @param request - the validated generate request.
   * @param signal - hard-cancel signal forwarded to attachment reads.
   * @returns one URL list per variant slot.
   */
  private async resolveSlotImages(
    request: ImageGenerationRequest,
    signal: AbortSignal | undefined,
  ): Promise<readonly (readonly string[])[]> {
    const cache = new Map<string, Promise<string>>()
    const maxBytes = this.ctx.attachments.imageLimits.maxImageBytes
    const resolveOne = (reference: ReferenceImage): Promise<string> => {
      if (typeof reference === 'string') {
        return isFetchableImageUrl(reference)
          ? Promise.resolve(reference)
          : readLocalImageReference(reference, maxBytes, signal)
      }
      const hit = cache.get(reference.attachmentId)
      if (hit !== undefined) return hit
      const pending = this.ctx.attachments.readImage(reference, signal).then(stored =>
        `data:${stored.ref.mediaType};base64,${Buffer.from(stored.data).toString('base64')}`)
      cache.set(reference.attachmentId, pending)
      return pending
    }
    if (request.slotReferenceImages !== undefined) {
      return Promise.all(request.slotReferenceImages.map(list => Promise.all(list.map(resolveOne))))
    }
    const shared = await Promise.all((request.referenceImages ?? []).map(resolveOne))
    return Array.from({ length: request.variants }, () => shared)
  }

  /** Fail loud at call time when the vendor base URL is unconfigured. */
  private requireBaseUrl(): string {
    if (this.resolved.baseUrl === undefined || this.resolved.baseUrl.length === 0) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image-generation: baseUrl is not configured; set the image-generation baseUrl config (deployments use MONO_IMAGE_BASE_URL)')
    }
    return this.resolved.baseUrl
  }

  /** Fail loud at call time when no API key resolves; there is no built-in key. */
  private resolveApiKey(): string {
    const apiKey = this.configuredApiKey()
    if (apiKey !== undefined) return apiKey
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image-generation: missing API key; set ${this.resolved.apiKeyEnv} or the image-generation apiKey config`)
  }

  private configuredApiKey(): string | undefined {
    return this.resolved.apiKey?.trim() || process.env[this.resolved.apiKeyEnv]?.trim() || undefined
  }
}

export default ImageGenerationService
