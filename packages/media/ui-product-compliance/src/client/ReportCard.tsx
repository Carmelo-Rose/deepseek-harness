/** Shared saved results keep the conversation card and its report in agreement. */
import { useCallback, useState } from 'react'
import { Button, DisclosureRow, IconChecklistOutlineRegular, IconLoadingOutlineRegular, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceProductId, CompliancePublished, CompliancePublishedItem, ComplianceReport, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { uiActionTarget, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { failureCopy, findingCopy, inspectionSummary, isLegacyReport, ruleLabel, sortProducts } from './report-view.ts'
import { reportAddress } from './api.ts'
import type {} from './report-resource.ts'
import type {} from './report-definition.ts'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import css from './compliance.module.css'

/** Saved-report navigation and publication refresh supplied by Session injection. */
export interface ReportCardActions {
  readonly sessionId: SessionId
  readonly openReport: (reportId: ComplianceReportId, productId?: ComplianceProductId, findingId?: string) => void
  readonly refreshReport: (reportId: ComplianceReportId) => void
  readonly useReportUpdates: (publication: CompliancePublished) => void
  /** Local click log. */
  readonly recordUiAction?: UiActionRecorder
}

/**
 * Describe execution independently from the findings below it.
 * @param report - last published report state.
 * @param t - report locale dictionary.
 * @returns lifecycle text and whether no product could be checked.
 */
export function cardHeadline(report: CompliancePublished, t: TranslateNS<'productCompliance'>): { text: string; failed: boolean } {
  if (report.state === 'running') {
    const done = report.items?.filter(item => item.state === 'completed' || item.state === 'failed' || item.state === 'cancelled').length ?? 0
    return { text: t('cardProgress', { done, total: report.products }), failed: false }
  }
  if (report.state === 'awaiting-user') return { text: t('cardLogin'), failed: false }
  if (report.state === 'cancelled') return { text: t('state.cancelled'), failed: false }
  if (report.state === 'interrupted') return { text: t('cardInterrupted'), failed: false }
  if (report.state === 'failed' && report.items?.some(item => item.state === 'completed')) {
    return { text: t('cardUnfinished'), failed: false }
  }
  if (report.failedProducts === report.products || report.state === 'failed') {
    return { text: t('cardFailed', { reason: failureCopy(report.reason, t) }), failed: true }
  }
  if (report.failedProducts !== undefined && report.failedProducts > 0) return { text: t('cardSomeFailed', { count: report.failedProducts }), failed: false }
  return { text: t('cardFinished', { products: report.products }), failed: false }
}

interface CardProduct {
  readonly item: CompliancePublishedItem
  readonly inspection?: ReturnType<typeof inspectionSummary>
}

/** Full reports supply exact category counts; publications only preserve the last available summary. */
function cardProducts(saved: ComplianceReport | undefined, publication: CompliancePublished, t: TranslateNS<'productCompliance'>): CardProduct[] {
  if (saved === undefined) return (publication.items ?? []).map(item => ({ item }))
  return sortProducts(saved.products).map((product) => {
    const inspection = inspectionSummary(product, isLegacyReport(saved.rulesVersion))
    return { inspection, item: {
      productId: product.id, name: product.name, state: product.state,
      issues: inspection.fixes.length, confirm: inspection.confirmations.length,
      ...(product.error === undefined ? {} : { reason: product.error }),
      highlights: [...inspection.fixes, ...inspection.confirmations].slice(0, 3).map(finding => ({
        findingId: finding.id, ruleId: finding.ruleId, kind: finding.status === 'issue' ? 'fix' as const : 'confirm' as const,
        summary: findingCopy(finding, t).summary,
      })),
    } }
  })
}

function itemVerdict({ item, inspection }: CardProduct, state: CompliancePublished['state'], t: TranslateNS<'productCompliance'>): { text: string; kind: string } {
  if ((state === 'interrupted' || state === 'cancelled') && (item.state === 'running' || item.state === 'queued')) {
    return { text: t(`state.${state}`), kind: 'pending' }
  }
  if (item.state !== 'completed') {
    let text: string
    if (item.state === 'failed') text = t('verdictFailed')
    else if (item.state === 'awaiting-user') text = t('verdictLogin')
    else text = t(`state.${item.state}`)
    return { text: item.reason ? `${text}${t('listSeparator')}${failureCopy(item.reason, t)}` : text, kind: 'pending' }
  }
  const parts = [item.issues > 0 ? t('verdictFix', { count: item.issues }) : '', item.confirm > 0 ? t('verdictConfirm', { count: item.confirm }) : ''].filter(Boolean)
  if (parts.length > 0) return { text: parts.join(t('listSeparator')), kind: item.issues > 0 ? 'fix' : 'confirm' }
  const hasResults = inspection?.hasResults ?? item.unchecked === 0
  let textKey: 'noFindings' | 'cardReviewNeeded' | 'noResults'
  if (hasResults) textKey = 'noFindings'
  else if (inspection === undefined) textKey = 'cardReviewNeeded'
  else textKey = 'noResults'
  return { text: t(textKey),
    kind: hasResults && !(inspection?.unchecked ?? false) ? 'ok' : 'pending' }
}

function isClean({ item, inspection }: CardProduct): boolean {
  return item.state === 'completed' && item.issues === 0 && item.confirm === 0
    && (inspection === undefined ? item.unchecked === 0 : inspection.hasResults && !inspection.unchecked)
}

/**
 * Show execution, conclusions, and optional follow-up from one shared report resource.
 * @param props - publication, resource reader, localized text, and Session-bound actions.
 * @returns the compact result card; opening it never starts another inspection.
 */
export function ReportCard({
  node, sessionId, openReport, refreshReport, useReportUpdates, useResource, recordUiAction = () => undefined, t,
}:
  Pick<PropsRuntime<'conversation.chat.node', 'product-compliance'>, 'node' | 'useResource'> & PropsLocale<'productCompliance'> & ReportCardActions) {
  const publication = node.data
  useReportUpdates(publication)
  const resource = useResource<'product-compliance'>(reportAddress(sessionId, publication.reportId))
  const saved = resource.value
  const products = cardProducts(saved, publication, t)
  const state = saved?.state ?? publication.state
  const failedReason = saved?.error ?? saved?.products.find(product => product.error !== undefined)?.error
  let headlineReport: CompliancePublished
  if (saved === undefined) headlineReport = publication
  else {
    headlineReport = {
      reportId: saved.id, state, products: saved.products.length,
      findings: saved.products.reduce((count, product) => count + product.findings.length, 0),
      failedProducts: saved.products.filter(product => product.state === 'failed').length,
      items: products.map(product => product.item),
      ...(failedReason === undefined ? {} : { reason: failedReason }),
    }
  }
  const headline = cardHeadline(headlineReport, t)
  const [open, setOpen] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const retryRead = useCallback(() => {
    recordUiAction('product-compliance', 'retry', uiActionTarget(publication.reportId))
    refreshReport(publication.reportId)
  }, [recordUiAction, publication.reportId, refreshReport])
  const toggleOpen = useCallback(() => { setOpen(value => !value) }, [])
  const openSelected = useCallback(() => {
    recordUiAction('product-compliance', 'open', uiActionTarget(publication.reportId))
    openReport(publication.reportId)
  }, [recordUiAction, publication.reportId, openReport])
  const single = products.length === 1
  const listed = single ? products : products.filter(product => !isClean(product))
  const clean = products.length - listed.length
  const visible = showAll ? listed : listed.slice(0, 5)
  const login = state === 'awaiting-user'
  return <section className={css.card} data-product-compliance-report={publication.reportId} data-failed={headline.failed}>
    {resource.status === 'failed' && <p className={css.notice} role="alert">{t('failed')}
      <Button size="sm" onClick={retryRead}>{t('retryRead')}</Button></p>}
    <DisclosureRow icon={<IconChecklistOutlineRegular />}
      title={t('reportTitle')} open={open && products.length > 0} expandable={products.length > 0} onToggle={toggleOpen}
      expandOnRowClick keepContentWhenOpen running={state === 'running'} rowClassName={css.cardRow} contentLayoutClassName={css.cardHeaderContent}
      collapsedContent={<>{state === 'running' && <IconLoadingOutlineRegular className={css.spinner} />}<TextShimmer className={css.hint}>{headline.text}</TextShimmer></>}
      headerAccessory={<Button variant={login ? 'primary' : 'outline'} size="sm" onClick={openSelected}>
        {t(login ? 'cardLoginAction' : 'openReport')}</Button>}>
      <ul className={css.cardItems}>{visible.map((product) => {
        const { item, inspection } = product
        const verdict = itemVerdict(product, state, t)
        const named = item.highlights ?? []
        const more = item.issues + item.confirm - named.length
        const incomplete = item.state === 'completed' && (inspection?.unchecked ?? (item.unchecked === undefined || item.unchecked > 0))
        return <li key={item.productId} className={css.cardProduct}>
          <button className={css.cardItem} type="button" onClick={() => { openReport(publication.reportId, item.productId) }}>
            <span className={css.cardItemName}>{item.name}</span>{' '}<span className={css.cardItemVerdict} data-verdict={verdict.kind}>{verdict.text}</span>
          </button>
          {inspection?.countsKnown === true && inspection.completeChecks > 0 && <p className={css.cardSecondary}>{t('cardCheckCounts', { count: inspection.completeChecks })}</p>}
          {incomplete && <button className={css.linkButton} type="button" onClick={() => { openReport(publication.reportId, item.productId) }}>
            {inspection?.countsKnown === true && inspection.uncheckedChecks > 0 ? t('cardProductUnchecked', { count: inspection.uncheckedChecks }) : t('verdictUnchecked')}</button>}
          {named.length > 0 && <ul className={css.cardFindings}>{named.map(finding => <li key={finding.findingId}>
            <button className={css.cardFinding} type="button" onClick={() => { openReport(publication.reportId, item.productId, finding.findingId) }}>
              <span className={css.badge} data-status={finding.kind === 'fix' ? 'issue' : 'confirm'}>{t(finding.kind === 'fix' ? 'statusFix' : 'statusConfirm')}</span>
              <span className={css.cardFindingRule}>{ruleLabel(finding.ruleId, t)}</span>
              <span className={css.cardFindingSummary}>{finding.summary}</span>
            </button></li>)}
          {more > 0 && <li><button className={css.linkButton} type="button" onClick={() => { openReport(publication.reportId, item.productId) }}>{t('cardFindingsMore', { count: more })}</button></li>}
          </ul>}
        </li>
      })}</ul>
      {!showAll && listed.length > 5 && <button className={css.linkButton} type="button" onClick={() => { setShowAll(true) }}>{t('cardMore', { count: listed.length - 5 })}</button>}
      {clean > 0 && <p className={css.cardClean}>{t('cardClean', { count: clean })}</p>}
    </DisclosureRow>
  </section>
}

/**
 * Name the report tab with the existing checklist icon.
 * @param props - localized report title.
 * @returns the tab's icon and text.
 */
export function ReportTitle({ t }: PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<'productCompliance'>) {
  return <span className={css.tabTitle}><IconChecklistOutlineRegular size={14} />{t('reportTitle')}</span>
}
