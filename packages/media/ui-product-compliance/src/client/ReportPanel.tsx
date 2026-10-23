/** Resource-backed report read as the company inspection sheet, with one next action per state. */
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Button, IconLoadingOutlineRegular, ImageLightbox, Modal, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type { SidebarRightResourceParamsMap } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceAsset, ComplianceAssetId, ComplianceFinding, ComplianceProduct, ComplianceProductId, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceActionError, downloadBytes, parseReportAddress, reportAddress, type ComplianceApi, type ReportCoordinates } from './api.ts'
import { imageAddress } from './report-resource.ts'
import { assetPosition, checklist, coverageLine, otherFindings, productUrl, sortProducts, uncheckedNotes, type ChecklistResult } from './report-view.ts'
import { BrowserLogin } from './BrowserLogin.tsx'
import css from './compliance.module.css'

/** Report callbacks supplied at the registration site. */
export interface ReportPanelActions {
  readonly api: ComplianceApi
  readonly prefill: (sessionId: SessionId, text: string) => 'filled' | 'occupied'
}
type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'productCompliance'> & ReportPanelActions
type ReportBodyProps = Pick<PanelProps, 'useResource' | 't'> & ReportPanelActions & {
  readonly coordinates: ReportCoordinates
  readonly selectedProductId?: ComplianceProductId | undefined
  readonly navigationRevision?: number
}
type Copy = Pick<PanelProps, 't'>
type Preview = (assetId: ComplianceAssetId) => void
interface ThumbSource { readonly useResource: PanelProps['useResource']; readonly sessionId: SessionId; readonly reportId: ComplianceReportId }
const Thumbs = createContext<ThumbSource | null>(null)

/**
 * Resolve the report resource selected by this sidebar tab.
 * @param props - tab identity, framework resource hook, and report callbacks.
 * @returns the report or an invalid-address notice.
 */
export function ReportPanel(props: PanelProps) {
  const { address, params, revision } = props.useTabInfo().tab.navigation
  const coordinates = parseReportAddress(address)
  const selected = params as SidebarRightResourceParamsMap['product-compliance'] | undefined
  return coordinates === undefined ? <p role="alert" className={css.notice}>{props.t('unavailable')}</p>
    : <ReportBody key={address} coordinates={coordinates} api={props.api} prefill={props.prefill}
      selectedProductId={selected?.product} navigationRevision={revision} useResource={props.useResource} t={props.t} />
}

