/** Published product conclusions open the saved report without requesting a model round. */
import { useEffect, useState } from 'react'
import { Button, DisclosureRow, IconLoadingOutlineRegular, IconWarningOutlineRegular, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceProductId, CompliancePublished, CompliancePublishedItem, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { ruleLabel } from './report-view.ts'
import type {} from './report-definition.ts'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import css from './compliance.module.css'

/** Navigation callback bound to the card's receiving Session. */
export interface ReportCardActions {
  readonly openReport: (reportId: ComplianceReportId, productId?: ComplianceProductId, findingId?: string) => void
  readonly readReport: (reportId: ComplianceReportId, signal: AbortSignal) => Promise<void>
  readonly subscribeReconnect: (listener: () => void) => () => void
}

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
  const unchecked = report.unchecked === undefined ? t('coverageUnknown')
    : report.unchecked > 0 ? t('cardUnchecked', { count: report.unchecked }) : ''
  return { text: [found, failed > 0 ? t('cardSomeFailed', { count: failed }) : '', unchecked].filter(Boolean).join(t('listSeparator')), failed: false }
}

function itemVerdict(item: CompliancePublishedItem, state: CompliancePublished['state'], t: TranslateNS<'productCompliance'>): { text: string; kind: string } {
  if ((state === 'interrupted' || state === 'cancelled') && (item.state === 'running' || item.state === 'queued')) {
    return { text: t(`state.${state}`), kind: 'pending' }
  }
  if (item.state !== 'completed') {
    const text = item.state === 'failed' ? t('verdictFailed')
      : item.state === 'awaiting-user' ? t('verdictLogin') : t(`state.${item.state}`)
    return { text: item.reason ? `${text}${t('listSeparator')}${item.reason}` : text, kind: 'pending' }
  }
  const incomplete = item.unchecked === undefined || item.unchecked > 0
  const parts = [item.issues > 0 ? t('verdictFix', { count: item.issues }) : '',
    item.confirm > 0 ? t('verdictConfirm', { count: item.confirm }) : '', incomplete ? t('verdictUnchecked') : ''].filter(Boolean)
  return { text: parts.length === 0 ? t('rowOk') : parts.join(t('listSeparator')),
    kind: item.issues > 0 ? 'fix' : item.confirm > 0 ? 'confirm' : incomplete ? 'pending' : 'ok' }
}

/** A finished product with nothing to change, confirm, or re-check folds into one line. */
function isClean(item: CompliancePublishedItem): boolean {
  return item.state === 'completed' && item.issues === 0 && item.confirm === 0 && item.unchecked === 0
}

/**
 * Render the durable report summary.
 * @param props - replayed publication, localized copy, and navigation.
 * @returns one compact report card.
 */
export function ReportCard({ node, openReport, readReport, subscribeReconnect, t }: Pick<PropsRuntime<'conversation.chat.node', 'product-compliance'>, 'node'> & PropsLocale<'productCompliance'> & ReportCardActions) {
  const report = node.data
  const headline = cardHeadline(report, t)
  const [open, setOpen] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const [readFailure, setReadFailure] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let controller: AbortController | undefined
    const refresh = (): void => {
      controller?.abort()
      const current = new AbortController()
      controller = current
      void readReport(report.reportId, current.signal).then(() => {
        if (!current.signal.aborted) setReadFailure(false)
      }, () => {
        if (!current.signal.aborted) setReadFailure(true)
      })
    }
    const unsubscribe = subscribeReconnect(refresh)
    refresh()
    return () => { controller?.abort(); unsubscribe() }
  }, [readReport, report.reportId, revision, subscribeReconnect])
  const items = report.items ?? []
  const listed = items.filter(item => !isClean(item))
  const clean = items.length - listed.length
  const expandable = items.length > 0
  const visible = showAll ? listed : listed.slice(0, 5)
  const login = report.state === 'awaiting-user'
  return <section className={css.card} data-product-compliance-report={report.reportId} data-failed={headline.failed}>
    {readFailure && <p className={css.notice} role="alert">{t('failed')}
      <Button size="sm" onClick={() => { setRevision(value => value + 1) }}>{t('retryRead')}</Button></p>}
    <DisclosureRow icon={<IconWarningOutlineRegular />}
      title={t('reportTitle')} open={open && expandable} expandable={expandable} onToggle={() => { setOpen(value => !value) }}
      expandOnRowClick keepContentWhenOpen running={report.state === 'running'}
      rowClassName={css.cardRow} contentLayoutClassName={css.cardHeaderContent}
      collapsedContent={<>{report.state === 'running' && <IconLoadingOutlineRegular className={css.spinner} />}
        <TextShimmer className={css.hint}>{headline.text}</TextShimmer></>}
      headerAccessory={<Button variant={login ? 'primary' : 'outline'} size="sm" onClick={() => { openReport(report.reportId) }}>
        {t(login ? 'cardLoginAction' : 'openReport')}</Button>}>
      <ul className={css.cardItems}>{visible.map((item) => {
        const verdict = itemVerdict(item, report.state, t)
        const named = item.highlights ?? []
        const more = item.issues + item.confirm - named.length
        return <li key={item.productId} className={css.cardProduct}>
          <button className={css.cardItem} type="button" onClick={() => { openReport(report.reportId, item.productId) }}>
            <span className={css.cardItemName}>{item.name}</span>{' '}
            <span className={css.cardItemVerdict} data-verdict={verdict.kind}>{verdict.text}</span>
          </button>
          {named.length > 0 && <ul className={css.cardFindings}>{named.map(finding => <li key={finding.findingId}>
            <button className={css.cardFinding} type="button" title={finding.summary}
              onClick={() => { openReport(report.reportId, item.productId, finding.findingId) }}>
              <span className={css.badge} data-status={finding.kind === 'fix' ? 'issue' : 'confirm'}>{t(finding.kind === 'fix' ? 'statusFix' : 'statusConfirm')}</span>
              <span className={css.cardFindingRule}>{ruleLabel(finding.ruleId, t)}</span>
              <span className={css.cardFindingSummary}>{finding.summary}</span>
            </button>
          </li>)}
          {more > 0 && <li><button className={css.linkButton} type="button" onClick={() => { openReport(report.reportId, item.productId) }}>
            {t('cardFindingsMore', { count: more })}</button></li>}
          </ul>}
        </li>
      })}</ul>
      {!showAll && listed.length > 5 && <button className={css.linkButton} type="button" onClick={() => { setShowAll(true) }}>
        {t('cardMore', { count: listed.length - 5 })}
      </button>}
      {clean > 0 && <p className={css.cardClean}>{t('cardClean', { count: clean })}</p>}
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
