/**
 * Model-facing `video_to_prompt` tool: reverse-engineers a video into a
 * bilingual shot-by-shot breakdown, a style summary, and one reusable
 * video-generation prompt, by calling a configurable OpenAI-compatible omni
 * `chat/completions` endpoint with a `video_url` content block.
 *
 * Stateless — nothing is appended to the session log beyond the tool-call
 * event the registry owns. Named exports preserve loader injection metadata.
 * @module @deepseek-ai/dsh-tool-video-to-prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-media-upload'
import type {} from '@deepseek-ai/dsh-video-resolve'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { instruction } from './prompt.ts'
import { parseVideoPrompt, type VideoPromptMeta } from './parse.ts'

export { VIDEO_OMNI_PROMPT, instruction } from './prompt.ts'
export {
  MAX_CELL_CHARS, MAX_SECTION_CHARS, MAX_SHOTS, MAX_STORYBOARD_CHARS, parseVideoPrompt,
  type VideoPromptMeta, type VideoShot,
} from './parse.ts'

/** Cordis plugin name. */
export const name = 'tool-video-to-prompt'
/** Services this plugin requires before it can register the tool. */
export const inject = ['tools']

/** OpenAI-compatible omni endpoint used when cordis.yml omits `baseUrl`. */
export const DEFAULT_VIDEO_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
/** Omni model name used when cordis.yml omits `model`. */
export const DEFAULT_VIDEO_MODEL = 'qwen3.5-omni-plus'

/**
 * Seconds added to the presigned URL's lifetime beyond this tool's own call
 * budget. The vendor fetches the URL from inside the completion request, so
 * the link only has to outlive that request — plus enough slack for a queued
 * fetch and for clock skew between us and the store.
 */
export const UPLOAD_URL_GRACE_SECONDS = 300

/**
 * Default ceiling on the encoded payload, in decimal bytes.
 *
 * This is the vendor's number, not a guess: DashScope caps a base64 video at
 * "10MB encoded" while the same models accept 2GB behind a public URL. Ten
 * decimal megabytes rather than ten mebibytes because reading the cap the
 * looser way would let a payload through that the vendor then rejects — a
 * failure the tool could have named itself, with the size and the workaround.
 */
export const DEFAULT_MAX_INLINE_BASE64_BYTES = 10_000_000

/**
 * Base64 inflates payload bytes by 4/3 plus padding and the `data:` preamble.
 * The ratio is a property of the encoding, not of a deployment, so it stays a
 * module constant while the gateway ceiling it is compared against is Config.
 */
export const BASE64_OVERHEAD_RATIO = 1.37

/** Container extension to media type for a locally read video. */
const EXTENSION_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
}

