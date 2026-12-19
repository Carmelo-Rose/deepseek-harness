import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconFolderOpenOutlineRegular, ModeChip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  ProductPipelineBrowseEntry, ProductPipelineCandidate, ProductPipelineCapabilities, ProductPipelineListCandidatesValue,
  ProductTemplateChoice, ProductParameterHistory,
  ProductParameterHistoryRequest, ProductParameterSaveRequest, ProductParameterVersion,
} from '@deepseek-ai/dsh-product-pipeline/types'
import { EMPTY_PRODUCT_PARAMETERS } from '@deepseek-ai/dsh-product-pipeline/parameters'
import { PRODUCT_PIPELINE_TOOL_ID } from './constants.ts'
import type { ProductPipelineReleaseRequest } from './release-experience.ts'
import { productSetUserMessage } from './prompt.ts'
import {
  ProductPipelinePanel, type ProductPipelineSelection,
  rangeNeedsTemplate,
} from './ProductPipelinePanel.tsx'
import type { ProductUploadFormProps } from './ProductUploadForm.tsx'
import type { createProductPipelineStore } from './store.ts'
import css from './ProductPipelineChip.module.css'

/** Browser-side candidate catalog with an in-memory cache for fast reopen. */
export interface ProductPipelineCandidateListing {
  readColors?: import('./ProductColors.tsx').ReadColors
  /** Read durable confirmations for one product or the selected brand folder. */
  parameterHistory: (request: ProductParameterHistoryRequest) => Promise<readonly ProductParameterHistory[]>
  /** Save a changed confirmation before filling the composer. */
  saveParameters: (request: ProductParameterSaveRequest) => Promise<ProductParameterVersion>
  /** Fetch the verified template catalog and its inline previews. */
  listTemplates: (force?: boolean) => Promise<readonly ProductTemplateChoice[]>
  /**
   * Read template start counts. `aggregated` is true when each count is the sum
   * across login homes. A failed read leaves the cards unlabeled.
   */
  listTemplateUsage: () => Promise<{ readonly counts: ReadonlyMap<string, number>; readonly aggregated: boolean }>
  /**
   * Return the cached catalog when present and `force` is false; otherwise fetch.
   * @param force - when true, bypass the cache and replace it.
   */
  listCandidates: (force?: boolean, browseFolder?: string, query?: string, cursor?: string) => Promise<ProductPipelineListCandidatesValue>
  /**
   * List one directory level under a configured absolute browse root.
   * @param label - last path segment of that root.
   * @param relativePath - `/`-separated path below it; empty lists the root.
   * @param force - when true, bypass the cache and replace it.
   */
  listBrowseRoot: (label: string, relativePath: string, force?: boolean) => Promise<readonly ProductPipelineBrowseEntry[]>
  /** Last successful listing, or `null` before the first fetch completes. */
  getCachedCandidates: (browseFolder?: string) => ProductPipelineListCandidatesValue | null
  /** Optional upload, download, and preview features advertised by the Host. */
  capabilities: () => Promise<ProductPipelineCapabilities>
  /** Post and commit one batch of originals; resolves the product path. */
  uploadOriginals: ProductUploadFormProps['onUpload']
}

/** Injected face of the product-pipeline chip. */
export interface ProductPipelineChipInjected extends ProductPipelineCandidateListing {
  /** Take or release the composer tool focus for this entry. */
  setFocus: (id: string | null) => void
  /** Register the release announcement action for this Session. */
  registerReleaseHandler: (handler: (request: ProductPipelineReleaseRequest) => void) => () => void
  /** Local click log. */
  recordUiAction?: UiActionRecorder
  hooks: {
    /** The entry id holding composer tool focus, or null while none does. */
    toolFocus: ObservableSnapshot<string | null>
    /** Every registered composer tool in row order, for the mode switcher. */
    toolRoster: ObservableSnapshot<readonly ComposerTool[]>
  }
}

/** Product-pipeline chip props. */
export type ProductPipelineChipProps =
  PropsRuntime<'conversation.input.left'>
  & PropsStore<ReturnType<typeof createProductPipelineStore>>
  & InjectFace<ProductPipelineChipInjected>
  & PropsLocale<'productPipeline'>

/** Reason text for a failed fetch, as the catalogs report it. */
function failureMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

