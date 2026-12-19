/** Saved inspection results with inline evidence and targeted recovery. */
import { createContext, useCallback, useContext, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button, IconChevronDownOutlineRegular, IconLoadingOutlineRegular, ImageLightbox, Menu, MenuSurface, Modal, SegmentedControl, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ResourceStatus } from '@deepseek-ai/dsh-client-resources/client'
import type { SidebarRightResourceParamsMap } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceAccount, ComplianceAsset, ComplianceAssetId, ComplianceFinding, ComplianceProduct, ComplianceProductId, ComplianceReport, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import type { ComplianceOverviewAction } from '@deepseek-ai/dsh-product-compliance/overview'
import { ComplianceActionError, downloadBytes, parseReportAddress, reportAddress, shareAddress, type ComplianceApi, type ReportCoordinates } from './api.ts'
import { ForwardDialog } from './ForwardDialog.tsx'
import { OverviewView } from './OverviewView.tsx'
import { imageAddress } from './report-resource.ts'
import { assetPosition, coverageEntries, failureCopy, findingCopy, imageRecognition, inspectionSummary, isLegacyReport, productUrl, skippedBrandImages, sortProducts, type ChecklistResult, type CoverageEntry } from './report-view.ts'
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
  readonly navigationRevision?: number | undefined
}
type Copy = Pick<PanelProps, 't'>
type Preview = (assetId: ComplianceAssetId) => void
interface ThumbSource { readonly useResource: PanelProps['useResource']; readonly sessionId: SessionId; readonly reportId: ComplianceReportId }
const Thumbs = createContext<ThumbSource | null>(null)

type ProductFilter = 'all' | 'fix' | 'confirm' | 'unchecked'

interface ProductView extends ReturnType<typeof inspectionSummary> {
  readonly product: ComplianceProduct
  readonly legacy: boolean
  readonly paused: 'interrupted' | 'cancelled' | 'failed' | undefined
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
  const resource = useResource<'product-compliance'>(coordinates.shared === true ? shareAddress(sessionId, reportId) : reportAddress(sessionId, reportId))
  const report = resource.value
  const refresh = useCallback((): void => { api.refreshReport(sessionId, reportId) }, [api, reportId, sessionId])

  if (report === undefined) return <section className={css.report}>
    {resource.status === 'loading' ? <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
      : <div className={css.notice} role="alert">{t('unavailable')}<Button onClick={refresh}>{t('retryRead')}</Button></div>}
  </section>

  return <ReportLoaded report={report} resourceStatus={resource.status} coordinates={coordinates}
    selectedProductId={selectedProductId} selectedFindingId={selectedFindingId}
    navigationRevision={navigationRevision} api={api} prefill={prefill} useResource={useResource}
    refresh={refresh} t={t} />
}

