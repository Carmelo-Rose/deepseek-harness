/** One intake form; this version offers Taobao links only, with materials and drives kept for later. */
import { useEffect, useId, useRef, useState } from 'react'
import { Button, IconCloseOutlineRegular, IconLoadingOutlineRegular, Modal, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  ComplianceAccount, ComplianceCapabilities, ComplianceDirectory, ComplianceGrouping, CompliancePart, ComplianceProduct,
  CompliancePublished, ComplianceReportId, ComplianceSource, ComplianceStartRequest, ComplianceUpload,
} from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceActionError, type ComplianceApi } from './api.ts'
import { droppedFiles, FileCountLimitError, mergeFiles, selectedFiles, type PendingFile } from './files.ts'
import { BrowserLogin } from './BrowserLogin.tsx'
import css from './compliance.module.css'

type Copy = PropsLocale<'productCompliance'>
/** An intake route: pasted Taobao links, uploaded files, or a folder on a shared drive. */
export type SourceKind = 'links' | 'materials' | 'drives'

/** Explicit inputs and outcomes; the component owns only unsent form state. */
export interface IntakePanelProps extends Copy {
  readonly sessionId: SessionId
  readonly open: boolean
  readonly api: ComplianceApi
  readonly onClose: () => void
  readonly openReport: (reportId: ComplianceReportId) => void
  readonly notify: (message: string) => void
  /** Intake routes to offer, first one selected initially; the shipped Beta offers Taobao links only. */
  readonly sources?: readonly [SourceKind, ...SourceKind[]]
}

const PARTS: readonly CompliancePart[] = ['unclassified', 'title', 'main', 'sku', 'detail']
/** Intake routes offered by default; uploads and drives stay in code until they are enabled. */
const DEFAULT_SOURCES: readonly [SourceKind, ...SourceKind[]] = ['links']

/**
 * Construct a drive source only after both its root and folder are selected.
 * @param rootId - capability-owned drive identifier.
 * @param directory - the most recently selected authorized folder.
 * @param grouping - confirmed product grouping mode.
 * @returns the read-only drive source; missing selection throws before starting work.
 */
export function driveSource(rootId: string, directory: ComplianceDirectory | null, grouping: ComplianceGrouping): ComplianceSource {
  if (rootId === '' || directory === null) throw new Error('root-required')
  return { kind: 'drive', rootId, relativePath: directory.relativePath, grouping }
}

/**
 * Render the source picker and an explicit grouping preview before detection.
 * @param props - Session-bound queries, navigation, and localized copy.
 * @returns the shared modal, mounted only while visible.
 */
