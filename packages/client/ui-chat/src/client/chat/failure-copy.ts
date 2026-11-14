/**
 * Localized sentences for a terminal turn failure.
 * A gateway member never sees a sentence about model configuration.
 */

/** Who is reading the failure row. */
export type FailureAudience = 'admin' | 'member'

/** Dictionary keys this copy selects. */
export type FailureCopyKey =
  | 'message.failure.accountSignedOut'
  | 'message.failure.interrupted'
  | 'message.failure.accountSignInRequired'
  | 'message.failure.quota'
  | 'message.failure.member'
  | 'message.failure.rateLimit'
  | 'message.failure.switchFailed'
  | 'message.failure.unavailable'
  | 'message.failure.auth'
  | 'message.failure.missingCredential'
  | 'message.failure.generic'

/**
 * Choose the sentence shown in the failure row.
 * Members get one sentence that asks them to retry or contact an administrator,
 * except for sign-out, interruption, sign-in, and quota. Administrators keep
 * the specific sentence, including a credential-configuration hint, and a
 * generic sentence for every other code.
 * @param code - recorded failure code, when the turn ended with one.
 * @param audience - member when this process locks general settings.
 * @param t - dictionary lookup.
 * @returns the sentence for the main line.
 */
export function failureSentence(
  code: unknown,
  audience: FailureAudience,
  t: (key: FailureCopyKey) => string,
): string {
  if (code === 'ACCOUNT_SIGNED_OUT') return t('message.failure.accountSignedOut')
  if (code === 'INTERRUPTED') return t('message.failure.interrupted')
  if (code === 'ACCOUNT_SIGN_IN_REQUIRED') return t('message.failure.accountSignInRequired')
  if (code === 'QUOTA' || code === 'ACCOUNT_QUOTA') return t('message.failure.quota')
  if (audience === 'member') return t('message.failure.member')
  if (code === 'RATE_LIMIT' || code === 'SERVER') return t('message.failure.rateLimit')
  if (code === 'MODEL_SWITCH_COMPACTION_FAILED') return t('message.failure.switchFailed')
  if (code === 'MODEL_UNAVAILABLE') return t('message.failure.unavailable')
  if (code === 'AUTH' || code === 'INVALID_CREDENTIAL') return t('message.failure.auth')
  if (code === 'MISSING_CREDENTIAL') return t('message.failure.missingCredential')
  return t('message.failure.generic')
}

/**
 * Provider text and error code for the collapsed technical details.
 * The main line never repeats this text.
 * @param message - recorded provider text.
 * @param code - recorded failure code.
 * @param sentence - localized main line.
 * @returns the collapsed contents, or null when both are absent.
 */
export function technicalDetail(
  message: string,
  code: unknown,
  sentence: string,
): { readonly raw?: string, readonly code?: string } | null {
  const raw = message !== '' && message !== sentence ? message : undefined
  const coded = typeof code === 'string' && code !== '' ? code : undefined
  if (raw === undefined && coded === undefined) return null
  return {
    ...(raw === undefined ? {} : { raw }),
    ...(coded === undefined ? {} : { code: coded }),
  }
}