function ReportLoaded({ report, resourceStatus, coordinates, selectedProductId, selectedFindingId,
  navigationRevision, api, prefill, useResource, refresh, t }: Pick<ReportBodyProps,
  'coordinates' | 'selectedProductId' | 'selectedFindingId' | 'navigationRevision' | 'api' | 'prefill' | 'useResource' | 't'> & {
    readonly report: ComplianceReport
    readonly resourceStatus: ResourceStatus
    readonly refresh: () => void
  }) {
  const { sessionId, reportId } = coordinates
  const [pending, setPending] = useState(false)
  const mutation = useRef(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [forwardOpen, setForwardOpen] = useState(false)
  const [preview, setPreview] = useState<ComplianceAssetId | null>(null)
  const [masterProduct, setMasterProduct] = useState<ComplianceProductId | null>(null)
  const [retryFailure, setRetryFailure] = useState<{ productId: ComplianceProductId | undefined; text: string } | null>(null)
  const [notice, setNotice] = useState<{ seq: number; text: string } | null>(null)
  const [filterChoice, setFilterChoice] = useState<{ navigation: string; value: ProductFilter } | null>(null)
  const [productChoice, setProductChoice] = useState<{ navigation: string; id: ComplianceProductId } | null>(null)
  const [findingChoice, setFindingChoice] = useState<{ navigation: string; productId: ComplianceProductId; id: string | null } | null>(null)
  const notify = useCallback((text: string): void => { setNotice(current => ({ seq: (current?.seq ?? 0) + 1, text })) }, [])
  const run = useCallback(async (operation: () => Promise<void>, onFailure: (text: string) => void = notify): Promise<void> => {
    if (mutation.current) return
    mutation.current = true
    setPending(true)
    try {
      await operation()
      refresh()
    } catch (error) {
      // Failed controls retain the complete saved report on screen.
      onFailure(error instanceof ComplianceActionError ? error.message : t('operationFailed'))
    } finally { mutation.current = false; setPending(false) }
  }, [notify, refresh, t])
  const resume = useCallback((productId?: ComplianceProductId): void => {
    if (mutation.current) return
    setRetryFailure(null)
    void run(async () => {
      await api.resume(sessionId, { reportId, ...(productId === undefined ? {} : { productId }) })
    }, (text) => { setRetryFailure({ productId, text }) })
  }, [api, reportId, run, sessionId])
  const ask = useCallback((product: ComplianceProduct): void => {
    const text = t('promptProduct', { reportId, productId: product.id, name: product.name })
    if (prefill(sessionId, text) === 'occupied') notify(t('draftOccupied'))
  }, [notify, prefill, reportId, sessionId, t])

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
  let chosenFindingId: string | undefined
  if (findingChoice?.navigation === navigation && findingChoice.productId === selected?.product.id) {
    chosenFindingId = findingChoice.id ?? undefined
  }
  else if (selected !== undefined && selected.product.id === selectedProductId) chosenFindingId = selectedFindingId
  else chosenFindingId = undefined
  const selectedFinding = selected === undefined ? undefined
    : [...selected.fixes, ...selected.confirmations].find(finding => finding.id === chosenFindingId)
  const chooseProduct = useCallback((view: ProductView): void => {
    setProductChoice({ navigation, id: view.product.id })
    setFindingChoice(null)
  }, [navigation])
  const chooseFinding = useCallback((finding: ComplianceFinding): void => {
    if (selected !== undefined) setFindingChoice({ navigation, productId: selected.product.id,
      id: selectedFinding?.id === finding.id ? null : finding.id })
  }, [navigation, selected, selectedFinding])
  const filters = [
    { value: 'all' as const, label: t('filterAll') },
    { value: 'fix' as const, label: t('filterFix') },
    { value: 'confirm' as const, label: t('filterConfirm') },
    { value: 'unchecked' as const, label: t('filterUnchecked') },
  ]
  const resumeReport = useCallback((): void => { resume() }, [resume])
  const stopReport = useCallback((): void => {
    void run(async () => { await api.cancel(sessionId, { reportId }) })
  }, [api, reportId, run, sessionId])
  const exportReportFile = useCallback((): void => {
    void run(async () => {
      const file = await api.exportReport(sessionId, { reportId })
      downloadBytes(file.data, file.name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    })
  }, [api, reportId, run, sessionId])
  const openForward = useCallback((): void => { setForwardOpen(true) }, [])
  const openOverview = useCallback((action: ComplianceOverviewAction): void => {
    setFilterChoice({ navigation, value: 'all' })
    setProductChoice({ navigation, id: action.productId })
    setFindingChoice({ navigation, productId: action.productId, id: action.findingId })
  }, [navigation])
  const changeFilter = useCallback((value: ProductFilter): void => {
    setFilterChoice({ navigation, value })
  }, [navigation])
  const resumeSelected = useCallback((): void => {
    if (selected !== undefined) resume(selected.product.id)
  }, [resume, selected])
  const openLogin = useCallback((): void => { setLoginOpen(true) }, [])
  const chooseMaster = useCallback((): void => {
    if (selected !== undefined) setMasterProduct(selected.product.id)
  }, [selected])
  const askSelected = useCallback((): void => {
    if (selected !== undefined) ask(selected.product)
  }, [ask, selected])
  const dismissNotice = useCallback((): void => { setNotice(null) }, [])
  const closePreview = useCallback((): void => { setPreview(null) }, [])
  const closeMaster = useCallback((): void => { setMasterProduct(null) }, [])
  const savedMaster = useCallback((): void => { setMasterProduct(null); refresh() }, [refresh])
  const closeForward = useCallback((): void => { setForwardOpen(false) }, [])
  const loginDone = useCallback((account: ComplianceAccount | undefined): void => {
    setLoginOpen(false)
    if (account?.state === 'logged-in') resume()
  }, [resume])

  return <Thumbs.Provider value={{ useResource, sessionId, reportId }}><section className={css.report} aria-busy={pending}>
    <header className={css.reportHeader}>
      <div><h2>{t('reportTitle')}</h2>
        <p className={css.hint}>{report.state === 'running' ? t('progress', { done: finished, total: report.products.length }) : t('batchCount', { count: report.products.length })}</p></div>
      <div className={css.actions}>
        {(report.state === 'interrupted' || report.state === 'cancelled') && <Button size="sm" disabled={pending} onClick={resumeReport}>{t('resume')}</Button>}
        {report.state === 'running' && <Button size="sm" disabled={pending} onClick={stopReport}>{t('stop')}</Button>}
        {!active && <Button size="sm" disabled={pending} onClick={exportReportFile}>{t('export')}</Button>}
        {!active && <Button size="sm" disabled={pending} onClick={openForward}>{t('forward')}</Button>}
      </div>
    </header>
    {!active && coordinates.shared === true && <OverviewView report={report} onOpen={openOverview} t={t} />}
    {retryFailure !== null && retryFailure.productId === undefined && <p role="alert" className={css.notice}>{retryFailure.text}</p>}
    {resourceStatus === 'failed' && <div role="alert" className={css.notice}>{t('failed')}
      <Button size="sm" onClick={refresh}>{t('retryRead')}</Button></div>}
    {report.state === 'failed' && <div role="alert" className={css.notice}>
      {t('cardUnfinished')}{report.error === undefined ? '' : `${t('listSeparator')}${failureCopy(report.error, t)}`}
    </div>}
    {products.length > 1 && <div className={css.reportToolbar}>
      <SegmentedControl id="product-compliance-status" label={t('productStatus')} value={filter} options={filters}
        onChange={changeFilter} className={css.statusFilter} />
    </div>}
    {products.length > 1 && <ProductSelector products={visible} selected={selected} onSelect={chooseProduct} t={t} />}
    <div className={css.workbench} data-single={products.length === 1}>
      {products.length > 1 && filters.map(item => <section key={item.value} id={`product-compliance-status-${item.value}-panel`} role="tabpanel"
        aria-labelledby={`product-compliance-status-${item.value}`} hidden={filter !== item.value} className={css.queuePanel}>
        {filter === item.value && <><header className={css.paneHeader}><h3>{t('productQueue')}</h3><span>{t('queueCount', { visible: visible.length, total: products.length })}</span></header>
          <MenuSurface compact className={css.productQueue} role="listbox" aria-label={t('productQueue')}>
            {visible.map((view, index) => <ProductOption key={view.product.id} view={view} index={index}
              visible={visible} selected={view.product.id === selected?.product.id} onChoose={chooseProduct} t={t} />)}
            {visible.length === 0 && <p className={css.empty}>{t('noFilteredProducts')}</p>}
          </MenuSurface></>}
      </section>)}
      <ProductChecklist view={selected} selectedFinding={selectedFinding} navigation={navigation} pending={pending}
        retryError={retryFailure !== null && retryFailure.productId === selected?.product.id ? retryFailure.text : undefined}
        onResume={resumeSelected} onLogin={openLogin}
        onSelectFinding={chooseFinding} onPreview={setPreview}
        onChooseMaster={chooseMaster} onAsk={askSelected} t={t} />
    </div>
    {notice !== null && <Toast key={notice.seq} text={notice.text} onDone={dismissNotice} />}
    {preview !== null && <EvidenceImage sessionId={sessionId} reportId={reportId} assetId={preview} useResource={useResource}
      onClose={closePreview} t={t} />}
    {masterProduct !== null && <MasterPicker key={masterProduct} sessionId={sessionId} reportId={reportId}
      productId={masterProduct} api={api} t={t} onClose={closeMaster}
      onSaved={savedMaster} />}
    {forwardOpen && <ForwardDialog sessionId={sessionId} reportId={reportId} api={api} t={t}
      reportName={forwardReportName(report, t('reportTitle'))} onClose={closeForward} />}
    {loginOpen && <BrowserLogin sessionId={sessionId} api={api} t={t} onDone={loginDone} />}
  </section></Thumbs.Provider>
}

/** Name the report from its saved product names so the forward dialog cannot invent one. */
function forwardReportName(report: ComplianceReport, fallback: string): string {
  const names = report.products.map(product => product.name.trim()).filter(name => name !== '')
  return names.length === 0 ? fallback : names.join('、')
}

/** Project one product into the queue and the fixed inspection sheet. */
function productView(product: ComplianceProduct, state: ComplianceReport['state'], legacy: boolean): ProductView {
  return {
    ...inspectionSummary(product, legacy), product, legacy,
    paused: (state === 'interrupted' || state === 'cancelled' || state === 'failed') && (product.state === 'running' || product.state === 'queued') ? state : undefined,
  }
}

/** A compact switcher preserves the selected product when the report narrows. */
function ProductSelector({ products, selected, onSelect, t }: Copy & {
  readonly products: readonly ProductView[]
  readonly selected: ProductView | undefined
  readonly onSelect: (view: ProductView) => void
}) {
  const [open, setOpen] = useState(false)
  const toggle = useCallback((): void => { setOpen(value => !value) }, [])
  const close = useCallback((): void => { setOpen(false) }, [])
  const selectId = useCallback((id: string): void => {
    const view = products.find(item => item.product.id === id)
    if (view !== undefined) onSelect(view)
    setOpen(false)
  }, [onSelect, products])
  return <div className={css.productSelector}><Menu open={open} portal autoFocus minWidthFromAnchor
    anchor={<Button size="sm" aria-label={t('productFilter')} aria-expanded={open} onClick={toggle}>
      {selected?.product.name ?? t('noFilteredProducts')}</Button>}
    items={products.map(view => ({ id: view.product.id, label: view.product.name }))}
    selectedId={selected?.product.id} onClose={close} onSelect={selectId} /></div>
}

/** Product filters intentionally overlap so mixed-risk products stay discoverable. */
function matchesFilter(view: ProductView, filter: ProductFilter): boolean {
  if (filter === 'fix') return view.fixes.length > 0
  if (filter === 'confirm') return view.confirmations.length > 0
  if (filter === 'unchecked') return view.unchecked
  return true
}

/** Walk a vertical listbox without moving focus away from the selected option. */
function walkListbox(event: KeyboardEvent<HTMLButtonElement>, index: number, length: number, select: (index: number) => void): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || length === 0) return
  event.preventDefault()
  let next: number
  if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = length - 1
  else next = (index + (event.key === 'ArrowDown' ? 1 : -1) + length) % length
  event.currentTarget.closest('[role="listbox"]')?.querySelectorAll<HTMLButtonElement>('[role="option"]').item(next).focus()
  select(next)
}

