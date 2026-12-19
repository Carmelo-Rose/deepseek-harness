/** Model-aware video admission, media encoding, and durable MP4 storage. */
import { Buffer } from 'node:buffer'
import { setTimeout as wait } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { errorChain, HarnessError } from '@deepseek-ai/dsh-llm'
import { generateVideoUrl, isVideoTransportFailure } from './grsai.ts'
import type { VideoTrace } from './diagnostics.ts'
import { configuredVideoModels, videoModel } from './models.ts'
import type { VideoAspectRatio, VideoInputMode, VideoModelId, VideoResolution } from './models.ts'

export type { VideoAspectRatio, VideoResolution } from './models.ts'
/** Canonical ratios accepted by supported video models. */
export const VIDEO_ASPECT_RATIOS = ['16:9', '9:16', '21:9', '4:3', '1:1', '3:4'] as const
/** Resolutions accepted by supported video models. */
export const VIDEO_RESOLUTIONS = ['480p', '720p', '768p', '1080p'] as const
const REPLY_TYPES = ['json', 'async'] as const
/** Connection attempts for one idempotent MP4 download, including the first. */
const DOWNLOAD_TRANSPORT_ATTEMPTS = 3

/** Video provider configuration. */
export interface Config {
  /** Prompt feature required to expose the model tool; omission registers normally. */
  toolFeature?: string
  /** Complete GrsAI generation endpoint. */
  baseUrl?: string
  /** Complete GrsAI asynchronous-result endpoint. */
  resultUrl?: string
  /** Literal API key, taking precedence over apiKeyEnv. */
  apiKey?: string
  /** Environment variable containing the video-provider credential. */
  apiKeyEnv?: string
  /** Default supported model; must appear in enabledModels. */
  model?: string
  /** Distinct supported model IDs available to callers. */
  enabledModels?: string[]
  /** Vendor response mode; async polls for the result. */
  replyType?: typeof REPLY_TYPES[number]
  /** Generation budget in milliseconds; async direct and tool calls add the submission budget. */
  timeoutMs?: number
  /** Maximum time to submit and receive a provider response in milliseconds. */
  submissionTimeoutMs?: number
  /** Delay between asynchronous result reads in milliseconds. */
  pollIntervalMs?: number
  /** Maximum bytes downloaded for one generated MP4. */
  maxVideoBytes?: number
  /** Maximum source-video bytes admitted by the hat-remake workflow. */
  maxSourceBytes?: number
  /** Maximum source MP4 bytes admitted for Wan video references. */
  maxReferenceVideoBytes?: number
  /** Maximum complete JSON request bytes after base64 encoding. */
  maxRequestBytes?: number
  /** FFmpeg executable resolved in the subprocess provider's execution world. */
  ffmpegCommand?: string
  /** FFprobe executable resolved in the subprocess provider's execution world. */
  ffprobeCommand?: string
  /** Register generate_video; false mounts only the direct videoGeneration Remote. */
  registerTool?: boolean
}

/** Schemastery defaults for video deployment settings. */
export const Config: Schema<Config> = z.object({
  toolFeature: z.string().min(1).description('Prompt feature required to expose the model tool; omission registers normally.'),
  baseUrl: z.string().default('https://grsai.dakka.com.cn/v1/api/generate').description('Complete GrsAI video generation endpoint.'),
  resultUrl: z.string().default('https://grsai.dakka.com.cn/v1/api/result').description('Complete asynchronous-result endpoint.'),
  apiKey: z.string().description('Literal API key; overrides apiKeyEnv.'),
  apiKeyEnv: z.string().default('MONO_IMAGE_API_KEY').description('Environment variable containing the API key.'),
  model: z.string().default('minimax-h3').description('Default enabled video model.'),
  enabledModels: z.array(z.string()).default(['minimax-h3', 'wan-3.0']).description('Distinct supported model IDs available to callers.'),
  replyType: z.union([...REPLY_TYPES]).default('async').description('Vendor response mode.'),
  timeoutMs: z.number().step(1).min(1).default(20 * 60_000).description('Generation budget; async direct and tool calls add the submission budget.'),
  submissionTimeoutMs: z.number().step(1).min(1).default(120_000).description('Maximum time for submission and its response.'),
  pollIntervalMs: z.number().step(1).min(1).default(5_000).description('Delay between result requests.'),
  maxVideoBytes: z.number().step(1).min(12).default(512 * 1024 * 1024).description('Maximum downloaded MP4 bytes.'),
  maxSourceBytes: z.number().step(1).min(12).default(100 * 1024 * 1024).description('Maximum hat-remake source-video bytes.'),
  maxReferenceVideoBytes: z.number().step(1).min(12).default(32 * 1024 * 1024).description('Maximum uploaded Wan reference MP4 bytes.'),
  maxRequestBytes: z.number().step(1).min(1).default(128 * 1024 * 1024).description('Maximum complete JSON request bytes after base64 encoding.'),
  ffmpegCommand: z.string().default('ffmpeg').description('FFmpeg executable for the hat-remake workflow.'),
  ffprobeCommand: z.string().default('ffprobe').description('FFprobe executable for the hat-remake workflow.'),
  registerTool: z.boolean().default(true).description('Register generate_video; false keeps only the videoGeneration Remote.'),
})

