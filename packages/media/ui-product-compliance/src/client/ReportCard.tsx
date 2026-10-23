/** Published counts open the saved report without requesting a model round. */
import { Button, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { CompliancePublished, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import type {} from './report-definition.ts'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import css from './compliance.module.css'

/** Navigation callback bound to the card's receiving Session. */
export interface ReportCardActions { readonly openReport: (reportId: ComplianceReportId) => void }

/**
 * Say what the batch found, or why it could not run, in one line.
 * @param report - published summary.
 * @param t - report locale dictionary.
 * @returns the headline and whether it reports a failure.
 */
export function cardHeadline(report: CompliancePublished, t: TranslateNS<'productCompliance'>): { text: string; failed: boolean } {
  const failedAll = report.failedProducts !== undefined && report.failedProducts >= report.products
  if (report.state === 'running') return { text: t('cardRunning', { count: report.products }), failed: false }
  if (report.state === 'awaiting-user') return { text: t('cardLogin'), failed: true }
  if (report.state === 'cancelled') return { text: t('state.cancelled'), failed: false }
  if (report.state === 'interrupted') return { text: t('cardInterrupted'), failed: true }
  if (failedAll || (report.state === 'failed' && report.issues === undefined)) {
    return { text: t('cardFailed', { reason: report.reason ?? t('cardFailedUnknown') }), failed: true }
  }
  if (report.issues === undefined || report.confirm === undefined) return { text: t('cardSummary', { products: report.products, findings: report.findings }), failed: false }
  const parts = [report.issues > 0 ? t('verdictFix', { count: report.issues }) : '', report.confirm > 0 ? t('verdictConfirm', { count: report.confirm }) : ''].filter(Boolean)
  const found = parts.length === 0 ? t('verdictClean') : parts.join(t('listSeparator'))
  const failed = report.failedProducts ?? 0
  return { text: failed > 0 ? `${found}${t('listSeparator')}${t('cardSomeFailed', { count: failed })}` : found, failed: false }
}

/**
 * Render the durable report summary.
 * @param props - replayed publication, localized copy, and navigation.
 * @returns one compact report card.
 */
export function ReportCard({ node, openReport, t }: PropsRuntime<'conversation.chat.node', 'product-compliance'> & PropsLocale<'productCompliance'> & ReportCardActions) {
  const report = node.data
  const headline = cardHeadline(report, t)
  return <section className={css.card} data-product-compliance-report={report.reportId} data-failed={headline.failed}>
    <div className={css.cardHeading}><IconWarningOutlineRegular size={18} /><strong>{t('reportTitle')}</strong>
      <span className={css.hint}>{t('batchCount', { count: report.products })}</span></div>
    <p>{headline.text}</p>
    <Button variant="outline" size="sm" onClick={() => { openReport(report.reportId) }}>{t('openReport')}</Button>
  </section>
}

/**
 * Give the report tab its own icon without changing shared sidebar chrome.
 * @param props - localized report title.
 * @returns the tab's icon and text.
 */
export function ReportTitle({ t }: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<'productCompliance'>) {
  return <span className={css.tabTitle}><IconWarningOutlineRegular size={14} />{t('reportTitle')}</span>
}
