/** Resource-backed report reading, original evidence, and user-triggered follow-ups. */
import { useState } from 'react'
import { Button, IconLoadingOutlineRegular, ImageLightbox, Modal, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceAssetId, ComplianceFindingStatus, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceActionError, downloadBytes, parseReportAddress, reportAddress, type ComplianceApi, type ReportCoordinates } from './api.ts'
import { imageAddress } from './report-resource.ts'
import { filteredFindings, productUrl } from './report-view.ts'
import { BrowserLogin } from './BrowserLogin.tsx'
import css from './compliance.module.css'

/** Report callbacks supplied at the registration site. */
export interface ReportPanelActions {
  readonly api: ComplianceApi
  readonly prefill: (sessionId: SessionId, text: string) => 'filled' | 'occupied'
}
type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'productCompliance'> & ReportPanelActions
type ReportBodyProps = Pick<PanelProps, 'useResource' | 't'> & ReportPanelActions & { readonly coordinates: ReportCoordinates }
const FINDING_STATUSES: readonly ComplianceFindingStatus[] = ['issue', 'suspected', 'needs-evidence', 'unchecked']

/**
 * Resolve the report resource selected by this sidebar tab.
 * @param props - tab identity, framework resource hook, and report callbacks.
 * @returns the report or an invalid-address notice.
 */
export function ReportPanel(props: PanelProps) {
  const address = props.useTabInfo().tab.navigation.address
  const coordinates = parseReportAddress(address)
  return coordinates === undefined ? <p role="alert" className={css.notice}>{props.t('unavailable')}</p>
    : <ReportBody key={address} coordinates={coordinates} api={props.api} prefill={props.prefill}
      useResource={props.useResource} t={props.t} />
}

