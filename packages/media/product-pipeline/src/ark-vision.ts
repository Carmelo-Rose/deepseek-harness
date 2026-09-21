/**
 * Shared Volcengine Ark chat/completions vision transport.
 *
 * The angle classifier and the category classifier ask Ark different
 * questions about the same kind of image, but the wire work is identical:
 * downscale the raster, post one system/user pair with an inline data URL,
 * retry transport failures inside the caller's budget, and recover a single
 * JSON object from a body the model may have wrapped in prose. That work
 * lives here so neither classifier owns a private copy of it.
 * @module @deepseek-ai/dsh-product-pipeline/ark-vision
 */

import sharp from 'sharp'

/** Longest edge sent to Ark vision; larger `原图` bytes are downscaled first. */
const ARK_VISION_MAX_EDGE_PX = 800

/**
 * Attempts spent on one classification. Ark tail latency on a single draw can
 * exceed the whole budget while a retry answers in seconds, so `timeoutMs` is
 * the total per-frame budget split evenly across attempts.
 */
export const ARK_VISION_ATTEMPTS = 2

/** Endpoint, model, and total per-frame budget for one Ark classifier. */
export interface ArkVisionEndpoint {
  readonly baseUrl: string
  readonly model: string
  readonly timeoutMs: number
}

/** What distinguishes one Ark classifier from another on the wire. */
export interface ArkVisionPrompt {
  readonly instruction: string
  readonly userText: string
  readonly maxTokens: number
}

/** The fields every classifier body may carry; each owns which ones it reads. */
export interface ArkVisionJson {
  slot?: number | null
  category?: string | null
  label?: string
  confidence?: number
}

/** One classifier round trip: a well-formed body, or a diagnosed failure. */
export type ArkVisionResponse =
  | { readonly ok: true; readonly parsed: ArkVisionJson | undefined }
  | { readonly ok: false; readonly retryable: boolean; readonly reason: string }

/**
 * Downscale an oversized raster so one frame does not dominate the request.
 * @param imageBytes - original `原图` bytes.
 * @param mimeType - image/jpeg or image/png.
 * @returns the bytes to send and their media type; the input on any failure.
 */
async function encodeVisionImage(
  imageBytes: Buffer,
  mimeType: string,
): Promise<{ bytes: Buffer; mimeType: string }> {
  try {
    const image = sharp(imageBytes)
    const meta = await image.metadata()
    const maxEdge = Math.max(meta.width, meta.height)
    if (maxEdge <= ARK_VISION_MAX_EDGE_PX) {
      return { bytes: imageBytes, mimeType }
    }
    const bytes = await image
      .resize(ARK_VISION_MAX_EDGE_PX, ARK_VISION_MAX_EDGE_PX, {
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

/** True when `error` is cooperative cancellation rather than a transport fault. */
function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * Recover the first complete JSON object from a classifier body.
 * @param text - the assistant turn, possibly wrapped in prose or markdown.
 * @returns the parsed object, or undefined when none is recoverable.
 */
function parseVisionJson(text: string): ArkVisionJson | undefined {
  const trimmed = text.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    const value = JSON.parse(trimmed.slice(start, end + 1)) as unknown
    if (!value || typeof value !== 'object') return undefined
    return value
  } catch {
    return undefined
  }
}

/**
 * Flatten an assistant turn whose content may be a string or a part array.
 * @param content - the `message.content` field as returned.
 * @returns the concatenated text parts.
 */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as unknown[])
    .filter((part): part is { type: string; text: string } =>
      part !== null && typeof part === 'object'
      && 'type' in part && part.type === 'text'
      && 'text' in part && typeof part.text === 'string')
    .map(part => part.text)
    .join('')
}

/** Statuses worth a second draw inside the same budget. */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

/**
 * Post one classifier request and diagnose the outcome.
 * @param endpoint - Ark base URL, model, and total per-frame budget.
 * @param apiKey - Bearer token.
 * @param url - the resolved chat/completions URL.
 * @param body - the serialized request body.
 * @param signal - cooperative cancellation.
 * @param classifier - diagnostic name used in failure reasons.
 * @returns the parsed body, or a retryable/terminal failure.
 */
async function attemptArkVision(
  endpoint: ArkVisionEndpoint,
  apiKey: string,
  url: string,
  body: string,
  signal: AbortSignal,
  classifier: string,
): Promise<ArkVisionResponse> {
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
        AbortSignal.timeout(Math.max(1, Math.ceil(endpoint.timeoutMs / ARK_VISION_ATTEMPTS))),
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
    try { detail = (await response.text()).slice(0, 400) } catch { /* keep status only */ }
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
  return { ok: true, parsed: parseVisionJson(contentText(choices?.[0]?.message?.content)) }
}

/**
 * Call one Ark classifier, retrying transport failures within the frame budget.
 * A per-attempt timeout or a 408/429/5xx is retried; a 4xx, a parsed body, and
 * caller cancellation are not.
 * @param endpoint - Ark base URL, model, and total per-frame budget.
 * @param apiKey - Bearer token.
 * @param imageBytes - original `原图` bytes.
 * @param mimeType - image/jpeg or image/png.
 * @param signal - cooperative cancellation.
 * @param prompt - classifier instruction, user turn, and token ceiling.
 * @param classifier - diagnostic name used in fallback reasons.
 * @returns the last attempt's response.
 */
export async function requestArkVision(
  endpoint: ArkVisionEndpoint,
  apiKey: string,
  imageBytes: Buffer,
  mimeType: string,
  signal: AbortSignal,
  prompt: ArkVisionPrompt,
  classifier: string,
): Promise<ArkVisionResponse> {
  const encoded = await encodeVisionImage(imageBytes, mimeType)
  const dataUrl = `data:${encoded.mimeType};base64,${encoded.bytes.toString('base64')}`
  const url = `${endpoint.baseUrl.replace(/\/+$/u, '')}/chat/completions`
  const body = JSON.stringify({
    model: endpoint.model,
    max_tokens: prompt.maxTokens,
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

  let last = await attemptArkVision(endpoint, apiKey, url, body, signal, classifier)
  for (
    let attempt = 2;
    attempt <= ARK_VISION_ATTEMPTS && !last.ok && last.retryable && !signal.aborted;
    attempt += 1
  ) {
    last = await attemptArkVision(endpoint, apiKey, url, body, signal, classifier)
  }
  return last
}

/**
 * Read a vision API key from the configured environment variable.
 * @param apiKeyEnv - the variable name the classifier's config names.
 * @returns the key when set and non-empty.
 */
export function readVisionApiKey(apiKeyEnv: string): string | undefined {
  const value = process.env[apiKeyEnv]
  return value !== undefined && value.length > 0 ? value : undefined
}

/**
 * Read the shared confidence and label fields off one classifier body.
 * @param parsed - parsed classifier JSON, when the body carried any.
 * @returns normalized confidence and label.
 */
export function visionFields(parsed: ArkVisionJson | undefined): {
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