/** One compact queue option with its first collected image and verdict. */
function ProductOption({ view, index, visible, selected, onChoose, t }: Copy & {
  readonly view: ProductView
  readonly index: number
  readonly visible: readonly ProductView[]
  readonly selected: boolean
  readonly onChoose: (view: ProductView) => void
}) {
  const image = view.product.assets.find(asset => asset.kind === 'image')
  const select = useCallback((): void => { onChoose(view) }, [onChoose, view])
  const keyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>): void => {
    walkListbox(event, index, visible.length, (next) => {
      const target = visible[next]
      if (target !== undefined) onChoose(target)
    })
  }, [index, onChoose, visible])
  return <button type="button" role="option" aria-selected={selected} tabIndex={selected ? 0 : -1}
    className={css.productOption} onClick={select} onKeyDown={keyDown}>
    <span className={css.queueThumb}>
      {image === undefined ? <span className={css.thumbEmpty} /> : <EvidenceThumbImage asset={image} />}
    </span>
    <span className={css.productOptionCopy}><span className={css.productName}>{view.product.name}</span>
      <Verdict view={view} t={t} /></span>
  </button>
}

/** The selected product keeps its conclusion separate from incomplete checks. */
function ProductChecklist({ view, selectedFinding, navigation, pending, retryError, onResume, onLogin, onSelectFinding,
  onPreview, onChooseMaster, onAsk, t }: Copy & {
    readonly view: ProductView | undefined
    readonly selectedFinding: ComplianceFinding | undefined
    readonly navigation: string
    readonly pending: boolean
    readonly retryError: string | undefined
    readonly onResume: () => void
    readonly onLogin: () => void
    readonly onSelectFinding: (finding: ComplianceFinding) => void
    readonly onPreview: Preview
    readonly onChooseMaster: () => void
    readonly onAsk: () => void
  }) {
  if (view === undefined) return <section className={css.productPanel} aria-label={t('selectedProduct')}>
    <p className={css.empty}>{t('noFilteredProducts')}</p>
  </section>
  const { product, rows, fixes, confirmations } = view
  const skipped = skippedBrandImages(product, t)
  const source = productUrl(product.sourceUrl)
  const records = rows.filter(row => row.status === 'record')
  const ok = rows.filter(row => row.status === 'ok')
  const partial = rows.filter(row => row.status === 'partial')
  const images = imageRecognition(product)
  const inapplicable = rows.filter(row => row.status === 'not-applicable')
  const unchecked = rows.filter(row => row.status === 'unchecked' || row.findings.some(finding => finding.status === 'unchecked'))
  const settled = product.state === 'completed' || product.state === 'failed'
  const inFlight = view.paused === undefined && (product.state === 'running' || product.state === 'queued')
  const retained = product.findings.length > 0 || images.recorded && images.done > 0
  const showResults = settled || inFlight && retained
  const gaps = coverageEntries(product, t).filter(entry => settled || entry.key !== 'coverage-record')
  const hasGaps = settled ? view.unchecked || gaps.length > 0 : gaps.length > 0
  const canRetry = product.retryable === true && (product.state === 'completed' || inFlight && retained)
  const partiallyRead = images.recorded && images.done > 0 && images.missing.length > 0
  const updatingChecks = rows.filter(row => row.findings.length === 0
    && !(row.row.requiresMaster === true && product.masterRecord === undefined))
  const visibleChecks = inFlight && !partiallyRead ? updatingChecks : ok
  const visiblePartial = inFlight && partiallyRead ? updatingChecks : partial
  let gapTitle: string
  if (settled && view.countsKnown && unchecked.length > 0) gapTitle = t('uncheckedRows', { count: unchecked.length })
  else if (settled && images.recorded && images.missing.length > 0) gapTitle = t('remainingImageCount', { count: images.missing.length })
  else gapTitle = t('incompleteCoverage')
  return <section className={css.productPanel} aria-label={t('selectedProduct')}>
    <header className={css.productHeader}>
      <div><h3>{product.name}</h3>{source !== undefined && <a href={source} target="_blank" rel="noreferrer">{t('source')}</a>}</div>
      <span className={css.executionState} role="status">{t(`state.${view.paused ?? product.state}`)}</span>
    </header>
    {product.state === 'failed' && <div className={css.failure} role="alert">
      <p><strong>{t('failedTitle')}</strong>{failureCopy(product.error, t)}</p>
      {product.retryable === true && <RetryAction primary pending={pending} error={retryError} onResume={onResume} t={t} />}
    </div>}
    {product.state === 'awaiting-user' && <div className={css.failure} role="alert">
      <p><strong>{t('loginNeededTitle')}</strong>{t('loginNeeded')}</p>
      <Button size="sm" variant="primary" disabled={pending} onClick={onLogin}>{t('accountLogin')}</Button>
    </div>}
    {view.paused !== undefined && product.retryable === true && <div className={css.productActions}>
      <RetryAction pending={pending || inFlight} retrying={inFlight} error={retryError} onResume={onResume} t={t} /></div>}
    {(product.state === 'completed' || inFlight && retained) && <div className={css.productConclusion}>
      {inFlight ? <span className={css.hint}>{t('progressHint')}</span> : <Verdict view={view} t={t} />}</div>}
    {(product.state === 'queued' || product.state === 'running') && view.paused === undefined && !view.hasResults && !retained
      && <p className={css.pendingResults}>{t('pendingResults')}</p>}
    <div className={css.productMain}>
      <div className={css.problemList} role="region" aria-label={t('problemList')}>
        <FindingGroup label={t('mustFix')} findings={fixes} view={view} selected={selectedFinding} navigation={navigation}
          onSelect={onSelectFinding} onPreview={onPreview} t={t} />
        <FindingGroup label={t('mustConfirm')} findings={confirmations} view={view} selected={selectedFinding} navigation={navigation}
          onSelect={onSelectFinding} onPreview={onPreview} t={t} />
      </div>
      {showResults && view.countsKnown && visibleChecks.length > 0 && <details className={css.quietRows}>
        <summary>{inFlight ? t('checksUpdating') : t('otherRowsOk', { count: ok.length })}
          <span className={css.summaryAction}>{t('viewChecks')}</span></summary>
        <ul className={css.sheet}>{visibleChecks.map(result =>
          <NeutralRow key={result.row.key} result={result} updating={inFlight} t={t} />)}</ul></details>}
      {showResults && hasGaps && <div className={css.uncheckedChecks}>
        <details className={css.quietRows}><summary>{gapTitle}</summary>
          <ul className={css.gapList}>{gaps.map(gap => <GapItem key={gap.key} gap={gap} product={product}
            onPreview={onPreview} t={t} />)}</ul>
          {!view.legacy && product.masterRecord === undefined && product.state === 'completed'
            && <Button size="sm" disabled={pending} onClick={onChooseMaster}>{t('masterChoose')}</Button>}
          {view.legacy && <p className={css.hint}>{t('legacyReport')}</p>}
          {gaps.length === 0 && !view.legacy && <p className={css.hint}>{t('coverageNoResult')}</p>}
        </details>
        {canRetry && <RetryAction pending={pending || inFlight} retrying={inFlight} error={retryError} onResume={onResume} t={t} />}
      </div>}
      {canRetry && !hasGaps && <div className={css.productActions}>
        <RetryAction pending={pending || inFlight} retrying={inFlight} error={retryError} onResume={onResume} t={t} /></div>}
      {showResults && view.countsKnown && visiblePartial.length > 0 && <details className={css.quietRows}>
        <summary>{inFlight ? t('partialChecksUpdating') : t('partialChecks', { count: partial.length })}</summary>
        <ul className={css.sheet}>{visiblePartial.map(result =>
          <NeutralRow key={result.row.key} result={result} updating={inFlight} t={t} />)}</ul></details>}
      {settled && records.length > 0 && <details className={css.quietRows}><summary>{t('recordChecks')}</summary>
        <ul className={css.sheet}>{records.map(result => <NeutralRow key={result.row.key} result={result} t={t} />)}</ul></details>}
      <details className={css.quietRows}><summary>{t('coverageDetails')}</summary>
        {images.total > 0 && <p className={css.hint}>{t(images.recorded ? 'imageProgress' : 'recognitionUnavailable',
          { done: images.done, total: images.total })}</p>}
        {inapplicable.length > 0 && <ul className={css.sheet}>
          {inapplicable.map(result => <NeutralRow key={result.row.key} result={result} t={t} />)}</ul>}
        {skipped.length > 0 && <p className={css.hint}>{t('skippedBrandLine', { images: skipped.join(t('listSeparator')) })}</p>}
      </details>
      {!view.legacy && product.masterRecord !== undefined && <MasterEvidence record={product.masterRecord} canChoose={product.state === 'completed'}
        pending={pending} onChoose={onChooseMaster} t={t} />}
      {product.state === 'completed' && <div className={css.productActions}><Button size="sm" onClick={onAsk}>{t('askProduct')}</Button></div>}
    </div>
  </section>
}

