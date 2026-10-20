/**
 * Shared chat-completion request for the single-answer image classifiers.
 * @module @deepseek-ai/dsh-product-pipeline/classifier-completion
 */
import { z } from 'zod'
import { openAiContentText } from '@deepseek-ai/dsh-llm/content'
import type { AngleVisionConfig } from './vision-angle.ts'

const responseSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.unknown().optional() }), finish_reason: z.string().nullish() })),
})

/** One extra request when the answer was cut off before any content appeared. */
const MAX_ATTEMPTS = 2

/** Answer text, or a lower-case failure phrase that callers prefix with their own subject. */
export type ClassifierCompletion = { readonly text: string } | { readonly failure: string }

/**
 * Ask the configured vision endpoint one classification question.
 * A reasoning model that spends the whole token budget thinking replies with empty content and
 * finish_reason=length; that is retried once and then reported as running out of tokens, not as bad JSON.
 * `config.disableThinking` additionally stops the model from reasoning at all.
 * @param config - vision endpoint, model, per-request timeout and thinking switch.
 * @param apiKey - resolved bearer credential.
 * @param maxTokens - response-token budget.
 * @param messages - OpenAI chat messages including the image.
 * @param signal - owning task cancellation; rethrown when it fires.
 * @returns the trimmed answer text or a failure phrase.
 */
export async function requestClassifierCompletion(
  config: AngleVisionConfig,
  apiKey: string,
  maxTokens: number,
  messages: readonly unknown[],
  signal: AbortSignal,
): Promise<ClassifierCompletion> {
  const requestBody = JSON.stringify({
    model: config.model,
    max_tokens: maxTokens,
    ...(config.disableThinking === true ? { thinking: { type: 'disabled' } } : {}),
    messages,
  })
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
      return { failure: 'request failed: ' + (error instanceof Error ? error.message : String(error)) }
    }
    if (!response.ok) return { failure: 'rejected the request (HTTP ' + String(response.status) + ')' }
    let body: unknown
    try {
      body = await response.json()
    } catch (error: unknown) {
      signal.throwIfAborted()
      return { failure: 'returned unreadable JSON: ' + (error instanceof Error ? error.message : String(error)) }
    }
    const parsedBody = responseSchema.safeParse(body)
    if (!parsedBody.success) return { failure: 'returned no readable classification' }
    const choice = parsedBody.data.choices[0]
    const text = openAiContentText(choice?.message.content).trim()
    if (text.length > 0 || choice?.finish_reason !== 'length') return { text }
    if (attempt >= MAX_ATTEMPTS) {
      return { failure: 'ran out of tokens before answering; raise cloudMainSourceVisionMaxTokens or set angleVisionDisableThinking' }
    }
  }
}
