/** Product-compliance composer copy and direct-submit routing. */

import type { ComplianceSource } from '@deepseek-ai/dsh-product-compliance/types'

/** Prefix placed in the composer while direct inspection mode is active. */
export const COMPLIANCE_USER_PROMPT_PREFIX = '请检测以下商品是否违规：'

/**
 * Add the fixed instruction without replacing an existing draft.
 * @param draft - current editable composer text.
 * @returns text ready for direct inspection mode.
 */
export function complianceDraft(draft: string): string {
  if (draft.trim() === '') return COMPLIANCE_USER_PROMPT_PREFIX
  if (draft.trimStart().startsWith(COMPLIANCE_USER_PROMPT_PREFIX)) return draft
  return `${COMPLIANCE_USER_PROMPT_PREFIX}\n${draft}`
}

/** Direct-submit routing before attachment credentials are resolved. */
export type ComplianceDraftRoute =
  | { readonly kind: 'empty' }
  | { readonly kind: 'links'; readonly urls: readonly string[] }
  | { readonly kind: 'materials'; readonly text?: string }

/**
 * Route one direct submission by the presence of attachments and URLs.
 * @param draft - captured composer text.
 * @param hasAttachments - whether any composer attachment belongs to this attempt.
 * @returns the source family and user material text, excluding the fixed instruction.
 */
export function routeComplianceDraft(draft: string, hasAttachments: boolean): ComplianceDraftRoute {
  const trimmed = draft.trim()
  const text = (trimmed.startsWith(COMPLIANCE_USER_PROMPT_PREFIX)
    ? trimmed.slice(COMPLIANCE_USER_PROMPT_PREFIX.length)
    : trimmed).trim()
  if (hasAttachments) return { kind: 'materials', ...(text === '' ? {} : { text }) }
  if (text === '') return { kind: 'empty' }
  const urls = [...text.matchAll(/https?:\/\/[^\s<>"“”「」]+/giu)]
    .map(match => match[0].replace(/[，。；、）】\]),.!?;:]+$/gu, ''))
    .filter(Boolean)
  return urls.length === 0 ? { kind: 'materials', text } : { kind: 'links', urls }
}

/**
 * Complete a routed source with already-authorized material uploads.
 * @param route - non-empty composer route.
 * @param files - uploaded material credentials in composer order.
 * @returns the existing Host request source without a new wire type.
 */
export function complianceSource(
  route: Exclude<ComplianceDraftRoute, { readonly kind: 'empty' }>,
  files: Extract<ComplianceSource, { readonly kind: 'materials' }>['files'],
): ComplianceSource {
  if (route.kind === 'links') return { kind: 'links', urls: route.urls }
  return { kind: 'materials', files, grouping: 'single', ...(route.text === undefined ? {} : { text: route.text }) }
}
