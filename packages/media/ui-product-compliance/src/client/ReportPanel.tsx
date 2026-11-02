/** Resource-backed report workbench with one selected product and persistent evidence. */
import { createContext, useContext, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button, IconLoadingOutlineRegular, ImageLightbox, MenuSurface, Modal, SegmentedControl, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-resources/client'
import type { SidebarRightResourceParamsMap } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceAsset, ComplianceAssetId, ComplianceFinding, ComplianceProduct, ComplianceProductId, ComplianceReport, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceActionError, downloadBytes, parseReportAddress, reportAddress, type ComplianceApi, type ReportCoordinates } from './api.ts'
import { imageAddress } from './report-resource.ts'
import { assetPosition, checklist, coverageNotes, findingCopy, hasUncheckedMaterial, imageRecognition, isCurrentFinding, isLegacyReport, isRecordPlaceholder, productUrl, skippedBrandImages, sortProducts, type ChecklistResult } from './report-view.ts'
import { BrowserLogin } from './BrowserLogin.tsx'
import { MasterPicker } from './MasterPicker.tsx'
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
  readonly selectedFindingId?: string | undefined
  readonly navigationRevision?: number
}
type Copy = Pick<PanelProps, 't'>
type Preview = (assetId: ComplianceAssetId) => void
interface ThumbSource { readonly useResource: PanelProps['useResource']; readonly sessionId: SessionId; readonly reportId: ComplianceReportId }
const Thumbs = createContext<ThumbSource | null>(null)

type ProductFilter = 'all' | 'fix' | 'confirm' | 'unchecked'

interface ProductView {
  readonly product: ComplianceProduct
  readonly rows: readonly ChecklistResult[]
  readonly findings: readonly ComplianceFinding[]
  readonly fixes: readonly ComplianceFinding[]
  readonly confirmations: readonly ComplianceFinding[]
  readonly unchecked: boolean
  readonly legacy: boolean
  readonly paused: 'interrupted' | 'cancelled' | undefined
}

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
      selectedProductId={selected?.product} selectedFindingId={selected?.finding}
      navigationRevision={revision} useResource={props.useResource} t={props.t} />
}