/** Saved reports refresh through the shared resource provider, never a second local copy. */
export function ReportBody({ coordinates, selectedProductId, navigationRevision, api, prefill, useResource, t }: ReportBodyProps) {
  const { sessionId, reportId } = coordinates
  const [refresh, setRefresh] = useState(0)
  const [pending, setPending] = useState(false)
  const mutation = useRef(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [preview, setPreview] = useState<ComplianceAssetId | null>(null)
  const [notice, setNotice] = useState<{ seq: number; text: string } | null>(null)
  const resource = useResource<'product-compliance'>(`${reportAddress(sessionId, reportId)}?refresh=${refresh}`)
  const report = resource.value
  const notify = (text: string): void => { setNotice(current => ({ seq: (current?.seq ?? 0) + 1, text })) }
  const run = async (operation: () => Promise<void>): Promise<void> => {
    if (mutation.current) return
    mutation.current = true
    setPending(true)
    try {
      await operation()
      setRefresh(value => value + 1)
    } catch (error) {
      // Failed controls retain the complete saved report on screen.
      notify(error instanceof ComplianceActionError ? error.message : t('operationFailed'))
    } finally { mutation.current = false; setPending(false) }
  }
  const resume = (): void => { void run(async () => { await api.resume(sessionId, { reportId }) }) }
  const ask = (text: string): void => { if (prefill(sessionId, text) === 'occupied') notify(t('draftOccupied')) }

  if (report === undefined) return <section className={css.report}>
    {resource.status === 'loading' ? <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
      : <div className={css.notice} role="alert">{t('unavailable')}<Button onClick={() => { setRefresh(value => value + 1) }}>{t('retry')}</Button></div>}
  </section>

  const active = report.state === 'running' || report.state === 'awaiting-user'
  const finished = report.products.filter(product => product.state === 'completed').length
  return <Thumbs.Provider value={{ useResource, sessionId, reportId }}><section className={css.report} aria-busy={pending}>
    <header className={css.reportHeader}>
      <div><h2>{t('reportTitle')}</h2>
        <p className={css.hint}>{report.state === 'running' ? t('progress', { done: finished, total: report.products.length }) : t('batchCount', { count: report.products.length })}</p></div>
      <div className={css.actions}>
        {report.state === 'running' && <Button size="sm" disabled={pending} onClick={() => { void run(async () => { await api.cancel(sessionId, { reportId }) }) }}>{t('stop')}</Button>}
        {!active && <Button size="sm" disabled={pending} onClick={() => { void run(async () => {
          const file = await api.exportReport(sessionId, { reportId })
          downloadBytes(file.data, file.name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        }) }}>{t('export')}</Button>}
      </div>
    </header>
    {resource.status === 'failed' && <p role="alert" className={css.notice}>{t('failed')}</p>}
    {sortProducts(report.products).map(product => <ProductSheet key={product.id} product={product}
      single={report.products.length === 1} pending={pending}
      selected={product.id === selectedProductId} navigationRevision={navigationRevision}
      onResume={resume} onLogin={() => { setLoginOpen(true) }} onPreview={setPreview}
      onAsk={() => { ask(t('promptProduct', { reportId, productId: product.id, name: product.name })) }} t={t} />)}
    {notice !== null && <Toast key={notice.seq} text={notice.text} onDone={() => { setNotice(null) }} />}
    {preview !== null && <EvidenceImage sessionId={sessionId} reportId={reportId} assetId={preview} useResource={useResource}
      onClose={() => { setPreview(null) }} t={t} />}
    {loginOpen && <BrowserLogin sessionId={sessionId} api={api} t={t} onDone={(account) => {
      setLoginOpen(false)
      if (account?.state === 'logged-in') resume()
    }} />}
  </section></Thumbs.Provider>
}

/** One product: a verdict line, the problems to fix, then every sheet row. */
function ProductSheet({ product, single, selected, navigationRevision, pending, onResume, onLogin, onPreview, onAsk, t }: Copy & {
  readonly product: ComplianceProduct
  readonly single: boolean
  readonly selected: boolean
  readonly navigationRevision: number | undefined
  readonly pending: boolean
  readonly onResume: () => void
  readonly onLogin: () => void
  readonly onPreview: Preview
  readonly onAsk: () => void
}) {
  const sheet = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!selected || sheet.current === null) return
    sheet.current.open = true
    sheet.current.scrollIntoView({ block: 'start' })
  }, [selected, navigationRevision])
  const rows = checklist(product)
  const fixes = rows.filter(row => row.status === 'fix').flatMap(row => row.findings.filter(finding => finding.status === 'issue'))
  const confirm = rows.filter(row => row.status === 'confirm' || row.status === 'fix')
    .reduce((total, row) => total + row.findings.filter(finding => finding.status !== 'issue').length, 0)
  const extra = otherFindings(product)
  const notes = uncheckedNotes(product)
  const covered = coverageLine(product, t)
  const source = productUrl(product.sourceUrl)
  const ok = rows.filter(row => row.status === 'ok')
  return <details ref={sheet} className={css.productSheet} data-product={product.id} open={selected || single || product.state !== 'completed' || fixes.length > 0}>
    <summary><span className={css.productName}>{product.name}</span>
      <Verdict product={product} fixes={fixes.length} confirm={confirm} t={t} /></summary>
    <div className={css.productDetails}>
      {product.state === 'failed' && product.error !== undefined && <div className={css.failure} role="alert">
        <p><strong>{t('failedTitle')}</strong>{product.error}</p>
        <Button size="sm" variant="primary" disabled={pending} onClick={onResume}>{t('retry')}</Button>
      </div>}
      {product.state === 'awaiting-user' && <div className={css.failure} role="alert">
        <p><strong>{t('loginNeededTitle')}</strong>{t('loginNeeded')}</p>
        <Button size="sm" variant="primary" disabled={pending} onClick={onLogin}>{t('accountLogin')}</Button>
      </div>}
      {(product.state === 'queued' || product.state === 'running') && <p className={css.hint} role="status">{t(product.state === 'running' ? 'productRunning' : 'productQueued')}</p>}
      {product.state === 'completed' && covered !== '' && <p className={css.hint}>{t('coveredLine', { parts: covered })}</p>}
      {rows.flatMap(row => row.findings.slice(0, 2).filter(finding => finding.status === 'issue'))
        .map(finding => <FixCard key={finding.id} product={product} finding={finding} onPreview={onPreview} t={t} />)}
      {product.state === 'completed' && <ul className={css.sheet} aria-label={t('sheetTitle')}>
        {rows.filter(row => row.status !== 'ok').map(row => <SheetRow key={row.row.key} product={product}
          result={row} onPreview={onPreview} t={t} />)}
        {ok.length > 0 && <li className={css.okRows} data-row="ok-group"><details>
          <summary>{t('otherRowsOk', { count: ok.length })}</summary>
          <ul className={css.sheet}>{ok.map(row => <SheetRow key={row.row.key} product={product}
            result={row} onPreview={onPreview} t={t} />)}</ul>
        </details></li>}
        {extra.map(finding => <li key={finding.id} data-row={finding.status === 'issue' ? 'fix' : 'confirm'}>
          <span className={css.rowMark} aria-hidden="true" /><span className={css.rowName}>{t('rowOther')}</span>
          <span className={css.rowResult}><FindingLine product={product} finding={finding} onPreview={onPreview} t={t} /></span>
        </li>)}
        <li data-row="out"><span className={css.rowMark} aria-hidden="true" /><span className={css.rowName}>{t('rowOutOfScope')}</span>
          <span className={css.rowResult}>{t('outOfScope')}</span></li>
      </ul>}
      {(product.state === 'completed' || product.state === 'failed') && notes.length > 0 && <div className={css.uncheckedNotes}><strong>{t('uncheckedTitle')}</strong><ul>{notes.map(note => <li key={note}>{note}</li>)}</ul></div>}
      <div className={css.actions}>
        {source !== undefined && <a href={source} target="_blank" rel="noreferrer">{t('source')}</a>}
        {product.state === 'completed' && <Button size="sm" onClick={onAsk}>{t('askProduct')}</Button>}
      </div>
    </div>
  </details>
}