type AllCandidatePageState =
  | { readonly query: string; readonly kind: 'root'; readonly cursor: string | null }
  | { readonly query: string; readonly kind: 'folders'; readonly cursors: Readonly<Record<string, string | null>> }

/**
 * The product-set composer tool chip.
 *
 * The chip is a summary, never an editor: it shows the confirmed selection
 * and hands the whole configuration to one panel. Clicking it opens that
 * panel (the first click also engages the mode), confirming writes the
 * composer draft for the operator to send, and the close control leaves the
 * mode while keeping both the selection and the draft.
 *
 * Every value the panel edits is pending until it is confirmed; the store and
 * the composer are only touched on confirmation, so cancelling restores the
 * last confirmed state exactly.
 */
export function ProductPipelineChip({
  useStore, actions, inputActions, useInput, useToolFocus,
  listCandidates, listBrowseRoot, getCachedCandidates, listTemplates, listTemplateUsage,
  readColors, parameterHistory, saveParameters, capabilities, uploadOriginals,
  setFocus, registerReleaseHandler, registerActivation, recordUiAction = () => undefined, t,
}: ProductPipelineChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === PRODUCT_PIPELINE_TOOL_ID
  const selectedPath = useStore(state => state.selectedPath)
  const range = useStore(state => state.range === 'main' || state.range === 'sku' ? 'main-sku' : state.range ?? 'main-sku')
  const workflowId = useStore(state => state.workflowId ?? null)
  // The composer draft decides whether filling it needs an explicit
  // confirmation; the chip never guesses at edits it did not make.
  const draft = useInput(state => state.draft)
  const language = t('template.language') === 'zh' ? 'zh' : 'en'

  const [confirmed, setConfirmed] = useState<ProductPipelineSelection>()
  const [panelOpen, setPanelOpen] = useState(false)
  const [releaseRequest, setReleaseRequest] = useState<ProductPipelineReleaseRequest | null>(null)
  const [parameterPageEnabled, setParameterPageEnabled] = useState<boolean | undefined>()
  const [catalog, setCatalog] = useState<ProductPipelineListCandidatesValue | null>(
    () => getCachedCandidates(),
  )
  const catalogRef = useRef(catalog)
  catalogRef.current = catalog
  const searchGeneration = useRef(0)
  const folderGeneration = useRef(0)
  const [allCandidatePage, setAllCandidatePage] = useState<AllCandidatePageState | null>(null)
  const [candidatesLoading, setCandidatesLoading] = useState(false)
  const [browseFolders, setBrowseFolders] = useState<readonly string[]>(() => getCachedCandidates()?.browseFolders ?? [])
  const [browseRootLabels, setBrowseRootLabels] = useState<readonly string[]>(() => getCachedCandidates()?.browseRootLabels ?? [])
  const [candidatesError, setCandidatesError] = useState<string | null>(null)
  const [templates, setTemplates] = useState<readonly ProductTemplateChoice[] | null>(null)
  const [templateUses, setTemplateUses] = useState<ReadonlyMap<string, number> | null>(null)
  const [templateUsesAggregated, setTemplateUsesAggregated] = useState(false)
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [templatesError, setTemplatesError] = useState<string | null>(null)
  // Fetch requests are counters, 0 meaning "never asked": a request runs its
  // fetch once, so re-renders never re-issue a call, and the refresh controls
  // re-issue one by bumping the counter.
  const [codeRequest, setCodeRequest] = useState<{ seq: number; force: boolean; folder?: string; query?: string }>({ seq: 0, force: false })
  const [templateRequest, setTemplateRequest] = useState(0)
  // Older Hosts keep the basic code picker until a capability is advertised.
  const [hostCapabilities, setHostCapabilities] = useState<ProductPipelineCapabilities | null>(null)
  const activate = useCallback(() => {
    setReleaseRequest(null)
    setPanelOpen(true)
    setFocus(PRODUCT_PIPELINE_TOOL_ID)
  }, [setFocus])

  const openReleaseRequest = useCallback((request: ProductPipelineReleaseRequest) => {
    setReleaseRequest(request.kind === 'open' ? null : request)
    setPanelOpen(true)
    setFocus(PRODUCT_PIPELINE_TOOL_ID)
  }, [setFocus])

  useEffect(() => registerActivation(activate), [activate, registerActivation])
  useEffect(() => registerReleaseHandler(openReleaseRequest), [openReleaseRequest, registerReleaseHandler])

  const chipRef = useRef<HTMLSpanElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  // The exact draft this chip last wrote, and whether the next close should
  // hand the keyboard back to the chip entry.
  const lastFilled = useRef<string | null>(null)
  const restoreFocus = useRef(false)
  const wasActive = useRef(false)

  // The injected face is recreated by the slot host on its own schedule; the
  // fetch effects below read it through a ref so their identity is not a
  // trigger for another network round-trip.
  const listing = useRef({
    getCachedCandidates, listCandidates, listBrowseRoot, listTemplates, listTemplateUsage, parameterHistory,
    saveParameters, capabilities, uploadOriginals,
  })
  listing.current = {
    getCachedCandidates, listCandidates, listBrowseRoot, listTemplates, listTemplateUsage,
    parameterHistory, saveParameters, capabilities, uploadOriginals,
  }

  // Opening the panel is what asks for the catalogs, so the product-code list
  // is not refetched on every render of the composer row.
  useEffect(() => {
    if (!panelOpen) {
      setTemplateRequest(0)
      setTemplates(null)
      return
    }
    setCodeRequest(current => current.seq === 0 ? { seq: 1, force: false } : current)
  }, [panelOpen])

  useEffect(() => {
    if (!panelOpen || hostCapabilities !== null) return
    let cancelled = false
    void listing.current.capabilities().then(
      (next) => { if (!cancelled) setHostCapabilities(next) },
      (_reason: unknown) => { /* Hosts without capabilities retain the shared-drive controls. */ },
    )
    return () => { cancelled = true }
  }, [panelOpen, hostCapabilities])

  useEffect(() => {
    if (codeRequest.seq === 0) return
    folderGeneration.current++
    let cancelled = false
    setCandidatesLoading(true)
    setCandidatesError(null)
    let pending: Promise<ProductPipelineListCandidatesValue>
    if (codeRequest.query !== undefined) {
      pending = listing.current.listCandidates(codeRequest.force, codeRequest.folder, codeRequest.query)
    } else if (codeRequest.folder === undefined) {
      pending = listing.current.listCandidates(codeRequest.force)
    } else {
      pending = listing.current.listCandidates(codeRequest.force, codeRequest.folder)
    }
    void pending.then(
      (next) => {
        if (cancelled) return
        setCatalog(next)
        setBrowseFolders(next.browseFolders)
        setBrowseRootLabels(next.browseRootLabels ?? [])
        setCandidatesLoading(false)
      },
      (reason: unknown) => {
        if (cancelled) return
        setCatalog(null)
        setCandidatesError(failureMessage(reason))
        setCandidatesLoading(false)
      },
    )
    return () => { cancelled = true }
  }, [codeRequest])

  // Templates are only asked for once a branch that needs one is on screen;
  // `main-sku` never blocks on the template catalog, and the pending range the
  // panel holds is what decides that.
  useEffect(() => {
    if (templateRequest === 0) return
    let cancelled = false
    setTemplatesLoading(true)
    setTemplatesError(null)
    const pending = templateRequest === 1 ? listing.current.listTemplates() : listing.current.listTemplates(true)
    setTemplateUses(null)
    setTemplateUsesAggregated(false)
    void pending.then(
      (next) => {
        if (cancelled) return
        setTemplates(next)
        setTemplatesLoading(false)
        // The verified template catalog is usable immediately. Usage is
        // secondary information and must not hold the picker behind a slow
        // tenant aggregation query.
        void listing.current.listTemplateUsage().then((uses) => {
          if (cancelled) return
          setTemplateUses(uses.counts)
          setTemplateUsesAggregated(uses.aggregated)
        }, (_reason: unknown) => {
          if (cancelled) return
          setTemplateUses(null)
          setTemplateUsesAggregated(false)
        })
      },
      (reason: unknown) => {
        if (cancelled) return
        setTemplates(null)
        setTemplateUses(null)
        setTemplateUsesAggregated(false)
        setTemplatesError(failureMessage(reason))
        setTemplatesLoading(false)
      },
    )
    return () => { cancelled = true }
  }, [templateRequest])

  // Leaving the mode closes the panel with it, and so does a stale render that
  // never actually engaged it — hence the previous-state guard rather than a
  // plain `!active` check.
  useEffect(() => {
    if (active) {
      wasActive.current = true
      return
    }
    if (!wasActive.current) return
    wasActive.current = false
    setPanelOpen(false)
    setReleaseRequest(null)
  }, [active])

  // Closing the panel hands the keyboard back to the chip entry; an outside
  // press does not, because the pointer already picked its own target.
  useEffect(() => {
    if (panelOpen || !restoreFocus.current) return
    restoreFocus.current = false
    chipRef.current?.querySelector('button')?.focus()
  }, [panelOpen])

  // Leaving the mode outright unmounts the focused chip's own controls, so the
  // entry has to be re-focused once the idle chip is the one on screen.
  useEffect(() => {
    if (active || !restoreFocus.current) return
    restoreFocus.current = false
    chipRef.current?.querySelector('button')?.focus()
  }, [active])

  const dismiss = useCallback((handBack: boolean): void => {
    restoreFocus.current = handBack
    setReleaseRequest(null)
    setPanelOpen(false)
  }, [])
  const toggle = useCallback((): void => {
    if (panelOpen) setReleaseRequest(null)
    setPanelOpen(current => !current)
  }, [panelOpen])
  const closeChip = useCallback((): void => {
    restoreFocus.current = true
    setPanelOpen(false)
    setFocus(null)
  }, [setFocus])

  // Both are stable: the panel calls the first from an effect, and an unstable
  // identity there would turn "load it once" into a request per render.
  const ensureTemplates = useCallback((): void => {
    setTemplateRequest(current => current === 0 ? 1 : current)
  }, [])
  const refreshTemplates = useCallback((): void => {
    setTemplateRequest(current => current + 1)
  }, [])
  const refreshCandidates = useCallback((): void => {
    setCodeRequest(current => ({ ...current, seq: current.seq + 1, force: true }))
  }, [])
  const requestCandidates = useCallback((folder: string | null, query: string): void => {
    const cached = listing.current.getCachedCandidates(folder ?? undefined)
    const previous = query !== '' && catalogRef.current?.indexVersion === undefined ? catalogRef.current : null
    setCatalog(cached ?? previous)
    setCandidatesError(null)
    setCodeRequest(current => ({ seq: current.seq + 1, force: false,
      ...(folder === null ? {} : { folder }), ...(query === '' ? {} : { query }) }))
  }, [])

  // Indexed sources search all admitted folders in one request. Private roots retain folder-local scans.
  const listRoot = useCallback((label: string, relativePath: string, force = false) =>
    listing.current.listBrowseRoot(label, relativePath, force), [])
  const listAllCandidates = useCallback(async (
    folders: readonly string[], force: boolean, query: string,
  ): Promise<readonly ProductPipelineCandidate[]> => {
    const generation = ++searchGeneration.current
    setAllCandidatePage(null)
    const root = await listing.current.listCandidates(force, undefined, query)
    if (generation !== searchGeneration.current) return []
    if (root.indexVersion !== undefined) {
      setAllCandidatePage({ query, kind: 'root', cursor: root.nextCursor ?? null })
      return root.candidates
    }
    const catalogs = await Promise.all(folders.map(folder => listing.current.listCandidates(force, folder)))
    if (generation !== searchGeneration.current) return []
    const cursors: Record<string, string | null> = {}
    catalogs.forEach((catalog, index) => {
      const folder = folders[index]
      if (folder !== undefined) cursors[folder] = catalog.nextCursor ?? null
    })
    setAllCandidatePage(Object.values(cursors).some(cursor => cursor !== null)
      ? { query, kind: 'folders', cursors } : null)
    const merged = new Map<string, ProductPipelineCandidate>()
    for (const next of catalogs) {
      for (const candidate of next.candidates) merged.set(candidate.relativePath, candidate)
    }
    return [...merged.values()].sort((left, right) => left.relativePath.localeCompare(right.relativePath))
  }, [])

  const loadMoreCandidates = useCallback(async (folder: string | null, query: string): Promise<void> => {
    const current = catalog
    const cursor = current?.nextCursor
    const generation = folderGeneration.current
    if (cursor === undefined || candidatesLoading) return
    setCandidatesLoading(true)
    try {
      const next = await listing.current.listCandidates(false, folder ?? undefined, query, cursor)
      if (generation !== folderGeneration.current) return
      setCatalog((previous) => {
        if (previous !== current) return previous
        const merged = new Map((previous?.candidates ?? []).map(candidate => [candidate.relativePath, candidate]))
        for (const candidate of next.candidates) merged.set(candidate.relativePath, candidate)
        return { ...next, candidates: [...merged.values()] }
      })
      setCandidatesError(null)
    } catch (reason: unknown) {
      if (generation === folderGeneration.current) setCandidatesError(failureMessage(reason))
    } finally {
      if (generation === folderGeneration.current) setCandidatesLoading(false)
    }
  }, [candidatesLoading, catalog])

  const loadMoreAllCandidates = useCallback(async (query: string): Promise<readonly ProductPipelineCandidate[]> => {
    const state = allCandidatePage
    const generation = searchGeneration.current
    if (state === null || state.query !== query || candidatesLoading) return []
    if (state.kind === 'root') {
      if (state.cursor === null) return []
      const page = await listing.current.listCandidates(false, undefined, query, state.cursor)
      if (generation !== searchGeneration.current) return []
      setAllCandidatePage({ ...state, cursor: page.nextCursor ?? null })
      return page.candidates
    }
    const pending = Object.entries(state.cursors).filter(([, cursor]) => cursor !== null)
    const pages = await Promise.all(pending.map(async ([folder, cursor]) => [folder,
      await listing.current.listCandidates(false, folder, query, cursor ?? undefined)] as const))
    const cursors = { ...state.cursors }
    const merged = new Map<string, ProductPipelineCandidate>()
    for (const [folder, page] of pages) {
      cursors[folder] = page.nextCursor ?? null
      for (const candidate of page.candidates) merged.set(candidate.relativePath, candidate)
    }
    if (generation !== searchGeneration.current) return []
    setAllCandidatePage({ ...state, cursors })
    return [...merged.values()].sort((left, right) => {
      if (left.relativePath < right.relativePath) return -1
      if (left.relativePath > right.relativePath) return 1
      return 0
    })
  }, [allCandidatePage, candidatesLoading])

  const readParameterHistory = useCallback((request: ProductParameterHistoryRequest) => listing.current.parameterHistory(request), [])
  const upload = useCallback<ProductUploadFormProps['onUpload']>(
    (code, files, onProgress) => listing.current.uploadOriginals(code, files, onProgress), [])

  const confirm = useCallback(async (selection: ProductPipelineSelection): Promise<void> => {
    const { relativePath } = selection
    /* v8 ignore next -- the panel's primary action is disabled without a code */
    if (relativePath === null) return
    const template = rangeNeedsTemplate(selection.range)
      ? templates?.find(item => item.workflowId === selection.workflowId)
      : undefined
    const alwaysPresent = template?.parameterPage?.alwaysPresent === true
    const parameters = selection.parameters ?? (alwaysPresent ? EMPTY_PRODUCT_PARAMETERS : undefined)
    const parts = [t('prompt.range', { label: t(`range.${selection.range}`), range: selection.range })]
    if (template !== undefined) {
      parts.push(t('prompt.template', { name: template.name[language], workflowId: template.workflowId }))
    }
    if (parameters !== undefined) {
      await listing.current.saveParameters({ relativePath, parameters })
      if (alwaysPresent || selection.parameterPageEnabled !== false) {
        parts.push(t('prompt.parameters', { parameters: JSON.stringify(parameters) }))
      }
    }
    if (selection.colors) parts.push(t('color.prompt', { value: JSON.stringify(selection.colors) }))
    const text = productSetUserMessage(relativePath, parts.join('\n'))
    // Confirming is the only place the store moves: everything the panel
    // showed before this point was pending.
    setConfirmed(selection)
    actions.select(relativePath)
    actions.setRange(selection.range)
    actions.setTemplate(selection.workflowId)
    actions.setMainBackend(null)
    setParameterPageEnabled(alwaysPresent ? true : selection.parameterPageEnabled)
    inputActions.setDraft(text)
    lastFilled.current = text
    dismiss(true)
  }, [templates, t, language, actions, inputActions, dismiss])

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
  if (focusedId !== null && !active) return null

  const rangeLabel = t(`range.${range}`)
  // The idle chip only names the entry; the focused chip restates the
  // confirmed selection on its target segment, so an unopened chip stays clean.
  const summary = t('chip.label')
  const selectedFolder = catalog?.browseFolders.find(folder => selectedPath?.startsWith(`${folder}/`))
  let selectedCode: string | null
  if (selectedPath === null) selectedCode = null
  else if (selectedFolder === undefined) selectedCode = selectedPath
  else selectedCode = selectedPath.slice(selectedFolder.length + 1)
  const selectionText = selectedPath === null
    ? t('chip.summary.unset')
    : t('chip.summary.selection', { code: selectedCode, range: rangeLabel })

  return (
    <span ref={chipRef} className={css.anchor}>
      {active ? (
        <ModeChip focused>
          {/* The chip is the panel's opener in both its parts: the identity
              names the mode, the target repeats the confirmed selection. */}
          <ModeChip.Segment
            kind="identity"
            label={t('chip.edit.aria')}
            icon={<IconFolderOpenOutlineRegular size={14} />}
            onClick={toggle}
          >
            {t('chip.label')}
          </ModeChip.Segment>
          <ModeChip.Segment
            kind="target"
            label={t('chip.summary.aria', { summary: selectionText })}
            onClick={toggle}
          >
            {selectionText}
          </ModeChip.Segment>
          <ModeChip.Exit
            label={t('chip.close.aria')}
            onClick={closeChip}
          />
        </ModeChip>
      ) : (
        <ModeChip>
          <ModeChip.Segment
            kind="identity"
            label={t('chip.open.aria')}
            icon={<IconFolderOpenOutlineRegular size={14} />}
            onClick={activate}
          >
            {summary}
          </ModeChip.Segment>
        </ModeChip>
      )}
      {active && panelOpen && createPortal(
        <ProductPipelinePanel
          key={releaseRequest && releaseRequest.kind !== 'open' ? releaseRequest.templateId : undefined}
          readColors={readColors}
          readParameterHistory={readParameterHistory}
          upload={hostCapabilities?.upload ?? null}
          onUpload={upload}
          downloadRoute={hostCapabilities?.downloadRoute ?? null}
          originalPreviewRoute={hostCapabilities?.originalPreviewRoute ?? null}
          recordUiAction={recordUiAction}
          selection={{
            colors: confirmed && confirmed.relativePath === selectedPath && confirmed.range === range
              && confirmed.workflowId === workflowId && !releaseRequest ? confirmed.colors : undefined,
            relativePath: selectedPath,
            range: releaseRequest?.kind === 'template' || releaseRequest?.kind === 'example' ? releaseRequest.range : range,
            workflowId: releaseRequest?.kind === 'template' || releaseRequest?.kind === 'example'
              ? releaseRequest.templateId : workflowId,
            parameterPageEnabled,
          }}
          candidates={catalog?.candidates ?? null}
          browseFolders={browseFolders}
          browseRootLabels={browseRootLabels}
          onListBrowseRoot={listRoot}
          candidatesLoading={candidatesLoading}
          candidatesError={candidatesError}
          onRefreshCandidates={refreshCandidates}
          onRequestCandidates={requestCandidates}
          hasMoreCandidates={catalog?.nextCursor !== undefined}
          onLoadMoreCandidates={loadMoreCandidates}
          onListAllCandidates={listAllCandidates}
          hasMoreAllCandidates={allCandidatePage !== null && (allCandidatePage.kind === 'root'
            ? allCandidatePage.cursor !== null : Object.values(allCandidatePage.cursors).some(cursor => cursor !== null))}
          onLoadMoreAllCandidates={loadMoreAllCandidates}
          templates={templates}
          templateUses={templateUses}
          templateUsesAggregated={templateUsesAggregated}
          templatesLoading={templatesLoading}
          templatesError={templatesError}
          onRequestTemplates={ensureTemplates}
          onRefreshTemplates={refreshTemplates}
          draft={draft}
          lastFilled={lastFilled.current}
          releaseExample={releaseRequest?.kind === 'example'}
          onConfirm={confirm}
          onDismiss={dismiss}
          panelRef={panelRef}
          anchorRef={chipRef}
          t={t}
        />,
        document.body,
      )}
    </span>
  )
}