/** Saved reports refresh through the shared resource provider, never a second local copy. */
export function ReportBody({ coordinates, selectedProductId, selectedFindingId, navigationRevision,
  api, prefill, useResource, t }: ReportBodyProps) {
  const { sessionId, reportId } = coordinates
  const [pending, setPending] = useState(false)
  const mutation = useRef(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [preview, setPreview] = useState<ComplianceAssetId | null>(null)
  const [masterProduct, setMasterProduct] = useState<ComplianceProductId | null>(null)
  const [notice, setNotice] = useState<{ seq: number; text: string } | null>(null)
  const [filterChoice, setFilterChoice] = useState<{ navigation: string; value: ProductFilter } | null>(null)
  const [productChoice, setProductChoice] = useState<{ navigation: string; id: ComplianceProductId } | null>(null)
  const [findingChoice, setFindingChoice] = useState<{ navigation: string; productId: ComplianceProductId; id: string } | null>(null)
  const resource = useResource<'product-compliance'>(reportAddress(sessionId, reportId))
  const refresh = (): void => { api.refreshReport(sessionId, reportId) }
  const report = resource.value
  const notify = (text: string): void => { setNotice(current => ({ seq: (current?.seq ?? 0) + 1, text })) }
  const run = async (operation: () => Promise<void>): Promise<void> => {
    if (mutation.current) return
    mutation.current = true
    setPending(true)
    try {
      await operation()
      refresh()
    } catch (error) {
      // Failed controls retain the complete saved report on screen.
      notify(error instanceof ComplianceActionError ? error.message : t('operationFailed'))
    } finally { mutation.current = false; setPending(false) }
  }
  const resume = (productId?: ComplianceProductId): void => {
    void run(async () => {
      await api.resume(sessionId, { reportId, ...(productId === undefined ? {} : { productId }) })
    })
  }
  const ask = (product: ComplianceProduct): void => {
    const text = t('promptProduct', { reportId, productId: product.id, name: product.name })
    if (prefill(sessionId, text) === 'occupied') notify(t('draftOccupied'))
  }

  if (report === undefined) return <section className={css.report}>
    {resource.status === 'loading' ? <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
      : <div className={css.notice} role="alert">{t('unavailable')}<Button onClick={refresh}>{t('retryRead')}</Button></div>}
  </section>

  const active = report.state === 'running' || report.state === 'awaiting-user'
  const finished = report.products.filter(product => product.state === 'completed').length
  const navigation = `${navigationRevision ?? 'none'}:${selectedProductId ?? ''}:${selectedFindingId ?? ''}`
  const filter = filterChoice?.navigation === navigation ? filterChoice.value : 'all'
  const legacy = isLegacyReport(report.rulesVersion)
  const products = sortProducts(report.products).map(product => productView(product, report.state, legacy))
  const visible = products.filter(product => matchesFilter(product, filter))
  const requestedProduct = productChoice?.navigation === navigation ? productChoice.id : selectedProductId
  const selected = visible.find(view => view.product.id === requestedProduct) ?? visible[0]
  // A finding named by the card holds until the operator picks another product or finding here.
  const chosenFindingId = findingChoice?.navigation === navigation && findingChoice.productId === selected?.product.id ? findingChoice.id
    : selected !== undefined && selected.product.id === selectedProductId ? selectedFindingId : undefined
  const selectedFinding = selected?.findings.find(finding => finding.id === chosenFindingId)
    ?? (selected === undefined ? undefined : defaultFinding(selected))
  const chooseProduct = (view: ProductView): void => {
    setProductChoice({ navigation, id: view.product.id })
    setFindingChoice(null)
  }
  const chooseFinding = (finding: ComplianceFinding): void => {
    if (selected !== undefined) setFindingChoice({ navigation, productId: selected.product.id, id: finding.id })
  }
  const filters = [
    { value: 'all' as const, label: t('filterAll') },
    { value: 'fix' as const, label: t('filterFix') },
    { value: 'confirm' as const, label: t('filterConfirm') },
    { value: 'unchecked' as const, label: t('filterUnchecked') },
  ]

  return <Thumbs.Provider value={{ useResource, sessionId, reportId }}><section className={css.report} aria-busy={pending}>
    <header className={css.reportHeader}>
      <div><h2>{t('reportTitle')}</h2>
        <p className={css.hint}>{report.state === 'running' ? t('progress', { done: finished, total: report.products.length }) : t('batchCount', { count: report.products.length })}</p></div>
      <div className={css.actions}>
        {(report.state === 'interrupted' || report.state === 'cancelled') && <Button size="sm" disabled={pending} onClick={() => { resume() }}>{t('resume')}</Button>}
        {report.state === 'running' && <Button size="sm" disabled={pending} onClick={() => { void run(async () => { await api.cancel(sessionId, { reportId }) }) }}>{t('stop')}</Button>}
        {!active && <Button size="sm" disabled={pending} onClick={() => { void run(async () => {
          const file = await api.exportReport(sessionId, { reportId })
          downloadBytes(file.data, file.name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        }) }}>{t('export')}</Button>}
      </div>
    </header>
    {resource.status === 'failed' && <div role="alert" className={css.notice}>{t('failed')}
      <Button size="sm" onClick={refresh}>{t('retryRead')}</Button></div>}
    <div className={css.reportToolbar}>
      <SegmentedControl id="product-compliance-status" label={t('productStatus')} value={filter} options={filters}
        onChange={(value) => { setFilterChoice({ navigation, value }) }} className={css.statusFilter} />
    </div>
    <div className={css.workbench}>
      {filters.map(item => <section key={item.value} id={`product-compliance-status-${item.value}-panel`} role="tabpanel"
        aria-labelledby={`product-compliance-status-${item.value}`} hidden={filter !== item.value} className={css.queuePanel}>
        {filter === item.value && <><header className={css.paneHeader}><h3>{t('productQueue')}</h3><span>{t('queueCount', { visible: visible.length, total: products.length })}</span></header>
          <MenuSurface compact className={css.productQueue} role="listbox" aria-label={t('productQueue')}>
            {visible.map((view, index) => <ProductOption key={view.product.id} view={view}
              selected={view.product.id === selected?.product.id} onSelect={() => { chooseProduct(view) }}
              onKeyDown={(event) => { walkListbox(event, index, visible.length, (next) => {
                const target = visible[next]
                if (target !== undefined) chooseProduct(target)
              }) }} t={t} />)}
            {visible.length === 0 && <p className={css.empty}>{t('noFilteredProducts')}</p>}
          </MenuSurface></>}
      </section>)}
      <ProductChecklist view={selected} selectedFinding={selectedFinding} pending={pending}
        onResume={() => { if (selected !== undefined) resume(selected.product.id) }}
        onLogin={() => { setLoginOpen(true) }}
        onSelectFinding={chooseFinding} onPreview={setPreview}
        onChooseMaster={() => { if (selected !== undefined) setMasterProduct(selected.product.id) }}
        onAsk={() => { if (selected !== undefined) ask(selected.product) }} t={t} />
    </div>
    {notice !== null && <Toast key={notice.seq} text={notice.text} onDone={() => { setNotice(null) }} />}
    {preview !== null && <EvidenceImage sessionId={sessionId} reportId={reportId} assetId={preview} useResource={useResource}
      onClose={() => { setPreview(null) }} t={t} />}
    {masterProduct !== null && <MasterPicker key={masterProduct} sessionId={sessionId} reportId={reportId}
      productId={masterProduct} api={api} t={t} onClose={() => { setMasterProduct(null) }}
      onSaved={() => { setMasterProduct(null); refresh() }} />}
    {loginOpen && <BrowserLogin sessionId={sessionId} api={api} t={t} onDone={(account) => {
      setLoginOpen(false)
      if (account?.state === 'logged-in') resume()
    }} />}
  </section></Thumbs.Provider>
}

/** Project one product into the queue and the fixed inspection sheet. */
function productView(product: ComplianceProduct, state: ComplianceReport['state'], legacy: boolean): ProductView {
  const rows = checklist(product, legacy)
  const findings = product.findings.filter(finding => isCurrentFinding(finding) && finding.status !== 'unchecked' && !isRecordPlaceholder(finding))
  const fixes = findings.filter(finding => finding.status === 'issue')
  const confirmations = findings.filter(finding => finding.status !== 'issue')
  return {
    product, rows, fixes, confirmations, findings: [...fixes, ...confirmations],
    unchecked: legacy || hasUncheckedMaterial(product), legacy,
    paused: (state === 'interrupted' || state === 'cancelled') && (product.state === 'running' || product.state === 'queued') ? state : undefined,
  }
}

/** Product filters intentionally overlap so mixed-risk products stay discoverable. */
function matchesFilter(view: ProductView, filter: ProductFilter): boolean {
  if (filter === 'fix') return view.fixes.length > 0
  if (filter === 'confirm') return view.confirmations.length > 0
  if (filter === 'unchecked') return view.unchecked
  return true
}

/** Prefer an actionable image, while retaining finding order inside each judgment. */
function defaultFinding(view: ProductView): ComplianceFinding | undefined {
  const hasImage = (finding: ComplianceFinding): boolean => view.product.assets.some(asset => asset.id === finding.evidence.assetId && asset.kind === 'image')
  return view.fixes.find(hasImage) ?? view.fixes[0] ?? view.confirmations.find(hasImage) ?? view.confirmations[0]
}

/** Walk a vertical listbox without moving focus away from the selected option. */
function walkListbox(event: KeyboardEvent<HTMLButtonElement>, index: number, length: number, select: (index: number) => void): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || length === 0) return
  event.preventDefault()
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? length - 1
    : (index + (event.key === 'ArrowDown' ? 1 : -1) + length) % length
  event.currentTarget.closest('[role="listbox"]')?.querySelectorAll<HTMLButtonElement>('[role="option"]').item(next).focus()
  select(next)
}