/** One coverage gap with its original-evidence action bound to the gap asset id. */
function GapItem({ gap, product, onPreview, t }: Copy & {
  readonly gap: CoverageEntry
  readonly product: ComplianceProduct
  readonly onPreview: Preview
}) {
  const showOriginal = useCallback((): void => {
    if (gap.assetId !== undefined) onPreview(gap.assetId)
  }, [gap.assetId, onPreview])
  return <li>
    <h4>{gap.label}</h4><p>{gap.summary}</p>
    {gap.suggestion !== undefined && <p>{gap.suggestion}</p>}
    {gap.assetId !== undefined && product.assets.some(asset => asset.id === gap.assetId && asset.kind === 'image')
      && <Button size="sm" onClick={showOriginal}>{t('original')}</Button>}
    {gap.details.length > 0 && <details className={css.technicalDetails}><summary>{t('technicalDetails')}</summary>
      {gap.details.map(detail => <p key={detail}>{detail}</p>)}</details>}
  </li>
}

/** Retry failures stay beside the operation and retain the existing results. */
function RetryAction({ pending, retrying, error, primary, onResume, t }: Copy & {
  readonly pending: boolean
  readonly error: string | undefined
  readonly primary?: boolean
  readonly retrying?: boolean
  readonly onResume: () => void
}) {
  return <div className={css.retryAction}>
    <Button size="sm" variant={primary ? 'primary' : 'outline'} disabled={pending} onClick={onResume}>{t(retrying ? 'retrying' : 'retryProduct')}</Button>
    {error !== undefined && <p role="alert" className={css.notice}>{error}</p>}
  </div>
}

