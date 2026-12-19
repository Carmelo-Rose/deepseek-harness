/**
 * Reverse-prompt kernel: the OpenAI-compatible `chat/completions` call shared
 * by the `image_to_prompt` and `video_to_prompt` tools, plus the credential
 * resolution and instruction-focus suffix that precede it. Both tools send one
 * system instruction plus a single vendor-specific media part, decode the same
 * response envelope, and fail through the same classification. Only the
 * tool-name error prefix, the vendor's name for the endpoint, the media content
 * part, and the optional focus text differ, so those are the parameters; the
 * media part is a factory because the image tool appends a second,
 * focus-carrying text part.
 * @module @deepseek-ai/dsh-prompt-reverse
 */

import z from '@deepseek-ai/schemastery'

/** One OpenAI-compatible message content part this kernel reads from a completion. */
const chatContentPartSchema = z.object({
  type: z.string(),
  text: z.string(),
})

/** Schemastery validator for the fields of an OpenAI-compatible chat-completions response this kernel reads. */
const chatCompletionSchema = z.object({
  choices: z.array(z.object({
    message: z.object({
      content: z.union([z.string(), z.array(chatContentPartSchema)]).required(),
    }).required(),
  })).required(),
}).required()

/** Completion envelope after {@link chatCompletionSchema} validation. */
type ChatCompletion = {
  choices: Array<{ message: { content: string | Array<{ type: string; text: string }> } }>
}

/** Endpoint, credential, and instruction inputs for one reverse-prompt call. */
export interface ReversePromptRequest {
  /** OpenAI-compatible endpoint base URL; a trailing slash is tolerated and `/chat/completions` is appended. */
  baseUrl: string
  /** Bearer token; see {@link resolveReversePromptApiKey}. */
  apiKey: string
  /** Vendor model name sent in the request body. */
  model: string
  /** Completion cap in tokens. */
  maxTokens: number
  /** Disable thinking when the chosen provider supports Qianwen's parameter. */
  disableThinking?: boolean
  /**
   * Tool name prefixed verbatim to every thrown message, e.g. `image_to_prompt`.
   * The tool registry surfaces these strings to the model and the UI, so each
   * tool keeps its own name here rather than a shared label.
   */
  toolName: string
  /**
   * Vendor name used inside the thrown messages, e.g. `vision` or `video`.
   * Combined with {@link toolName} it reproduces each tool's historical
   * `<tool>: <vendor> API ...` wording exactly.
   */
  vendorLabel: string
  /** The instruction text; the optional focus suffix is already applied. */
  instruction: string
  /**
   * Request-local media part. A factory because the caller may append parts
   * (the image tool adds the focus text) and because the body is rebuilt per
   * call.
   * @param mediaUrl - the URL the vendor fetches or decodes.
   * @returns the `content` array of the user message.
   */
  userContent: (mediaUrl: string) => unknown[]
  /** The URL the vendor fetches or decodes, passed to {@link userContent}. */
  mediaUrl: string
  /** Cooperative cancellation signal from the caller. */
  signal: AbortSignal
  /** Backoff for transient vendor failures; see {@link ReversePromptRetry}. */
  retry?: Partial<ReversePromptRetry>
}

/**
 * Backoff for a 408/429/5xx status or a network failure. The media URL is
 * resolved once by the caller, so a retry only resends the small JSON body,
 * never the upload. A `Retry-After` header wins over the computed delay (still
 * capped by {@link maxDelayMs}); the caller's signal cuts any wait short.
 */
export interface ReversePromptRetry {
  /** Extra attempts after the first; `0` disables retry. */
  maxRetries: number
  /** Delay before the first retry; doubles per attempt. */
  initialDelayMs: number
  /** Cap on a single wait. */
  maxDelayMs: number
}

/**
 * Defaults sized for Ark's `RequestBurstTooFast`: its burst window outlasts a
 * sub-second chat-style backoff, and the tool budget (180s for video, spent
 * mostly on upload) leaves room for roughly 3+6+12+24s of waiting.
 */
const DEFAULT_RETRY: ReversePromptRetry = { maxRetries: 4, initialDelayMs: 3_000, maxDelayMs: 30_000 }

/** Statuses a later attempt can plausibly clear. */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599)
}

/**
 * Parse `Retry-After` (seconds or HTTP date) into milliseconds.
 * @returns the delay, or `undefined` when absent or malformed.
 */
function retryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get('retry-after')?.trim()
  if (raw === undefined || raw.length === 0) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const date = Date.parse(raw)
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
}

/** Wait `ms`, rejecting with the signal's abort reason as an `AbortError`. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abortError = (): Error => {
      const error = /* plain-error: abortError constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('aborted')
      error.name = 'AbortError'
      return error
    }
    if (signal.aborted) {
      reject(abortError())
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError())
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Trim the completion text from a string or a list of `{ type, text }` parts.
 * @param content - vendor `message.content`.
 * @returns the joined, trimmed answer, or empty when no text is present.
 */
function textFromContent(content: string | Array<{ type: string; text: string }>): string {
  if (typeof content === 'string') return content.trim()
  return content
    .filter(part => part.type === 'text')
    .map(part => part.text)
    .join('')
    .trim()
}

/**
 * Append the shared focus suffix to a tool's fixed instruction.
 * @param base - the tool's pinned instruction text.
 * @param focus - optional aspect to emphasize; empty/absent adds no suffix.
 * @returns `base`, or `base` plus the `特别侧重` suffix when `focus` is non-empty.
 */
