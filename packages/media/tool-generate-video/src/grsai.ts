/** GrsAI video submission and asynchronous result polling. */
import { setTimeout as wait } from 'node:timers/promises'
import { errorChain, HarnessError } from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig, VideoRequest } from './generation.ts'
import type { VideoTrace } from './diagnostics.ts'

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

async function readVendorResponse(response: Response, signal: AbortSignal,
  onTaskId?: (id: string) => Promise<void>,
  onTaskFailure?: (status: 'failed' | 'violation', error: string | undefined) => Promise<void>): Promise<VendorResponse> {
  let raw: unknown
  try {
    raw = await response.json()
  } catch (error) {
    signal.throwIfAborted()
    if (isVideoTransportFailure(error)) throw error
    throw new HarnessError(`generate_video: vendor returned invalid JSON: ${String(error)}`, 'VIDEO_VENDOR_INVALID_RESPONSE', { cause: error })
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw /* plain-error: readVendorResponse throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: vendor response must be a JSON object')
  const value = raw as Record<string, unknown>
  if ((value.id !== undefined && typeof value.id !== 'string')
    || (value.status !== undefined && typeof value.status !== 'string')
    || (value.error !== undefined && value.error !== null && typeof value.error !== 'string')
    || (value.results !== undefined && (!Array.isArray(value.results) || value.results.some((result: unknown) =>
      typeof result !== 'object' || result === null || ('url' in result && typeof result.url !== 'string'))))) {
    throw /* plain-error: readVendorResponse throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: vendor response has invalid task or result fields')
  }
  if (typeof value.id === 'string' && value.id.length > 0) await onTaskId?.(value.id)
  if (!response.ok) throw new VideoVendorHttpError(response.status, value.error)
  if (value.status === 'failed' || value.status === 'violation') {
    await onTaskFailure?.(value.status, typeof value.error === 'string' ? value.error : undefined)
    throw /* plain-error: readVendorResponse throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: vendor ${value.status}: ${value.error ?? 'generation failed'}`)
  }
  return value
}

function reportVendorFailure(trace: VideoTrace | undefined, stage: 'submitting' | 'polling') {
  return async (status: 'failed' | 'violation', error: string | undefined): Promise<void> => {
    const reset = error !== undefined && /connection reset by peer|ECONNRESET/iu.test(error)
    await trace?.(stage, { vendorStatus: status, ...(reset ? { vendorErrorCategory: 'connection-reset' as const } : {}) })
  }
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
 * @param trace - backend-only progress reporter.
 * @returns a temporary result URL for immediate durable download.
 */
export async function generateVideoUrl(config: ResolvedConfig, apiKey: string, request: VideoRequest,
  signal: AbortSignal, trace?: VideoTrace): Promise<string> {
  const { model, prompt, resolution, duration, seed, promptSkill, images, audios, firstFrame, lastFrame, videos } = request
  let aspectRatio: VideoRequest['aspectRatio'] | 'portrait' | 'landscape' = request.aspectRatio
  if (model === 'minimax-h3') aspectRatio = request.aspectRatio === '9:16' ? 'portrait' : 'landscape'
  const body = JSON.stringify({ model, prompt, aspectRatio, resolution, duration, seed, promptSkill,
    images, audios, firstFrame, lastFrame, videos, replyType: config.replyType })
  if (Buffer.byteLength(body) > config.maxRequestBytes) throw /* plain-error: generateVideoUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: encoded request exceeds maxRequestBytes')
  const submissionTimeout = AbortSignal.timeout(config.replyType === 'async' ? config.submissionTimeoutMs : config.timeoutMs)
  const submissionSignal = AbortSignal.any([signal, submissionTimeout])
  let response: Response
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted()
    await trace?.('submitting', { attempt })
    try {
      response = await fetch(config.baseUrl, {
        method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body,
        signal: submissionSignal, redirect: 'manual',
      })
      break
    } catch (error) {
      signal.throwIfAborted()
      if (submissionTimeout.aborted) {
        throw new HarnessError('generate_video: submission timed out; the provider may have accepted a paid job. Check the provider before submitting again.',
          'VIDEO_SUBMISSION_TIMEOUT', { cause: error })
      }
      if (!notSubmitted(error)) throw unknownSubmission(error)
      if (attempt === 1) {
        await trace?.('submitting', { attempt }, error)
        continue
      }
      throw new HarnessError(`generate_video: provider was unreachable before acceptance: ${errorChain(error)}`, 'VIDEO_VENDOR_UNAVAILABLE', { cause: error })
    }
  }
  if (response.status >= 300 && response.status < 400) {
    try {
      await response.body?.cancel()
    } catch (_error) { /* Keep the submission outcome unknown if response cleanup fails. */ }
    throw unknownSubmission(/* plain-error: generateVideoUrl constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(`provider redirected submission with HTTP ${String(response.status)}`))
  }
  let value: VendorResponse
  try {
    value = await readVendorResponse(response, submissionSignal, async (id) => {
      await trace?.(response.ok ? 'accepted' : 'submitting', { vendorTaskId: id })
    }, reportVendorFailure(trace, 'submitting'))
  } catch (error) {
    signal.throwIfAborted()
    if (submissionTimeout.aborted) {
      throw new HarnessError('generate_video: submission timed out; the provider may have accepted a paid job. Check the provider before submitting again.',
        'VIDEO_SUBMISSION_TIMEOUT', { cause: error })
    }
    if (isVideoTransportFailure(error)) throw unknownSubmission(error)
    throw error
  }
  const completed = resultUrl(value)
  if (completed !== undefined) {
    if (!value.id) await trace?.('accepted')
    return completed
  }
  if (value.status === 'succeeded') throw /* plain-error: generateVideoUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: completed vendor task has no downloadable video URL')
  const id = value.id
  if (id === undefined || id.length === 0) throw /* plain-error: generateVideoUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`generate_video: vendor response contained neither a video URL nor a job id: ${value.error ?? JSON.stringify(value)}`)
  await trace?.('polling')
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
      value = await readVendorResponse(polled, signal, undefined, reportVendorFailure(trace, 'polling'))
    } catch (error) {
      signal.throwIfAborted()
      if (!isRetryableResultFailure(error)) throw error
      await trace?.('polling', undefined, error)
      lastFailure = error
      continue
    }
    lastFailure = undefined
    const result = resultUrl(value)
    if (result !== undefined) return result
    if (value.status === 'succeeded') throw /* plain-error: generateVideoUrl throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generate_video: completed vendor task has no downloadable video URL')
  }
  if (lastFailure !== undefined) {
    throw new HarnessError('generate_video: could not read the vendor result before timeout', 'VIDEO_RESULT_UNAVAILABLE', { cause: lastFailure })
  }
  throw new HarnessError('generate_video: timed out waiting for the vendor result', 'VIDEO_RESULT_TIMEOUT')
}
