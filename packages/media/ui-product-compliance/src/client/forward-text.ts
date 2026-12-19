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
  let detail = ''
  if (details.wecomCode !== undefined) {
    const error = details.wecomError === undefined || details.wecomError === '' ? '' : ` ${details.wecomError}`
    detail = ` (${details.wecomCode}${error})`
  }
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
    'gateway-too-large': 'forward.gatewayTooLarge',
  }
  const key = known[details.reason]
  return key === undefined ? t('operationFailed') : t(key, { label: '' })
}

/**
 * One line for a gateway login. A reason outside the protocol set uses the generic miss text.
 * The reason string itself is not shown.
 * @param t - locale lookup.
 * @param result - one login from the gateway reply.
 * @returns the localized line.
 */
export function gatewayPersonText(
  t: (key: ComplianceKey, parameters?: Readonly<Record<string, string | number>>) => string,
  result: { readonly name: string; readonly ok: boolean; readonly reason?: string },
): string {
  if (result.ok) return t('forward.gatewayReceived', { name: result.name })
  switch (result.reason) {
    case 'unknown_user': return t('forward.gatewayUnknownUser', { name: result.name })
    case 'self': return t('forward.gatewaySelf', { name: result.name })
    case 'recipient_unavailable': return t('forward.gatewayUnavailable', { name: result.name })
    case 'too_large': return t('forward.gatewayTooLarge', { name: result.name })
    case 'incomplete': return t('forward.gatewayIncomplete', { name: result.name })
    default: return t('forward.gatewayMissed', { name: result.name })
  }
}