/** Plugin config for the `video_to_prompt` tool. */
export interface Config {
  /** OpenAI-compatible omni endpoint base URL; `/chat/completions` is appended. Defaults to the DashScope compatible-mode endpoint. */
  baseUrl?: string
  /**
   * Literal video-analysis API key. A non-empty value wins over `apiKeyEnv`;
   * omit it to read the environment variable. An explicit empty string
   * requires a non-empty environment variable.
   */
  apiKey?: string
  /** Environment variable holding the video-analysis API key. Defaults to `VIDEO_VISION_API_KEY`. */
  apiKeyEnv?: string
  /** Omni model name sent with the reverse-prompt inference request. Defaults to `qwen3.5-omni-plus`. */
  model?: string
  /** Request-body ceiling (bytes) for an inlined base64 video. Defaults to {@link DEFAULT_MAX_INLINE_BASE64_BYTES}. */
  maxInlineBase64Bytes?: number
  /** Cap (bytes) on a `videoPath` read, enforced by the filesystem service. Defaults to 100 MiB. */
  maxLocalBytes?: number
  /**
   * Cap (bytes) on a video handed to the `ctx.mediaUpload` seam. Only reachable
   * where that seam is mounted; without it the inline ceiling is the only
   * limit. Defaults to 100 MiB.
   */
  maxUploadBytes?: number
  /** Completion cap (tokens) for the bilingual three-section answer. Defaults to 4096. */
  maxTokens?: number
  /** Whole-call budget in milliseconds; attached as the tool's `timeoutMs`. Defaults to 180000. */
  timeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  baseUrl: z.string().default(DEFAULT_VIDEO_BASE_URL).description('OpenAI-compatible omni endpoint base URL; /chat/completions is appended.'),
  apiKey: z.string().description('Literal video-analysis API key. Non-empty wins over apiKeyEnv. Omit to use the environment variable.'),
  apiKeyEnv: z.string().default('VIDEO_VISION_API_KEY').description('Environment variable holding the video-analysis API key.'),
  model: z.string().default(DEFAULT_VIDEO_MODEL).description('Omni model name for the reverse-prompt inference request.'),
  maxInlineBase64Bytes: z.number().default(DEFAULT_MAX_INLINE_BASE64_BYTES).description('Request-body ceiling (bytes) for an inlined base64 video.'),
  maxLocalBytes: z.number().default(100 * 1024 * 1024).description('Cap (bytes) on a videoPath read.'),
  maxUploadBytes: z.number().default(100 * 1024 * 1024).description('Cap (bytes) on a video handed to the mediaUpload seam.'),
  maxTokens: z.number().default(4096).description('Completion cap (tokens) for the bilingual answer.'),
  timeoutMs: z.number().default(180_000).description('Whole-call budget in milliseconds.'),
})

/** Config after schemastery applies field defaults; `apiKey` stays omitted when unset. */
type ResolvedConfig = {
  baseUrl: string
  apiKey?: string
  apiKeyEnv: string
  model: string
  maxInlineBase64Bytes: number
  maxLocalBytes: number
  maxUploadBytes: number
  maxTokens: number
  timeoutMs: number
}

/** `video_to_prompt` tool arguments; exactly one source field is required. */
export interface VideoToPromptArgs {
  /** http(s) or data URL passed to the model verbatim. Mutually exclusive with `videoPath`. */
  videoUrl?: string
  /** Local path read through `ctx.fs` and inlined as a data URL. Mutually exclusive with `videoUrl`. */
  videoPath?: string
  /** Optional aspect to emphasize (e.g. 转场、音乐节奏、人物动作). */
  focus?: string
}

/** Reverse-engineered output of one `video_to_prompt` call. */
export interface VideoToPromptResult {
  /**
   * Compact source label on the canonical value and session event: an http(s)
   * URL, `本地视频`, or `data URL`. Never a `data:` payload.
   */
  video: string
  /** The complete bilingual answer, verbatim. */
  analysis: string
}

/** True when `url` is a vendor-fetchable video URL (remote http(s) or a data URL). */
function isFetchableVideoUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://') || url.startsWith('data:')
}

/**
 * Short label for session-persisted and UI payloads. An inlined video is a
 * megabyte-scale `data:` URL that is request-local: copying it into
 * `tool/result.meta` or a live result view would push that payload through the
 * WebSocket mux and leave the tool card loading.
 * @param args - the validated tool arguments.
 * @returns a compact label: the http(s) URL, `本地视频`, or `data URL`.
 */
function compactVideoRef(args: VideoToPromptArgs): string {
  const given = args.videoUrl
  if (given === undefined || given.length === 0) return '本地视频'
  if (given.startsWith('data:')) return 'data URL'
  return given
}

/**
 * Media type for a local video path, from its container extension.
 * @param path - the model-supplied local path.
 * @returns the `video/*` media type placed in the data URL.
 */
function mediaTypeForPath(path: string): string {
  const dot = path.lastIndexOf('.')
  const ext = dot === -1 ? '' : path.slice(dot + 1).toLowerCase()
  const mime = EXTENSION_MIME[ext]
  if (mime === undefined) {
    throw new Error(
      `video_to_prompt: unsupported video container ".${ext}"; supported: ${Object.keys(EXTENSION_MIME).join(', ')}`,
    )
  }
  return mime
}

