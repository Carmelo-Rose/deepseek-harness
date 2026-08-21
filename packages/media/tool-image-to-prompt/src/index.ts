/**
 * Model-facing `image_to_prompt` tool: reverse-engineers an image URL into a
 * Chinese text-to-image prompt by calling a configurable OpenAI-compatible
 * vision `chat/completions` endpoint with a fixed reverse-engineering
 * instruction. Stateless — nothing is appended to the session log beyond the
 * tool-call event the registry owns. Named exports preserve loader injection
 * metadata.
 * @module @deepseek-ai/dsh-tool-image-to-prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'tool-image-to-prompt'
/** Services this plugin requires before it can register the tool. */
export const inject = ['tools']

/** OpenAI-compatible vision endpoint used when cordis.yml omits `baseUrl`. */
export const DEFAULT_VISION_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3'
/** Vision model name used when cordis.yml omits `model`. */
export const DEFAULT_VISION_MODEL = 'doubao-seed-1-6-vision-250815'

/**
 * Test-only Ark key used when `apiKey` is omitted and `$apiKeyEnv` is empty.
 * Replace this literal before any production deployment.
 */
const TEST_ONLY_VISION_API_KEY = 'ef25c736-a608-4e98-8b89-62b83e509623'

/** Plugin config for the `image_to_prompt` tool. */
export interface Config {
  /** OpenAI-compatible vision endpoint base URL; `/chat/completions` is appended. Defaults to the Ark Beijing v3 endpoint. */
  baseUrl?: string
  /**
   * Literal vision API key. A non-empty value wins over `apiKeyEnv`. Omit to
   * use `$apiKeyEnv`, then the test-only built-in key. An explicit empty
   * string disables the built-in key and fails if the env var is empty.
   */
  apiKey?: string
  /** Environment variable holding the vision API key. Defaults to `VISION_API_KEY`. */
  apiKeyEnv?: string
  /** Vision model name sent with the reverse-prompt inference request. Defaults to `doubao-seed-1-6-vision-250815`. */
  model?: string
  /** Completion cap (tokens) for the generated prompt. Defaults to 1024. */
  maxTokens?: number
  /** Whole-call budget in milliseconds; attached as the tool's `timeoutMs`. Defaults to 120000. */
  timeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  baseUrl: z.string().default(DEFAULT_VISION_BASE_URL).description('OpenAI-compatible vision endpoint base URL; /chat/completions is appended.'),
  apiKey: z.string().description('Literal vision API key. Non-empty wins over apiKeyEnv. Omit to use env then the test-only built-in key. Empty disables the built-in key.'),
  apiKeyEnv: z.string().default('VISION_API_KEY').description('Environment variable holding the vision API key.'),
  model: z.string().default(DEFAULT_VISION_MODEL).description('Vision model name for the reverse-prompt inference request.'),
  maxTokens: z.number().default(1024).description('Completion cap (tokens) for the generated prompt.'),
  timeoutMs: z.number().default(120_000).description('Whole-call budget in milliseconds.'),
})

/** Config after schemastery applies field defaults; `apiKey` stays omitted when unset. */
type ResolvedConfig = {
  baseUrl: string
  apiKey?: string
  apiKeyEnv: string
  model: string
  maxTokens: number
  timeoutMs: number
}

/** `image_to_prompt` tool arguments. */
export interface ImageToPromptArgs {
  /** http(s) or data URL. Omit to use the latest user-attached session image. */
  imageUrl?: string
  /** Optional aspect to emphasize (e.g. 光影、材质、构图). */
  focus?: string
}

/** Reverse-engineered output of one `image_to_prompt` call. */
export interface ImageToPromptResult {
  /**
   * Compact source label on the canonical value and session event: an http(s)
   * URL, `session attachment`, or `data URL`. Never a `data:` payload.
   */
  imageUrl: string
  /** The generated Chinese text-to-image prompt. */
  prompt: string
}

/**
 * True when `url` is a vendor-fetchable image URL (remote http(s) or a data URL).
 * @param url - candidate imageUrl argument.
 */
function isFetchableImageUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://') || url.startsWith('data:')
}

/**
 * Short label for session-persisted and UI payloads. A session-attachment
 * `data:` URL is request-local (sent to the vision endpoint only) and must
 * not be copied into `tool/result.meta` or a live result view — those ride
 * the WebSocket mux and a megabyte-scale frame leaves the tool card loading.
 * @param imageUrl - model-facing argument, or undefined when the call used a session attachment.
 * @returns a compact label: `session attachment`, `data URL`, or the http(s) URL.
 */
