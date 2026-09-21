/**
 * Volcengine Ark vision classifier for hat main-image shoot angles (slots 1–6).
 * @module @deepseek-ai/dsh-product-pipeline/vision-angle
 */

import {
  ARK_VISION_ATTEMPTS, readVisionApiKey, requestArkVision, visionFields,
  type ArkVisionResponse,
} from './ark-vision.ts'
import type { ResolvedProductAngle } from './angle-resolve.ts'

/** OpenAI-compatible Ark endpoint used when cordis.yml omits `angleVisionBaseUrl`. */
export const DEFAULT_ANGLE_VISION_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3'
/** Vision model used when cordis.yml omits `angleVisionModel`. */
export const DEFAULT_ANGLE_VISION_MODEL = 'doubao-seed-2.0-lite'
/** Environment variable holding the Ark API key. */
export const DEFAULT_ANGLE_VISION_API_KEY_ENV = 'ARK_API_KEY'
/** Default per-frame vision call budget in milliseconds. */
export const DEFAULT_ANGLE_VISION_TIMEOUT_MS = 30_000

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

/**
 * Read the Ark API key from the configured environment variable.
 * @param config - resolved angle-vision configuration.
 * @returns the key when set and non-empty.
 */
export function resolveAngleVisionApiKey(config: AngleVisionConfig): string | undefined {
  return readVisionApiKey(config.apiKeyEnv)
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

/** Attempts spent on one classification; the angle tests assert on it. */
export const ANGLE_VISION_ATTEMPTS = ARK_VISION_ATTEMPTS

/**
 * Turn one binary classifier response into a resolved angle.
 * @param config - confidence threshold.
 * @param response - transport outcome for the pair.
 * @param slots - the only two slots this classifier may return.
 * @param classifier - diagnostic name used in fallback reasons.
 * @returns one of `slots` when confident; otherwise a diagnostic fallback.
 */
function binaryVisionAngle(
  config: AngleVisionConfig,
  response: ArkVisionResponse,
  slots: readonly [number, number],
  classifier: string,
): ResolvedProductAngle {
  if (!response.ok) return { source: 'vision', fallbackReason: response.reason }
  const parsed = response.parsed
  const slot = parsed?.slot === null ? undefined : parsed?.slot
  const { confidence, label } = visionFields(parsed)

  if (slot !== slots[0] && slot !== slots[1]) {
    return {
      source: 'vision',
      ...label === undefined ? {} : { label },
      ...confidence === undefined ? {} : { confidence },
      fallbackReason: `product-pipeline: ${classifier} did not return slot ${slots[0]} or ${slots[1]}`,
    }
  }

  const resolvedLabel: string = label ?? SLOT_LABELS[slot] ?? ''

  if (confidence !== undefined && confidence < config.minConfidence) {
    return {
      source: 'vision',
      label: resolvedLabel,
      confidence,
      fallbackReason: `product-pipeline: ${classifier} confidence ${confidence.toFixed(2)} below ${config.minConfidence}`,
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
  const response = await requestArkVision(config, apiKey, imageBytes, mimeType, signal, {
    instruction: CLASSIFIER_INSTRUCTION,
    userText: '分类这张帽子主图的角度。',
    maxTokens: 128,
  }, 'angle vision')
  if (!response.ok) return { source: 'vision', fallbackReason: response.reason }

  const parsed = response.parsed
  if (parsed === undefined) {
    return {
      source: 'vision',
      fallbackReason: 'product-pipeline: angle vision returned unparseable JSON',
    }
  }

  const { confidence, label } = visionFields(parsed)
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
  const response = await requestArkVision(config, apiKey, imageBytes, mimeType, signal, {
    instruction: SLOT12_CLASSIFIER_INSTRUCTION,
    userText: '这是 slot 1 还是 slot 2？',
    maxTokens: 64,
  }, 'slot 1/2 vision')
  return binaryVisionAngle(config, response, [1, 2], 'slot 1/2 vision')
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
  const response = await requestArkVision(config, apiKey, imageBytes, mimeType, signal, {
    instruction: SLOT56_CLASSIFIER_INSTRUCTION,
    userText: '这是 slot 5 还是 slot 6？',
    maxTokens: 64,
  }, 'slot 5/6 vision')
  return binaryVisionAngle(config, response, [5, 6], 'slot 5/6 vision')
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