/** One compact queue option with its first collected image and verdict. */
function ProductOption({ view, selected, onSelect, onKeyDown, t }: Copy & {
  readonly view: ProductView
  readonly selected: boolean
  readonly onSelect: () => void
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
}) {
  const image = view.product.assets.find(asset => asset.kind === 'image')
  return <button type="button" role="option" aria-selected={selected} tabIndex={selected ? 0 : -1}
    className={css.productOption} onClick={onSelect} onKeyDown={onKeyDown}>
    <span className={css.queueThumb}>
      {image === undefined ? <span className={css.thumbEmpty} /> : <EvidenceThumbImage asset={image} />}
    </span>
    <span className={css.productOptionCopy}><span className={css.productName}>{view.product.name}</span>
      <Verdict product={view.product} paused={view.paused} fixes={view.fixes.length}
        confirm={view.confirmations.length} unchecked={view.unchecked} t={t} /></span>
  </button>
}

/** The selected product, evidence image, and grouped findings. */
function ProductChecklist({ view, selectedFinding, pending, onResume, onLogin, onSelectFinding,
  onPreview, onChooseMaster, onAsk, t }: Copy & {
    readonly view: ProductView | undefined
    readonly selectedFinding: ComplianceFinding | undefined
    readonly pending: boolean
    readonly onResume: () => void
    readonly onLogin: () => void
    readonly onSelectFinding: (finding: ComplianceFinding) => void
    readonly onPreview: Preview
    readonly onChooseMaster: () => void
    readonly onAsk: () => void
  }) {
  if (view === undefined) return <section className={css.productPanel} aria-label={t('selectedProduct')}>
    <div className={css.productIntro}><p className={css.empty}>{t('noFilteredProducts')}</p></div>
    <EvidenceInspector view={view} finding={selectedFinding} onPreview={onPreview} t={t} />
  </section>
  const { product, rows, fixes, confirmations } = view
  const skipped = skippedBrandImages(product, t)
  const source = productUrl(product.sourceUrl)
  const records = rows.filter(row => row.status === 'record')
  const ok = rows.filter(row => row.status === 'ok' || row.status === 'partial')
  const images = imageRecognition(product)
  const imageRetry = product.state === 'completed' && product.retryable === true && images.missing.length > 0
  const inapplicable = rows.filter(row => row.status === 'not-applicable')
  const unchecked = rows.filter(row => row.status === 'unchecked' || row.findings.some(finding => finding.status === 'unchecked'))
  const incomplete = view.unchecked
  const missingNotes = coverageNotes(product, t)
  const emptyMessageKey = product.state !== 'completed' ? 'pendingResults' : !incomplete ? 'noFindings'
    : ok.length > 0 ? 'partialNoFindings' : 'incompleteChecksHint'
  const selectedAsset = product.assets.find(asset => asset.id === selectedFinding?.evidence.assetId && asset.kind === 'image')
  const position = selectedFinding === undefined ? undefined
    : assetPosition(product, selectedFinding.evidence.assetId, t) ?? selectedFinding.evidence.location
  return <section className={css.productPanel} aria-label={t('selectedProduct')}>
    <div className={css.productIntro}>
      <header className={css.productHeader}>
        <div><h3>{product.name}</h3>{source !== undefined && <a href={source} target="_blank" rel="noreferrer">{t('source')}</a>}</div>
        <Verdict product={product} paused={view.paused} fixes={fixes.length} confirm={confirmations.length}
          unchecked={view.unchecked} t={t} />
      </header>
      {product.state === 'failed' && <div className={css.failure} role="alert">
        <p><strong>{t('failedTitle')}</strong>{product.error ?? t('cardFailedUnknown')}</p>
        {product.retryable === true && <Button size="sm" variant="primary" disabled={pending} onClick={onResume}>{t('retryProduct')}</Button>}
      </div>}
      {product.state === 'awaiting-user' && <div className={css.failure} role="alert">
        <p><strong>{t('loginNeededTitle')}</strong>{t('loginNeeded')}</p>
        <Button size="sm" variant="primary" disabled={pending} onClick={onLogin}>{t('accountLogin')}</Button>
      </div>}
      {view.paused !== undefined && <div className={css.productActions}><span>{t(`state.${view.paused}`)}</span>
        {product.retryable === true && <Button size="sm" disabled={pending} onClick={onResume}>{t('retryProduct')}</Button>}</div>}
      {view.paused === undefined && (product.state === 'queued' || product.state === 'running') && <p className={css.hint} role="status">{t(product.state === 'running' ? 'productRunning' : 'productQueued')}</p>}
      {view.legacy && <p className={css.coverageWarning}>{t('legacyReport')}</p>}
      {images.total > 0 && <p className={css.hint} role="status">{t(product.state === 'completed' && images.missing.length > 0 ? 'imageProgressPartial' : 'imageProgress',
        { done: images.done, total: images.total, count: images.missing.length })}</p>}
      {incomplete && images.missing.length === 0 && <p className={css.coverageWarning}>{t(product.state === 'completed' ? 'inspectedIncompleteCoverage' : 'incompleteCoverage')}</p>}
      {product.state === 'completed' && images.missing.length > 0 && <div className={css.uncheckedNotes}>
        <strong>{t('remainingImages')}</strong><ul>{images.missing.map(asset => <li key={asset.id}>
          <Button className={css.imagePath} size="sm" onClick={() => { onPreview(asset.id) }}>{asset.relativePath}</Button></li>)}</ul>
        {imageRetry && <Button size="sm" disabled={pending} onClick={onResume}>{t('retryImages')}</Button>}
      </div>}
      {(product.state === 'completed' || product.state === 'failed') && incomplete && <div className={css.uncheckedNotes}>
        <strong>{t('uncheckedTitle')}</strong><ul>{missingNotes.map(note => <li key={note}>{note}</li>)}</ul></div>}
      {product.state === 'completed' && product.retryable === true && !imageRetry && unchecked.length === 0
      && <div className={css.productActions}><Button size="sm" disabled={pending} onClick={onResume}>{t('retryProduct')}</Button></div>}
      {selectedAsset !== undefined && selectedFinding !== undefined && <div className={css.heroEvidence}>
        <EvidencePreview asset={selectedAsset} finding={selectedFinding} position={position} onPreview={onPreview} t={t} />
      </div>}
    </div>
    <EvidenceInspector view={view} finding={selectedFinding} onPreview={onPreview} t={t} />
    <div className={css.productMain}>
      <MenuSurface compact className={css.problemList} role="listbox" aria-label={t('problemList')}>
        <FindingGroup label={t('mustFix')} findings={fixes} view={view} selected={selectedFinding}
          onSelect={onSelectFinding} start={0} total={view.findings.length} t={t} />
        <FindingGroup label={t('mustConfirm')} findings={confirmations} view={view} selected={selectedFinding}
          onSelect={onSelectFinding} start={fixes.length} total={view.findings.length} t={t} />
        {view.findings.length === 0 && <p className={css.empty}>{t(emptyMessageKey)}</p>}
      </MenuSurface>
      {product.state === 'completed' && ok.length > 0 && <details className={css.quietRows}><summary>{t('otherRowsOk', { count: ok.length })}</summary>
        <ul className={css.sheet}>{ok.map(result => <NeutralRow key={result.row.key} result={result} t={t} />)}</ul></details>}
      {!view.legacy && product.masterRecord !== undefined && <MasterEvidence record={product.masterRecord} t={t} />}
      {product.state === 'completed' && skipped.length > 0 && <p className={css.hint}>{t('skippedBrandLine', { images: skipped.join(t('listSeparator')) })}</p>}
      {product.state === 'completed' && records.length > 0 && <section className={css.sheetGroup}><h4>{t('recordChecks')}</h4>
        <ul className={css.sheet} aria-label={t('sheetTitle')}>{records.map(result => <NeutralRow key={result.row.key} result={result} t={t} />)}</ul></section>}
      {inapplicable.length > 0 && <ul className={css.sheet}>
        {inapplicable.map(result => <NeutralRow key={result.row.key} result={result} t={t} />)}</ul>}
      {unchecked.length > 0 && <div className={css.uncheckedChecks}>
        <details className={css.quietRows}><summary>{t('uncheckedRows', { count: unchecked.length })}</summary>
          <ul className={css.sheet}>{unchecked.map(result => <NeutralRow key={result.row.key} result={{ ...result, status: 'unchecked' }} t={t} />)}</ul></details>
        {product.state === 'completed' && product.retryable === true && !imageRetry
          && <Button size="sm" disabled={pending} onClick={onResume}>{t('retryProduct')}</Button>}
      </div>}
      <div className={css.productActions}>{product.state === 'completed' && <>
        {!view.legacy && <Button size="sm" disabled={pending} onClick={onChooseMaster}>{t('masterChoose')}</Button>}
        <Button size="sm" onClick={onAsk}>{t('askProduct')}</Button></>}</div>
    </div>
  </section>
}