/** Configuration after schema defaulting. */
export type ResolvedConfig = Required<Omit<Config, 'apiKey' | 'toolFeature'>> & Pick<Config, 'apiKey' | 'toolFeature'>

/** Tool arguments; omitted settings are resolved against the selected model. */
export interface GenerateVideoArgs {
  prompt: string
  model?: string
  aspectRatio?: VideoAspectRatio
  resolution?: VideoResolution
  duration?: number
  seed?: number
  promptSkill?: boolean
  inputMode?: VideoInputMode
  referenceImageUrls?: string[]
  referenceAudioUrls?: string[]
  firstFrame?: string
  lastFrame?: string
  referenceVideoAttachmentId?: string
  startSeconds?: number
  requireAudio?: boolean
}

/** Resolved request metadata retained without encoded media. */
export interface VideoOutputSettings {
  model: VideoModelId
  prompt: string
  aspectRatio: VideoAspectRatio
  resolution: VideoResolution
  duration: number
  inputMode: VideoInputMode
  seed?: number
  promptSkill?: boolean
}
/** Canonical output of one generation. */
export interface GenerateVideoValue extends VideoOutputSettings {
  video: FileAttachmentRef
}
/** GrsAI request fields before vendor-specific ratio encoding. */
export interface VideoRequest extends VideoOutputSettings {
  images?: string[]
  audios?: string[]
  firstFrame?: string
  lastFrame?: string
  videos?: Array<{ url: string; startSeconds: number; requireAudio: boolean }>
}

/**
 * Report credential presence without exposing a secret to the client.
 * @param config - provider credential configuration.
 * @returns whether a nonblank credential is configured.
 */
export function videoConfigured(config: ResolvedConfig): boolean {
  return Boolean(config.apiKey?.trim() || process.env[config.apiKeyEnv]?.trim())
}

/**
 * Reject missing configuration before paid reference preparation.
 * @param config - resolved deployment settings.
 */