/** Saved reports refresh through the shared resource provider, never a second local copy. */
export function ReportBody({ coordinates, api, prefill, useResource, t }: ReportBodyProps) {
  const { sessionId, reportId } = coordinates
  const [refresh, setRefresh] = useState(0)
  const [productId, setProductId] = useState('')
  const [status, setStatus] = useState('')
  const [ruleId, setRuleId] = useState('')
  const [pending, setPending] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [preview, setPreview] = useState<ComplianceAssetId | null>(null)
  const [notice, setNotice] = useState<{ seq: number; text: string } | null>(null)
  const resource = useResource<'product-compliance'>(`${reportAddress(sessionId, reportId)}?refresh=${refresh}`)
  const report = resource.value
  const notify = (text: string): void => { setNotice(current => ({ seq: (current?.seq ?? 0) + 1, text })) }
  const run = async (operation: () => Promise<void>): Promise<void> => {
    if (pending) return
    setPending(true)
    try {
      await operation()
      setRefresh(value => value + 1)
    } catch (error) {
      // Failed controls retain the complete saved report on screen.
      notify(error instanceof ComplianceActionError ? error.message : t('operationFailed'))
    } finally { setPending(false) }
  }
  const ask = (text: string): void => { if (prefill(sessionId, text) === 'occupied') notify(t('draftOccupied')) }

  if (report === undefined) return <section className={css.report}>
    {resource.status === 'loading' ? <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
      : <div className={css.notice} role="alert">{t('unavailable')}<Button onClick={() => { setRefresh(value => value + 1) }}>{t('retry')}</Button></div>}
  </section>

  const findings = filteredFindings(report, productId, status, ruleId)
  const products = report.products.filter(product => productId === '' || product.id === productId)
  const rules = [...new Set(report.products.flatMap(product => product.findings.map(finding => finding.ruleId)))]
  const active = report.state === 'running' || report.state === 'awaiting-user'
  const hasUnfinished = report.products.some(product => product.state !== 'completed')

  return <section className={css.report} aria-busy={pending}>
    <header className={css.reportHeader}>
      <div><h2>{t('reportTitle')}</h2><p className={css.hint}>{t(`state.${report.state}`)} · {t('ruleVersion', { version: report.rulesVersion })}</p></div>
      <div className={css.actions}>
        <Button size="sm" disabled={pending} onClick={() => { setRefresh(value => value + 1) }}>{t('refresh')}</Button>
        <Button variant="outline" size="sm" disabled={pending} onClick={() => { void run(async () => {
          const file = await api.exportReport(sessionId, { reportId })
          downloadBytes(file.data, file.name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        }) }}>{t('export')}</Button>
        <Button size="sm" onClick={() => { ask(t('promptReport', { reportId })) }}>{t('askReport')}</Button>
      </div>
    </header>
    {resource.status === 'failed' && <p role="alert" className={css.notice}>{t('failed')}</p>}
    {report.error !== undefined && <p role="alert" className={css.notice}>{report.error}</p>}
    <div className={css.actions}>
      {active && <Button size="sm" disabled={pending} onClick={() => { void run(async () => { await api.cancel(sessionId, { reportId }) }) }}>{t('stop')}</Button>}
      {report.state === 'awaiting-user' && <Button variant="primary" size="sm" disabled={pending} onClick={() => { setLoginOpen(true) }}>{t('login')}</Button>}
      {!active && hasUnfinished && <Button variant="outline" size="sm" disabled={pending} onClick={() => { void run(async () => { await api.resume(sessionId, { reportId }) }) }}>{t('resume')}</Button>}
      <Button size="sm" disabled={pending} onClick={() => { setLogoutOpen(true) }}>{t('logout')}</Button>
    </div>
    <div className={css.filters}>
      <label>{t('productFilter')}<select value={productId} onChange={(event) => { setProductId(event.target.value) }}><option value="">{t('allProducts')}</option>{report.products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
      <label>{t('statusFilter')}<select value={status} onChange={(event) => { setStatus(event.target.value) }}><option value="">{t('allStatuses')}</option>{FINDING_STATUSES.map(value => <option key={value} value={value}>{t(`status.${value}`)}</option>)}</select></label>
      <label>{t('ruleFilter')}<select value={ruleId} onChange={(event) => { setRuleId(event.target.value) }}><option value="">{t('allRules')}</option>{rules.map(rule => <option key={rule} value={rule}>{rule}</option>)}</select></label>
    </div>
    <section className={css.products} aria-label={t('coverage')}>
      {products.map((product) => {
        const source = productUrl(product.sourceUrl)
        const checkedClean = product.state === 'completed'
          && !product.findings.some(finding => finding.status === 'issue' || finding.status === 'suspected')
        const pendingEvidence = product.findings.filter(finding => finding.status === 'needs-evidence').length
        const unchecked = product.findings.filter(finding => finding.status === 'unchecked').length
        return <details key={product.id} open={productId !== '' || products.length === 1}>
          <summary><span className={css.productName}>{product.name}</span><span className={css.hint}>{t(`state.${product.state}`)}</span></summary>
          <div className={css.productDetails}>
            <div className={css.actions}>{source !== undefined && <a href={source} target="_blank" rel="noreferrer">{t('source')}</a>}
              <Button size="sm" onClick={() => { ask(t('promptProduct', { reportId, productId: product.id, name: product.name })) }}>{t('askProduct')}</Button></div>
            <ul className={css.coverage}>{product.coverage.map(part => <li key={part.part}>
              <span>{t(`part.${part.part}`)}</span><span data-coverage={part.status}>{t(`coverage.${part.status}`)}</span>{part.reason !== undefined && <small>{part.reason}</small>}
            </li>)}</ul>
            {product.error !== undefined && <p role="alert" className={css.notice}>{product.error}</p>}
            <details><summary>{t('assets')}</summary><ul className={css.assetList}>{product.assets.map(asset => <li key={asset.id}>
              <span className={css.path}>{asset.relativePath}</span><span className={css.hint}>{t(`part.${asset.part}`)}</span>
              {asset.kind === 'image' && <Button size="sm" onClick={() => { setPreview(asset.id) }}>{t('original')}</Button>}
              {asset.unavailableReason !== undefined && <span className={css.notice}>{asset.unavailableReason}</span>}
            </li>)}</ul></details>
            {checkedClean && <p className={css.hint}><span>{t('noFindings')}</span><br />
              <span>{t('checkedScope', { pending: pendingEvidence, unchecked })}</span></p>}
          </div>
        </details>
      })}
    </section>
    <section className={css.findings} aria-label={t('findings')}>
      <h3>{t('findings')}</h3>
      {findings.length === 0 ? <p className={css.hint}>{t('noMatches')}</p> : findings.map(({ product, finding }) => {
        const asset = finding.evidence.assetId === undefined ? undefined
          : product.assets.find(value => value.id === finding.evidence.assetId)
        return <article key={`${product.id}/${finding.id}`} className={css.finding} data-finding-status={finding.status}>
          <div className={css.findingHeading}><span className={css.badge} data-status={finding.status}>{t(`status.${finding.status}`)}</span><span className={css.hint}>{finding.ruleId}</span></div>
          <h4>{finding.summary}</h4><p className={css.hint}>{product.name}</p>
          <dl><dt>{t('evidence')}</dt><dd>{finding.evidence.quote !== '' && <blockquote>{finding.evidence.quote}</blockquote>}
            <span className={css.path}>{asset?.relativePath}</span><span>{finding.evidence.location}</span>
            {finding.evidence.box !== undefined && <small>{t('box', { ...finding.evidence.box })}</small>}
            {asset?.kind === 'image' && <Button size="sm" onClick={() => { setPreview(asset.id) }}>{t('original')}</Button>}
          </dd><dt>{t('suggestion')}</dt><dd>{finding.suggestion}</dd></dl>
        </article>
      })}
    </section>
    <footer className={css.hint}>{t('model', { model: report.model })} · {t('updated', { time: new Date(report.updatedAt).toLocaleString() })}</footer>
    {notice !== null && <Toast key={notice.seq} text={notice.text} onDone={() => { setNotice(null) }} />}
    {preview !== null && <EvidenceImage sessionId={sessionId} reportId={reportId} assetId={preview} useResource={useResource}
      onClose={() => { setPreview(null) }} t={t} />}
    {loginOpen && <BrowserLogin sessionId={sessionId} reportId={reportId} api={api} t={t}
      onClose={() => { setLoginOpen(false) }}
      onContinue={() => { setLoginOpen(false); void run(async () => { await api.resume(sessionId, { reportId }) }) }} />}
    <Modal open={logoutOpen} title={t('logout')} closeLabel={t('close')} description={t('logoutConfirm')} onClose={() => { setLogoutOpen(false) }}
      footer={<div className={css.actions}><Button onClick={() => { setLogoutOpen(false) }}>{t('cancel')}</Button><Button variant="primary" disabled={pending} onClick={() => { void run(async () => { await api.logout(sessionId); setLogoutOpen(false) }) }}>{t('logout')}</Button></div>} />
  </section>
}

/** The shared resource owns the original image URL for this preview's lifetime. */
function EvidenceImage({ sessionId, reportId, assetId, useResource, onClose, t }: Pick<PanelProps, 'useResource' | 't'> & {
  readonly sessionId: SessionId
  readonly reportId: ComplianceReportId
  readonly assetId: ComplianceAssetId
  readonly onClose: () => void
}) {
  const resource = useResource<'product-compliance-asset'>(imageAddress([sessionId, reportId], assetId))
  const image = resource.value
  return image === undefined ? <Modal open onClose={onClose} title={t('imageDialog')} closeLabel={t('imageClose')}>
    {resource.status === 'loading' ? <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
      : <p role="alert" className={css.notice}>{t('imageFailed')}</p>}
  </Modal> : <ImageLightbox src={image.src} alt={image.name} labels={{ dialog: t('imageDialog'), close: t('imageClose') }} onClose={onClose} />
}