/** Display the exact workbook row retained with this product. */
function MasterEvidence({ record, t }: Copy & { readonly record: NonNullable<ComplianceProduct['masterRecord']> }) {
  const entries = [
    { label: t('masterLocation'), value: t('masterLocationValue', { sheet: record.sheet, row: record.row }) },
    { label: t('masterCode'), value: record.code },
    { label: t('masterName'), value: record.name },
    { label: t('masterComposition'), value: record.composition },
    { label: t('masterSize'), value: record.size },
    ...(record.sizeDefaultUnit === undefined ? [] : [{ label: t('masterSizeDefaultUnit'), value: record.sizeDefaultUnit }]),
    { label: t('masterApprovalLabel'), value: t(`masterApproval.${record.approval}`) },
  ]
  return <details className={css.quietRows}><summary>{t('masterEvidence')}</summary>
    <ul className={css.sheet}>{entries.map(entry => <li key={entry.label}>
      <span className={css.rowMark} aria-hidden="true" /><span className={css.rowName}>{entry.label}</span>
      <span className={css.rowResult}>{entry.value.trim() === '' ? t('masterEmpty') : entry.value}</span>
    </li>)}</ul></details>
}

/** One judgment group in the selectable problem list. */
function FindingGroup({ label, findings, view, selected, onSelect, start, total, t }: Copy & {
  readonly label: string
  readonly findings: readonly ComplianceFinding[]
  readonly view: ProductView
  readonly selected: ComplianceFinding | undefined
  readonly onSelect: (finding: ComplianceFinding) => void
  readonly start: number
  readonly total: number
}) {
  if (findings.length === 0) return null
  return <section role="group" aria-label={label} className={css.findingGroup}><h4>{label}<span>{findings.length}</span></h4><ul>
    {findings.map((finding, offset) => <li key={finding.id}><button type="button" role="option"
      aria-selected={finding.id === selected?.id} tabIndex={finding.id === selected?.id ? 0 : -1}
      className={css.findingOption} data-status={finding.status === 'issue' ? 'issue' : 'confirm'} onClick={() => { onSelect(finding) }}
      onKeyDown={(event) => { walkListbox(event, start + offset, total, (next) => {
        const target = view.findings[next]
        if (target !== undefined) onSelect(target)
      }) }}>
      <span className={css.findingSummary}>{findingCopy(finding, t).summary}</span>
      <span className={css.findingPosition}>{assetPosition(view.product, finding.evidence.assetId, t) ?? finding.evidence.location}</span>
    </button></li>)}
  </ul></section>
}

