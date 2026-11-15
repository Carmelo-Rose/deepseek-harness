/**
 * Upload folder originals and run prepare, then auto-submit.
 * Auto-submit is the only submit operation this path calls.
 */
import { isLogoImage, type LogoMaterial } from './logo-files.ts'
import { LOGO_REMOVAL_PATH } from './logo-api.ts'

/** Why a composer send did not start repair. */
export type LogoRunResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'empty' }
  | { readonly ok: false; readonly reason: 'too-many'; readonly max: number }
  | { readonly ok: false; readonly reason: 'http'; readonly status: number }
  | { readonly ok: false; readonly reason: 'rejected' }
  | { readonly ok: false; readonly reason: 'unopened' }
  | { readonly ok: false; readonly reason: 'transport' }
  | { readonly ok: false; readonly reason: 'failed'; readonly detail: string }
  | { readonly ok: false; readonly reason: 'coded'; readonly code: string; readonly limit?: number }

/** Upload and detection progress before the host accepts a background batch. */
export interface LogoSubmitProgress {
  readonly stage: 'uploading' | 'preparing'
  readonly completed: number
  readonly total: number
}

type LogoPostFailure = Extract<LogoRunResult, { readonly reason: 'failed' | 'http' | 'rejected' | 'transport' | 'coded' }>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function hostError(
  response: Response,
): Promise<{ readonly code?: string; readonly message?: string; readonly limit?: number } | undefined> {
  try {
    const payload: unknown = await response.json()
    if (!isRecord(payload) || !isRecord(payload.error)) return undefined
    const code = typeof payload.error.code === 'string' ? payload.error.code : undefined
    const message = typeof payload.error.message === 'string' ? payload.error.message : undefined
    const limit = typeof payload.error.limit === 'number' ? payload.error.limit : undefined
    if (code === undefined && message === undefined) return undefined
    return {
      ...(code === undefined ? {} : { code }),
      ...(message === undefined ? {} : { message }),
      ...(limit === undefined ? {} : { limit }),
    }
  } catch (error: unknown) {
    // A non-JSON body has no host message; the caller reports the status.
    void error
    return undefined
  }
}

async function post(
  fetchImpl: typeof fetch, query: string, signal: AbortSignal, body?: BodyInit,
): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly failure: LogoPostFailure }> {
  let response: Response
  try {
    response = await fetchImpl(`${LOGO_REMOVAL_PATH}?${query}`, {
      method: 'POST',
      signal,
      ...(body === undefined ? {} : { body, headers: { 'content-type': 'application/octet-stream' } }),
    })
  } catch (error: unknown) {
    if (error instanceof Error) return { ok: false, failure: { ok: false, reason: 'failed', detail: error.message } }
    return { ok: false, failure: { ok: false, reason: 'transport' } }
  }
  if (!response.ok) {
    const detail = await hostError(response)
    if (detail?.code !== undefined) {
      return {
        ok: false,
        failure: {
          ok: false, reason: 'coded', code: detail.code,
          ...(detail.limit === undefined ? {} : { limit: detail.limit }),
        },
      }
    }
    return {
      ok: false,
      failure: detail?.message === undefined
        ? { ok: false, reason: 'http', status: response.status }
        : { ok: false, reason: 'failed', detail: detail.message },
    }
  }
  let payload: unknown
  try {
    payload = await response.json()
  } catch (error: unknown) {
    void error
    return { ok: false, failure: { ok: false, reason: 'http', status: response.status } }
  }
  if (!isRecord(payload) || payload.ok !== true) return { ok: false, failure: { ok: false, reason: 'rejected' } }
  return { ok: true, value: payload.value }
}

/**
 * Create a batch, upload each image under its relative path, prepare, then auto-submit.
 * More than `maxImages` images returns before any request.
 * @param options - selected folder images, the session that should receive the card, and the image ceiling.
 * @returns whether the host accepted auto-submit.
 */
export async function runLogoRemoval(options: {
  readonly files: readonly LogoMaterial[]
  readonly sessionId: string
  readonly maxImages: number
  readonly signal: AbortSignal
  readonly post: typeof fetch
  readonly onProgress?: (progress: LogoSubmitProgress) => void
}): Promise<LogoRunResult> {
  const images = options.files.filter(file => isLogoImage(file.file))
  if (images.length === 0) return { ok: false, reason: 'empty' }
  if (images.length > options.maxImages) return { ok: false, reason: 'too-many', max: options.maxImages }
  options.onProgress?.({ stage: 'uploading', completed: 0, total: images.length })
  const created = await post(options.post, 'op=create', options.signal)
  if (!created.ok) return created.failure
  const batchId = isRecord(created.value) && typeof created.value.id === 'string' ? created.value.id : ''
  if (batchId.length === 0) return { ok: false, reason: 'unopened' }
  let completed = 0
  for (const image of images) {
    const uploaded = await post(
      options.post,
      `op=upload&batch=${encodeURIComponent(batchId)}&name=${encodeURIComponent(image.relativePath)}`,
      options.signal,
      image.file,
    )
    if (!uploaded.ok) return uploaded.failure
    completed += 1
    options.onProgress?.({ stage: 'uploading', completed, total: images.length })
  }
  options.onProgress?.({ stage: 'preparing', completed, total: images.length })
  const prepared = await post(options.post, `op=prepare&batch=${encodeURIComponent(batchId)}`, options.signal)
  if (!prepared.ok) return prepared.failure
  const submitted = await post(
    options.post,
    `op=auto-submit&batch=${encodeURIComponent(batchId)}&session=${encodeURIComponent(options.sessionId)}`,
    options.signal,
  )
  if (!submitted.ok) return submitted.failure
  return { ok: true }
}
