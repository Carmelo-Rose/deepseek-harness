/**
 * Volcengine Ark vision classifier for hat main-image shoot angles (slots 1–6).
 * @module @deepseek-ai/dsh-product-pipeline/vision-angle
 */

import sharp from 'sharp'
import { openAiContentText } from '@deepseek-ai/dsh-llm/content'
import { managedBaseUrl, readManagedKey, readManagedModelRoute } from '@deepseek-ai/dsh-util-values/managed-model-routing'
import type { ResolvedProductAngle } from './angle-resolve.ts'

/** OpenAI-compatible DeepSeek endpoint used when cordis.yml omits `angleVisionBaseUrl`. */
export const DEFAULT_ANGLE_VISION_BASE_URL = 'https://api.deepseek.com'
/** Vision model used when cordis.yml omits `angleVisionModel`. */
export const DEFAULT_ANGLE_VISION_MODEL = 'deepseek-flash'
/** Environment variable holding the DeepSeek API key. */
export const DEFAULT_ANGLE_VISION_API_KEY_ENV = 'DEEPSEEK_API_KEY'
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
  /** Request-local credential for an explicitly managed angle route. */
  readonly apiKey?: string
  /** Select the Qianwen thinking parameter on managed angle requests. */
  readonly qianwen?: boolean
  readonly minConfidence: number
  readonly timeoutMs: number
  /** Send `thinking: {type: 'disabled'}` so a reasoning model cannot spend the response-token budget before answering. */
  readonly disableThinking?: boolean | undefined
}

/**
 * Resolve only the angle-classification route; other image classifiers keep their original configuration.
 * @param config - deployment angle-vision settings.
 * @returns the managed Qianwen angle settings, or `config` when no route is assigned.
 */
export function resolveManagedAngleVision(config: AngleVisionConfig): AngleVisionConfig {
  const route = readManagedModelRoute('productAngle')
  return route ? { ...config, baseUrl: managedBaseUrl(route), model: route.model,
    apiKey: readManagedKey(route), qianwen: true } : config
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
  if (config.apiKey) return config.apiKey
  const value = process.env[config.apiKeyEnv]
  return value !== undefined && value.length > 0 ? value : undefined
}

/** Cordis plugin config fields backed by `PRODUCT_ANGLE_VISION_*` and `DEEPSEEK_API_KEY`. */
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
    const maxEdge = Math.max(meta.width, meta.height)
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
    const parsed = JSON.parse(trimmed.slice(start, end + 1)) as VisionJson | null
    if (!parsed || typeof parsed !== 'object') return undefined
    return parsed
  } catch {
    return undefined
  }
}

/**
 * Attempts spent on one classification. Ark tail latency on a single draw can
 * exceed the whole budget while a retry answers in seconds, so `timeoutMs` is
 * the total per-frame budget split evenly across attempts.
 */
export const ANGLE_VISION_ATTEMPTS = 2

/** What distinguishes the three Ark classifiers on the wire. */
interface AngleVisionPrompt {
  readonly instruction: string
  readonly userText: string
  readonly maxTokens: number
}

/** One classifier round trip: a well-formed body, or a diagnosed failure. */
type AngleVisionResponse =
  | { readonly ok: true; readonly parsed: VisionJson | undefined }
  | { readonly ok: false; readonly retryable: boolean; readonly reason: string }

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

async function attemptAngleVision(
  config: AngleVisionConfig,
  apiKey: string,
  url: string,
  body: string,
  signal: AbortSignal,
  classifier: string,
): Promise<AngleVisionResponse> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body,
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(Math.max(1, Math.ceil(config.timeoutMs / ANGLE_VISION_ATTEMPTS))),
      ]),
    })
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    return {
      ok: false,
      retryable: true,
      reason: `product-pipeline: ${classifier} request failed: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  if (!response.ok) {
    let detail = ''
    try { detail = (await response.text()).slice(0, 400) } catch (_bodyReadFailed) { /* keep status only */ }
    return {
      ok: false,
      retryable: isRetryableStatus(response.status),
      reason: `product-pipeline: ${classifier} API ${response.status}: ${detail}`,
    }
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    return {
      ok: false,
      retryable: true,
      reason: `product-pipeline: ${classifier} API returned an unprocessable body`,
    }
  }

  const choices = (json as { choices?: Array<{ message?: { content?: unknown } }> }).choices
  return { ok: true, parsed: parseVisionJson(openAiContentText(choices?.[0]?.message?.content)) }
}

/**
 * Call one Ark classifier, retrying transport failures within the frame budget.
 * A per-attempt timeout or a 408/429/5xx is retried; a 4xx, a parsed body, and
 * caller cancellation are not.
 * @param config - Ark endpoint, model, and total per-frame budget.
 * @param apiKey - Bearer token.
 * @param imageBytes - original `原图` bytes.
 * @param mimeType - image/jpeg or image/png.
 * @param signal - cooperative cancellation.
 * @param prompt - classifier instruction, user turn, and token ceiling.
 * @param classifier - diagnostic name used in fallback reasons.
 * @returns the last attempt's response.
 */
async function requestAngleVision(
  config: AngleVisionConfig,
  apiKey: string,
  imageBytes: Buffer,
  mimeType: string,
  signal: AbortSignal,
  prompt: AngleVisionPrompt,
  classifier: string,
): Promise<AngleVisionResponse> {
  const encoded = await encodeVisionImage(imageBytes, mimeType)
  const dataUrl = `data:${encoded.mimeType};base64,${encoded.bytes.toString('base64')}`
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const body = JSON.stringify({
    model: config.model,
    max_tokens: prompt.maxTokens,
    ...(config.qianwen ? { enable_thinking: false } : { thinking: { type: 'disabled' } }),
    messages: [
      { role: 'system', content: prompt.instruction },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: dataUrl } },
          { type: 'text', text: prompt.userText },
        ],
      },
    ],
  })

  let last = await attemptAngleVision(config, apiKey, url, body, signal, classifier)
  for (
    let attempt = 2;
    attempt <= ANGLE_VISION_ATTEMPTS && !last.ok && last.retryable && !signal.aborted;
    attempt += 1
  ) {
    last = await attemptAngleVision(config, apiKey, url, body, signal, classifier)
  }
  return last
}

/**
 * Read the shared confidence and label fields off one classifier body.
 * @param parsed - parsed classifier JSON, when the body carried any.
 * @returns normalized confidence and label.
 */
function visionFields(parsed: VisionJson | undefined): {
  readonly confidence: number | undefined
  readonly label: string | undefined
} {
  return {
    confidence: typeof parsed?.confidence === 'number' && Number.isFinite(parsed.confidence)
      ? Math.min(1, Math.max(0, parsed.confidence))
      : undefined,
    label: typeof parsed?.label === 'string' && parsed.label.length > 0 ? parsed.label : undefined,
  }
}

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
  response: AngleVisionResponse,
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
  const response = await requestAngleVision(config, apiKey, imageBytes, mimeType, signal, {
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
  const response = await requestAngleVision(config, apiKey, imageBytes, mimeType, signal, {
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
  const response = await requestAngleVision(config, apiKey, imageBytes, mimeType, signal, {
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