/** Display the exact workbook row retained with this product. */
function MasterEvidence({ record, canChoose, pending, onChoose, t }: Copy & {
  readonly record: ComplianceProduct['masterRecord']
  readonly canChoose: boolean
  readonly pending: boolean
  readonly onChoose: () => void
}) {
  let entries: { label: string; value: string }[]
  if (record === undefined) entries = []
  else {
    entries = [
      { label: t('masterLocation'), value: t('masterLocationValue', { sheet: record.sheet, row: record.row }) },
      { label: t('masterCode'), value: record.code },
      { label: t('masterName'), value: record.name },
      { label: t('masterComposition'), value: record.composition },
      { label: t('masterSize'), value: record.size },
      ...(record.sizeDefaultUnit === undefined ? [] : [{ label: t('masterSizeDefaultUnit'), value: record.sizeDefaultUnit }]),
      { label: t('masterApprovalLabel'), value: t(`masterApproval.${record.approval}`) },
    ]
  }
  return <details className={css.quietRows}><summary>{t('masterEvidence')}</summary>
    {record === undefined && <p className={css.hint}>{t('masterMissing')}</p>}
    <ul className={css.sheet}>{entries.map(entry => <li key={entry.label}>
      <span className={css.rowMark} aria-hidden="true" /><span className={css.rowName}>{entry.label}</span>
      <span className={css.rowResult}>{entry.value.trim() === '' ? t('masterEmpty') : entry.value}</span>
    </li>)}</ul>
    {canChoose && <Button size="sm" disabled={pending} onClick={onChoose}>{t('masterChoose')}</Button>}
  </details>
}

