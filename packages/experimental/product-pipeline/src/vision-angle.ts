/**
 * Volcengine Ark vision classifier for hat main-image shoot angles (slots 1–6).
 * @module @deepseek-ai/dsh-experimental-product-pipeline/vision-angle
 */

import sharp from 'sharp'
import type { ResolvedProductAngle } from './angle-resolve.ts'

/** OpenAI-compatible Ark endpoint used when cordis.yml omits `angleVisionBaseUrl`. */
export const DEFAULT_ANGLE_VISION_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3'
/** Vision model used when cordis.yml omits `angleVisionModel`. */
export const DEFAULT_ANGLE_VISION_MODEL = 'doubao-seed-2.0-lite'
/** Environment variable holding the Ark API key. */
export const DEFAULT_ANGLE_VISION_API_KEY_ENV = 'ARK_API_KEY'
/** Default per-frame vision call budget in milliseconds. */
export const DEFAULT_ANGLE_VISION_TIMEOUT_MS = 30_000
/** Longest edge sent to Ark vision; larger `原图` bytes are downscaled first. */
const ANGLE_VISION_MAX_EDGE_PX = 800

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
  5: '右侧主图斜视角',
  6: '右斜视角',
}

const CLASSIFIER_INSTRUCTION = `你是帽子商品棚拍角度分类器。根据图片判断拍摄角度。
只输出一行 JSON，不要 markdown 或其它文字：
{"slot":1|2|3|4|5|6|null,"label":"主图斜视角|左斜视角|正面|俯视|右侧主图斜视角|右斜视角|未知","confidence":0.0-1.0}
含义：1=主图斜视角（左侧主图斜拍），2=左斜视角，3=正面，4=俯视，5=右侧主图斜视角，6=右斜视角。背面、细节特写或无法判断时 slot 为 null。
区分 1 与 2：1 整体偏右下、帽檐朝左下；2 左侧面更宽、帽檐更朝左前。
区分 5 与 6：5 右侧主图斜视角，整体偏左下、帽檐朝右下；6 右斜视角，右侧帽身侧面更宽、帽檐更朝右前方。`

const SLOT12_CLASSIFIER_INSTRUCTION = `你是帽子棚拍 slot 1 与 slot 2 的二分类器。
只输出一行 JSON，不要 markdown：
{"slot":1|2,"label":"主图斜视角|左斜视角","confidence":0.0-1.0}
slot 1 主图斜视角：帽檐朝左下方，正面刺绣可读，整体略偏画面右下。
slot 2 左斜视角：左侧帽身侧面更宽，帽檐更朝左前方，正面只露斜带。
只在这两个角度之间选择。`

const SLOT56_CLASSIFIER_INSTRUCTION = `你是帽子棚拍 slot 5 与 slot 6 的二分类器。
只输出一行 JSON，不要 markdown：
{"slot":5|6,"label":"右侧主图斜视角|右斜视角","confidence":0.0-1.0}
slot 5 右侧主图斜视角：帽檐朝右下方，正面刺绣可读，整体略偏画面左下。
slot 6 右斜视角：右侧帽身侧面更宽，帽檐更朝右前方，正面只露斜带。
只在这两个角度之间选择。`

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

/** Cordis plugin config fields backed by `PRODUCT_ANGLE_VISION_*` and `ARK_API_KEY`. */
export interface AngleVisionPluginConfigFromEnv {
  angleVisionEnabled: boolean
  angleVisionBaseUrl?: string
  angleVisionModel?: string
  angleVisionTimeoutMs?: number
  angleVisionApiKeyEnv: string
}

/**
 * Read angle-vision plugin overrides from the process environment.
 * @returns fields suitable for `ProductPipeline` plugin config or cordis `!!js` parity.
 */