export function IntakePanel({ sessionId, open, api, onClose, openReport, notify, t, sources = DEFAULT_SOURCES }: IntakePanelProps) {
  const id = useId()
  const [kind, setKind] = useState<SourceKind>(sources[0])
  const [links, setLinks] = useState('')
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [files, setFiles] = useState<readonly PendingFile[]>([])
  const [grouping, setGrouping] = useState<ComplianceGrouping>('single')
  const [overrides, setOverrides] = useState<Readonly<Record<string, CompliancePart>>>({})
  const [confirmed, setConfirmed] = useState(false)
  const [products, setProducts] = useState<readonly ComplianceProduct[] | null>(null)
  const [capabilities, setCapabilities] = useState<ComplianceCapabilities | null>(null)
  const [history, setHistory] = useState<readonly CompliancePublished[]>([])
  const [rootId, setRootId] = useState('')
  const [directory, setDirectory] = useState<ComplianceDirectory | null>(null)
  const [directoryLoading, setDirectoryLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [browseError, setBrowseError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number } | null>(null)
  const [account, setAccount] = useState<ComplianceAccount | 'checking'>('checking')
  const [loginOpen, setLoginOpen] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const receipts = useRef(new Map<File, ComplianceUpload>())
  const selection = useRef<readonly PendingFile[]>([])
  const imports = useRef(new Set<symbol>())
  const operation = useRef<AbortController | null>(null)
  const browseOperation = useRef<AbortController | null>(null)
  const operations = useRef({ api, notify, openReport, capabilities })
  operations.current = { api, notify, openReport, capabilities }

  useEffect(() => {
    setImporting(false)
    return () => { imports.current.clear() }
  }, [open, sessionId])

  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    setLoadError(false)
    void Promise.all([
      operations.current.api.capabilities(sessionId, abort.signal),
      operations.current.api.list(sessionId, abort.signal),
    ]).then(([next, reports]) => {
      if (abort.signal.aborted) return
      setCapabilities(next)
      setHistory(reports)
    }, () => { if (!abort.signal.aborted) setLoadError(true) })
    setAccount('checking')
    void operations.current.api.account(sessionId, abort.signal).then((next) => {
      if (!abort.signal.aborted) setAccount(next)
    }, () => { if (!abort.signal.aborted) setAccount({ state: 'unavailable', reason: 'not-running' }) })
    return () => { abort.abort() }
  }, [open, refresh, sessionId])

  useEffect(() => () => {
    operation.current?.abort()
    browseOperation.current?.abort()
  }, [])

  const invalidate = (): void => {
    setProducts(null)
    setConfirmed(false)
    setOverrides({})
  }
  const replaceFiles = (next: readonly PendingFile[]): void => {
    selection.current = next
    setFiles(next)
    invalidate()
  }
  const discardImports = (): void => {
    imports.current.clear()
    setImporting(false)
  }
  const close = (): void => { discardImports(); onClose() }
  const addFiles = (incoming: readonly PendingFile[]): void => {
    const { capabilities } = operations.current
    if (capabilities === null) { notify(t('failed')); return }
    const selected = selection.current
    const merged = mergeFiles(selected, incoming)
    if (merged.length > capabilities.limits.maxFiles) { notify(t('tooManyFiles')); return }
    if (merged.some(item => item.file.size > capabilities.limits.maxFileBytes)
      || merged.reduce((total, item) => total + item.file.size, 0) > capabilities.limits.maxTotalBytes) {
      notify(t('tooLarge'))
      return
    }
    if (merged.length < selected.length + incoming.length) notify(t('fileDuplicate'))
    replaceFiles(merged)
  }

  const browse = async (nextRoot: string, relativePath: string): Promise<void> => {
    browseOperation.current?.abort()
    const abort = new AbortController()
    browseOperation.current = abort
    setDirectoryLoading(true)
    setBrowseError(false)
    try {
      const next = await api.browse(sessionId, { rootId: nextRoot, relativePath }, abort.signal)
      if (abort.signal.aborted) return
      setRootId(nextRoot)
      setDirectory(next)
      invalidate()
    } catch (error) {
      // Directory errors retain the previous listing and offer a retry.
      void error
      if (!abort.signal.aborted) setBrowseError(true)
    } finally {
      if (!abort.signal.aborted) setDirectoryLoading(false)
    }
  }

  const request = async (signal: AbortSignal): Promise<ComplianceStartRequest> => {
    let source: ComplianceSource
    if (kind === 'links') {
      source = { kind: 'links', urls: links.split(/\r?\n/).map(value => value.trim()).filter(Boolean) }
    } else if (kind === 'drives') {
      source = driveSource(rootId, directory, grouping)
    } else {
      const uploads: ComplianceUpload[] = []
      const selected = selection.current
      for (const [index, item] of selected.entries()) {
        signal.throwIfAborted()
        let upload = receipts.current.get(item.file)
        if (upload === undefined) {
          setUploadProgress({ current: index + 1, total: selected.length })
          upload = await api.upload(sessionId, item.file, item.relativePath, signal)
          receipts.current.set(item.file, upload)
        }
        uploads.push(upload)
      }
      source = { kind: 'materials', files: uploads, grouping, ...text.trim() === '' ? {} : { text }, ...name.trim() === '' ? {} : { name: name.trim() } }
    }
    return { source, partOverrides: Object.entries(overrides).map(([relativePath, part]) => ({ relativePath, part })) }
  }

  const run = async (start: boolean): Promise<void> => {
    if (operation.current !== null || imports.current.size > 0) return
    const abort = new AbortController()
    operation.current = abort
    setBusy(true)
    try {
      const input = await request(abort.signal)
      if (start) {
        const started = await api.start(sessionId, input, abort.signal)
        if (!abort.signal.aborted) {
          openReport(started.reportId)
          close()
        }
      } else {
        const prepared = await api.prepare(sessionId, input, abort.signal)
        if (!abort.signal.aborted) { setProducts(prepared.products); setConfirmed(false) }
      }
    } catch (error) {
      // Intake failures never discard the selected source or its completed uploads.
      if (!abort.signal.aborted) notify(error instanceof ComplianceActionError ? error.message : t('operationFailed'))
    } finally {
      operation.current = null
      setBusy(false)
      setUploadProgress(null)
    }
  }

  const tab = (value: SourceKind): { value: SourceKind; label: string; id: string; panelId: string } => ({ value, label: t(value), id: `${id}-${value}`, panelId: `${id}-${value}-panel` })
  const accountReady = kind !== 'links' || (account !== 'checking' && account.state === 'logged-in')
  const hasSource = kind === 'links' ? links.trim() !== '' : kind === 'drives' ? directory !== null && rootId !== '' : files.length > 0 || text.trim() !== ''
  const groupingReady = kind === 'links' || (products !== null && confirmed)
  const selectedRoot = capabilities?.roots.find(root => root.id === rootId)
  const needsPreview = kind !== 'links' && products === null
  const nextStep = !hasSource ? t(kind === 'links' ? 'nextLinks' : kind === 'drives' ? 'nextDrive' : 'nextMaterials')
    : products?.length === 0 ? t('nextEmptyPreview') : !needsPreview && !groupingReady ? t('nextConfirm') : null

  return <Modal open={open} onClose={() => { if (!busy) close() }} title={t('title')} closeLabel={t('close')}
    className={css.intakeModal} contentClassName={css.modalContent}
    footer={<div className={css.intakeFooter}>
      <p className={css.hint} aria-live="polite">{uploadProgress !== null ? t('uploading', uploadProgress) : busy ? t('starting') : importing ? t('loading') : nextStep}</p>
      <div className={css.actions}>
        {busy ? <Button onClick={() => { operation.current?.abort() }}>{t('cancel')}</Button>
          : <Button onClick={close}>{t('close')}</Button>}
        {!needsPreview && kind !== 'links' && <Button variant="outline" disabled={!hasSource || busy || importing} onClick={() => { void run(false) }}>{t('previewAgain')}</Button>}
        <Button variant="primary" disabled={!hasSource || !accountReady || busy || importing || (!needsPreview && !groupingReady)} onClick={() => { void run(!needsPreview) }}>{t(needsPreview ? 'preview' : 'start')}</Button>
      </div>
    </div>}>
    <div className={css.intake} aria-busy={busy || importing}>
      {sources.length > 1 && <fieldset className={css.sourceTabs} disabled={busy}>
        <SegmentedTabs label={t('title')} value={kind} onChange={(next) => { discardImports(); setKind(next); invalidate() }}
          items={[tab(sources[0]), ...sources.slice(1).map(tab)]} />
      </fieldset>}
      {kind === 'links' && <AccountBar account={account} busy={busy} t={t} onLogin={() => { setLoginOpen(true) }}
        onRefresh={() => { setRefresh(value => value + 1) }} />}
      {loadError && <div className={css.notice} role="alert">{t('failed')} <Button size="sm" onClick={() => { setRefresh(value => value + 1) }}>{t('retry')}</Button></div>}
      <fieldset className={css.fields} disabled={busy}>
        {kind === 'links' && <div role="tabpanel" id={`${id}-links-panel`} aria-labelledby={`${id}-links`}>
          <label className={css.field}>{t('linksLabel')}<textarea rows={6} value={links} placeholder={t('linksHint')}
            onChange={(event) => { setLinks(event.target.value); invalidate() }} /></label>
        </div>}
        {kind === 'materials' && <div role="tabpanel" id={`${id}-materials-panel`} aria-labelledby={`${id}-materials`} className={css.fields}>
          <div className={css.dropZone} tabIndex={0} role="group" aria-label={t('drop')}
            onDragOver={(event) => { if (!busy) event.preventDefault() }}
            onDrop={(event) => {
              event.preventDefault()
              event.stopPropagation()
              if (busy || capabilities === null) return
              const token = Symbol('directory-import')
              imports.current.add(token)
              setImporting(true)
              void droppedFiles(event.dataTransfer, capabilities.limits.maxFiles).then((incoming) => {
                if (imports.current.has(token)) addFiles(incoming)
              }, (error: unknown) => {
                if (imports.current.has(token)) notify(t(error instanceof FileCountLimitError ? 'tooManyFiles' : 'fileReadFailed'))
              }).finally(() => {
                if (imports.current.delete(token)) setImporting(imports.current.size > 0)
              })
            }}
            onPaste={(event) => {
              const pasted = selectedFiles(event.clipboardData.files)
              if (pasted.length === 0 || busy) return
              event.preventDefault()
              event.stopPropagation()
              addFiles(pasted)
            }}>
            <p>{t('drop')}</p><small>{t('formats')}</small>
            <div className={css.actions}>
              <Button variant="outline" onClick={() => { fileInput.current?.click() }}>{t('selectFiles')}</Button>
              <Button variant="outline" onClick={() => { folderInput.current?.click() }}>{t('selectFolder')}</Button>
            </div>
            <input ref={fileInput} type="file" multiple hidden onChange={(event) => { addFiles(selectedFiles(event.target.files ?? [])); event.target.value = '' }} />
            <input ref={folderInput} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={(event) => { addFiles(selectedFiles(event.target.files ?? [])); event.target.value = '' }} />
          </div>
          {files.length > 0 && <div className={css.fileList}>
            <div className={css.actions}><span>{t('filesCount', { count: files.length })}</span><Button size="sm" onClick={() => { discardImports(); replaceFiles([]) }}>{t('clearFiles')}</Button></div>
            <ul>{files.map(item => <li key={item.relativePath}>
              <span className={css.path}>{item.relativePath}</span>
              <button type="button" aria-label={t('removeFile', { name: item.relativePath })} onClick={() => { replaceFiles(selection.current.filter(value => value !== item)) }}><IconCloseOutlineRegular size={14} /></button>
            </li>)}</ul>
          </div>}
          <label className={css.field}>{t('textLabel')}<textarea rows={3} value={text} placeholder={t('textHint')}
            onChange={(event) => { setText(event.target.value); invalidate() }} /></label>
          <details className={css.secondaryDetails}><summary>{t('optionalSettings')}</summary>
            <label className={css.field}>{t('nameLabel')}<input value={name} placeholder={t('nameHint')} onChange={(event) => { setName(event.target.value); invalidate() }} /></label>
          </details>
        </div>}
        {kind === 'drives' && <div role="tabpanel" id={`${id}-drives-panel`} aria-labelledby={`${id}-drives`} className={css.fields}>
          <p className={css.hint}>{t('driveHint')}</p>
          <div className={css.actions}><Button size="sm" onClick={() => {
            setRefresh(value => value + 1)
            if (rootId !== '' && directory !== null) void browse(rootId, directory.relativePath)
          }}>{t('refresh')}</Button></div>
          {capabilities === null ? <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>
            : capabilities.roots.length === 0 ? <p className={css.hint}>{t('rootsEmpty')}</p>
              : <div className={css.rootList}>{capabilities.roots.map(root => <Button key={root.id} variant={root.id === rootId ? 'outline' : 'ghost'} disabled={!root.available}
                onClick={() => { void browse(root.id, '') }}>{root.label} <span className={css.hint}>{t(root.available ? 'online' : 'offline')}</span></Button>)}</div>}
          {browseError && <p role="alert" className={css.notice}>{t('failed')}</p>}
          {directoryLoading && <div className={css.loading} role="status" aria-label={t('loading')}><IconLoadingOutlineRegular className={css.spinner} /></div>}
          {directory !== null && <div className={css.directory} aria-label={t('chooseFolder')}>
            <div className={css.actions}><span className={css.path}>{selectedRoot?.label}/{directory.relativePath}</span>
              {directory.relativePath !== '' && <Button size="sm" onClick={() => { void browse(rootId, directory.relativePath.split('/').slice(0, -1).join('/')) }}>{t('parentFolder')}</Button>}</div>
            {directory.entries.length === 0 ? <p className={css.hint}>{t('folderEmpty')}</p> : <ul>{directory.entries.map(entry => <li key={entry.relativePath}>
              {entry.directory ? <button type="button" onClick={() => { void browse(rootId, entry.relativePath) }}>{entry.name}/</button> : <span>{entry.name}</span>}
            </li>)}</ul>}
          </div>}
        </div>}
        {kind !== 'links' && (files.length > 0 || kind === 'drives') && <fieldset className={css.grouping}><legend>{t('grouping')}</legend>
          {(['single', 'subfolders'] as const).map(value => <label key={value}><input type="radio" name={`${id}-grouping`} value={value} checked={grouping === value}
            onChange={() => { setGrouping(value); invalidate() }} />{t(value)}</label>)}
        </fieldset>}
      </fieldset>
      {products !== null && <section className={css.preview} aria-label={t('previewTitle')}>
        <h3>{t('previewTitle')}</h3>
        <p className={css.hint}>{t('previewCount', { products: products.length, files: products.reduce((count, product) => count + product.assets.length, 0) })}</p>
        {products.length === 0 && <p className={css.notice}>{t('nextEmptyPreview')}</p>}
        {products.map(product => <details key={product.id} open><summary>{product.name}</summary>
          <ul>{product.assets.map(asset => <li key={asset.id} className={css.previewAsset}>
            <span className={css.path}>{asset.relativePath}</span>
            <select aria-label={`${t('part')}: ${asset.relativePath}`} disabled={busy} value={overrides[asset.relativePath] ?? asset.part}
              onChange={(event) => {
                const part = event.target.value as CompliancePart
                setOverrides(current => ({ ...current, [asset.relativePath]: part }))
                setConfirmed(false)
              }}>{PARTS.map(part => <option key={part} value={part}>{t(`part.${part}`)}</option>)}</select>
            {asset.unavailableReason !== undefined && <small className={css.hint}>{asset.unavailableReason}</small>}
          </li>)}</ul>
        </details>)}
        {kind !== 'links' && <label className={css.confirm}><input type="checkbox" checked={confirmed} disabled={busy || products.length === 0} onChange={(event) => { setConfirmed(event.target.checked) }} />{t('confirmGrouping')}</label>}
      </section>}
      {loginOpen && <BrowserLogin sessionId={sessionId} api={api} t={t} onDone={(next) => {
        setLoginOpen(false)
        if (next === undefined) setRefresh(value => value + 1)
        else setAccount(next)
      }} />}
      <details className={css.history}><summary>{t('history')}</summary>
        {history.length === 0 ? <p className={css.hint}>{t('historyEmpty')}</p> : <ul>{history.map(report => <li key={report.reportId}>
          <span>{t('cardSummary', { products: report.products, findings: report.findings })} · {t(`state.${report.state}`)}</span>
          <Button size="sm" onClick={() => { openReport(report.reportId); close() }}>{t('openReport')}</Button>
        </li>)}</ul>}
      </details>
    </div>
  </Modal>
}

