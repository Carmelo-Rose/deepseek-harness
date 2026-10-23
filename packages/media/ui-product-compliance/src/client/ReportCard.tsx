/** Published product conclusions open the saved report without requesting a model round. */
import { useState } from 'react'
import { Button, DisclosureRow, IconLoadingOutlineRegular, IconWarningOutlineRegular, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceProductId, CompliancePublished, CompliancePublishedItem, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import type {} from './report-definition.ts'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import css from './compliance.module.css'

/** Navigation callback bound to the card's receiving Session. */
export interface ReportCardActions { readonly openReport: (reportId: ComplianceReportId, productId?: ComplianceProductId) => void }

/**
 * Say what the batch found, or why it could not run, in one line.
 * @param report - published summary.
 * @param t - report locale dictionary.
 * @returns the headline and whether it reports a failure.
 */
export function cardHeadline(report: CompliancePublished, t: TranslateNS<'productCompliance'>): { text: string; failed: boolean } {
  const failedAll = report.failedProducts !== undefined && report.failedProducts >= report.products
  if (report.state === 'running') {
    const done = report.items?.filter(item => item.state === 'completed' || item.state === 'failed' || item.state === 'cancelled').length ?? 0
    return { text: t('cardProgress', { done, total: report.products }), failed: false }
  }
  if (report.state === 'awaiting-user') return { text: t('cardLogin'), failed: true }
  if (report.state === 'cancelled') return { text: t('state.cancelled'), failed: false }
  if (report.state === 'interrupted') return { text: t('cardInterrupted'), failed: true }
  if (failedAll || (report.state === 'failed' && report.issues === undefined)) {
    return { text: t('cardFailed', { reason: report.reason ?? t('cardFailedUnknown') }), failed: true }
  }
  if (report.issues === undefined || report.confirm === undefined) return { text: t('cardSummary', { products: report.products, findings: report.findings }), failed: false }
  const found = t('cardCounts', { products: report.products, issues: report.issues, confirm: report.confirm })
  const failed = report.failedProducts ?? 0
  return { text: failed > 0 ? `${found}${t('listSeparator')}${t('cardSomeFailed', { count: failed })}` : found, failed: false }
}

function itemVerdict(item: CompliancePublishedItem, t: TranslateNS<'productCompliance'>): { text: string; kind: string } {
  if (item.state !== 'completed') {
    const text = item.state === 'failed' ? t('verdictFailed')
      : item.state === 'awaiting-user' ? t('verdictLogin') : t(`state.${item.state}`)
    return { text: item.reason ? `${text}${t('listSeparator')}${item.reason}` : text, kind: 'pending' }
  }
  const parts = [item.issues > 0 ? t('verdictFix', { count: item.issues }) : '',
    item.confirm > 0 ? t('verdictConfirm', { count: item.confirm }) : ''].filter(Boolean)
  return { text: parts.length === 0 ? t('rowOk') : parts.join(t('listSeparator')),
    kind: item.issues > 0 ? 'fix' : item.confirm > 0 ? 'confirm' : 'ok' }
}

/**
 * Render the durable report summary.
 * @param props - replayed publication, localized copy, and navigation.
 * @returns one compact report card.
 */
export function ReportCard({ node, openReport, t }: Pick<PropsRuntime<'conversation.chat.node', 'product-compliance'>, 'node'> & PropsLocale<'productCompliance'> & ReportCardActions) {
  const report = node.data
  const headline = cardHeadline(report, t)
  const [open, setOpen] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const items = report.items ?? []
  const expandable = items.length > 0
  const visible = showAll ? items : items.slice(0, 5)
  return <section className={css.card} data-product-compliance-report={report.reportId} data-failed={headline.failed}>
    <DisclosureRow icon={<IconWarningOutlineRegular />}
      title={t('reportTitle')} open={open && expandable} expandable={expandable} onToggle={() => { setOpen(value => !value) }}
      expandOnRowClick keepContentWhenOpen running={report.state === 'running'}
      rowClassName={css.cardRow} contentLayoutClassName={css.cardHeaderContent}
      collapsedContent={<>{report.state === 'running' && <IconLoadingOutlineRegular className={css.spinner} />}
        <TextShimmer className={css.hint}>{headline.text}</TextShimmer></>}
      headerAccessory={<Button variant="outline" size="sm" onClick={() => { openReport(report.reportId) }}>{t('openReport')}</Button>}>
      <ul className={css.cardItems}>{visible.map((item) => {
        const verdict = itemVerdict(item, t)
        return <li key={item.productId}><button className={css.cardItem} type="button" onClick={() => { openReport(report.reportId, item.productId) }}>
          <span className={css.cardItemName}>{item.name}</span>{' '}
          <span className={css.cardItemVerdict} data-verdict={verdict.kind}>{verdict.text}</span>
        </button></li>
      })}</ul>
      {!showAll && items.length > 5 && <button className={css.linkButton} type="button" onClick={() => { setShowAll(true) }}>
        {t('cardMore', { count: items.length - 5 })}
      </button>}
    </DisclosureRow>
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
