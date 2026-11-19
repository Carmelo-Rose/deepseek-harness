/** Shared MiniMax H3 request, polling, and durable-download implementation. */

import { Buffer } from 'node:buffer'
import { setTimeout as wait } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'

/** Aspect ratios accepted by MiniMax H3. */
export const VIDEO_ASPECT_RATIOS = ['landscape', 'portrait'] as const
/** Output resolutions accepted by MiniMax H3. */
export const VIDEO_RESOLUTIONS = ['480p', '768p', '1080p'] as const
const REPLY_TYPES = ['json', 'async'] as const

/** MiniMax H3 aspect ratio. */
export type VideoAspectRatio = typeof VIDEO_ASPECT_RATIOS[number]
/** MiniMax H3 output resolution. */
export type VideoResolution = typeof VIDEO_RESOLUTIONS[number]

/** Selectable video generation model exposed to Studio clients. */
export interface VideoModelOption {
  /** Vendor model identifier sent to the generation endpoint. */
  readonly id: string
  /** Display name rendered in Studio model pickers. */
  readonly label: string
}

/**
 * Derive a readable display label for a default vendor model identifier.
 * @param id - configured vendor model id.
 * @returns human-readable model label.
 */
export function defaultVideoModelLabel(id: string): string {
  if (id === 'minimax-h3') return 'MiniMax H3'
  if (id === 'seedance-2.5') return 'Seedance 2.5'
  return id
}

/** Configuration for the `generate_video` tool. */
export interface Config {
  /** Prompt feature that exposes the model tool only to its requesting Agent turn. Omission registers normally. */
  toolFeature?: string
  /** Complete vendor generation endpoint. */
  baseUrl?: string
  /** Complete vendor asynchronous-result endpoint. */
  resultUrl?: string
  /** Literal API key; takes precedence over `apiKeyEnv`. */
  apiKey?: string
  /** Environment variable containing the API key. */
  apiKeyEnv?: string
  /** Vendor model identifier. */
  model?: string
  /** Optional catalog of selectable Studio video models; defaults to `[model]`. */
  models?: VideoModelOption[]
  /** Vendor response mode; asynchronous polling is the default. */
  replyType?: typeof REPLY_TYPES[number]
  /** Whole tool-call budget in milliseconds. */
  timeoutMs?: number
  /** Delay between asynchronous result requests in milliseconds. */
  pollIntervalMs?: number
  /** Maximum downloaded MP4 size. */
  maxVideoBytes?: number
  /** Largest source file admitted by the hat-reference template. */
  maxSourceBytes?: number
  /** Executables resolved in the mounted subprocess provider's execution world. */
  ffmpegCommand?: string
  /** FFprobe executable resolved in the mounted subprocess execution world. */
  ffprobeCommand?: string
  /**
   * When false, mount only the `videoGeneration` Remote (composer / direct jobs)
   * and leave the model-facing `generate_video` tool unregistered. Defaults to
   * true. The Web bundle sets false for direct generation; product overlays
   * may set true with toolFeature to require an explicit feature prompt.
   */
  registerTool?: boolean
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  toolFeature: z.string().min(1).description('Prompt feature required to expose the model tool; omission registers normally.'),
  baseUrl: z.string().default('https://grsai.dakka.com.cn/v1/api/generate').description('Complete MiniMax H3 generation endpoint.'),
  resultUrl: z.string().default('https://grsai.dakka.com.cn/v1/api/result').description('Complete asynchronous-result endpoint.'),
  apiKey: z.string().description('Literal API key; overrides apiKeyEnv when present.'),
  apiKeyEnv: z.string().default('MONO_IMAGE_API_KEY').description('Environment variable containing the API key.'),
  model: z.string().default('minimax-h3').description('Vendor model identifier.'),
  models: z.array(z.object({
    id: z.string().min(1).description('Vendor model identifier.'),
    label: z.string().min(1).description('Display label shown in Studio model pickers.'),
  })).description('Optional selectable Studio video models; defaults to the primary model.'),
  replyType: z.union([...REPLY_TYPES]).default('async').description('Vendor response mode.'),
  timeoutMs: z.number().step(1).min(1).default(20 * 60_000).description('Whole tool-call budget in milliseconds.'),
  pollIntervalMs: z.number().step(1).min(1).default(5_000).description('Delay between asynchronous result requests in milliseconds.'),
  maxVideoBytes: z.number().step(1).min(12).default(512 * 1024 * 1024).description('Maximum downloaded MP4 size.'),
  maxSourceBytes: z.number().step(1).min(12).default(100 * 1024 * 1024).description('Maximum source-video bytes for the hat-reference template.'),
  ffmpegCommand: z.string().default('ffmpeg').description('FFmpeg executable for reference preparation and original-audio muxing.'),
  ffprobeCommand: z.string().default('ffprobe').description('FFprobe executable for source and preview inspection.'),
  registerTool: z.boolean().default(true).description('Register the model-facing generate_video tool; false keeps only the videoGeneration Remote.'),
})