export function readAngleVisionPluginConfigFromEnv(): AngleVisionPluginConfigFromEnv {
  const enabled = process.env.PRODUCT_ANGLE_VISION_ENABLED !== 'false'
  const baseUrl = process.env.PRODUCT_ANGLE_VISION_BASE_URL
  const model = process.env.PRODUCT_ANGLE_VISION_MODEL
  const timeoutRaw = process.env.PRODUCT_ANGLE_VISION_TIMEOUT_MS
  const timeoutMs = timeoutRaw !== undefined && timeoutRaw.length > 0
    ? Number(timeoutRaw)
    : undefined
  return {
    angleVisionEnabled: enabled,
    ...(baseUrl !== undefined && baseUrl.length > 0 ? { angleVisionBaseUrl: baseUrl } : {}),
    ...(model !== undefined && model.length > 0 ? { angleVisionModel: model } : {}),
    ...(timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? { angleVisionTimeoutMs: timeoutMs }
      : {}),
    angleVisionApiKeyEnv: DEFAULT_ANGLE_VISION_API_KEY_ENV,
  }
}

async function encodeVisionImage(
  imageBytes: Buffer,
  mimeType: string,
): Promise<{ bytes: Buffer; mimeType: string }> {
  try {
    const image = sharp(imageBytes)
    const meta = await image.metadata()
    const maxEdge = Math.max(meta.width ?? 0, meta.height ?? 0)
    if (maxEdge <= ANGLE_VISION_MAX_EDGE_PX) {
      return { bytes: imageBytes, mimeType }
    }
    const bytes = await image
      .resize(ANGLE_VISION_MAX_EDGE_PX, ANGLE_VISION_MAX_EDGE_PX, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85 })
      .toBuffer()
    return { bytes, mimeType: 'image/jpeg' }
  } catch {
    return { bytes: imageBytes, mimeType }
  }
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
 * Classify one article frame into slot 1–6 via Ark chat/completions vision.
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
  const encoded = await encodeVisionImage(imageBytes, mimeType)
  const dataUrl = `data:${encoded.mimeType};base64,${encoded.bytes.toString('base64')}`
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

  if (slot === undefined || !Number.isInteger(slot) || slot < 1 || slot > 6) {
    return {
      source: 'vision',
      ...label === undefined ? {} : { label },
      ...confidence === undefined ? {} : { confidence },
      fallbackReason: 'product-pipeline: angle vision could not map image to slots 1–6',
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

/**
 * Binary Ark classifier for the slot 1 vs slot 2 oblique dispute.
 * @param config - Ark endpoint and confidence threshold.
 * @param apiKey - Bearer token.
 * @param imageBytes - original `原图` bytes.
 * @param mimeType - image/jpeg or image/png.
 * @param signal - cooperative cancellation.
 * @returns slot 1 or 2 when confident; otherwise a diagnostic fallback.
 */
export async function classifyProductAngleSlot12Vision(
  config: AngleVisionConfig,
  apiKey: string,
  imageBytes: Buffer,
  mimeType: string,
  signal: AbortSignal,
): Promise<ResolvedProductAngle> {
  const encoded = await encodeVisionImage(imageBytes, mimeType)
  const dataUrl = `data:${encoded.mimeType};base64,${encoded.bytes.toString('base64')}`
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
        max_tokens: 64,
        messages: [
          { role: 'system', content: SLOT12_CLASSIFIER_INSTRUCTION },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: dataUrl } },
              { type: 'text', text: '这是 slot 1 还是 slot 2？' },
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
      fallbackReason: `product-pipeline: slot 1/2 vision request failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  if (!response.ok) {
    let detail = ''
    try { detail = (await response.text()).slice(0, 400) } catch { /* keep status only */ }
    return {
      source: 'vision',
      fallbackReason: `product-pipeline: slot 1/2 vision API ${response.status}: ${detail}`,
    }
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    return {
      source: 'vision',
      fallbackReason: 'product-pipeline: slot 1/2 vision API returned an unprocessable body',
    }
  }

  const choices = (json as { choices?: Array<{ message?: { content?: unknown } }> }).choices
  const text = contentText(choices?.[0]?.message?.content)
  const parsed = parseVisionJson(text)
  const slot = parsed?.slot === null ? undefined : parsed?.slot
  const confidence = typeof parsed?.confidence === 'number' && Number.isFinite(parsed.confidence)
    ? Math.min(1, Math.max(0, parsed.confidence))
    : undefined
  const label = typeof parsed?.label === 'string' && parsed.label.length > 0 ? parsed.label : undefined

  if (slot !== 1 && slot !== 2) {
    return {
      source: 'vision',
      ...label === undefined ? {} : { label },
      ...confidence === undefined ? {} : { confidence },
      fallbackReason: 'product-pipeline: slot 1/2 vision did not return slot 1 or 2',
    }
  }

  const resolvedLabel: string = label ?? SLOT_LABELS[slot] ?? ''

  if (confidence !== undefined && confidence < config.minConfidence) {
    return {
      source: 'vision',
      label: resolvedLabel,
      confidence,
      fallbackReason: `product-pipeline: slot 1/2 vision confidence ${confidence.toFixed(2)} below ${config.minConfidence}`,
    }
  }

  return {
    angleSlot: slot,
    source: 'vision',
    label: resolvedLabel,
    confidence: confidence ?? 1,
  }
}

/**
 * Binary Ark classifier for the slot 5 vs slot 6 oblique dispute.
 * @param config - Ark endpoint and confidence threshold.
 * @param apiKey - Bearer token.
 * @param imageBytes - original `原图` bytes.
 * @param mimeType - image/jpeg or image/png.
 * @param signal - cooperative cancellation.
 * @returns slot 5 or 6 when confident; otherwise a diagnostic fallback.
 */
export async function classifyProductAngleSlot56Vision(
  config: AngleVisionConfig,
  apiKey: string,
  imageBytes: Buffer,
  mimeType: string,
  signal: AbortSignal,
): Promise<ResolvedProductAngle> {
  const encoded = await encodeVisionImage(imageBytes, mimeType)
  const dataUrl = `data:${encoded.mimeType};base64,${encoded.bytes.toString('base64')}`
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
        max_tokens: 64,
        messages: [
          { role: 'system', content: SLOT56_CLASSIFIER_INSTRUCTION },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: dataUrl } },
              { type: 'text', text: '这是 slot 5 还是 slot 6？' },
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
      fallbackReason: `product-pipeline: slot 5/6 vision request failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  if (!response.ok) {
    let detail = ''
    try { detail = (await response.text()).slice(0, 400) } catch { /* keep status only */ }
    return {
      source: 'vision',
      fallbackReason: `product-pipeline: slot 5/6 vision API ${response.status}: ${detail}`,
    }
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    return {
      source: 'vision',
      fallbackReason: 'product-pipeline: slot 5/6 vision API returned an unprocessable body',
    }
  }

  const choices = (json as { choices?: Array<{ message?: { content?: unknown } }> }).choices
  const text = contentText(choices?.[0]?.message?.content)
  const parsed = parseVisionJson(text)
  const slot = parsed?.slot === null ? undefined : parsed?.slot
  const confidence = typeof parsed?.confidence === 'number' && Number.isFinite(parsed.confidence)
    ? Math.min(1, Math.max(0, parsed.confidence))
    : undefined
  const label = typeof parsed?.label === 'string' && parsed.label.length > 0 ? parsed.label : undefined

  if (slot !== 5 && slot !== 6) {
    return {
      source: 'vision',
      ...label === undefined ? {} : { label },
      ...confidence === undefined ? {} : { confidence },
      fallbackReason: 'product-pipeline: slot 5/6 vision did not return slot 5 or 6',
    }
  }

  const resolvedLabel: string = label ?? SLOT_LABELS[slot] ?? ''

  if (confidence !== undefined && confidence < config.minConfidence) {
    return {
      source: 'vision',
      label: resolvedLabel,
      confidence,
      fallbackReason: `product-pipeline: slot 5/6 vision confidence ${confidence.toFixed(2)} below ${config.minConfidence}`,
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

/** Vision config that skips Ark calls (unit tests and explicit opt-out). */
export const DISABLED_ANGLE_VISION_CONFIG: AngleVisionConfig = {
  enabled: false,
  baseUrl: DEFAULT_ANGLE_VISION_BASE_URL,
  model: DEFAULT_ANGLE_VISION_MODEL,
  apiKeyEnv: DEFAULT_ANGLE_VISION_API_KEY_ENV,
  minConfidence: DEFAULT_ANGLE_VISION_MIN_CONFIDENCE,
  timeoutMs: DEFAULT_ANGLE_VISION_TIMEOUT_MS,
}