/**
 * Human-readable mebibyte figure for a byte count, to one decimal.
 * @param bytes - the byte count to format.
 * @returns the formatted size, e.g. `12.3 MiB`.
 */
function mib(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

/**
 * Largest source size whose base64 encoding still fits under `limit`.
 *
 * Plain division lands a byte short of the true boundary whenever the float
 * quotient is just under an integer (1370 / 1.37 is 999.999…), which would make
 * the resolver's cap stricter than the check {@link inlineLocalVideo} applies to
 * the same bytes. Stepping up while the encoded size still fits keeps both
 * paths on exactly the same boundary.
 * @param limit - the encoded-size ceiling in bytes.
 * @returns the inclusive source-byte cap.
 */
function maxInlineSourceBytes(limit: number): number {
  const approx = Math.floor(limit / BASE64_OVERHEAD_RATIO)
  return Math.ceil((approx + 1) * BASE64_OVERHEAD_RATIO) <= limit ? approx + 1 : approx
}

/**
 * Whether an upload seam is mounted and able to dispatch.
 *
 * Asked before the read, because the answer sets how many bytes the tool is
 * willing to accept at all: without a store the ceiling is what a base64
 * request body can carry, with one it is what the store and the vendor accept
 * behind a URL — two limits an order of magnitude apart.
 * @param ctx - Cordis context carrying the optional `mediaUpload` service.
 * @returns true when {@link deliverBytes} can upload rather than inline.
 */
function canUpload(ctx: Context): boolean {
  const mediaUpload = ctx.get('mediaUpload')
  return mediaUpload !== undefined && mediaUpload.available
}

/** Source-byte ceiling for one delivery, given whether a store is available. */
function sourceCeiling(ctx: Context, config: ResolvedConfig): number {
  return canUpload(ctx) ? config.maxUploadBytes : maxInlineSourceBytes(config.maxInlineBase64Bytes)
}

/**
 * Hand video bytes to the vendor as something it can read: an uploaded URL
 * when a store is mounted and the payload is too big to inline, otherwise a
 * base64 data URL.
 *
 * Small payloads stay inline even with a store available. Uploading every clip
 * would put each analyzed video at rest in a bucket and add a round trip, to
 * buy nothing: the vendor reads a data URL just as well.
 * @param ctx - Cordis context carrying the optional `mediaUpload` service.
 * @param config - resolved plugin configuration.
 * @param video - the bytes, their media type, and a label for failure text.
 * @param signal - cooperative cancellation signal.
 * @returns the URL placed in the `video_url` content block.
 */
async function deliverBytes(
  ctx: Context,
  config: ResolvedConfig,
  video: { bytes: Uint8Array; mediaType: string; label: string },
  signal: AbortSignal,
): Promise<string> {
  const encoded = Math.ceil(video.bytes.length * BASE64_OVERHEAD_RATIO)
  if (encoded <= config.maxInlineBase64Bytes) {
    return `data:${video.mediaType};base64,${Buffer.from(video.bytes).toString('base64')}`
  }

  const mediaUpload = ctx.get('mediaUpload')
  if (mediaUpload === undefined || !mediaUpload.available) {
    throw new Error(
      `video_to_prompt: ${video.label} is ${mib(video.bytes.length)} (about ${mib(encoded)} once base64-encoded), `
      + `over the ${mib(config.maxInlineBase64Bytes)} request-body limit. `
      + '请先把视频上传到公网可访问地址，再用 videoUrl 传入。',
    )
  }
  if (video.bytes.length > config.maxUploadBytes) {
    throw new Error(
      `video_to_prompt: ${video.label} is ${mib(video.bytes.length)}, over the `
      + `${mib(config.maxUploadBytes)} upload limit.`,
    )
  }
  // The lifetime has to outlast the vendor's own fetch, which happens inside
  // the completion request this tool is about to make — so it is derived from
  // the call budget rather than from a number picked here.
  const uploaded = await mediaUpload.upload({
    data: video.bytes,
    mediaType: video.mediaType,
    expiresSeconds: Math.ceil(config.timeoutMs / 1000) + UPLOAD_URL_GRACE_SECONDS,
    signal,
  })
  return uploaded.url
}

/**
 * Read a local video through the filesystem service and deliver it to the
 * vendor. The size decision is Mono's: base64 inflates the payload by
 * {@link BASE64_OVERHEAD_RATIO}, and anything over the ceiling goes to the
 * upload seam when one is mounted, or fails loud with the numbers and the
 * workaround when none is.
 * @param ctx - Cordis context carrying the optional `fs` service.
 * @param config - resolved plugin configuration.
 * @param videoPath - the model-supplied local path.
 * @param signal - cooperative cancellation signal.
 * @returns the URL sent to the omni endpoint.
 */
async function inlineLocalVideo(
  ctx: Context,
  config: ResolvedConfig,
  videoPath: string,
  signal: AbortSignal,
): Promise<string> {
  const mediaType = mediaTypeForPath(videoPath)
  const fs = ctx.get('fs')
  if (fs === undefined) {
    throw new Error('video_to_prompt: videoPath requires the filesystem service; pass a public videoUrl instead')
  }
  const target = await fs.resolve(videoPath, { signal })
  // readBytes owns the cap: a target over maxLocalBytes fails with FS_TOO_LARGE
  // rather than buffering a truncated read.
  const bytes = await fs.readBytes(target, signal, config.maxLocalBytes)
  return deliverBytes(ctx, config, { bytes, mediaType, label: videoPath }, signal)
}

/**
 * Turn a platform share page into an inlined data URL through the optional
 * `ctx.videoResolve` seam.
 *
 * A share page is not a video file: handing `https://v.douyin.com/xxx` to the
 * omni endpoint yields HTML, which the model then describes as if it were the
 * video. So a claimed URL is resolved to bytes here, and an unclaimed one is
 * returned untouched for the ordinary direct-link path. When no provider is
 * mounted the URL is passed through as before — the vendor's own failure is
 * the honest outcome, and the tool must not pretend a seam exists.
 * @param ctx - Cordis context carrying the optional `videoResolve` service.
 * @param config - resolved plugin configuration.
 * @param url - the model-supplied URL.
 * @param signal - cooperative cancellation signal.
 * @returns a `data:` URL, or undefined when the URL is not a share page.
 */
async function resolveShareUrl(
  ctx: Context,
  config: ResolvedConfig,
  url: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (url.startsWith('data:')) return undefined
  const videoResolve = ctx.get('videoResolve')
  if (videoResolve === undefined || !videoResolve.canResolve(url)) return undefined
  // The seam downloads bytes rather than returning a link because platform CDN
  // URLs need the platform's own Referer, which the vendor cannot send.
  const resolved = await videoResolve.resolve({ url, maxBytes: sourceCeiling(ctx, config), signal })
  return deliverBytes(ctx, config, {
    bytes: resolved.data,
    mediaType: resolved.mediaType,
    label: resolved.title === '' ? url : `${url} (${resolved.title})`,
  }, signal)
}

/**
 * Resolve the URL the omni request carries: a share page turned into inlined
 * bytes, a direct URL passed through untouched, or a local path inlined as a
 * data URL. Exactly one source argument is accepted; zero and two both fail
 * before any vendor request.
 * @param ctx - Cordis context used to read `ctx.fs` when needed.
 * @param config - resolved plugin configuration.
 * @param args - validated tool arguments.
 * @param signal - cooperative cancellation signal.
 * @returns the URL placed in the `video_url` content block.
 */
async function resolveVideoUrl(
  ctx: Context,
  config: ResolvedConfig,
  args: VideoToPromptArgs,
  signal: AbortSignal,
): Promise<string> {
  const url = args.videoUrl !== undefined && args.videoUrl.length > 0 ? args.videoUrl : undefined
  const path = args.videoPath !== undefined && args.videoPath.length > 0 ? args.videoPath : undefined
  if (url !== undefined && path !== undefined) {
    throw new Error('video_to_prompt: pass either videoUrl or videoPath, not both')
  }
  if (url !== undefined) {
    if (!isFetchableVideoUrl(url)) {
      throw new Error('video_to_prompt: videoUrl must be an http(s) or data URL; use videoPath for a local file')
    }
    const resolved = await resolveShareUrl(ctx, config, url, signal)
    return resolved ?? url
  }
  if (path !== undefined) return inlineLocalVideo(ctx, config, path, signal)
  throw new Error('video_to_prompt: pass videoUrl for a link or videoPath for a local file')
}

/**
 * Resolve the Bearer token: non-empty `apiKey`, then a non-empty `$apiKeyEnv`.
 * Missing credentials fail before any vendor request.
 * @param config - resolved plugin configuration.
 * @returns a non-empty API key.
 */
function resolveVideoApiKey(config: ResolvedConfig): string {
  if (config.apiKey !== undefined && config.apiKey.length > 0) return config.apiKey
  const fromEnv = process.env[config.apiKeyEnv]
  if (fromEnv !== undefined && fromEnv.length > 0) return fromEnv
  throw new Error(`video_to_prompt: missing video-analysis API key (set ${config.apiKeyEnv})`)
}

/** One OpenAI-compatible message content part this tool reads from a completion. */
const chatContentPartSchema = z.object({
  type: z.string(),
  text: z.string(),
})

/** Schemastery validator for the fields of an OpenAI-compatible chat-completions response this tool reads. */
const chatCompletionSchema = z.object({
  choices: z.array(z.object({
    message: z.object({
      content: z.union([z.string(), z.array(chatContentPartSchema)]).required(),
    }).required(),
  })).required(),
}).required()

/**
 * Trim the completion text from a string or a list of `{ type, text }` parts.
 * @param content - vendor `message.content`.
 * @returns the joined, trimmed answer, or empty when no text is present.
 */
function analysisFromContent(content: string | Array<{ type: string; text: string }>): string {
  if (typeof content === 'string') return content.trim()
  return content
    .filter(part => part.type === 'text')
    .map(part => part.text)
    .join('')
    .trim()
}

/** True for a fetch/`AbortSignal` abort that must not be rewritten as a vendor failure. */
function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * Send the reverse-engineering request to the configured omni endpoint and
 * return the trimmed bilingual answer. Non-2xx status, an unprocessable or
 * invalid-JSON body, and an empty completion all throw (the tool registry
 * turns a throw into `isError: true`). An abort is rethrown unchanged so the
 * caller still sees cancellation rather than a vendor outage.
 *
 * The request is a bare `fetch` on purpose: the `video_url` content block is
 * not part of the `@ai-sdk/openai-compatible` message model.
 * @param config - resolved plugin configuration (every field defaulted).
 * @param apiKey - API key from {@link resolveVideoApiKey}.
 * @param videoUrl - the URL the vendor fetches or decodes.
 * @param focus - optional emphasis appended to the instruction.
 * @param signal - cooperative cancellation signal from the caller.
 * @returns the complete bilingual analysis text.
 */
async function callVideoApi(
  config: ResolvedConfig,
  apiKey: string,
  videoUrl: string,
  focus: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  let response: Response
  try {
    response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: config.maxTokens,
        messages: [
          { role: 'system', content: instruction(focus) },
          { role: 'user', content: [{ type: 'video_url', video_url: { url: videoUrl } }] },
        ],
      }),
      signal,
    })
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    throw new Error(`video_to_prompt: video API request failed: ${String(error)}`)
  }

  if (!response.ok) {
    let text = ''
    try {
      text = await response.text()
    } catch (error: unknown) {
      if (isAbortError(error)) throw error
      // Body unread: keep the HTTP status as the failure.
    }
    throw new Error(`video_to_prompt: video API ${response.status}: ${text.slice(0, 400)}`)
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    throw new Error(`video_to_prompt: video API returned an unprocessable response body: ${String(error)}`)
  }
  let completion: { choices: Array<{ message: { content: string | Array<{ type: string; text: string }> } }> }
  try {
    // Schemastery validates the shape at runtime; the cast only widens the
    // wire-decoded `unknown` to the schema's expected input type.
    completion = chatCompletionSchema(json as Parameters<typeof chatCompletionSchema>[0])
  } catch (error: unknown) {
    throw new Error(`video_to_prompt: video API returned an unprocessable response: ${String(error)}`)
  }

  const analysis = analysisFromContent(completion.choices[0]?.message.content ?? '')
  if (analysis.length === 0) {
    throw new Error('video_to_prompt: video API returned an empty completion')
  }
  return analysis
}