/** Provider configuration after Schemastery has applied every default. */
export type ResolvedConfig = Required<Pick<Config,
  'baseUrl' | 'resultUrl' | 'apiKeyEnv' | 'model' | 'replyType' | 'timeoutMs' | 'pollIntervalMs' | 'maxVideoBytes' | 'maxSourceBytes' | 'ffmpegCommand' | 'ffprobeCommand' | 'registerTool'
>> & Pick<Config, 'apiKey' | 'toolFeature' | 'models'>

/**
 * Return the selectable Studio model catalog for a resolved provider configuration.
 * @param config - resolved provider settings.
 * @returns non-empty ordered model choices.
 */
export function configuredVideoModels(config: Pick<ResolvedConfig, 'model' | 'models'>): readonly VideoModelOption[] {
  if (config.models !== undefined && config.models.length > 0) return config.models
  return [{ id: config.model, label: defaultVideoModelLabel(config.model) }]
}

function resolveSelectedModel(config: Pick<ResolvedConfig, 'model' | 'models'>, requested?: string): string {
  const candidate = requested?.trim()
  if (candidate === undefined || candidate === '') return config.model
  const allowed = configuredVideoModels(config)
  if (candidate !== config.model && !allowed.some(option => option.id === candidate)) {
    throw new Error(`generate_video: unsupported model ${candidate}`)
  }
  return candidate
}

/** Model arguments for one video generation. */
export interface GenerateVideoArgs {
  /** Generation prompt. */
  prompt: string
  /** Optional model identifier from the configured Studio catalog; defaults to `config.model`. */
  model?: string | undefined
  /** Output orientation; defaults to landscape. */
  aspectRatio?: VideoAspectRatio
  /** Output resolution; defaults to 768p. */
  resolution?: VideoResolution
  /** Duration in seconds. 1080p supports at most 10 seconds; other resolutions support 15. */
  duration?: number
  /** Optional deterministic vendor seed. */
  seed?: number
  /** Optional image references. Omit to use images from the latest direct user message. */
  referenceImageUrls?: string[]
  /** Optional audio references. */
  referenceAudioUrls?: string[]
}

/** Canonical output recorded in the tool result. */
export interface GenerateVideoValue {
  /** Echoed generation prompt. */
  prompt: string
  /** Aspect ratio actually requested. */
  aspectRatio: VideoAspectRatio
  /** Resolution actually requested. */
  resolution: VideoResolution
  /** Duration actually requested. */
  duration: number
  /** Durable MP4 attachment. */
  video: FileAttachmentRef
}

interface VendorResponse {
  id?: string
  status?: string
  progress?: number
  error?: string | null
  results?: Array<{ url?: string }>
}

/** Resolved vendor request fields. */
export interface VideoRequest {
  prompt: string
  aspectRatio: VideoAspectRatio
  resolution: VideoResolution
  duration: number
  seed?: number
  images?: string[]
  audios?: string[]
}

/** Resolve the API key before admitting a vendor request. */
function resolveApiKey(config: ResolvedConfig): string {
  const key = config.apiKey?.trim() || process.env[config.apiKeyEnv]?.trim()
  if (key === undefined || key.length === 0) {
    throw new Error(`tool-generate-video: missing API key; configure apiKey or ${config.apiKeyEnv}`)
  }
  return key
}

/**
 * Reject missing video credentials before a consumer submits paid reference edits.
 * @param config - resolved video-provider settings.
 */
