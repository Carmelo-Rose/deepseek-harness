/**
 * Volcengine Ark vision classifier for hat main-image shoot angles (slots 1–4).
 * @module @deepseek-ai/dsh-experimental-product-pipeline/vision-angle
 */

import type { ResolvedProductAngle } from './angle-resolve.ts'

/** OpenAI-compatible Ark endpoint used when cordis.yml omits `angleVisionBaseUrl`. */
export const DEFAULT_ANGLE_VISION_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3'
/** Vision model used when cordis.yml omits `angleVisionModel`. */
export const DEFAULT_ANGLE_VISION_MODEL = 'doubao-seed-2.0-lite'
/** Environment variable holding the Ark API key. */
export const DEFAULT_ANGLE_VISION_API_KEY_ENV = 'ARK_API_KEY'

/** Runtime knobs for per-frame Ark angle classification. */
export interface AngleVisionConfig {
  readonly enabled: boolean
  readonly baseUrl: string
  readonly model: string
  readonly apiKeyEnv: string
  readonly minConfidence: number
  readonly timeoutMs: number
}

const SLOT_LABELS: Readonly<Record<number, string>> = {
  1: '主图斜视角',
  2: '左斜视角',
  3: '正面',
  4: '俯视',
}

const CLASSIFIER_INSTRUCTION = `你是帽子商品棚拍角度分类器。根据图片判断拍摄角度。
只输出一行 JSON，不要 markdown 或其它文字：
{"slot":1|2|3|4|null,"label":"主图斜视角|左斜视角|正面|俯视|未知","confidence":0.0-1.0}
含义：1=主图斜视角，2=左斜视角，3=正面，4=俯视。右斜、背面、细节特写或无法判断时 slot 为 null。`

type VisionJson = {
  slot?: number | null
  label?: string
  confidence?: number
}

/**
 * Read the Ark API key from the configured environment variable.
 * @param config - resolved angle-vision configuration.
 * @returns the key when set and non-empty.
 */
export function resolveAngleVisionApiKey(config: AngleVisionConfig): string | undefined {
  const value = process.env[config.apiKeyEnv]
  return value !== undefined && value.length > 0 ? value : undefined
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function parseVisionJson(text: string): VisionJson | undefined {
  const trimmed = text.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    const value = JSON.parse(trimmed.slice(start, end + 1)) as unknown
    if (!value || typeof value !== 'object') return undefined
    return value
  } catch {
    return undefined
  }
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as unknown[])
    .filter((part): part is { type: string; text: string } =>
      part !== null && typeof part === 'object'
      && 'type' in part && part.type === 'text'
      && 'text' in part && typeof part.text === 'string')
    .map(part => part.text)
    .join('')
}

/**
 * Classify one article frame into slot 1–4 via Ark chat/completions vision.
 * @param config - Ark endpoint and confidence threshold.
 * @param apiKey - Bearer token.
 * @param imageBytes - original `原图` bytes.
 * @param mimeType - image/jpeg or image/png.
 * @param signal - cooperative cancellation.
 * @returns resolved angle, or unknown / low-confidence with a fallback reason.
 */
export async function classifyProductAngleVision(
  config: AngleVisionConfig,
  apiKey: string,
  imageBytes: Buffer,
  mimeType: string,
  signal: AbortSignal,
): Promise<ResolvedProductAngle> {
  const dataUrl = `data:${mimeType};base64,${imageBytes.toString('base64')}`
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 128,
        messages: [
          { role: 'system', content: CLASSIFIER_INSTRUCTION },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: dataUrl } },
              { type: 'text', text: '分类这张帽子主图的角度。' },
            ],
          },
        ],
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]),
    })
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    return {
      source: 'vision',
      fallbackReason: `product-pipeline: angle vision request failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  if (!response.ok) {
    let detail = ''
    try { detail = (await response.text()).slice(0, 400) } catch { /* keep status only */ }
    return {
      source: 'vision',
      fallbackReason: `product-pipeline: angle vision API ${response.status}: ${detail}`,
    }
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    return {
      source: 'vision',
      fallbackReason: 'product-pipeline: angle vision API returned an unprocessable body',
    }
  }

  const choices = (json as { choices?: Array<{ message?: { content?: unknown } }> }).choices
  const text = contentText(choices?.[0]?.message?.content)
  const parsed = parseVisionJson(text)
  if (parsed === undefined) {
    return {
      source: 'vision',
      fallbackReason: 'product-pipeline: angle vision returned unparseable JSON',
    }
  }

  const confidence = typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
    ? Math.min(1, Math.max(0, parsed.confidence))
    : undefined
  const label = typeof parsed.label === 'string' && parsed.label.length > 0 ? parsed.label : undefined
  const slot = parsed.slot === null ? undefined : parsed.slot

  if (slot === undefined || !Number.isInteger(slot) || slot < 1 || slot > 4) {
    return {
      source: 'vision',
      ...label === undefined ? {} : { label },
      ...confidence === undefined ? {} : { confidence },
      fallbackReason: 'product-pipeline: angle vision could not map image to slots 1–4',
    }
  }

  const resolvedLabel: string = label ?? SLOT_LABELS[slot] ?? ''

  if (confidence !== undefined && confidence < config.minConfidence) {
    return {
      source: 'vision',
      label: resolvedLabel,
      confidence,
      fallbackReason: `product-pipeline: angle vision confidence ${confidence.toFixed(2)} below ${config.minConfidence}`,
    }
  }

  return {
    angleSlot: slot,
    source: 'vision',
    label: resolvedLabel,
    confidence: confidence ?? 1,
  }
}

const DEFAULT_ANGLE_VISION_MIN_CONFIDENCE = 0.7
const DEFAULT_ANGLE_VISION_TIMEOUT_MS = 30_000

/** Vision config that skips Ark calls (unit tests and explicit opt-out). */
export const DISABLED_ANGLE_VISION_CONFIG: AngleVisionConfig = {
  enabled: false,
  baseUrl: DEFAULT_ANGLE_VISION_BASE_URL,
  model: DEFAULT_ANGLE_VISION_MODEL,
  apiKeyEnv: DEFAULT_ANGLE_VISION_API_KEY_ENV,
  minConfidence: DEFAULT_ANGLE_VISION_MIN_CONFIDENCE,
  timeoutMs: DEFAULT_ANGLE_VISION_TIMEOUT_MS,
}
