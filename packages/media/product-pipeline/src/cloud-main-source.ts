/**
 * Original-image selection for cloud product mains, without cutout or angle presets.
 * @module @deepseek-ai/dsh-product-pipeline/cloud-main-source
 */
import { z } from 'zod'
import { openAiContentText } from '@deepseek-ai/dsh-llm/content'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { AngleVisionConfig } from './vision-angle.ts'
import { resolveAngleVisionApiKey } from './vision-angle.ts'

/** Whole article, detail crop, or an input requiring operator selection. */
export const cloudMainClassificationSchema = z.object({
  kind: z.enum(['full', 'detail', 'unknown']),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
}).strict()

/** Persisted image selection; complete rear views remain eligible. */
export type CloudMainClassification = z.infer<typeof cloudMainClassificationSchema>

/** Frozen full/detail/unknown instruction, also recorded before model submission. */
export const CLOUD_MAIN_CLASSIFIER_INSTRUCTION = '你是电商商品原图筛选器。只判断图片是否展示完整的同一件商品，不判断角度模板，不美化或补全商品。只输出JSON：{"kind":"full|detail|unknown","confidence":0.0,"reason":"简短原因"}。full：商品整体可见，包括正面、侧面、斜视、俯视、完整背面或背面的扣带朝向；完整背面没有正面Logo也必须是full。detail：仅展示局部面料、刺绣、扣带、内衬、标签或五金等特写，主要商品被画面截断。unknown：商品整体是否完整无法可靠判断、遮挡严重、多件商品或图片无法辨认。不要因商品面积小、没有Logo或缺少角度预设把完整商品判为detail。不要把局部放大图当成full。'

const responseSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.unknown().optional() }), finish_reason: z.string().nullish() })),
})

/** One extra request when the answer was cut off before any content appeared. */
const MAX_ATTEMPTS = 2

function unknownClassification(reason: string): CloudMainClassification {
  return { kind: 'unknown', confidence: 0, reason }
}

/**
 * Classify one orientation-corrected original through the configured Ark vision endpoint.
 * The single request is bounded by the configured frame budget; transport/configuration
 * failures return unknown and never authorize paid generation.
 * @param config - existing vision endpoint, credentials and confidence threshold.
 * @param imageBytes - original encoded raster bytes.
 * @param signal - cancellation and owning task deadline.
 * @param maxTokens - validated deployment response-token budget.
 * @param mediaType - admitted reference image encoding.
 * @returns validated selection or a diagnosed unknown input.
 * @param resolvedApiKey - credential-provider decision; passing even undefined disables environment fallback.
 */
export async function classifyCloudMainSource(
  config: AngleVisionConfig,
  imageBytes: Uint8Array,
  signal: AbortSignal,
  maxTokens: number,
  mediaType: ImageMediaType,
  resolvedApiKey?: string,
): Promise<CloudMainClassification> {
  signal.throwIfAborted()
  if (!config.enabled) return unknownClassification('source vision is disabled; select the original explicitly with onlyMain')
  const apiKey = arguments.length > 5 ? resolvedApiKey : resolveAngleVisionApiKey(config)
  if (apiKey === undefined) return unknownClassification('source vision credentials are unavailable; configure ' + config.apiKeyEnv)
  const image = Buffer.from(imageBytes)
  const requestBody = JSON.stringify({
    model: config.model,
    max_tokens: maxTokens,
    ...(config.disableThinking === true ? { thinking: { type: 'disabled' } } : {}),
    messages: [
      { role: 'system', content: CLOUD_MAIN_CLASSIFIER_INSTRUCTION },
      { role: 'user', content: [
        { type: 'image_url', image_url: { url: 'data:' + mediaType + ';base64,' + image.toString('base64') } },
        { type: 'text', text: '判断这张原图是完整商品、局部特写还是无法判断。' },
      ] },
    ],
  })
  let text = ''
  for (let attempt = 1; ; attempt++) {
    let response: Response
    try {
      response = await fetch(config.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
        body: requestBody,
        signal: AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]),
      })
    } catch (error: unknown) {
      signal.throwIfAborted()
      return unknownClassification('source vision request failed: ' + (error instanceof Error ? error.message : String(error)))
    }
    if (!response.ok) {
      return unknownClassification('source vision rejected the request (HTTP ' + String(response.status) + ')')
    }
    let body: unknown
    try {
      body = await response.json()
    } catch (error: unknown) {
      signal.throwIfAborted()
      return unknownClassification('source vision returned unreadable JSON: ' + (error instanceof Error ? error.message : String(error)))
    }
    const parsedBody = responseSchema.safeParse(body)
    if (!parsedBody.success) return unknownClassification('source vision returned no readable classification')
    const choice = parsedBody.data.choices[0]
    text = openAiContentText(choice?.message.content).trim()
    // A reasoning model that spends the whole budget thinking returns empty content with finish_reason=length.
    if (text.length > 0 || choice?.finish_reason !== 'length') break
    if (attempt >= MAX_ATTEMPTS) {
      return unknownClassification('source vision ran out of tokens before answering; raise cloudMainSourceVisionMaxTokens or set angleVisionDisableThinking')
    }
  }
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  let candidate: unknown
  try {
    candidate = JSON.parse(text.slice(start, end + 1))
  } catch (error: unknown) {
    return unknownClassification('source vision returned invalid classification JSON: ' + (error instanceof Error ? error.message : String(error)))
  }
  const parsed = cloudMainClassificationSchema.safeParse(candidate)
  if (!parsed.success) return unknownClassification('source vision returned invalid classification fields')
  if (parsed.data.kind !== 'unknown' && parsed.data.confidence < config.minConfidence) {
    return { ...parsed.data, kind: 'unknown', reason: 'source vision confidence is below the configured threshold: ' + parsed.data.reason }
  }
  return parsed.data
}