/**
 * Register `video_to_prompt` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry.
 * @param config - plugin configuration; schemastery has already filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  ctx.tools.register(defineTool({
    name: 'video_to_prompt',
    description: '把视频反推成逐镜头拉片表、风格总结和可复用的 AI 视频生成提示词（中英双语）。'
      + '用户给了 http(s) 视频链接（包括抖音等平台的分享链接）时传 videoUrl；'
      + '用户给了本地视频文件路径时传 videoPath；两者恰好二选一。'
      + '不要向用户索取 URL，不要编造 URL，不要改用 bash 抽帧或转码，也不要自己编造拉片内容。'
      + '工具结果本身已经完整呈现给用户：成功时只回一句简短说明（例如镜头数与整体风格），'
      + '不要整段复述拉片表、总结或提示词原文。'
      + '失败时把错误原文转述给用户并停下，不要改用 web_fetch、curl 或 pwsh 自己去抓页面。',
    parameters: {
      videoUrl: {
        type: 'string',
        description: 'http(s) or data URL of the video. Mutually exclusive with videoPath.',
      },
      videoPath: {
        type: 'string',
        description: 'Local filesystem path of the video (mp4/webm/mov/mkv/avi). Mutually exclusive with videoUrl.',
      },
      focus: {
        type: 'string',
        description: 'Optional aspect to emphasize (e.g. 转场、音乐节奏、人物动作).',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          video: { type: 'string', required: true },
          analysis: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.analysis }],
      presentationMeta: (_args, value) => {
        const meta: VideoPromptMeta = parseVideoPrompt(value.analysis)
        return {
          shots: meta.shots,
          storyboard: meta.storyboard,
          summary: meta.summary,
          reusablePrompt: meta.reusablePrompt,
        }
      },
    },
    timeoutMs: resolved.timeoutMs,
    isConcurrencySafe: () => true,
    presentCall: args => ({
      card: 'generic',
      title: '视频反推',
      kind: 'other',
      rawInput: compactVideoRef(args),
    }),
    presentResult: (_args, result) => {
      const meta = result.meta as Partial<VideoPromptMeta> | undefined
      const shots = Array.isArray(meta?.shots) ? meta.shots.length : 0
      const text = result.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map(block => block.text)
        .join('')
      return {
        card: 'generic',
        title: shots > 0 ? `视频反推结果 · ${shots} 个镜头` : '视频反推结果',
        ...text.length > 0 ? { content: [{ type: 'text' as const, text }] } : {},
      }
    },
    async execute(args, exec) {
      const apiKey = resolveVideoApiKey(resolved)
      const videoUrl = await resolveVideoUrl(ctx, resolved, args, exec.signal)
      const analysis = await callVideoApi(resolved, apiKey, videoUrl, args.focus, exec.signal)
      return { video: compactVideoRef(args), analysis }
    },
  }))
}