/** The fixed row label owning a finding, or the catch-all row. */
function findingRowName(rows: readonly ChecklistResult[], finding: ComplianceFinding, t: PanelProps['t']): string {
  return t(rows.find(row => row.row.rules.includes(finding.ruleId))?.row.key ?? 'rowOther')
}

/** A non-observation row remains readable but does not select evidence. */
function NeutralRow({ result, t }: Copy & { readonly result: ChecklistResult }) {
  return <li data-row={result.status}><span className={css.rowMark} aria-hidden="true" /><span className={css.rowName}>{t(result.row.key)}</span>
    <span className={css.rowResult}>{result.status === 'ok' ? t('rowOk')
      : result.status === 'partial' ? t('rowPartial') : result.status === 'not-applicable' ? t('rowNoMain') : t('rowIncomplete')}</span></li>
}

/** The one-line conclusion beside a product name. */
function Verdict({ product, paused, fixes, confirm, unchecked, t }: Copy & {
  readonly product: ComplianceProduct
  readonly paused?: 'interrupted' | 'cancelled' | undefined
  readonly fixes: number
  readonly confirm: number
  readonly unchecked: boolean
}) {
  if (paused !== undefined) return <span className={css.verdict} data-verdict="pending">{t(`state.${paused}`)}</span>
  if (product.state === 'failed') return <span className={css.verdict} data-verdict="failed">{t('verdictFailed')}</span>
  if (product.state === 'awaiting-user') return <span className={css.verdict} data-verdict="confirm">{t('verdictLogin')}</span>
  if (product.state === 'cancelled') return <span className={css.verdict} data-verdict="pending">{t('state.cancelled')}</span>
  if (product.state !== 'completed') return <span className={css.verdict} data-verdict="pending">{t(product.state === 'running' ? 'productRunning' : 'productQueued')}</span>
  const images = imageRecognition(product)
  if (fixes === 0 && confirm === 0 && images.done > 0 && images.missing.length > 0) {
    return <span className={css.verdict} data-verdict="pending">{t('verdictPartialImages',
      { done: images.done, total: images.total, count: images.missing.length })}</span>
  }
  if (fixes === 0 && confirm === 0) return <span className={css.verdict} data-verdict={unchecked ? 'pending' : 'ok'}>{t(unchecked ? 'verdictUnchecked' : 'verdictClean')}</span>
  return <span className={css.verdict} data-verdict={fixes > 0 ? 'fix' : 'confirm'}>
    {[fixes > 0 ? t('verdictFix', { count: fixes }) : '', confirm > 0 ? t('verdictConfirm', { count: confirm }) : ''].filter(Boolean).join(t('listSeparator'))}
  </span>
}

