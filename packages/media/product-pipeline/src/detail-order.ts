/**
 * Semantic ordering of automatically detected hat detail photographs.
 * @module @deepseek-ai/dsh-product-pipeline/detail-order
 */
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { z } from 'zod'
import { openAiContentText } from '@deepseek-ai/dsh-llm/content'
import type { CloudMainRun } from './cloud-main.ts'
import type { PreparedArticleSource } from './prepare.ts'
import { resolveAngleVisionApiKey } from './vision-angle.ts'

const PARTS = ['brim', 'front', 'strap', 'crown'] as const
const decisionSchema = z.object({
  part: z.enum([...PARTS, 'unknown']), confidence: z.number().min(0).max(1),
}).strict()
const responseSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.unknown().optional() }) })),
})
const INSTRUCTION = '你是帽子商品细节部位分类器。判断照片主要展示的部位，只输出JSON：{"part":"brim|front|strap|crown|unknown","confidence":0.0}。brim：帽檐面料、帽檐边缘或帽檐走线特写；front：帽子正面刺绣、Logo或装饰特写；strap：帽后调节带、扣具或后开口特写；crown：帽顶纽扣、顶部拼片或顶缝特写。按主要拍摄部位选择，不因图中顺带出现其他部位而改变分类。内衬、标签、完整商品照或无法可靠判断时选unknown。'
const USER_TEXT = '识别这张帽子细节照片主要展示的部位。'

/** Incomplete or unreliable automatic ordering; no detail page may use the result. */
export class DetailOrderFailure extends Error {
  /** Stable reason for requiring explicit detail photographs. */
  readonly code = 'detail-order-required'

  /**
   * @param reason - affected source, missing part, or failed classifier operation.
   * @param options - original request or parsing failure, when available.
   */
  constructor(reason: string, options?: ErrorOptions) {
    super('product-pipeline: hat detail order unavailable: ' + reason
      + '; provide brim/front/strap/crown photos or name x_1 through x_4 in that order', options)
    this.name = 'DetailOrderFailure'
  }
}

/**
 * Select one photograph per part in brim/front/strap/crown order.
 * Requests use frozen vision settings and log the exact reference and prompt before submission.
 * Unknown parts are excluded; missing parts or request failures reject the detail page.
 * Caller cancellation propagates. Earlier attachments and input records remain committed.
 * @param candidates - automatically detected crops in colour and coverage preference order.
 * @param cloud - vision settings, attachment store, credentials and durable input recorder.
 * @param signal - owning product task cancellation.
 * @returns four white-master paths, with the crown last for the hero banner.
 */
export async function orderHatDetails(
  candidates: readonly PreparedArticleSource[],
  cloud: CloudMainRun,
  signal: AbortSignal,
): Promise<readonly string[]> {
  signal.throwIfAborted()
  const config = cloud.config.classifier
  if (!config.enabled) throw new DetailOrderFailure('enable angleVisionEnabled')
  const apiKey = cloud.resolveClassifierCredential === undefined
    ? resolveAngleVisionApiKey(config) : await cloud.resolveClassifierCredential()
  if (!apiKey) throw new DetailOrderFailure('configure ' + config.apiKeyEnv)
  const selected = new Map<string, string>()
  for (const candidate of candidates) {
    signal.throwIfAborted()
    cloud.assertOwnerActive?.()
    const image = await sharp(await readFile(candidate.source.path)).rotate()
      .resize(cloud.config.referenceMaxEdge, cloud.config.referenceMaxEdge, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: cloud.config.referenceJpegQuality }).toBuffer()
    const ref = await cloud.attachments.saveImage({ data: image, mediaType: 'image/jpeg', name: candidate.source.name })
    await cloud.onModelInput?.({
      stem: candidate.source.stem, sourceHash: candidate.source.hash, referenceImage: ref,
      kind: 'classification', model: config.model, prompt: INSTRUCTION + '\n\n' + USER_TEXT,
    })
    cloud.assertOwnerActive?.()
    let response: Response
    let body: unknown
    try {
      response = await fetch(config.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ model: config.model, max_tokens: cloud.config.sourceVisionMaxTokens,
          ...(config.disableThinking === true ? { thinking: { type: 'disabled' } } : {}), messages: [
          { role: 'system', content: INSTRUCTION },
          { role: 'user', content: [
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + image.toString('base64') } },
            { type: 'text', text: USER_TEXT },
          ] },
        ] }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(config.timeoutMs)]),
      })
      if (!response.ok) throw new DetailOrderFailure(candidate.source.name + ': HTTP ' + String(response.status))
      body = await response.json()
    } catch (error: unknown) {
      signal.throwIfAborted()
      if (error instanceof DetailOrderFailure) throw error
      throw new DetailOrderFailure(candidate.source.name + ': ' + (error instanceof Error ? error.message : String(error)), { cause: error })
    }
    const envelope = responseSchema.safeParse(body)
    if (!envelope.success) throw new DetailOrderFailure(candidate.source.name + ': invalid response')
    const text = openAiContentText(envelope.data.choices[0]?.message.content).trim()
    let value: unknown
    try {
      value = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
    } catch (error: unknown) {
      throw new DetailOrderFailure(candidate.source.name + ': invalid JSON: '
        + (error instanceof Error ? error.message : String(error)), { cause: error })
    }
    const decision = decisionSchema.safeParse(value)
    if (!decision.success) throw new DetailOrderFailure(candidate.source.name + ': invalid part or confidence')
    const { part, confidence } = decision.data
    if (part !== 'unknown' && confidence >= config.minConfidence && !selected.has(part)) selected.set(part, candidate.master)
  }
  const missing = PARTS.filter(part => !selected.has(part))
  if (missing.length > 0) throw new DetailOrderFailure('missing reliable ' + missing.join('/'))
  return PARTS.flatMap((part) => {
    const file = selected.get(part)
    return file === undefined ? [] : [file]
  })
}