function compactImageRef(imageUrl: string | undefined): string {
  if (imageUrl === undefined || imageUrl.length === 0) return 'session attachment'
  if (imageUrl.startsWith('data:')) return 'data URL'
  return imageUrl
}

/**
 * Latest user-message image in derived session history, searching newest first.
 * @param exec - tool execution that may carry the calling agent.
 * @returns the attachment reference, or undefined when none exists.
 */
function latestUserImageRef(exec: ToolRunContext): ImageAttachmentRef | undefined {
  const messages = exec.agent?.session.deriveMessages()
  if (messages === undefined) return undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'user') continue
    for (let blockIndex = message.content.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = message.content[blockIndex]
      if (block?.type === 'image') return block.attachment
    }
  }
  return undefined
}

/**
 * Resolve the image the vision request will fetch: an explicit fetchable URL,
 * or the latest user-attached session image encoded as a data URL.
 * @param ctx - Cordis context used to read `ctx.attachments` when needed.
 * @param args - validated tool arguments.
 * @param exec - execution identity, cancellation, and optional calling agent.
 * @returns the URL passed to the vision endpoint.
 */
async function resolveVisionImageUrl(
  ctx: Context,
  args: ImageToPromptArgs,
  exec: ToolRunContext,
): Promise<string> {
  const given = args.imageUrl
  if (given !== undefined && given.length > 0) {
    if (!isFetchableImageUrl(given)) {
      throw new Error('image_to_prompt: imageUrl must be an http(s) or data URL')
    }
    return given
  }
  const ref = latestUserImageRef(exec)
  if (ref === undefined) {
    throw new Error('image_to_prompt: no image URL and no image in the current session; attach an image or pass imageUrl')
  }
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    throw new Error('image_to_prompt: session image requires the attachments service')
  }
  const stored = await attachments.readImage(ref, exec.signal)
  return `data:${stored.ref.mediaType};base64,${Buffer.from(stored.data).toString('base64')}`
}

/**
 * Resolve the Bearer token: non-empty `apiKey`, else `$apiKeyEnv`, else the
 * test-only built-in key when `apiKey` was omitted. An explicit empty `apiKey`
 * disables the built-in key.
 * @param config - resolved plugin configuration.
 * @returns a non-empty API key.
 */
function resolveVisionApiKey(config: ResolvedConfig): string {
  if (config.apiKey !== undefined && config.apiKey.length > 0) return config.apiKey
  const fromEnv = process.env[config.apiKeyEnv]
  if (fromEnv !== undefined && fromEnv.length > 0) return fromEnv
  if (config.apiKey === undefined) return TEST_ONLY_VISION_API_KEY
  throw new Error(`image_to_prompt: missing vision API key (set ${config.apiKeyEnv})`)
}

/**
 * Fixed reverse-engineering instruction for the vision model: always Chinese,
 * one prompt only, covering subject, style, composition, lighting, tone, and
 * lens/texture.
 * @param focus - optional aspect to emphasize; empty/absent adds no suffix.
 * @returns the instruction text.
 */