export function assertVideoConfigured(config: ResolvedConfig): void {
  resolveApiKey(config)
}

/** Convert a durable image into a data URL accepted by the vendor. */
async function imageDataUrl(ctx: Context, ref: ImageAttachmentRef, signal: AbortSignal): Promise<string> {
  const stored = await ctx.attachments.readImage(ref, signal)
  return `data:${stored.ref.mediaType};base64,${Buffer.from(stored.data).toString('base64')}`
}

/** Validate one URL or data URL list. */
function validateReferences(name: string, values: readonly string[], limit: number): void {
  if (values.length > limit) throw new Error(`generate_video: ${name} accepts at most ${String(limit)} items`)
  for (const value of values) {
    if (!/^(?:https?:\/\/|data:)/u.test(value)) {
      throw new Error(`generate_video: ${name} items must be http(s) or data URLs`)
    }
  }
}

/**
 * Resolve defaults and reject unsupported combinations before vendor I/O.
 * @param args - model or direct-Remote video arguments.
 * @returns complete vendor request settings.
 */
export function resolveRequest(args: GenerateVideoArgs): VideoRequest {
  const prompt = args.prompt.trim()
  if (prompt.length === 0) throw new Error('generate_video: prompt must not be blank')
  const aspectRatio = args.aspectRatio ?? 'landscape'
  if (!VIDEO_ASPECT_RATIOS.includes(aspectRatio)) {
    throw new Error(`generate_video: aspectRatio must be ${VIDEO_ASPECT_RATIOS.join(' or ')}`)
  }
  const resolution = args.resolution ?? '768p'
  if (!VIDEO_RESOLUTIONS.includes(resolution)) {
    throw new Error(`generate_video: resolution must be ${VIDEO_RESOLUTIONS.join(', ')}`)
  }
  const duration = args.duration ?? 5
  if (!Number.isInteger(duration) || duration < 1 || duration > 15) {
    throw new Error('generate_video: duration must be an integer from 1 through 15')
  }
  if (resolution === '1080p' && duration > 10) {
    throw new Error('generate_video: 1080p duration must not exceed 10 seconds')
  }
  if (args.seed !== undefined && !Number.isInteger(args.seed)) {
    throw new Error('generate_video: seed must be an integer')
  }
  const images = args.referenceImageUrls ?? []
  const audios = args.referenceAudioUrls ?? []
  validateReferences('referenceImageUrls', images, 9)
  validateReferences('referenceAudioUrls', audios, 3)
  return {
    prompt,
    aspectRatio,
    resolution,
    duration,
    ...(args.seed === undefined ? {} : { seed: args.seed }),
    ...(images.length === 0 ? {} : { images }),
    ...(audios.length === 0 ? {} : { audios }),
  }
}

/** Decode and validate one vendor JSON response. */
async function readVendorResponse(response: Response): Promise<VendorResponse> {
  let raw: unknown
  try {
    raw = await response.json()
  } catch (error) {
    throw new Error(`generate_video: vendor returned invalid JSON: ${String(error)}`)
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('generate_video: vendor response must be a JSON object')
  }
  const value = raw as Record<string, unknown>
  if ((value.id !== undefined && typeof value.id !== 'string')
    || (value.status !== undefined && typeof value.status !== 'string')
    || (value.error !== undefined && value.error !== null && typeof value.error !== 'string')
    || (value.results !== undefined && (!Array.isArray(value.results) || value.results.some((result: unknown) =>
      typeof result !== 'object' || result === null || ('url' in result && typeof result.url !== 'string'))))) {
    throw new Error('generate_video: vendor response has invalid task or result fields')
  }
  if (!response.ok) {
    throw new Error(`generate_video: vendor HTTP ${String(response.status)}: ${value.error ?? 'request failed'}`)
  }
  if (value.status === 'failed' || value.status === 'violation') {
    throw new Error(`generate_video: vendor ${value.status}: ${value.error ?? 'generation failed'}`)
  }
  return value
}

/** Extract the first completed video URL, if present. */
function resultUrl(value: VendorResponse): string | undefined {
  const url = value.results?.find(result => typeof result.url === 'string')?.url
  return url === undefined || !/^https?:\/\//u.test(url) ? undefined : url
}

