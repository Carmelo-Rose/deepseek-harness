/**
 * Ark vision same-product judgement: one request carries the 1688 supplier
 * main image plus every Dewu Top5 crop, and the model answers which rank — if
 * any — is the same physical product. One call per offer instead of one per
 * candidate keeps the screening cost proportional to the offer count.
 *
 * The verdict is binary by design: there is no "unsure" bucket. Anything the
 * model cannot answer cleanly (transport failure, non-JSON reply, out-of-range
 * rank) becomes {@link JudgeFailed}, and the run records that offer as failed
 * rather than counting it as qualified.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/judge
 */

import { openAiContentText } from '@deepseek-ai/dsh-llm/content'
import { isManagedQianwenBaseUrl } from '@deepseek-ai/dsh-util-values/managed-model-routing'

/** Ark endpoint, model, and budget for one same-product judgement. */
export interface JudgeSettings {
  /** OpenAI-compatible Ark base URL. */
  readonly baseUrl: string
  /** Vision model id. */
  readonly model: string
  /** Budget for each request attempt, in milliseconds. */
  readonly timeoutMs: number
  /**
   * `reasoning_effort` sent to a thinking model; empty or omitted sends none.
   * Unbounded thinking on doubao-seed ran 4k+ reasoning tokens and 100 s+ on
   * one offer, while `low` answered the same offers in 5–16 s with the same
   * verdicts.
   */
  readonly reasoningEffort?: string
  /** Total request attempts; a transport failure, timeout, 429, or 5xx is retried. Defaults to 1. */
  readonly attempts?: number
}

/** One Dewu Top5 candidate image handed to the judge. */
export interface JudgeCandidate {
  /** Result position on the Dewu grid (1-based). */
  readonly rank: number
  /** Cropped candidate image bytes. */
  readonly data: Uint8Array
  /** Media type of {@link JudgeCandidate.data}. */
  readonly mediaType: string
}

/** The judge found the supplier product among the Dewu candidates. */
export interface JudgeMatch {
  /** Discriminant. */
  readonly kind: 'match'
  /** Dewu rank carrying the same product. */
  readonly rank: number
  /** Model-reported confidence, when it returned one. */
  readonly confidence?: number
}

/** The judge found no candidate showing the same product. */
export interface JudgeNone {
  /** Discriminant. */
  readonly kind: 'none'
  /** Model-reported confidence, when it returned one. */
  readonly confidence?: number
}

/** The judgement could not be obtained; the offer is recorded as failed. */
export interface JudgeFailed {
  /** Discriminant. */
  readonly kind: 'failed'
  /** Why no verdict was reached, for the report's remark column. */
  readonly reason: string
}

/** Outcome of one same-product judgement. */
export type JudgeOutcome = JudgeMatch | JudgeNone | JudgeFailed

const JUDGE_INSTRUCTION = `你是同款商品判定器。第一张图是 1688 供应商的商品主图，后面的图按顺序是得物搜索结果 rank 1..N。
判断后面这些图里有没有和第一张是「同一件商品」：允许拍摄角度、背景、模特、配色标注不同；只是风格相似、品类相同但款式不同，都不算同款。
只输出一行 JSON，不要 markdown 或其它文字：
{"match_rank":null 或 1..N,"confidence":0.0-1.0}
有多个同款时给最靠前的 rank；一个都不是同款时 match_rank 为 null。`

/** One parsed judge reply before range validation. */
interface JudgeJson {
  match_rank?: number | null
  confidence?: number
}

/**
 * Read the Ark API key from the configured environment variable.
 * @param apiKeyEnv - environment variable name holding the key.
 * @param env - environment mapping to read.
 * @returns the key when set and non-empty, otherwise undefined.
 */
export function resolveJudgeApiKey(apiKeyEnv: string, env: Record<string, string | undefined> = process.env): string | undefined {
  const value = env[apiKeyEnv]
  return value !== undefined && value.length > 0 ? value : undefined
}

/**
 * True for a cancellation raised through an AbortSignal rather than a
 * transport failure the judgement may absorb.
 * @param error - the thrown value.
 * @returns whether the value is an abort.
 */
function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * Extract the last JSON object embedded in a model reply.
 * @param text - assistant text content.
 * @returns the parsed object, or undefined when the reply carries none.
 */
function parseJudgeJson(text: string): JudgeJson | undefined {
  const trimmed = text.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    const value: unknown = JSON.parse(trimmed.slice(start, end + 1))
    /* v8 ignore next -- a `{...}` JSON slice always parses to a non-null object */
    if (value === null || typeof value !== 'object') return undefined
    return value
  } catch {
    // Not JSON: the caller records this offer as failed.
    return undefined
  }
}