function instruction(focus?: string): string {
  const base = `请仔细观察这张图片，反推出可用于 AI 文生图（如 Midjourney / 可灵 / 即梦）的高质量中文提示词。
要求：
1. 只输出一段完整的中文提示词，不要输出英文版本。
2. 覆盖主体、风格、构图、光影、色调、镜头/质感等要素，具体、可复现。
3. 只输出提示词本身，不要额外解释。`
  return focus === undefined || focus.length === 0 ? base : `${base}\n特别侧重：${focus}`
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
 * @returns the joined, trimmed prompt, or empty when no text is present.
 */
function promptFromContent(content: string | Array<{ type: string; text: string }>): string {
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
 * Send the reverse-engineering request to the configured vision endpoint and
 * return the extracted, trimmed prompt. Non-2xx status, an unprocessable or
 * invalid-JSON body, and an empty completion all throw (the tool registry
 * turns a throw into `isError: true`). An abort is rethrown unchanged so the
 * caller still sees cancellation rather than a vendor outage.
 * @param config - resolved plugin configuration (every field defaulted).
 * @param apiKey - vision API key from {@link resolveVisionApiKey}.
 * @param args - validated tool arguments.
 * @param signal - cooperative cancellation signal from the caller.
 * @returns the reverse-engineered text-to-image prompt and its source image URL.
 */
async function callVisionApi(
  config: ResolvedConfig,
  apiKey: string,
  args: ImageToPromptArgs & { imageUrl: string },
  signal: AbortSignal,
): Promise<ImageToPromptResult> {
  const userContent: unknown[] = [
    { type: 'image_url', image_url: { url: args.imageUrl } },
  ]
  if (args.focus !== undefined && args.focus.length > 0) {
    userContent.push({ type: 'text', text: args.focus })
  }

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
          { role: 'system', content: instruction(args.focus) },
          { role: 'user', content: userContent },
        ],
      }),
      signal,
    })
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    throw new Error(`image_to_prompt: vision API request failed: ${String(error)}`)
  }

  if (!response.ok) {
    let text = ''
    try {
      text = await response.text()
    } catch (error: unknown) {
      if (isAbortError(error)) throw error
      // Body unread: keep the HTTP status as the failure.
    }
    throw new Error(`image_to_prompt: vision API ${response.status}: ${text.slice(0, 400)}`)
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    throw new Error(`image_to_prompt: vision API returned an unprocessable response body: ${String(error)}`)
  }
  let completion: { choices: Array<{ message: { content: string | Array<{ type: string; text: string }> } }> }
  try {
    // Schemastery validates the shape at runtime; the cast only widens the
    // wire-decoded `unknown` to the schema's expected input type.
    completion = chatCompletionSchema(json as Parameters<typeof chatCompletionSchema>[0])
  } catch (error: unknown) {
    throw new Error(`image_to_prompt: vision API returned an unprocessable response: ${String(error)}`)
  }

  const prompt = promptFromContent(completion.choices[0]?.message.content ?? '')
  if (prompt.length === 0) {
    throw new Error('image_to_prompt: vision API returned an empty completion')
  }
  return { imageUrl: args.imageUrl, prompt }
}

/**
 * Register `image_to_prompt` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry.
 * @param config - plugin configuration; schemastery has already filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  ctx.tools.register(defineTool({
    name: 'image_to_prompt',
    description: '把图片反推成可用于 AI 文生图的中文提示词。用户消息已附带图片时直接调用且不要填写 imageUrl；'
      + '只有用户给了 http(s) 图片链接时才传 imageUrl。不要向用户索取 URL，不要编造 URL，不要改用 bash 找文件，'
      + '也不要自己编造提示词。返回的提示词可直接用于文生图（如 Midjourney / 可灵 / 即梦）。'
      + '成功时把返回的提示词原样作为最终答复输出给用户，不要再改写。',
    parameters: {
      imageUrl: {
        type: 'string',
        description: 'Optional http(s) or data URL. Omit when the user already attached an image in this session.',
      },
      focus: {
        type: 'string',
        description: 'Optional aspect to emphasize (e.g. 光影、材质、构图).',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          imageUrl: { type: 'string', required: true },
          prompt: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.prompt }],
      presentationMeta: (_args, value) => ({ prompt: value.prompt }),
    },
    timeoutMs: resolved.timeoutMs,
    isConcurrencySafe: () => true,
    presentCall: args => ({
      card: 'generic',
      title: '图片反推',
      kind: 'other',
      rawInput: compactImageRef(args.imageUrl),
    }),
    presentResult: (_args, result) => {
      const meta = result.meta as { prompt?: string } | undefined
      const fromMeta = typeof meta?.prompt === 'string' ? meta.prompt : ''
      const fromContent = result.content
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map(block => block.text)
        .join('')
      const prompt = fromMeta.length > 0 ? fromMeta : fromContent
      return {
        card: 'generic',
        title: '图片反推结果',
        ...prompt.length > 0 ? { content: [{ type: 'text' as const, text: prompt }] } : {},
      }
    },
    async execute(args, exec) {
      const apiKey = resolveVisionApiKey(resolved)
      const imageUrl = await resolveVisionImageUrl(ctx, args, exec)
      const value = await callVisionApi(resolved, apiKey, { ...args, imageUrl }, exec.signal)
      return { imageUrl: compactImageRef(args.imageUrl), prompt: value.prompt }
    },
  }))
}