/** Findings expose their evidence and suggested action in the same list. */
function FindingGroup({ label, findings, view, selected, navigation, onSelect, onPreview, t }: Copy & {
  readonly label: string
  readonly findings: readonly ComplianceFinding[]
  readonly view: ProductView
  readonly selected: ComplianceFinding | undefined
  readonly navigation: string
  readonly onSelect: (finding: ComplianceFinding) => void
  readonly onPreview: Preview
}) {
  if (findings.length === 0) return null
  return <section aria-label={label} className={css.findingGroup}><h4>{label}<span>{findings.length}</span></h4><ul>
    {findings.map(finding => <li key={finding.id}><FindingItem view={view} finding={finding}
      selected={selected?.id === finding.id} navigation={navigation} onSelect={onSelect} onPreview={onPreview} t={t} /></li>)}
  </ul></section>
}

/** A selected finding stays expanded when the saved report refreshes. */
function FindingItem({ view, finding, selected, navigation, onSelect, onPreview, t }: Copy & {
  readonly view: ProductView
  readonly finding: ComplianceFinding
  readonly selected: boolean
  readonly navigation: string
  readonly onSelect: (finding: ComplianceFinding) => void
  readonly onPreview: Preview
}) {
  const contentId = useId()
  const scrollTarget = useCallback((element: HTMLDivElement | null) => {
    if (element !== null && selected && navigation.endsWith(`:${finding.id}`)) element.scrollIntoView({ block: 'nearest' })
  }, [selected, navigation, finding.id])
  return <div ref={scrollTarget} className={css.findingItem} data-open={selected}>
    <button type="button" className={css.findingOption} aria-expanded={selected} aria-controls={contentId} data-status={finding.status === 'issue' ? 'issue' : 'confirm'}
      onClick={() => { onSelect(finding) }}>
      <span className={css.findingSummary}>{findingCopy(finding, t).summary}</span>
      <span className={css.findingPosition}>{assetPosition(view.product, finding.evidence.assetId, t) ?? finding.evidence.location}</span>
      <IconChevronDownOutlineRegular className={css.findingChevron} />
    </button>
    {selected && <FindingDetails id={contentId} view={view} finding={finding} onPreview={onPreview} t={t} />}
  </div>
}