/**
 * Show whether the shared Taobao account can be used before a batch starts.
 * @param props - current account state and the login opener.
 * @returns one status line with its single next action.
 */
function AccountBar({ account, busy, onLogin, onRefresh, t }: Copy & {
  readonly account: ComplianceAccount | 'checking'
  readonly busy: boolean
  readonly onLogin: () => void
  readonly onRefresh: () => void
}) {
  if (account === 'checking') return <p className={css.account} data-account="checking" role="status"><IconLoadingOutlineRegular className={css.spinner} />{t('accountChecking')}</p>
  if (account.state === 'logged-in') {
    return <p className={css.account} data-account="ready" role="status">{account.nick === undefined ? t('accountReady') : t('accountReadyNick', { nick: account.nick })}</p>
  }
  const message = account.state === 'unavailable' ? t(account.reason === 'not-configured' ? 'accountNotConfigured' : 'accountNotRunning')
    : t(account.state === 'busy' ? 'accountBusy' : 'accountLoggedOut')
  return <div className={css.account} data-account={account.state === 'unavailable' ? 'blocked' : 'login'} role="alert">
    <span>{message}</span>
    {account.state === 'logged-out' ? <Button size="sm" variant="primary" disabled={busy} onClick={onLogin}>{t('accountLogin')}</Button>
      : <Button size="sm" disabled={busy} onClick={onRefresh}>{t('refresh')}</Button>}
  </div>
}
