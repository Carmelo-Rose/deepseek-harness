/** GrsAI video submission and asynchronous result polling. */
import { setTimeout as wait } from 'node:timers/promises'
import { errorChain, HarnessError } from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig, VideoRequest } from './generation.ts'

interface VendorResponse {
  id?: string
  status?: string
  error?: string | null
  results?: Array<{ url?: string }>
}

const CONNECT_FAILURE_CODES = new Set([
  'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT',
])
const TRANSPORT_FAILURE_CODES = new Set([
  ...CONNECT_FAILURE_CODES, 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
])

class VideoVendorHttpError extends HarnessError {
  constructor(readonly status: number, readonly vendorError?: string | null) {
    super(`generate_video: vendor HTTP ${String(status)}: ${vendorError ?? 'request failed'}`, 'VIDEO_VENDOR_HTTP_ERROR')
    this.name = 'VideoVendorHttpError'
  }
}

async function readVendorResponse(response: Response, signal: AbortSignal): Promise<VendorResponse> {
  let raw: unknown
  try {
    raw = await response.json()
  } catch (error) {
    signal.throwIfAborted()
    if (isVideoTransportFailure(error)) throw error
    throw new HarnessError(`generate_video: vendor returned invalid JSON: ${String(error)}`, 'VIDEO_VENDOR_INVALID_RESPONSE', { cause: error })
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
  if (!response.ok) throw new VideoVendorHttpError(response.status, value.error)
  if (value.status === 'failed' || value.status === 'violation') {
    throw new Error(`generate_video: vendor ${value.status}: ${value.error ?? 'generation failed'}`)
  }
  return value
}

function resultUrl(value: VendorResponse): string | undefined {
  const url = value.results?.find(result => typeof result.url === 'string')?.url
  return url === undefined || !/^https?:\/\//u.test(url) ? undefined : url
}

function transportCauses(error: unknown): readonly unknown[] {
  const cause = error instanceof TypeError ? error.cause : undefined
  return cause instanceof AggregateError ? cause.errors : [cause]
}

function hasTransportCode(cause: unknown, codes: ReadonlySet<string>): boolean {
  return cause instanceof Error && 'code' in cause && typeof cause.code === 'string' && codes.has(cause.code)
}

/**
 * Identify a network failure while fetching GrsAI results or downloading an MP4.
 * @param error - the failure from fetch or the response stream.
 * @returns whether the underlying Node error identifies a network failure.
 */
export function isVideoTransportFailure(error: unknown): error is TypeError {
  return transportCauses(error).some(cause => hasTransportCode(cause, TRANSPORT_FAILURE_CODES))
}

function notSubmitted(error: unknown): boolean {
  const causes = transportCauses(error)
  return causes.length > 0 && causes.every(cause => hasTransportCode(cause, CONNECT_FAILURE_CODES))
}

function isRetryableResultFailure(error: unknown): error is Error {
  return isVideoTransportFailure(error) || (error instanceof VideoVendorHttpError && error.status === 404
    && error.vendorError === 'result not exist, valid for 2 hours')
}

function unknownSubmission(error: unknown): HarnessError {
  return new HarnessError(`generate_video: submission outcome is unknown. The provider may have accepted a paid job. Check the provider before submitting again. ${errorChain(error)}`,
    'VIDEO_SUBMISSION_OUTCOME_UNKNOWN', { cause: error })
}

/**
 * Submit once and poll without repeating a billable request.
 * Transport failures and GrsAI's missing-result response repeat the same result query within the polling budget.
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
    if (notSubmitted(error)) {
      throw new HarnessError(`generate_video: provider was unreachable before acceptance: ${errorChain(error)}`, 'VIDEO_VENDOR_UNAVAILABLE', { cause: error })
    }
    throw unknownSubmission(error)
  }
  let value: VendorResponse
  try {
    value = await readVendorResponse(response, signal)
  } catch (error) {
    if (isVideoTransportFailure(error)) throw unknownSubmission(error)
    throw error
  }
  const completed = resultUrl(value)
  if (completed !== undefined) return completed
  if (value.status === 'succeeded') throw new Error('generate_video: completed vendor task has no downloadable video URL')
  const id = value.id
  if (id === undefined || id.length === 0) throw new Error(`generate_video: vendor response contained neither a video URL nor a job id: ${value.error ?? JSON.stringify(value)}`)
  const url = new URL(config.resultUrl)
  url.searchParams.set('id', id)
  const deadline = Date.now() + config.timeoutMs
  let lastFailure: Error | undefined
  for (let remaining = deadline - Date.now(); remaining > 0; remaining = deadline - Date.now()) {
    signal.throwIfAborted()
    await wait(Math.min(config.pollIntervalMs, remaining), undefined, { signal })
    if (Date.now() >= deadline) break
    try {
      const polled = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal })
      value = await readVendorResponse(polled, signal)
    } catch (error) {
      signal.throwIfAborted()
      if (!isRetryableResultFailure(error)) throw error
      lastFailure = error
      continue
    }
    lastFailure = undefined
    const result = resultUrl(value)
    if (result !== undefined) return result
    if (value.status === 'succeeded') throw new Error('generate_video: completed vendor task has no downloadable video URL')
  }
  if (lastFailure !== undefined) {
    throw new HarnessError(`generate_video: could not read the result of vendor job ${id}: ${errorChain(lastFailure)}`, 'VIDEO_RESULT_UNAVAILABLE', { cause: lastFailure })
  }
  throw new HarnessError(`generate_video: timed out waiting for vendor job ${id}`, 'VIDEO_RESULT_TIMEOUT')
}
