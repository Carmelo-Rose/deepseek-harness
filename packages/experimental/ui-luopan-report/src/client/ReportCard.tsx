/** Summary-only Chat presentation; opening it never starts a model turn. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ReportPanelView } from './api.ts'
import './report-definition.ts'
import { beijingTimestamp } from './report-time.ts'
import css from './report.module.css'

/** Card navigation supplied by the plugin's Session-scoped registration. */
export interface ReportCardActions {
  /** Open this published card in the right sidebar, optionally targeting a specific view. */
  openReport: (reportId: string, view?: ReportPanelView) => void
}

/**
 * Render logged counts by first-level category and the batch freeze time in Beijing.
 * @param props - replayed node, locale, and navigation callback.
 * @returns summary card.
 */
export function ReportCard({ node, openReport, t }: PropsRuntime<'conversation.chat.node', 'luopan-report'> & PropsLocale<'luopanReport'> & ReportCardActions) {
  const report = node.data
  const counts = Object.entries(report.l1Counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
  const number = new Intl.NumberFormat('en-US')
  return <section className={css.card} data-luopan-report={report.reportId}>
    <header className={css.cardHeader}>
      <strong>{t('card.title', { lane: report.laneLabel })}</strong>
      <small><time dateTime={report.executedAt}>{t('frozen', { time: beijingTimestamp(report.executedAt) })}</time></small>
    </header>
    <p className={css.cardSummary}>{t('card.summary', { events: number.format(report.eventCount), categories: number.format(report.categoriesCollected) })}</p>
    <div className={css.cardBody}>
      {counts.length > 0 && <table className={css.cardTable}>
        <caption className={css.hidden}>{t('card.distribution')}</caption>
        <thead><tr><th scope="col">{t('card.category')}</th><th scope="col">{t('card.count')}</th></tr></thead>
        <tbody>{counts.map(([label, count]) => <tr key={label}><th scope="row">{label}</th><td>{number.format(count)}</td></tr>)}</tbody>
      </table>}
      <div className={css.cardActions}>
        {report.failedCount > 0 && <span className={css.cardWarning}>{t('card.failed', { failed: number.format(report.failedCount) })}</span>}
        <div className={css.cardButtons}>
          <button type="button" className={css.primary} onClick={() => { openReport(report.reportId, 'recommendations') }}>{t('openRecommendations')}</button>
          <button type="button" onClick={() => { openReport(report.reportId) }}>{t('open')}</button>
        </div>
      </div>
    </div>
  </section>
}
