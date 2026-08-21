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
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'tool-image-to-prompt'
/** Services this plugin requires before it can register the tool. */
export const inject = ['tools']

/** Plugin config for the `image_to_prompt` tool. */
export interface Config {
  /** OpenAI-compatible vision endpoint base URL; `/chat/completions` is appended. Defaults to the DashScope compatible-mode endpoint. */
  baseUrl?: string
  /** Environment variable holding the vision API key. Missing/empty fails loud at call time. Defaults to `VISION_API_KEY`. */
  apiKeyEnv?: string
  /** Vision model name sent with the reverse-prompt inference request. Defaults to `qwen-vl-max`. */
  model?: string
  /** Completion cap (tokens) for the generated prompt. Defaults to 1024. */
  maxTokens?: number
  /** Whole-call budget in milliseconds; attached as the tool's `timeoutMs`. Defaults to 120000. */
  timeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  baseUrl: z.string().default('https://dashscope.aliyuncs.com/compatible-mode/v1').description('OpenAI-compatible vision endpoint base URL; /chat/completions is appended.'),
  apiKeyEnv: z.string().default('VISION_API_KEY').description('Environment variable holding the vision API key.'),
  model: z.string().default('qwen-vl-max').description('Vision model name for the reverse-prompt inference request.'),
  maxTokens: z.number().default(1024).description('Completion cap (tokens) for the generated prompt.'),
  timeoutMs: z.number().default(120_000).description('Whole-call budget in milliseconds.'),
})

/** Complete config after schemastery applies every field default. */
type ResolvedConfig = Required<Config>

/** `image_to_prompt` tool arguments. */
export interface ImageToPromptArgs {
  imageUrl: string
  /** Optional aspect to emphasize (e.g. 光影、材质、构图). */
  focus?: string
}

/** Reverse-engineered output of one `image_to_prompt` call. */
export interface ImageToPromptResult {
  imageUrl: string
  /** The generated Chinese text-to-image prompt. */
  prompt: string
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

/** Schemastery validator for the fields of an OpenAI-compatible chat-completions response this tool reads. */
const chatCompletionSchema = z.object({
  choices: z.array(z.object({
    message: z.object({
      content: z.string().required(),
    }).required(),
  })).required(),
}).required()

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
 * @param apiKey - vision API key read from `config.apiKeyEnv`.
 * @param args - validated tool arguments.
 * @param signal - cooperative cancellation signal from the caller.
 * @returns the reverse-engineered text-to-image prompt and its source image URL.
 */
async function callVisionApi(
  config: ResolvedConfig,
  apiKey: string,
  args: ImageToPromptArgs,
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
  let completion: { choices: Array<{ message: { content: string } }> }
  try {
    // Schemastery validates the shape at runtime; the cast only widens the
    // wire-decoded `unknown` to the schema's expected input type.
    completion = chatCompletionSchema(json as Parameters<typeof chatCompletionSchema>[0])
  } catch (error: unknown) {
    throw new Error(`image_to_prompt: vision API returned an unprocessable response: ${String(error)}`)
  }

  const prompt = (completion.choices[0]?.message.content ?? '').trim()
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
    description: '把图片反推成可用于 AI 文生图的中文提示词。用户提供或提及一张可访问的图片时直接调用，'
      + '不要向用户索取 URL，也不要自己编造提示词。返回的提示词可直接用于文生图（如'
      + ' Midjourney / 可灵 / 即梦）。',
    parameters: {
      imageUrl: {
        type: 'string',
        required: true,
        description: 'The image URL to reverse-engineer. Use the URL the user already provided; never ask for one.',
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
      rawInput: args.imageUrl,
    }),
    presentResult: (args, result) => {
      const meta = result.meta as { prompt?: string } | undefined
      const prompt = meta?.prompt ?? ''
      return {
        card: 'generic',
        title: '图片反推结果',
        content: prompt.length > 0
          ? [{ type: 'text', text: `${args.imageUrl}\n${prompt}` }]
          : [{ type: 'text', text: args.imageUrl }],
      }
    },
    async execute(args, exec) {
      const apiKey = process.env[resolved.apiKeyEnv]
      if (apiKey === undefined || apiKey.length === 0) {
        throw new Error(`image_to_prompt: missing vision API key (set ${resolved.apiKeyEnv})`)
      }
      return callVisionApi(resolved, apiKey, args, exec.signal)
    },
  }))
}
