/**
 * Edge-finish detection for the scarf-fold template: one OpenAI-compatible
 * vision call that answers whether a product photo's scarf ends in fringe, so
 * the composer can pick the master set whose hem matches the product.
 */
import process from 'node:process'
import { z } from 'zod'
import type { Image2EdgeStyle } from './types.ts'

/** OpenAI-compatible vision endpoint used when the config omits `baseUrl`. */
export const DEFAULT_EDGE_VISION_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3'
/** Vision model used when the config omits `model`. */
export const DEFAULT_EDGE_VISION_MODEL = 'doubao-seed-1-6-vision-250815'
/** Environment variable read when the config omits a literal `apiKey`. */
export const DEFAULT_EDGE_VISION_API_KEY_ENV = 'ARK_API_KEY'
/** Whole-call budget; a slower answer falls back to the default masters. */
export const DEFAULT_EDGE_VISION_TIMEOUT_MS = 30_000

/** Vision endpoint settings for `detectEdge`. */
export const edgeVisionConfigSchema = z.object({
  baseUrl: z.string().default(DEFAULT_EDGE_VISION_BASE_URL),
  /** Literal key; a non-empty value wins over `apiKeyEnv`. */
  apiKey: z.string().optional(),
  apiKeyEnv: z.string().default(DEFAULT_EDGE_VISION_API_KEY_ENV),
  model: z.string().default(DEFAULT_EDGE_VISION_MODEL),
  timeoutMs: z.number().int().positive().default(DEFAULT_EDGE_VISION_TIMEOUT_MS),
})

/** Edge vision settings after defaults are applied. */
export type EdgeVisionConfig = z.infer<typeof edgeVisionConfigSchema>

/**
 * The instruction pins the question to the two ends and to a one-token JSON
 * answer: hemmed, bound, raw and rolled edges are all "no fringe", so only
 * hanging tassels or twisted cords read as fringe.
 */
export const EDGE_VISION_INSTRUCTION = '你是商品图质检员。只看图中围巾、披肩或毯子的两端下摆：是否有成束垂下的流苏（须、捻绳穗）？'
  + '锁边、包边、毛边、卷边、平边都算没有流苏。只输出 JSON，不要任何解释：{"fringe": true} 或 {"fringe": false}'

/**
 * Read the vision credential: a non-empty literal key, then a non-empty env var.
 * @param config - resolved edge vision settings.
 * @returns the bearer key, or undefined when none is configured.
 */
export function edgeVisionApiKey(config: EdgeVisionConfig): string | undefined {
  if (config.apiKey !== undefined && config.apiKey.length > 0) return config.apiKey
  const fromEnv = process.env[config.apiKeyEnv]
  return fromEnv !== undefined && fromEnv.length > 0 ? fromEnv : undefined
}

/**
 * Read the finish out of the model's reply. Lenient on purpose: the reply may
 * wrap the JSON in a fence or prose, so any `"fringe": true|false` pair counts.
 * @param text - the completion text.
 * @returns the finish, or null when the reply names neither.
 */
export function parseEdgeReply(text: string): Image2EdgeStyle | null {
  const fringe = /"?fringe"?\s*[:：]\s*(true|false)/iu.exec(text)?.[1]
  if (fringe === undefined) return null
  return fringe.toLowerCase() === 'true' ? 'fringe' : 'plain'
}

/** One completion choice, carrying the reply text. */
const choiceSchema = z.object({
  message: z.object({
    content: z.union([z.string(), z.array(z.object({ text: z.string().optional() }))]),
  }),
})

/** Completion envelope; the non-empty `choices` tuple types its first entry. */
const completionSchema = z.object({
  choices: z.tuple([choiceSchema], choiceSchema),
})

/**
 * Ask the vision model about one product photo.
 * @param config - resolved edge vision settings.
 * @param apiKey - bearer key from {@link edgeVisionApiKey}.
 * @param imageUrl - a `data:` URL of the product photo.
 * @returns the detected finish, or null when the reply names neither.
 * @throws on a transport failure, a non-2xx status, a malformed body, or the timeout.
 */
export async function requestEdgeStyle(
  config: EdgeVisionConfig,
  apiKey: string,
  imageUrl: string,
): Promise<Image2EdgeStyle | null> {
  const response = await fetch(`${config.baseUrl.replace(/\/+$/u, '')}/chat/completions`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 200,
      messages: [
        { role: 'system', content: EDGE_VISION_INSTRUCTION },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: imageUrl } }] },
      ],
    }),
    signal: AbortSignal.timeout(config.timeoutMs),
  })
  if (!response.ok) throw new Error(`detectEdge: vision API returned HTTP ${String(response.status)}`)
  const body = completionSchema.parse(await response.json())
  const content = body.choices[0].message.content
  const text = typeof content === 'string' ? content : content.map(part => part.text ?? '').join('')
  return parseEdgeReply(text)
}
