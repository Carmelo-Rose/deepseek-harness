/**
 * Reader-facing copy for an Image2 run that did not produce every requested
 * image. The sentences are persisted on the job snapshot so a refresh shows
 * the same card. Quota refusal and the restart sentence stay as they are.
 * @module @deepseek-ai/dsh-image2-mode/setup-failure
 */

/** Slot text for a missing image base URL or a missing API key. */
export const IMAGE2_FAILURE_REASON_CONFIG = '生图服务还没配置好，请联系管理员'

/** Slot text when this account has no image model it can run. */
export const IMAGE2_FAILURE_REASON_MODEL = '当前账号没有可用的生图模型，请联系管理员'

/** Slot text when the vendor did not finish before the deadline. */
export const IMAGE2_FAILURE_REASON_TIMEOUT = '等待太久没有结果，请重试'

/** Slot text for every other failure, including a vendor HTTP rejection. */
export const IMAGE2_FAILURE_REASON_OTHER = '生图服务出错了，请稍后重试'

/** Daily-quota sentence. It is not rewritten. */
const QUOTA_TEXT = '生成失败：服务商报错，请稍后再试'

/** Restart sentence written for a slot that never received a vendor task id. */
const INTERRUPTED_TEXT = '服务重启，任务中断，请重试'

/** Stop sentence the kernel records when a soft stop lands before another attempt. */
const STOPPED_TEXT = '已停止，未再重试'

/** Why a generate failed, for the structured log. `not-permitted` uses the other sentence. */
export type Image2FailureCategory =
  | 'missing-config'
  | 'missing-credential'
  | 'model-unavailable'
  | 'not-permitted'
  | 'timeout'
  | 'other'

/** Fields a kernel slot or a thrown error can contribute to classification. */
export interface Image2FailureInput {
  readonly error?: string
  readonly errorCode?: string
  readonly errorSource?: 'vendor' | 'local' | 'quota'
}

/** Reader-facing replacement for one failure, plus whether the raw source stays. */
export interface Image2PresentedFailure {
  readonly error: string
  /** Category to log. Absent when the stored sentence is already final. */
  readonly category: Image2FailureCategory | undefined
  /** Keep `errorSource` and `errorDetail`. Quota and the fixed local sentences do. */
  readonly passthrough: boolean
}

const FINAL_REASONS: ReadonlySet<string> = new Set([
  IMAGE2_FAILURE_REASON_CONFIG,
  IMAGE2_FAILURE_REASON_MODEL,
  IMAGE2_FAILURE_REASON_TIMEOUT,
  IMAGE2_FAILURE_REASON_OTHER,
])

/**
 * Read the message and string `code` off a thrown value.
 * @param error - the rejection from the kernel or an entitlement check.
 * @returns the fields classification reads. A non-error value contributes nothing.
 */
export function thrownFailureFields(error: unknown): Image2FailureInput {
  if (typeof error === 'string') return { error }
  if (!(error instanceof Error)) return {}
  if (!('code' in error)) return { error: error.message }
  const code = error.code
  return typeof code === 'string' ? { error: error.message, errorCode: code } : { error: error.message }
}

/**
 * Classify one failure. Quota, restart, and stop sentences return `undefined`
 * so they stay on the slot unchanged.
 * @param input - error text, optional machine code, and optional source.
 * @returns the log category, or `undefined` when this failure is not rewritten.
 */
export function image2FailureCategory(input: Image2FailureInput): Image2FailureCategory | undefined {
  if (input.errorSource === 'quota' || input.error === QUOTA_TEXT) return undefined
  if (input.error === INTERRUPTED_TEXT || input.error === STOPPED_TEXT) return undefined
  if (input.error !== undefined && FINAL_REASONS.has(input.error)) return undefined
  const message = input.error ?? ''
  const code = input.errorCode ?? ''
  if (message === '' && code === '') return undefined
  if (message.includes('baseUrl is not configured') || message.includes('MONO_IMAGE_BASE_URL')) return 'missing-config'
  if (message.includes('missing API key')) return 'missing-credential'
  if (message.includes('no image model available')) return 'model-unavailable'
  if (message.includes('is not available on this account') || message.includes('not-allowed')) return 'not-permitted'
  if (code === 'deadline-exceeded' || message === '图片生成任务超时' || message.includes('deadline-exceeded')) {
    return 'timeout'
  }
  return 'other'
}

/**
 * Categories that fail before a job card exists and must open one.
 * A timeout already has a card. Validation failures (`other` here) still reject.
 * @param error - the thrown value.
 * @returns the setup category, or `undefined` when the request should still reject.
 */
export function image2SetupCategory(error: unknown): Image2FailureCategory | undefined {
  const category = image2FailureCategory(thrownFailureFields(error))
  if (category === 'missing-config' || category === 'missing-credential'
    || category === 'model-unavailable' || category === 'not-permitted') return category
  return undefined
}

/**
 * The sentence a category shows on a failed slot.
 * @param category - classified failure.
 * @returns the persisted Chinese sentence.
 */
export function image2FailureReason(category: Image2FailureCategory): string {
  switch (category) {
    case 'missing-config':
    case 'missing-credential':
      return IMAGE2_FAILURE_REASON_CONFIG
    case 'model-unavailable':
      return IMAGE2_FAILURE_REASON_MODEL
    case 'timeout':
      return IMAGE2_FAILURE_REASON_TIMEOUT
    case 'not-permitted':
    case 'other':
      return IMAGE2_FAILURE_REASON_OTHER
  }
}

/**
 * Replace one slot failure with its reader-facing sentence.
 * @param input - the slot's error fields. `errorDetail` is intentionally unread;
 * a rewritten slot drops it so the raw vendor text is not stored.
 * @returns the replacement, or `undefined` when the slot has no failure to show.
 */
export function presentImage2Failure(input: Image2FailureInput): Image2PresentedFailure | undefined {
  if (input.error === undefined && input.errorCode === undefined) return undefined
  if (input.errorSource === 'quota' || input.error === QUOTA_TEXT) {
    return { error: input.error ?? QUOTA_TEXT, category: undefined, passthrough: true }
  }
  if (input.error === INTERRUPTED_TEXT || input.error === STOPPED_TEXT) {
    return { error: input.error, category: undefined, passthrough: true }
  }
  if (input.error !== undefined && FINAL_REASONS.has(input.error)) {
    return { error: input.error, category: undefined, passthrough: false }
  }
  const category = image2FailureCategory(input) ?? 'other'
  return { error: image2FailureReason(category), category, passthrough: false }
}
