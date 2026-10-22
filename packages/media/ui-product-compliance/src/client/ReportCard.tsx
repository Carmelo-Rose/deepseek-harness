/** Published counts open the saved report without requesting a model round. */
import { Button, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import type {} from './report-definition.ts'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import css from './compliance.module.css'

/** Navigation callback bound to the card's receiving Session. */
export interface ReportCardActions { readonly openReport: (reportId: ComplianceReportId) => void }

/**
 * Render the durable report summary.
 * @param props - replayed publication, localized copy, and navigation.
 * @returns one compact report card.
 */
export function ReportCard({ node, openReport, t }: PropsRuntime<'conversation.chat.node', 'product-compliance'> & PropsLocale<'productCompliance'> & ReportCardActions) {
  const report = node.data
  return <section className={css.card} data-product-compliance-report={report.reportId}>
    <div className={css.cardHeading}><IconWarningOutlineRegular size={18} /><strong>{t('reportTitle')}</strong><span className={css.hint}>{t(`state.${report.state}`)}</span></div>
    <p>{t('cardSummary', { products: report.products, findings: report.findings })}</p>
    <p className={css.hint}>{t('cardHint')}</p>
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