export function instructionWithFocus(base: string, focus?: string): string {
  return focus === undefined || focus.length === 0 ? base : `${base}\n特别侧重：${focus}`
}

/** True for a fetch/`AbortSignal` abort that must not be rewritten as a vendor failure. */
function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** The credential fields a reverse-prompt consumer resolves before any vendor request. */
export interface ReversePromptCredentials {
  /** Literal key that wins over the environment when non-empty. */
  apiKey?: string
  /** Environment variable read when `apiKey` is absent or empty. */
  apiKeyEnv: string
}

/**
 * Resolve the Bearer token: non-empty `apiKey`, then a non-empty `$apiKeyEnv`.
 * Missing credentials fail before any vendor request.
 * @param credentials - the consumer's resolved credential fields.
 * @param toolName - tool name prefixed verbatim to the thrown message.
 * @param missingLabel - what the thrown message names as missing, e.g. `vision` or `video-analysis`.
 * @returns a non-empty API key.
 */
export function resolveReversePromptApiKey(
  credentials: ReversePromptCredentials,
  toolName: string,
  missingLabel: string,
): string {
  if (credentials.apiKey !== undefined && credentials.apiKey.length > 0) return credentials.apiKey
  const fromEnv = process.env[credentials.apiKeyEnv]
  if (fromEnv !== undefined && fromEnv.length > 0) return fromEnv
  throw /* plain-error: resolveReversePromptApiKey throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`${toolName}: missing ${missingLabel} API key (set ${credentials.apiKeyEnv})`)
}

/**
 * Send the reverse-engineering request and return the decoded, trimmed text.
 * Non-2xx status, an unprocessable or invalid-JSON body, and an empty
 * completion all throw (the tool registry turns a throw into `isError: true`).
 * An abort is rethrown unchanged so the caller still sees cancellation rather
 * than a vendor outage. A 408/429/5xx status or a network failure is retried
 * per {@link ReversePromptRetry} before the last attempt's error is thrown.
 *
 * The request is a bare `fetch` on purpose: the vendor's media content block
 * (`image_url`, `video_url`) is not part of the `@ai-sdk/openai-compatible`
 * message model.
 * @param request - endpoint, credentials, instruction, and media part.
 * @returns the complete reversed text.
 */
export async function requestReversePrompt(request: ReversePromptRequest): Promise<string> {
  const retry = { ...DEFAULT_RETRY, ...request.retry }
  for (let attempt = 0; ; attempt++) {
    const outcome = await attemptReversePrompt(request)
    if (outcome.ok) return outcome.text
    if (!outcome.retryable || attempt >= retry.maxRetries) throw outcome.error
    const backoff = retry.initialDelayMs * 2 ** attempt
    await sleep(Math.min(retry.maxDelayMs, outcome.retryAfterMs ?? backoff), request.signal)
  }
}

/** One attempt's result; a retryable failure carries the vendor's `Retry-After`, if any. */
type AttemptOutcome =
  | { ok: true; text: string }
  | { ok: false; error: Error; retryable: boolean; retryAfterMs?: number | undefined }

/**
 * One request/decode round. Aborts are thrown, never returned, so they skip
 * the retry loop.
 */
async function attemptReversePrompt(request: ReversePromptRequest): Promise<AttemptOutcome> {
  const { toolName, vendorLabel, signal } = request
  let response: Response
  try {
    response = await fetch(`${request.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${request.apiKey}`,
      },
      body: JSON.stringify({
        model: request.model,
        max_tokens: request.maxTokens,
        ...(request.disableThinking ? { enable_thinking: false } : {}),
        messages: [
          { role: 'system', content: request.instruction },
          { role: 'user', content: request.userContent(request.mediaUrl) },
        ],
      }),
      signal,
    })
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    return {
      ok: false,
      retryable: true,
      error: /* plain-error: attemptReversePrompt constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(`${toolName}: ${vendorLabel} API request failed: ${String(error)}`),
    }
  }

  if (!response.ok) {
    let text = ''
    try {
      text = await response.text()
    } catch (error: unknown) {
      if (isAbortError(error)) throw error
      // Body unread: keep the HTTP status as the failure.
    }
    return {
      ok: false,
      retryable: isRetryableStatus(response.status),
      retryAfterMs: retryAfterMs(response),
      error: /* plain-error: attemptReversePrompt constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(`${toolName}: ${vendorLabel} API ${response.status}: ${text.slice(0, 400)}`),
    }
  }

  let json: unknown
  try {
    json = await response.json()
  } catch (error: unknown) {
    if (isAbortError(error)) throw error
    throw /* plain-error: attemptReversePrompt throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`${toolName}: ${vendorLabel} API returned an unprocessable response body: ${String(error)}`)
  }
  let completion: ChatCompletion
  try {
    // Schemastery validates the shape at runtime; the cast only widens the
    // wire-decoded `unknown` to the schema's expected input type.
    completion = chatCompletionSchema(json as Parameters<typeof chatCompletionSchema>[0])
  } catch (error: unknown) {
    throw /* plain-error: attemptReversePrompt throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`${toolName}: ${vendorLabel} API returned an unprocessable response: ${String(error)}`)
  }

  const text = textFromContent(completion.choices[0]?.message.content ?? '')
  if (text.length === 0) {
    throw /* plain-error: attemptReversePrompt throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`${toolName}: ${vendorLabel} API returned an empty completion`)
  }
  return { ok: true, text }
}
