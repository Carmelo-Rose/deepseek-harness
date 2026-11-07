/** Localized forward failures. Handling uses the reason, not the English diagnostic. */
import type { ComplianceKey } from './locales.ts'

/** Stable details returned by `product-compliance/forward`. */
export interface ForwardFailureDetails {
  readonly reason: string
  readonly wecomCode?: number
  readonly wecomError?: string
}

/**
 * Render a forward failure in the active locale.
 * @param t - locale lookup.
 * @param details - reason and optional WeCom errcode. Credential values are absent.
 * @returns one short message.
 */
export function forwardFailureText(
  t: (key: ComplianceKey, parameters?: Readonly<Record<string, string | number>>) => string,
  details: ForwardFailureDetails,
): string {
  const detail = details.wecomCode === undefined ? ''
    : ` (${details.wecomCode}${details.wecomError === undefined || details.wecomError === '' ? '' : ` ${details.wecomError}`})`
  if (details.reason === 'wecom-rejected' && (details.wecomCode === 81013 || details.wecomError?.startsWith('invaliduser:') === true)) {
    return t('forward.wecomInvalidUser', { detail })
  }
  if (details.reason === 'wecom-rejected' && details.wecomCode === 45009) return t('forward.rateLimited')
  if (details.reason === 'wecom-rejected') return t('forward.wecomRejected', { detail })
  const known: Readonly<Record<string, ComplianceKey>> = {
    'not-configured': 'forward.notConfigured',
    'missing-userid': 'forward.missingUserId',
    'display-name': 'forward.displayName',
    'unknown-recipient': 'forward.unknownRecipient',
    'already-sent': 'forward.alreadySent',
    'rate-limited': 'forward.rateLimited',
    'in-progress': 'forward.inProgress',
    'not-shared': 'forward.notShared',
    'sign-in-required': 'forward.signIn',
    'unknown-account': 'forward.unknownAccount',
    'gateway-rejected': 'forward.gatewayRejected',
  }
  const key = known[details.reason]
  return key === undefined ? t('operationFailed') : t(key, { label: '' })
}