/** Persistent evidence for the selected finding; the pane itself never remounts. */
function EvidenceInspector({ view, finding, onPreview, t }: Copy & {
  readonly view: ProductView | undefined
  readonly finding: ComplianceFinding | undefined
  readonly onPreview: Preview
}) {
  const product = view?.product
  const asset = product?.assets.find(item => item.id === finding?.evidence.assetId)
  const position = product !== undefined && finding !== undefined
    ? assetPosition(product, finding.evidence.assetId, t) ?? finding.evidence.location : undefined
  const redundantWatermarkObservation = finding?.ruleId === 'person-ai-watermark' && (
    finding.evidence.quote === '人物照片右下角清晰可见，未标注“AI生成”水印'
    || finding.evidence.quote === '人物照片右下角“AI生成”水印无法确认'
  )
  return <aside className={css.evidencePanel} aria-label={t('problemDetails')}>
    <header className={css.paneHeader}><h3>{t('problemDetails')}</h3></header>
    {view === undefined ? <p className={css.empty}>{t('noFilteredProducts')}</p>
      : finding === undefined ? <p className={css.empty}>{view.product.state === 'completed' ? t(view.unchecked ? 'incompleteChecksHint' : 'noFindings') : t('pendingResults')}</p> : <>
        <div className={css.evidenceHeading}><p>{t('detailRule', { rule: findingRowName(view.rows, finding, t) })}</p>
          <span className={css.badge} data-status={finding.status === 'issue' ? 'issue' : 'confirm'}>{t(finding.status === 'issue' ? 'statusFix' : 'statusConfirm')}</span></div>
        <p className={css.evidenceSummary}>{t('findingSummary', { text: findingCopy(finding, t).summary })}</p>
        {position !== undefined && <p className={css.hint}>{t('evidencePosition', { position })}</p>}
        {asset?.kind !== 'image' && <div className={css.noImage}>{t('noImageEvidence')}</div>}
        {finding.evidence.quote !== '' && !redundantWatermarkObservation && <section className={css.evidenceText}><h4>{t('evidenceText')}</h4><blockquote>{finding.evidence.quote}</blockquote></section>}
        {(finding.evidence.related ?? []).map((related, index) => <section key={`${related.assetId}:${index}`} className={css.evidenceText}>
          <h4>{t('relatedEvidence')}</h4>
          {product?.assets.some(item => item.id === related.assetId && item.kind === 'image')
            ? <Button size="sm" onClick={() => { onPreview(related.assetId) }}>{assetPosition(product, related.assetId, t) ?? related.location}</Button>
            : <p>{related.location}</p>}
          {related.quote !== '' && <blockquote>{related.quote}</blockquote>}
        </section>)}
        {findingCopy(finding, t).suggestion !== '' && <section className={css.evidenceText}><h4>{t('suggestion')}</h4><p>{findingCopy(finding, t).suggestion}</p></section>}
      </>}
  </aside>
}