/** The fixed row label owning a finding, or the catch-all row. */
function findingRowName(rows: readonly ChecklistResult[], finding: ComplianceFinding, t: PanelProps['t']): string {
  return t(rows.find(row => row.row.rules.includes(finding.ruleId))?.row.key ?? 'rowOther')
}

/** A non-observation row remains readable but does not select evidence. */
function NeutralRow({ result, updating = false, t }: Copy & { readonly result: ChecklistResult; readonly updating?: boolean }) {
  let label: string
  if (updating) label = t('checkUpdating')
  else if (result.status === 'ok') label = t('rowOk')
  else if (result.status === 'partial') label = t('rowPartial')
  else if (result.status === 'not-applicable') label = t('rowNoMain')
  else label = t('rowIncomplete')
  return <li data-row={result.status}><span className={css.rowMark} aria-hidden="true" /><span className={css.rowName}>{t(result.row.key)}</span>
    <span className={css.rowResult}>{label}</span></li>
}

/** Running state and checked-content conclusions use different labels. */
function Verdict({ view, t }: Copy & { readonly view: ProductView }) {
  const { product, paused, fixes, confirmations } = view
  if (paused !== undefined) return <span className={css.verdict} data-verdict="pending">{t(`state.${paused}`)}</span>
  if (product.state !== 'completed') {
    const failed = product.state === 'failed'
    let text: string
    if (failed) text = t('verdictFailed')
    else if (product.state === 'awaiting-user') text = t('verdictLogin')
    else text = t(`state.${product.state}`)
    return <span className={css.verdict} data-verdict={failed ? 'failed' : 'pending'}>{text}</span>
  }
  if (fixes.length === 0 && confirmations.length === 0) {
    let verdict: 'checked' | 'ok' | 'pending'
    if (!view.hasResults) verdict = 'pending'
    else if (view.unchecked) verdict = 'checked'
    else verdict = 'ok'
    return <span className={css.verdict} data-verdict={verdict}>{t(view.hasResults ? 'noFindings' : 'noResults')}</span>
  }
  return <span className={css.verdict} data-verdict={fixes.length > 0 ? 'fix' : 'confirm'}>
    {[fixes.length > 0 ? t('verdictFix', { count: fixes.length }) : '', confirmations.length > 0 ? t('verdictConfirm', { count: confirmations.length }) : ''].filter(Boolean).join(t('listSeparator'))}
  </span>
}