export function assertVideoConfigured(config: ResolvedConfig): void {
  configuredVideoModels(config)
  if (!videoConfigured(config)) throw /* plain-error: assertVideoConfigured throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`tool-generate-video: missing API key; configure apiKey or ${config.apiKeyEnv}`)
}

function validateReferences(name: string, values: readonly string[], limit: number): void {
  if (values.length > limit) throw /* plain-error: validateReferences throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: ${name} accepts at most ${String(limit)} items`)
  for (const value of values) {
    if (!/^(?:https?:\/\/|data:)/u.test(value)) throw /* plain-error: validateReferences throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: ${name} items must be http(s) or data URLs`)
  }
}

/**
 * Resolve model defaults and validate all settings before provider I/O.
 * @param args - requested video parameters.
 * @param config - deployment's enabled models and default.
 * @returns complete settings and explicit public media references.
 */
export function resolveRequest(args: GenerateVideoArgs, config: Pick<ResolvedConfig, 'model' | 'enabledModels'>): VideoRequest {
  const models = configuredVideoModels(config)
  const model = models.find(value => value.id === (args.model ?? config.model))
  if (model === undefined) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: requested model is not enabled')
  const prompt = args.prompt.trim()
  if (!prompt) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: prompt must not be blank')
  const aspectRatio = args.aspectRatio ?? model.defaults.aspectRatio
  if (!model.aspectRatios.includes(aspectRatio)) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: aspectRatio must be ${model.aspectRatios.join(', ')}`)
  const resolution = args.resolution ?? model.defaults.resolution
  const range = model.resolutions.find(value => value.id === resolution)
  if (range === undefined) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: unsupported resolution for ${model.displayName}`)
  const duration = args.duration ?? model.defaults.duration
  if (!Number.isInteger(duration) || duration < range.minSeconds || duration > range.maxSeconds) {
    throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: ${resolution} duration must be an integer from ${String(range.minSeconds)} through ${String(range.maxSeconds)}`)
  }
  if (args.seed !== undefined && !Number.isSafeInteger(args.seed)) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: seed must be an integer')
  if (args.promptSkill !== undefined && !model.promptSkill) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: promptSkill is not supported by this model')
  let inputMode = args.inputMode
  if (inputMode === undefined) {
    if (args.referenceVideoAttachmentId !== undefined) inputMode = 'video-reference'
    else if (args.firstFrame !== undefined || args.lastFrame !== undefined) inputMode = 'frames'
    else inputMode = 'references'
  }
  if (!model.inputModes.includes(inputMode)) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: this model does not support the selected material mode')
  const images = args.referenceImageUrls ?? []
  const audios = args.referenceAudioUrls ?? []
  validateReferences('referenceImageUrls', images, model.maxImages)
  validateReferences('referenceAudioUrls', audios, model.maxAudios)
  if (inputMode === 'frames') {
    if (images.length || audios.length || args.referenceVideoAttachmentId !== undefined) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: frames cannot be combined with reference materials')
    if ((args.firstFrame === undefined) !== (args.lastFrame === undefined)) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: both firstFrame and lastFrame are required')
    if (args.firstFrame !== undefined && args.lastFrame !== undefined) validateReferences('frames', [args.firstFrame, args.lastFrame], 2)
  } else if (args.firstFrame !== undefined || args.lastFrame !== undefined) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: frame inputs require frames mode')
  if (inputMode === 'video-reference') {
    if (audios.length) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: video reference mode does not accept separate audio references')
    if (!Number.isFinite(args.startSeconds ?? 0) || (args.startSeconds ?? 0) < 0) throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: startSeconds must be finite and nonnegative')
  } else if (args.referenceVideoAttachmentId !== undefined || args.startSeconds !== undefined || args.requireAudio !== undefined) {
    throw /* plain-error: resolveRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: video options require video-reference mode')
  }
  return {
    model: model.id, prompt, aspectRatio, resolution, duration, inputMode,
    ...(args.seed === undefined ? {} : { seed: args.seed }),
    ...(model.promptSkill ? { promptSkill: args.promptSkill ?? true } : {}),
    ...(images.length ? { images } : {}), ...(audios.length ? { audios } : {}),
    ...(args.firstFrame === undefined || args.lastFrame === undefined ? {} : { firstFrame: args.firstFrame, lastFrame: args.lastFrame }),
  }
}

async function imageDataUrl(ctx: Context, ref: ImageAttachmentRef, signal: AbortSignal): Promise<string> {
  const stored = await ctx.attachments.readImage(ref, signal)
  return `data:${stored.ref.mediaType};base64,${Buffer.from(stored.data).toString('base64')}`
}

async function videoDataUrl(ctx: Context, ref: FileAttachmentRef, config: ResolvedConfig, signal: AbortSignal): Promise<string> {
  if (!/\.mp4$/iu.test(ref.name)) throw /* plain-error: videoDataUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: reference video must be an MP4 file')
  const limit = Math.min(config.maxReferenceVideoBytes, Math.floor(config.maxRequestBytes / 4) * 3)
  if (ref.bytes > limit) throw /* plain-error: videoDataUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: reference video exceeds the configured byte limit')
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of ctx.attachments.readFileStream(ref, signal)) {
    signal.throwIfAborted()
    bytes += chunk.byteLength
    if (bytes > limit) throw /* plain-error: videoDataUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: reference video exceeds the configured byte limit')
    chunks.push(chunk)
  }
  const data = Buffer.concat(chunks)
  if (data.length < 12 || data.toString('ascii', 4, 8) !== 'ftyp') throw /* plain-error: videoDataUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: reference video is not an MP4 file')
  return `data:video/mp4;base64,${data.toString('base64')}`
}

async function fetchVideo(url: string, signal: AbortSignal, pauseMs: number, trace?: VideoTrace): Promise<Response> {
  for (let retries = DOWNLOAD_TRANSPORT_ATTEMPTS - 1; ; retries--) {
    try {
      return await fetch(url, { redirect: 'follow', signal })
    } catch (error) {
      signal.throwIfAborted()
      if (retries === 0 || !isVideoTransportFailure(error)) {
        throw new HarnessError(`generate_video: video download failed: ${errorChain(error)}`, 'VIDEO_DOWNLOAD_FAILED', { cause: error })
      }
      await trace?.('downloading', undefined, error)
    }
    await wait(pauseMs, undefined, { signal })
  }
}

async function *videoChunks(response: Response, maxBytes: number): AsyncIterable<Uint8Array> {
  const body = response.body
  if (!response.ok || body === null) throw /* plain-error: videoChunks throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: video download failed with HTTP ${String(response.status)}`)
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) throw /* plain-error: videoChunks throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: video exceeds the ${String(maxBytes)} byte download limit`)
  const reader = body.getReader()
  let bytes = 0
  let prefix = new Uint8Array()
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > maxBytes) throw /* plain-error: videoChunks throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: video exceeds the ${String(maxBytes)} byte download limit`)
      if (prefix.byteLength < 12) {
        const combined = new Uint8Array(prefix.byteLength + next.value.byteLength)
        combined.set(prefix)
        combined.set(next.value, prefix.byteLength)
        prefix = combined
        if (prefix.byteLength < 12) continue
        if (String.fromCharCode(...prefix.slice(4, 8)) !== 'ftyp') throw /* plain-error: videoChunks throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: downloaded result is not an MP4 file')
        yield prefix
      } else yield next.value
    }
    if (bytes < 12) throw /* plain-error: videoChunks throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: downloaded result is not an MP4 file')
  } finally { reader.releaseLock() }
}

/**
 * Generate and persist one MP4 without exposing vendor URLs as durable output.
 * @param ctx - attachment owner.
 * @param config - resolved deployment settings.
 * @param args - requested settings and explicit media URLs.
 * @param references - admitted images or the ordered first/last frame pair.
 * @param signal - cancellation for encoding, submission, polling and download. Download connection failures allow up to three attempts.
 * @param sourceVideo - Session-authorized reference video.
 * @param trace - backend-only progress reporter.
 * @returns resolved settings and the generated durable attachment.
 */
