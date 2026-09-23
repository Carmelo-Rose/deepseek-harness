/** Summary-only Chat presentation; opening it never starts a model turn. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import './report-definition.ts'
import css from './report.module.css'

/** Card navigation supplied by the plugin's Session-scoped registration. */
export interface ReportCardActions {
  /** Open this published card in the right sidebar. */
  openReport: (reportId: string) => void
}

/**
 * Render the logged report summary and a full-report action.
 * @param props - replayed node, locale, and navigation callback.
 * @returns summary card.
 */
export function ReportCard({ node, openReport, t }: PropsRuntime<'conversation.chat.node', 'luopan-report'> & PropsLocale<'luopanReport'> & ReportCardActions) {
  const report = node.data
  return <section className={css.card} data-luopan-report={report.reportId}>
    <strong>{report.laneLabel} · {report.date}</strong>
    <small>{report.executedAt}</small>
    <p>{t('summary', { events: report.eventCount, categories: report.categoriesCollected, failed: report.failedCount })}</p>
    <p>{t('baseline', { baseline: report.baselineCount, quiet: report.noEventCount })}</p>
    {report.includesBacklog && <p>{t('backlog')}</p>}
    <div>{Object.entries(report.l1Counts).map(([label, count]) => <span className={css.badge} key={label}>{label} {count}</span>)}</div>
    <button type="button" onClick={() => { openReport(report.reportId) }}>{t('open')}</button>
  </section>
}
