/**
 * Model-facing `generate_video` tool for the MiniMax H3 video API. The tool
 * submits one asynchronous generation job, polls to a terminal state, and
 * commits the returned MP4 to the attachment store before exposing it to the
 * model or UI. Vendor URLs never become durable session data.
 * @module @deepseek-ai/dsh-tool-generate-video
 */

import { Buffer } from 'node:buffer'
import { setTimeout as wait } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Aspect ratios accepted by MiniMax H3. */
export const VIDEO_ASPECT_RATIOS = ['landscape', 'portrait'] as const
/** Output resolutions accepted by MiniMax H3. */
export const VIDEO_RESOLUTIONS = ['480p', '768p', '1080p'] as const
const REPLY_TYPES = ['json', 'async'] as const

/** MiniMax H3 aspect ratio. */
export type VideoAspectRatio = typeof VIDEO_ASPECT_RATIOS[number]
/** MiniMax H3 output resolution. */
export type VideoResolution = typeof VIDEO_RESOLUTIONS[number]

/** Cordis plugin name. */
export const name = 'tool-generate-video'
/** Services required before the tool can register. */
export const inject = ['attachments', 'tools']

/** Configuration for the `generate_video` tool. */
export interface Config {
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
  /** Vendor response mode; asynchronous polling is the default. */
  replyType?: typeof REPLY_TYPES[number]
  /** Whole tool-call budget in milliseconds. */
  timeoutMs?: number
  /** Delay between asynchronous result requests in milliseconds. */
  pollIntervalMs?: number
  /** Maximum downloaded MP4 size. */
  maxVideoBytes?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  baseUrl: z.string().default('https://grsai.dakka.com.cn/v1/api/generate').description('Complete MiniMax H3 generation endpoint.'),
  resultUrl: z.string().default('https://grsai.dakka.com.cn/v1/api/result').description('Complete asynchronous-result endpoint.'),
  apiKey: z.string().description('Literal API key; overrides apiKeyEnv when present.'),
  apiKeyEnv: z.string().default('MONO_IMAGE_API_KEY').description('Environment variable containing the API key.'),
  model: z.string().default('minimax-h3').description('Vendor model identifier.'),
  replyType: z.union([...REPLY_TYPES]).default('async').description('Vendor response mode.'),
  timeoutMs: z.number().default(20 * 60_000).description('Whole tool-call budget in milliseconds.'),
  pollIntervalMs: z.number().default(5_000).description('Delay between asynchronous result requests in milliseconds.'),
  maxVideoBytes: z.number().default(512 * 1024 * 1024).description('Maximum downloaded MP4 size.'),
})

type ResolvedConfig = Required<Pick<Config,
  'baseUrl' | 'resultUrl' | 'apiKeyEnv' | 'model' | 'replyType' | 'timeoutMs' | 'pollIntervalMs' | 'maxVideoBytes'
>> & Pick<Config, 'apiKey'>

/** Model arguments for one video generation. */
export interface GenerateVideoArgs {
  /** Generation prompt. */
  prompt: string
  /** Output orientation; defaults to landscape. */
  aspectRatio?: VideoAspectRatio
  /** Output resolution; defaults to 768p. */
  resolution?: VideoResolution
  /** Duration in seconds. 1080p supports at most 10 seconds; other resolutions support 15. */
  duration?: number
  /** Optional deterministic vendor seed. */
  seed?: number
  /** Optional image references. Omit to reuse recent user-attached images. */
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
  code?: number
  msg?: string
  data?: {
    id?: string
    status?: string
    error?: string
    results?: Array<{ url?: string }>
  }
}

interface VideoRequest {
  prompt: string
  aspectRatio: VideoAspectRatio
  resolution: VideoResolution
  duration: number
  seed?: number
  images?: string[]
  audios?: string[]
}

/** Resolve and validate the API key at plugin load. */
function resolveApiKey(config: ResolvedConfig): string {
  const key = config.apiKey?.trim() || process.env[config.apiKeyEnv]?.trim()
  if (key === undefined || key.length === 0) {
    throw new Error(`tool-generate-video: missing API key; configure apiKey or ${config.apiKeyEnv}`)
  }
  return key
}

/** Return recent user image references in chronological order. */
function latestUserImageRefs(exec: ToolRunContext, limit: number): ImageAttachmentRef[] {
  const messages = exec.agent?.session.deriveMessages()
  if (messages === undefined) return []
  const refs: ImageAttachmentRef[] = []
  for (let index = messages.length - 1; index >= 0 && refs.length < limit; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'user') continue
    for (let blockIndex = message.content.length - 1; blockIndex >= 0 && refs.length < limit; blockIndex -= 1) {
      const block = message.content[blockIndex]
      if (block?.type === 'image') refs.unshift(block.attachment)
    }
  }
  return refs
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

/** Resolve defaults and reject argument combinations the vendor cannot serve. */
function resolveRequest(args: GenerateVideoArgs): VideoRequest {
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
  let value: VendorResponse
  try {
    value = await response.json() as VendorResponse
  } catch (error) {
    throw new Error(`generate_video: vendor returned invalid JSON: ${String(error)}`)
  }
  if (!response.ok || (value.code !== undefined && value.code !== 0 && value.code !== 200)) {
    throw new Error(`generate_video: vendor HTTP ${String(response.status)}: ${value.msg ?? value.data?.error ?? 'request failed'}`)
  }
  return value
}

