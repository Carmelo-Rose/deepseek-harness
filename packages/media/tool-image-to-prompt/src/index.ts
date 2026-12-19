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
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { latestUserImageRefs } from '@deepseek-ai/dsh-llm/content'
import { instructionWithFocus, requestReversePrompt, resolveReversePromptApiKey } from '@deepseek-ai/dsh-prompt-reverse'
import { isManagedQianwenBaseUrl, managedBaseUrl, readManagedKey, readManagedModelRoute } from '@deepseek-ai/dsh-util-values/managed-model-routing'

/** Cordis plugin name. */
export const name = 'tool-image-to-prompt'
/** Services this plugin requires before it can register the tool. */
export const inject = ['tools']

/** OpenAI-compatible vision endpoint used when cordis.yml omits `baseUrl`. */
export const DEFAULT_VISION_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3'
/** Vision model name used when cordis.yml omits `model`. */
export const DEFAULT_VISION_MODEL = 'doubao-seed-1-6-vision-250815'

/** Plugin config for the `image_to_prompt` tool. */
export interface Config {
  /** Prompt feature that exposes this tool only to its requesting Agent turn. Omission registers normally. */
  toolFeature?: string
  /** OpenAI-compatible vision endpoint base URL; `/chat/completions` is appended. Defaults to the Ark Beijing v3 endpoint. */
  baseUrl?: string
  /**
   * Literal vision API key. A non-empty value wins over `apiKeyEnv`; omit it
   * to read the environment variable. An explicit empty string requires a
   * non-empty environment variable.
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
  toolFeature: z.string().min(1).description('Prompt feature required to expose this tool; omission registers normally.'),
  baseUrl: z.string().default(DEFAULT_VISION_BASE_URL).description('OpenAI-compatible vision endpoint base URL; /chat/completions is appended.'),
  apiKey: z.string().description('Literal vision API key. Non-empty wins over apiKeyEnv. Omit to use env then the test-only built-in key. Empty disables the built-in key.'),
  apiKeyEnv: z.string().default('VISION_API_KEY').description('Environment variable holding the vision API key.'),
  model: z.string().default(DEFAULT_VISION_MODEL).description('Vision model name for the reverse-prompt inference request.'),
  maxTokens: z.number().default(1024).description('Completion cap (tokens) for the generated prompt.'),
  timeoutMs: z.number().default(120_000).description('Whole-call budget in milliseconds.'),
})

/** Config after schemastery applies field defaults; `apiKey` stays omitted when unset. */
type ResolvedConfig = {
  toolFeature?: string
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
      throw /* plain-error: resolveVisionImageUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image_to_prompt: imageUrl must be an http(s) or data URL')
    }
    return given
  }
  const ref = latestUserImageRefs(exec.agent?.session.deriveMessages() ?? [], 1)[0]
  if (ref === undefined) {
    throw /* plain-error: resolveVisionImageUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image_to_prompt: no image URL and no image in the current session; attach an image or pass imageUrl')
  }
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    throw /* plain-error: resolveVisionImageUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image_to_prompt: session image requires the attachments service')
  }
  const stored = await attachments.readImage(ref, exec.signal)
  return `data:${stored.ref.mediaType};base64,${Buffer.from(stored.data).toString('base64')}`
}

/**
 * Fixed reverse-engineering instruction for the vision model: always Chinese,
 * one prompt only, covering subject, style, composition, lighting, tone, and
 * lens/texture.
 */
const VISION_INSTRUCTION = `请仔细观察这张图片，反推出可用于 AI 文生图（如 Midjourney / 可灵 / 即梦）的高质量中文提示词。
要求：
1. 只输出一段完整的中文提示词，不要输出英文版本。
2. 覆盖主体、风格、构图、光影、色调、镜头/质感等要素，具体、可复现。
3. 只输出提示词本身，不要额外解释。`

/**
 * Send the reverse-engineering request to the configured vision endpoint and
 * return the extracted, trimmed prompt. Non-2xx status, an unprocessable or
 * invalid-JSON body, and an empty completion all throw (the tool registry
 * turns a throw into `isError: true`). An abort is rethrown unchanged so the
 * caller still sees cancellation rather than a vendor outage.
 * @param config - resolved plugin configuration (every field defaulted).
 * @param apiKey - vision API key from {@link resolveReversePromptApiKey}.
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
  const prompt = await requestReversePrompt({
    baseUrl: config.baseUrl,
    apiKey,
    model: config.model,
    maxTokens: config.maxTokens,
    ...(isManagedQianwenBaseUrl(config.baseUrl) ? { disableThinking: true } : {}),
    toolName: 'image_to_prompt',
    vendorLabel: 'vision',
    instruction: instructionWithFocus(VISION_INSTRUCTION, args.focus),
    mediaUrl: args.imageUrl,
    userContent: (imageUrl) => {
      const content: unknown[] = [{ type: 'image_url', image_url: { url: imageUrl } }]
      if (args.focus !== undefined && args.focus.length > 0) {
        content.push({ type: 'text', text: args.focus })
      }
      return content
    },
    signal,
  })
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
      + '成功时提示词已直接展示并可复制，当前轮次自动结束，无需再整理回复。'
      + '失败时把错误原文转述给用户并停下，不要自己编造提示词充数。',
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
      const route = readManagedModelRoute('imageToPrompt')
      const apiKey = route ? readManagedKey(route) : resolveReversePromptApiKey(resolved, 'image_to_prompt', 'vision')
      const imageUrl = await resolveVisionImageUrl(ctx, args, exec)
      const visionConfig = route ? { ...resolved, baseUrl: managedBaseUrl(route), model: route.model } : resolved
      const value = await callVisionApi(visionConfig, apiKey, { ...args, imageUrl }, exec.signal)
      exec.concludeTurn()
      return { imageUrl: compactImageRef(args.imageUrl), prompt: value.prompt }
    },
  }), resolved.toolFeature === undefined ? undefined : { feature: resolved.toolFeature })
}
