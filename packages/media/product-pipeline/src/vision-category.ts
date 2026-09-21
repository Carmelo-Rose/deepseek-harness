/**
 * Volcengine Ark vision classifier for a product folder's category.
 *
 * The label set is never hard-coded: it is the set of `detail.taxonomy.category`
 * values the verified template catalog currently declares. A new template
 * bundle that names a category the classifier has never seen extends the
 * question by existing, so adding a product line is a template-authoring
 * change rather than a code change.
 * @module @deepseek-ai/dsh-product-pipeline/vision-category
 */

import {
  readVisionApiKey, requestArkVision, visionFields,
} from './ark-vision.ts'

/** OpenAI-compatible Ark endpoint used when cordis.yml omits `categoryVisionBaseUrl`. */
export const DEFAULT_CATEGORY_VISION_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3'
/** Vision model used when cordis.yml omits `categoryVisionModel`. */
export const DEFAULT_CATEGORY_VISION_MODEL = 'doubao-seed-2.0-lite'
/** Environment variable holding the Ark API key. */
export const DEFAULT_CATEGORY_VISION_API_KEY_ENV = 'ARK_API_KEY'
/** Default per-folder classification budget in milliseconds. */
export const DEFAULT_CATEGORY_VISION_TIMEOUT_MS = 30_000
/** Default confidence floor below which the answer is treated as unknown. */
export const DEFAULT_CATEGORY_VISION_MIN_CONFIDENCE = 0.7
/** The reserved answer meaning "none of the offered categories". */
export const CATEGORY_UNKNOWN = 'unknown'

/** Runtime knobs for per-folder Ark category classification. */
export interface CategoryVisionConfig {
  readonly enabled: boolean
  readonly baseUrl: string
  readonly model: string
  readonly apiKeyEnv: string
  readonly minConfidence: number
  readonly timeoutMs: number
}

/** One category the template catalog currently offers, as the picker groups it. */
export interface ProductCategoryOption {
  /** Stable taxonomy id shared with `ProductTemplateChoice.category.id`. */
  readonly id: string
  readonly zh: string
  readonly en: string
}

/**
 * Outcome of one classification. `category` is present only when the model
 * named an offered id at or above the confidence floor; every other outcome
 * carries `fallbackReason` so the picker can say why it is showing everything.
 */
export interface ResolvedProductCategory {
  readonly category?: string
  readonly confidence?: number
  readonly fallbackReason?: string
}

/**
 * Read the Ark API key from the configured environment variable.
 * @param config - resolved category-vision configuration.
 * @returns the key when set and non-empty.
 */
export function resolveCategoryVisionApiKey(config: CategoryVisionConfig): string | undefined {
  return readVisionApiKey(config.apiKeyEnv)
}

/**
 * Build the classifier instruction for the categories currently on offer.
 * @param options - taxonomy values read off the verified template catalog.
 * @returns the system turn naming every legal answer.
 */
export function categoryClassifierInstruction(options: readonly ProductCategoryOption[]): string {
  const ids = [...options.map(option => option.id), CATEGORY_UNKNOWN].join('|')
  const lines = options.map(option => `- ${option.id}：${option.zh}（${option.en}）`).join('\n')
  return `你是商品品类分类器。根据图片判断这件商品属于哪个品类。
只输出一行 JSON，不要 markdown 或其它文字：
{"category":"${ids}","confidence":0.0-1.0}
可选品类：
${lines}
只依据画面中的商品本体判断，忽略背景、道具和模特。
商品不属于以上任何品类，或无法判断时，category 填 ${CATEGORY_UNKNOWN}。`
}

/**
 * Classify one whole-article frame into a template-catalog category.
 *
 * Every non-answer is a soft one: an unusable body, an id outside the offered
 * set, or a confidence below the floor all resolve to "no category" with a
 * reason, because the picker's documented fallback is to show every template
 * rather than to block the operator.
 * @param config - Ark endpoint, model, confidence floor, and budget.
 * @param apiKey - Bearer token.
 * @param imageBytes - original `原图` bytes of one whole-article frame.
 * @param mimeType - image/jpeg or image/png.
 * @param options - the categories the template catalog currently offers.
 * @param signal - cooperative cancellation.
 * @returns the named category when confident; otherwise a diagnostic fallback.
 */
export async function classifyProductCategoryVision(
  config: CategoryVisionConfig,
  apiKey: string,
  imageBytes: Buffer,
  mimeType: string,
  options: readonly ProductCategoryOption[],
  signal: AbortSignal,
): Promise<ResolvedProductCategory> {
  if (options.length === 0) {
    return { fallbackReason: 'product-pipeline: category vision has no template categories to choose from' }
  }

  const response = await requestArkVision(config, apiKey, imageBytes, mimeType, signal, {
    instruction: categoryClassifierInstruction(options),
    userText: '这件商品属于哪个品类？',
    maxTokens: 64,
  }, 'category vision')
  if (!response.ok) return { fallbackReason: response.reason }

  const parsed = response.parsed
  if (parsed === undefined) {
    return { fallbackReason: 'product-pipeline: category vision returned unparseable JSON' }
  }

  const { confidence } = visionFields(parsed)
  const answer = typeof parsed.category === 'string' ? parsed.category.trim().toLowerCase() : ''
  const matched = options.find(option => option.id.toLowerCase() === answer)

  if (matched === undefined) {
    return {
      ...confidence === undefined ? {} : { confidence },
      fallbackReason: answer === CATEGORY_UNKNOWN || answer === ''
        ? 'product-pipeline: category vision could not name an offered category'
        : `product-pipeline: category vision returned unoffered category '${answer}'`,
    }
  }

  if (confidence !== undefined && confidence < config.minConfidence) {
    return {
      confidence,
      fallbackReason: `product-pipeline: category vision confidence ${confidence.toFixed(2)} below ${config.minConfidence}`,
    }
  }

  return { category: matched.id, confidence: confidence ?? 1 }
}

/** Vision config that skips Ark calls (unit tests and explicit opt-out). */
export const DISABLED_CATEGORY_VISION_CONFIG: CategoryVisionConfig = {
  enabled: false,
  baseUrl: DEFAULT_CATEGORY_VISION_BASE_URL,
  model: DEFAULT_CATEGORY_VISION_MODEL,
  apiKeyEnv: DEFAULT_CATEGORY_VISION_API_KEY_ENV,
  minConfidence: DEFAULT_CATEGORY_VISION_MIN_CONFIDENCE,
  timeoutMs: DEFAULT_CATEGORY_VISION_TIMEOUT_MS,
}