/** Extract the first completed video URL, if present. */
function resultUrl(value: VendorResponse): string | undefined {
  const url = value.data?.results?.find(result => typeof result.url === 'string')?.url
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
    const status = value.data?.status
    if (status === 'failed' || status === 'violation') {
      throw new Error(`generate_video: vendor ${status}: ${value.data?.error ?? value.msg ?? 'generation failed'}`)
    }
  }
  throw new Error(`generate_video: timed out waiting for vendor job ${id}`)
}

/** Submit one vendor generation request and return its temporary MP4 URL. */
async function generateVideoUrl(
  config: ResolvedConfig,
  apiKey: string,
  request: VideoRequest,
  signal: AbortSignal,
): Promise<string> {
  const value = await readVendorResponse(await fetch(config.baseUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...request, model: config.model, replyType: config.replyType }),
    signal,
  }))
  const completed = resultUrl(value)
  if (completed !== undefined) return completed
  const id = value.data?.id
  if (id === undefined || id.length === 0) {
    throw new Error(`generate_video: vendor response contained neither a video URL nor a job id: ${value.msg ?? 'unknown response'}`)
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
 * Compact model-visible summary of one generated video.
 * @param value - resolved video settings and durable file name.
 * @returns one Chinese summary line for the tool result.
 */
export function summaryText(value: Pick<GenerateVideoValue, 'aspectRatio' | 'resolution' | 'duration'> & {
  video: { name: string }
}): string {
  const orientation = value.aspectRatio === 'portrait' ? '竖屏' : '横屏'
  return `已生成视频：${String(value.duration)} 秒 · ${value.resolution} · ${orientation} · ${value.video.name}`
}

/** Register `generate_video` into the model tool registry. */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  ctx.tools.register(defineTool({
    name: 'generate_video',
    description: '调用 MiniMax H3 生成短视频。prompt 必填；aspectRatio 可选（landscape/portrait，默认 landscape）；'
      + 'resolution 可选（480p/768p/1080p，默认 768p）；duration 可选（默认 5 秒，480p/768p 最多 15 秒，1080p 最多 10 秒）；'
      + 'referenceImageUrls 最多 9 个，可省略并自动复用最近的用户附图；referenceAudioUrls 最多 3 个。生成通常需要数分钟。',
    parameters: {
      prompt: { type: 'string', required: true, description: 'Video prompt; Chinese or English.' },
      aspectRatio: { type: 'string', enum: [...VIDEO_ASPECT_RATIOS], description: 'Output orientation. Defaults to landscape.' },
      resolution: { type: 'string', enum: [...VIDEO_RESOLUTIONS], description: 'Output resolution. Defaults to 768p.' },
      duration: { type: 'number', description: 'Duration in whole seconds. Defaults to 5.' },
      seed: { type: 'number', description: 'Optional deterministic vendor seed.' },
      referenceImageUrls: { type: 'array', items: { type: 'string' }, description: 'Optional image http(s) or data URLs, at most 9.' },
      referenceAudioUrls: { type: 'array', items: { type: 'string' }, description: 'Optional audio http(s) or data URLs, at most 3.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          prompt: { type: 'string', required: true },
          aspectRatio: { type: 'string', enum: [...VIDEO_ASPECT_RATIOS], required: true },
          resolution: { type: 'string', enum: [...VIDEO_RESOLUTIONS], required: true },
          duration: { type: 'number', required: true },
          video: {
            type: 'object',
            additionalProperties: false,
            required: true,
            properties: {
              attachmentId: { type: 'string', required: true },
              name: { type: 'string', required: true },
              bytes: { type: 'number', required: true },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: summaryText(value) }],
      presentationMeta: (_args, value) => ({
        aspectRatio: value.aspectRatio,
        resolution: value.resolution,
        duration: value.duration,
        files: [value.video],
      }),
    },
    timeoutMs: resolved.timeoutMs,
    isConcurrencySafe: () => true,
    presentCall: args => ({
      card: 'generic',
      title: '生成视频',
      kind: 'other',
      rawInput: args.prompt.length > 80 ? `${args.prompt.slice(0, 80)}…` : args.prompt,
    }),
    presentResult: (_args, result) => ({
      card: 'generic',
      title: '生成视频结果',
      content: result.content,
    }),
    async execute(args: GenerateVideoArgs, exec: ToolRunContext): Promise<GenerateVideoValue> {
      const apiKey = resolveApiKey(resolved)
      const request = resolveRequest(args)
      if (args.referenceImageUrls === undefined) {
        const refs = latestUserImageRefs(exec, 9)
        if (refs.length > 0) request.images = await Promise.all(refs.map(ref => imageDataUrl(ctx, ref, exec.signal)))
      }
      const temporaryUrl = await generateVideoUrl(resolved, apiKey, request, exec.signal)
      const response = await fetch(temporaryUrl, { redirect: 'follow', signal: exec.signal })
      const video = await ctx.attachments.saveFileStream({
        data: videoChunks(response, resolved.maxVideoBytes),
        name: `${resolved.model}.mp4`,
        signal: exec.signal,
      })
      return {
        prompt: request.prompt,
        aspectRatio: request.aspectRatio,
        resolution: request.resolution,
        duration: request.duration,
        video,
      }
    },
  }))
}