/** A marked evidence image that opens the original. */
function EvidencePreview({ asset, finding, position, onPreview, t }: Copy & {
  readonly asset: ComplianceAsset
  readonly finding: ComplianceFinding
  readonly position: string | undefined
  readonly onPreview: Preview
}) {
  const box = finding.evidence.box
  const width = asset.width ?? 0
  const height = asset.height ?? 0
  return <button type="button" className={css.evidencePreview} aria-label={t('original')} onClick={() => { onPreview(asset.id) }}
    style={width > 0 && height > 0 ? { aspectRatio: `${width}/${height}`, maxWidth: `${width / height * 360}px` } : undefined}>
    <EvidenceThumbImage asset={asset} />
    {position !== undefined && <span className={css.heroPosition}>{position}</span>}
    {box !== undefined && width > 0 && height > 0 && <span className={css.thumbBox} style={{
      left: `${box.x / width * 100}%`, top: `${box.y / height * 100}%`,
      width: `${box.width / width * 100}%`, height: `${box.height / height * 100}%`,
    }} />}
  </button>
}

/** Evidence images load through the shared resource provider. */
function EvidenceThumbImage({ asset }: { readonly asset: ComplianceAsset }) {
  const source = useContext(Thumbs)
  /* v8 ignore next -- ReportPanel provides Thumbs around every queue and evidence pane. */
  if (source === null) throw new Error('compliance: evidence renders inside a report')
  const resource = source.useResource<'product-compliance-asset'>(imageAddress([source.sessionId, source.reportId], asset.id))
  return resource.value === undefined ? <span className={css.thumbEmpty} /> : <img src={resource.value.src} alt="" />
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