/** The one-line conclusion beside the product name. */
function Verdict({ product, fixes, confirm, t }: Copy & {
  readonly product: ComplianceProduct
  readonly fixes: number
  readonly confirm: number
}) {
  if (product.state === 'failed') return <span className={css.verdict} data-verdict="failed">{t('verdictFailed')}</span>
  if (product.state === 'awaiting-user') return <span className={css.verdict} data-verdict="confirm">{t('verdictLogin')}</span>
  if (product.state !== 'completed') return <span className={css.verdict} data-verdict="pending">{t(product.state === 'running' ? 'productRunning' : 'productQueued')}</span>
  if (fixes === 0 && confirm === 0) return <span className={css.verdict} data-verdict="ok">{t('verdictClean')}</span>
  return <span className={css.verdict} data-verdict={fixes > 0 ? 'fix' : 'confirm'}>
    {[fixes > 0 ? t('verdictFix', { count: fixes }) : '', confirm > 0 ? t('verdictConfirm', { count: confirm }) : ''].filter(Boolean).join(t('listSeparator'))}
  </span>
}

/** A problem to change, with the evidence image and its marked region. */
function FixCard({ product, finding, onPreview, t }: Copy & {
  readonly product: ComplianceProduct
  readonly finding: ComplianceFinding
  readonly onPreview: Preview
}) {
  const asset = product.assets.find(item => item.id === finding.evidence.assetId)
  return <article className={css.fixCard}>
    {asset?.kind === 'image' && <EvidenceThumb asset={asset} finding={finding} onPreview={onPreview} t={t} />}
    <div>
      <p className={css.fixTitle}><span className={css.badge} data-status="issue">{t('statusFix')}</span>{finding.summary}</p>
      <p className={css.hint}>{assetPosition(product, finding.evidence.assetId, t) ?? finding.evidence.location}</p>
      {finding.evidence.quote !== '' && <blockquote>{finding.evidence.quote}</blockquote>}
      {finding.suggestion !== '' && <p>{t('suggestionLine', { text: finding.suggestion })}</p>}
    </div>
  </article>
}