/** Evidence and suggested changes stay beside the finding they explain. */
function FindingDetails({ id, view, finding, onPreview, t }: Copy & {
  readonly id: string
  readonly view: ProductView
  readonly finding: ComplianceFinding
  readonly onPreview: Preview
}) {
  const { product } = view
  const asset = product.assets.find(item => item.id === finding.evidence.assetId)
  const position = assetPosition(product, finding.evidence.assetId, t) ?? finding.evidence.location
  const copy = findingCopy(finding, t)
  const redundantWatermarkObservation = finding.ruleId === 'person-ai-watermark' && (
    finding.evidence.quote === '人物照片右下角清晰可见，未标注“AI生成”水印'
    || finding.evidence.quote === '人物照片右下角“AI生成”水印无法确认'
  )
  return <div id={id} className={css.findingDetails} role="region" aria-label={t('problemDetails')}>
    <p className={css.hint}>{t('detailRule', { rule: findingRowName(view.rows, finding, t) })}</p>
    {asset?.kind === 'image' && <div className={css.heroEvidence}>
      <EvidencePreview asset={asset} finding={finding} position={position} onPreview={onPreview} t={t} /></div>}
    {finding.evidence.quote !== '' && !redundantWatermarkObservation && <section className={css.evidenceText}>
      <h4>{t('evidenceText')}</h4><blockquote>{finding.evidence.quote}</blockquote></section>}
    {(finding.evidence.related ?? []).map(related => <RelatedEvidence
      key={`${related.assetId}:${related.location}`} product={product} related={related} onPreview={onPreview} t={t} />)}
    {copy.suggestion !== '' && <section className={css.evidenceText}><h4>{t('suggestion')}</h4><p>{copy.suggestion}</p></section>}
  </div>
}

/** One related evidence entry with its original-evidence action bound to the asset id. */
function RelatedEvidence({ product, related, onPreview, t }: Copy & {
  readonly product: ComplianceProduct
  readonly related: NonNullable<ComplianceFinding['evidence']['related']>[number]
  readonly onPreview: Preview
}) {
  const showOriginal = useCallback((): void => { onPreview(related.assetId) }, [onPreview, related.assetId])
  return <section className={css.evidenceText}>
    <h4>{t('relatedEvidence')}</h4>
    {product.assets.some(item => item.id === related.assetId && item.kind === 'image')
      ? <Button size="sm" onClick={showOriginal}>{assetPosition(product, related.assetId, t) ?? related.location}</Button>
      : <p>{related.location}</p>}
    {related.quote !== '' && <blockquote>{related.quote}</blockquote>}
  </section>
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
  if (source === null) throw /* plain-error: EvidenceThumbImage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('compliance: evidence renders inside a report')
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
  if (image !== undefined) return <ImageLightbox src={image.src} alt={image.name} labels={{ dialog: t('imageDialog'), close: t('imageClose') }} onClose={onClose} />
  return <Modal open onClose={onClose} title={t('imageDialog')} closeLabel={t('imageClose')}>
    {resource.status === 'loading' ? <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
      : <p role="alert" className={css.notice}>{t('imageFailed')}</p>}
  </Modal>
}