export async function generateVideo(ctx: Context, config: ResolvedConfig, args: GenerateVideoArgs,
  references: readonly ImageAttachmentRef[], signal: AbortSignal, sourceVideo?: FileAttachmentRef,
  trace?: VideoTrace): Promise<GenerateVideoValue> {
  await trace?.('preparing')
  assertVideoConfigured(config)
  const apiKey = config.apiKey?.trim() || process.env[config.apiKeyEnv]?.trim()
  if (!apiKey) throw /* plain-error: generateVideo throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`tool-generate-video: missing API key; configure apiKey or ${config.apiKeyEnv}`)
  const request = resolveRequest(args, config)
  if (request.inputMode === 'frames') {
    if (request.firstFrame === undefined) {
      const [firstFrame, lastFrame] = references
      if (references.length !== 2 || firstFrame === undefined || lastFrame === undefined) {
        throw /* plain-error: generateVideo throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: both firstFrame and lastFrame are required')
      }
      request.firstFrame = await imageDataUrl(ctx, firstFrame, signal)
      request.lastFrame = await imageDataUrl(ctx, lastFrame, signal)
    } else if (references.length) throw /* plain-error: generateVideo throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: explicit frames cannot be combined with attached images')
  } else if (args.referenceImageUrls === undefined && references.length) {
    if (references.length > videoModel(request.model).maxImages) throw /* plain-error: generateVideo throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: too many reference images')
    request.images = await Promise.all(references.map(ref => imageDataUrl(ctx, ref, signal)))
  }
  if (request.inputMode === 'video-reference') {
    if (sourceVideo === undefined) throw /* plain-error: generateVideo throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: reference video is required')
    request.videos = [{ url: await videoDataUrl(ctx, sourceVideo, config, signal),
      startSeconds: args.startSeconds ?? 0, requireAudio: args.requireAudio ?? false }]
  } else if (sourceVideo !== undefined) throw /* plain-error: generateVideo throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: reference video requires video-reference mode')
  const temporaryUrl = await generateVideoUrl(config, apiKey, request, signal, trace)
  await trace?.('downloading')
  const response = await fetchVideo(temporaryUrl, signal, config.pollIntervalMs, trace)
  const video = await ctx.attachments.saveFileStream({ data: videoChunks(response, config.maxVideoBytes), name: `${request.model}.mp4`, signal })
  await trace?.('completed')
  return {
    model: request.model, prompt: request.prompt, aspectRatio: request.aspectRatio,
    resolution: request.resolution, duration: request.duration, inputMode: request.inputMode,
    ...(request.seed === undefined ? {} : { seed: request.seed }),
    ...(request.promptSkill === undefined ? {} : { promptSkill: request.promptSkill }), video,
  }
}