/** A small thumbnail that opens the original; the marked box is drawn over it. */
function EvidenceThumb({ asset, finding, onPreview, t }: Copy & {
  readonly asset: ComplianceAsset
  readonly finding: ComplianceFinding
  readonly onPreview: Preview
}) {
  const box = finding.evidence.box
  const width = asset.width ?? 0
  const height = asset.height ?? 0
  return <button type="button" className={css.thumb} aria-label={t('original')} onClick={() => { onPreview(asset.id) }}>
    <EvidenceThumbImage asset={asset} />
    {box !== undefined && width > 0 && height > 0 && <span className={css.thumbBox} style={{
      left: `${box.x / width * 100}%`, top: `${box.y / height * 100}%`,
      width: `${box.width / width * 100}%`, height: `${box.height / height * 100}%`,
    }} />}
  </button>
}

/** Thumbnails load through the evidence image resource once the card is rendered. */
function EvidenceThumbImage({ asset }: { readonly asset: ComplianceAsset }) {
  const source = useContext(Thumbs)
  /* v8 ignore next -- ReportPanel provides Thumbs around every product sheet. */
  if (source === null) throw new Error('compliance: thumbnails render inside a report')
  const resource = source.useResource<'product-compliance-asset'>(imageAddress([source.sessionId, source.reportId], asset.id))
  return resource.value === undefined ? <span className={css.thumbEmpty} /> : <img src={resource.value.src} alt="" />
}

/** One sheet row and, for rows that need attention, the observations behind it. */
function SheetRow({ product, result, onPreview, t }: Copy & {
  readonly product: ComplianceProduct
  readonly result: ChecklistResult
  readonly onPreview: Preview
}) {
  const { row, status, findings } = result
  const shown = findings.slice(0, 2)
  const fixes = shown.filter(finding => finding.status === 'issue').length
  const attention = shown.filter(finding => finding.status !== 'issue')
  return <li data-row={status}>
    <span className={css.rowMark} aria-hidden="true" /><span className={css.rowName}>{t(row.key)}</span>
    <div className={css.rowResult}>
      {fixes > 0 && <span>{t('rowFixAbove', { count: fixes })}</span>}
      {attention.map(finding => <FindingLine key={finding.id} product={product} finding={finding} onPreview={onPreview} t={t} />)}
      {findings.length > 2 && <details className={css.moreFindings}>
        <summary>{t('moreFindings', { count: findings.length - 2 })}</summary>
        {findings.slice(2).map(finding => finding.status === 'issue'
          ? <FixCard key={finding.id} product={product} finding={finding} onPreview={onPreview} t={t} />
          : <FindingLine key={finding.id} product={product} finding={finding} onPreview={onPreview} t={t} />)}
      </details>}
      {status === 'ok' && t('rowOk')}
      {status === 'record' && t(row.key === 'row.price' ? 'rowRecordPrice' : 'rowRecordApproval')}
    </div>
  </li>
}

/** A finding the operator should confirm: what was seen, where, and what to check. */
function FindingLine({ product, finding, onPreview, t }: Copy & {
  readonly product: ComplianceProduct
  readonly finding: ComplianceFinding
  readonly onPreview: Preview
}) {
  const asset = product.assets.find(item => item.id === finding.evidence.assetId)
  const position = assetPosition(product, finding.evidence.assetId, t)
  return <span className={css.findingLine}>
    {position !== undefined && <span className={css.hint}>{position}：</span>}{finding.summary}
    {finding.evidence.quote !== '' && <> 「{finding.evidence.quote}」</>}
    {finding.suggestion !== '' && <span className={css.hint}> → {finding.suggestion}</span>}
    {asset?.kind === 'image' && <button type="button" className={css.linkButton} onClick={() => { onPreview(asset.id) }}>{t('original')}</button>}
  </span>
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