/**
 * Encode one image as the data URL the Ark vision API accepts.
 * @param data - raw image bytes.
 * @param mediaType - image media type.
 * @returns the `data:` URL.
 */
function dataUrl(data: Uint8Array, mediaType: string): string {
  return `data:${mediaType};base64,${Buffer.from(data).toString('base64')}`
}

/**
 * Ask the Ark vision model whether any Dewu candidate is the same product as
 * the supplier main image.
 * @param settings - Ark endpoint, model, and request budget.
 * @param apiKey - Bearer token.
 * @param query - the 1688 supplier main image.
 * @param candidates - Dewu Top5 crops in rank order; an empty list short-circuits to `none`.
 * @param signal - cooperative cancellation.
 * @returns the match, the explicit no-match, or the failure reason.
 * @throws when `signal` aborts the request.
 */
export async function judgeSameProduct(
  settings: JudgeSettings,
  apiKey: string,
  query: { readonly data: Uint8Array; readonly mediaType: string },
  candidates: readonly JudgeCandidate[],
  signal: AbortSignal,
): Promise<JudgeOutcome> {
  if (candidates.length === 0) return { kind: 'none' }
  const url = `${settings.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const content: unknown[] = [{ type: 'image_url', image_url: { url: dataUrl(query.data, query.mediaType) } }]
  for (const candidate of candidates) {
    content.push({ type: 'image_url', image_url: { url: dataUrl(candidate.data, candidate.mediaType) } })
  }
  content.push({
    type: 'text',
    text: `第一张是 1688 主图，之后 ${String(candidates.length)} 张依次是得物 rank ${candidates.map(candidate => String(candidate.rank)).join('、')}。判断有没有同款。`,
  })

  const effort = settings.reasoningEffort?.trim() ?? ''
  let thinkingField: Record<string, unknown>
  if (isManagedQianwenBaseUrl(settings.baseUrl)) thinkingField = { enable_thinking: false }
  else if (effort.length > 0) thinkingField = { reasoning_effort: effort }
  else thinkingField = { thinking: { type: 'disabled' } }
  const body = JSON.stringify({
    model: settings.model,
    max_tokens: 128,
    ...thinkingField,
    messages: [
      { role: 'system', content: JUDGE_INSTRUCTION },
      { role: 'user', content },
    ],
  })
  const attempts = Math.max(1, Math.floor(settings.attempts ?? 1))

  let response: Response | undefined
  let failure: JudgeFailed | undefined
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(settings.timeoutMs)]),
      })
    } catch (error: unknown) {
      if (isAbortError(error) && signal.aborted) throw error
      failure = { kind: 'failed', reason: `同款判定请求失败：${error instanceof Error ? error.message : String(error)}` }
      response = undefined
      continue
    }
    if (response.ok) break
    let detail = ''
    try { detail = (await response.text()).slice(0, 200) } catch (_bodyReadFailed) { /* keep the status only */ }
    failure = { kind: 'failed', reason: `同款判定 API ${String(response.status)}：${detail}` }
    // Only a rate limit or a server-side error can clear on its own; a 4xx request error will not.
    if (response.status !== 429 && response.status < 500) break
  }
  if (response === undefined || !response.ok) {
    /* v8 ignore next -- every exit without an ok response has recorded a failure */
    return failure ?? { kind: 'failed', reason: '同款判定请求失败' }
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (error: unknown) {
    if (isAbortError(error) && signal.aborted) throw error
    return { kind: 'failed', reason: '同款判定 API 返回了无法解析的响应体' }
  }

  const choices = (json as { choices?: Array<{ message?: { content?: unknown } }> }).choices
  const parsed = parseJudgeJson(openAiContentText(choices?.[0]?.message?.content))
  if (parsed === undefined) {
    return { kind: 'failed', reason: '同款判定返回了无法解析的 JSON' }
  }
  const confidence = typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
    ? Math.min(1, Math.max(0, parsed.confidence))
    : undefined
  const rank = parsed.match_rank
  if (rank === null || rank === undefined) {
    return confidence === undefined ? { kind: 'none' } : { kind: 'none', confidence }
  }
  if (!Number.isInteger(rank) || !candidates.some(candidate => candidate.rank === rank)) {
    return { kind: 'failed', reason: `同款判定返回了不在候选范围内的 match_rank ${String(rank)}` }
  }
  return confidence === undefined ? { kind: 'match', rank } : { kind: 'match', rank, confidence }
}
