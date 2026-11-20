/** GrsAI video submission and asynchronous result polling. */
import { setTimeout as wait } from 'node:timers/promises'
import type { ResolvedConfig, VideoRequest } from './generation.ts'

interface VendorResponse {
  id?: string
  status?: string
  error?: string | null
  results?: Array<{ url?: string }>
}

async function readVendorResponse(response: Response): Promise<VendorResponse> {
  let raw: unknown
  try {
    raw = await response.json()
  } catch (error) {
    throw new Error(`generate_video: vendor returned invalid JSON: ${String(error)}`)
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('generate_video: vendor response must be a JSON object')
  const value = raw as Record<string, unknown>
  if ((value.id !== undefined && typeof value.id !== 'string')
    || (value.status !== undefined && typeof value.status !== 'string')
    || (value.error !== undefined && value.error !== null && typeof value.error !== 'string')
    || (value.results !== undefined && (!Array.isArray(value.results) || value.results.some((result: unknown) =>
      typeof result !== 'object' || result === null || ('url' in result && typeof result.url !== 'string'))))) {
    throw new Error('generate_video: vendor response has invalid task or result fields')
  }
  if (!response.ok) throw new Error(`generate_video: vendor HTTP ${String(response.status)}: ${value.error ?? 'request failed'}`)
  if (value.status === 'failed' || value.status === 'violation') {
    throw new Error(`generate_video: vendor ${value.status}: ${value.error ?? 'generation failed'}`)
  }
  return value
}

function resultUrl(value: VendorResponse): string | undefined {
  const url = value.results?.find(result => typeof result.url === 'string')?.url
  return url === undefined || !/^https?:\/\//u.test(url) ? undefined : url
}

/** Whether a submit failure provably never reached the provider, so repetition is safe. */
function notSubmitted(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined
  const attempts: readonly unknown[] = cause instanceof AggregateError ? cause.errors : [cause]
  return attempts.some(value => value instanceof Error && 'code' in value
    && (value.code === 'ECONNREFUSED' || value.code === 'ENOTFOUND' || value.code === 'EAI_AGAIN' || value.code === 'UND_ERR_CONNECT_TIMEOUT'))
}

/**
 * Submit once and poll without repeating a billable request.
 * @param config - endpoint, byte limit and polling budget.
 * @param apiKey - resolved deployment credential.
 * @param request - fully resolved model request, including encoded media.
 * @param signal - cancellation shared with the owning generation operation.
 * @returns a temporary result URL for immediate durable download.
 */
export async function generateVideoUrl(config: ResolvedConfig, apiKey: string, request: VideoRequest,
  signal: AbortSignal): Promise<string> {
  const { model, prompt, resolution, duration, seed, promptSkill, images, audios, firstFrame, lastFrame, videos } = request
  const aspectRatio = model === 'minimax-h3'
    ? request.aspectRatio === '9:16' ? 'portrait' : 'landscape'
    : request.aspectRatio
  const body = JSON.stringify({ model, prompt, aspectRatio, resolution, duration, seed, promptSkill,
    images, audios, firstFrame, lastFrame, videos, replyType: config.replyType })
  if (Buffer.byteLength(body) > config.maxRequestBytes) throw new Error('generate_video: encoded request exceeds maxRequestBytes')
  let response: Response
  try {
    response = await fetch(config.baseUrl, {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body, signal,
    })
  } catch (error) {
    signal.throwIfAborted()
    if (notSubmitted(error)) throw error
    throw new Error('generate_video: submission outcome is unknown; the provider may have accepted a paid job. Check the provider before submitting again.', { cause: error })
  }
  let value = await readVendorResponse(response)
  const completed = resultUrl(value)
  if (completed !== undefined) return completed
  if (value.status === 'succeeded') throw new Error('generate_video: completed vendor task has no downloadable video URL')
  const id = value.id
  if (id === undefined || id.length === 0) throw new Error(`generate_video: vendor response contained neither a video URL nor a job id: ${value.error ?? JSON.stringify(value)}`)
  const deadline = Date.now() + config.timeoutMs
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    await wait(config.pollIntervalMs, undefined, { signal })
    const url = new URL(config.resultUrl)
    url.searchParams.set('id', id)
    value = await readVendorResponse(await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal }))
    const result = resultUrl(value)
    if (result !== undefined) return result
    if (value.status === 'succeeded') throw new Error('generate_video: completed vendor task has no downloadable video URL')
  }
  throw new Error(`generate_video: timed out waiting for vendor job ${id}`)
}