/** Poll one asynchronous job until it returns a URL or a terminal failure. */
async function pollVideo(
  config: ResolvedConfig,
  apiKey: string,
  id: string,
  signal: AbortSignal,
): Promise<string> {
  const deadline = Date.now() + config.timeoutMs
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    await wait(config.pollIntervalMs, undefined, { signal })
    const url = new URL(config.resultUrl)
    url.searchParams.set('id', id)
    const value = await readVendorResponse(await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    }))
    const completed = resultUrl(value)
    if (completed !== undefined) return completed
    if (value.status === 'succeeded') {
      throw new Error('generate_video: completed vendor task has no downloadable video URL')
    }
  }
  throw new Error(`generate_video: timed out waiting for vendor job ${id}`)
}

/** Submit one vendor generation request and return its temporary MP4 URL. */
async function generateVideoUrl(
  config: ResolvedConfig,
  apiKey: string,
  model: string,
  request: VideoRequest,
  signal: AbortSignal,
): Promise<string> {
  const value = await readVendorResponse(await fetch(config.baseUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...request, model, replyType: config.replyType }),
    signal,
  }))
  const completed = resultUrl(value)
  if (completed !== undefined) return completed
  if (value.status === 'succeeded') throw new Error('generate_video: completed vendor task has no downloadable video URL')
  const id = value.id
  if (id === undefined || id.length === 0) {
    throw new Error(`generate_video: vendor response contained neither a video URL nor a job id: ${value.error ?? JSON.stringify(value)}`)
  }
  return pollVideo(config, apiKey, id, signal)
}

/** Stream a bounded MP4 download and reject obvious non-MP4 responses. */
async function *videoChunks(response: Response, maxBytes: number): AsyncIterable<Uint8Array> {
  const body = response.body
  if (!response.ok || body === null) throw new Error(`generate_video: video download failed with HTTP ${String(response.status)}`)
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`generate_video: video exceeds the ${String(maxBytes)} byte download limit`)
  }
  const reader = body.getReader()
  let bytes = 0
  let prefix = new Uint8Array()
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > maxBytes) throw new Error(`generate_video: video exceeds the ${String(maxBytes)} byte download limit`)
      if (prefix.byteLength < 12) {
        const combined = new Uint8Array(prefix.byteLength + next.value.byteLength)
        combined.set(prefix)
        combined.set(next.value, prefix.byteLength)
        prefix = combined
        if (prefix.byteLength < 12) continue
        if (String.fromCharCode(...prefix.slice(4, 8)) !== 'ftyp') {
          throw new Error('generate_video: downloaded result is not an MP4 file')
        }
        yield prefix
      } else {
        yield next.value
      }
    }
    if (bytes < 12) throw new Error('generate_video: downloaded result is not an MP4 file')
  } finally {
    reader.releaseLock()
  }
}

/**
 * Generate and persist one bounded MP4 through the configured GrsAI channel.
 * @param ctx - attachment owner.
 * @param config - validated provider configuration.
 * @param args - requested video settings and public references.
 * @param references - already-admitted images used when explicit image URLs are absent.
 * @param signal - cancellation shared by submission, polling, and download.
 * @returns resolved output settings and the durable MP4 reference.
 */
export async function generateVideo(
  ctx: Context, config: ResolvedConfig, args: GenerateVideoArgs,
  references: readonly ImageAttachmentRef[], signal: AbortSignal,
): Promise<GenerateVideoValue> {
  const apiKey = resolveApiKey(config)
  const selectedModel = resolveSelectedModel(config, args.model)
  const request = resolveRequest(args)
  if (args.referenceImageUrls === undefined && references.length > 0) {
    request.images = await Promise.all(references.map(ref => imageDataUrl(ctx, ref, signal)))
  }
  const temporaryUrl = await generateVideoUrl(config, apiKey, selectedModel, request, signal)
  const response = await fetch(temporaryUrl, { redirect: 'follow', signal })
  const video = await ctx.attachments.saveFileStream({
    data: videoChunks(response, config.maxVideoBytes),
    name: `${selectedModel}.mp4`,
    signal,
  })
  return {
    prompt: request.prompt,
    aspectRatio: request.aspectRatio,
    resolution: request.resolution,
    duration: request.duration,
    video,
  }
}
