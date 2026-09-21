import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconFolderOpenOutline16, ModeChip, useAnchoredPosition } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  ProductPipelineCandidate, ProductPipelineResolveCategoryValue, ProductTemplateChoice,
} from '@deepseek-ai/dsh-product-pipeline/types'
import { PRODUCT_PIPELINE_TOOL_ID } from './constants.ts'
import { productSetUserMessage } from './prompt.ts'
import {
  ProductPipelinePanel,
  type ProductPipelineCategoryState,
  type ProductPipelineSelection,
} from './ProductPipelinePanel.tsx'
import type { createProductPipelineStore } from './store.ts'
import css from './ProductPipelineChip.module.css'

/** Browser-side candidate listing with an in-memory cache for fast reopen. */
export interface ProductPipelineCandidateListing {
  /** Fetch the verified template catalog and its inline previews. */
  listTemplates: () => Promise<readonly ProductTemplateChoice[]>
  /**
   * Return cached candidates when present and `force` is false; otherwise fetch.
   * @param force - when true, bypass the cache and replace it.
   */
  listCandidates: (force?: boolean) => Promise<readonly ProductPipelineCandidate[]>
  /** Last successful listing, or `null` before the first fetch completes. */
  getCachedCandidates: () => readonly ProductPipelineCandidate[] | null
  /**
   * Classify one product folder, or read its remembered verdict. The Host
   * spends at most one vendor call per folder, so this is safe to call every
   * time a product code is selected.
   */
  resolveCategory: (relativePath: string) => Promise<ProductPipelineResolveCategoryValue>
}

/** Injected face of the product-pipeline chip. */
export interface ProductPipelineChipInjected extends ProductPipelineCandidateListing {
  /** Take or release the composer tool focus for this entry. */
  setFocus: (id: string | null) => void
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

/**
 * Fold the listing's remembered categories into what the chip already knows.
 *
 * A candidate arrives without a category when the Host has never classified
 * it, which is not the same as "classified into nothing" — only a row that
 * names one seeds a verdict. An answer already on screen wins, but a folder
 * still waiting for one does not: a listing that lands mid-flight should
 * narrow the shelves now rather than hold them behind the slower request.
 * @param current - verdicts the chip holds.
 * @param candidates - the listing that just arrived.
 * @returns the same object when nothing was added, so React can skip a render.
 */
function seedCategories(
  current: Readonly<Record<string, ProductPipelineCategoryState>>,
  candidates: readonly ProductPipelineCandidate[],
): Readonly<Record<string, ProductPipelineCategoryState>> {
  let next: Record<string, ProductPipelineCategoryState> | undefined
  for (const candidate of candidates) {
    const category = candidate.category
    if (category === undefined || current[candidate.relativePath]?.status === 'resolved') continue
    next ??= { ...current }
    next[candidate.relativePath] = { status: 'resolved', category, reason: null }
  }
  return next ?? current
}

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
  listCandidates, getCachedCandidates, listTemplates, resolveCategory, setFocus, t,
}: ProductPipelineChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === PRODUCT_PIPELINE_TOOL_ID
  const selectedPath = useStore(state => state.selectedPath)
  const range = useStore(state => state.range ?? 'main-sku')
  const workflowId = useStore(state => state.workflowId ?? null)
  // The composer draft decides whether filling it needs an explicit
  // confirmation; the chip never guesses at edits it did not make.
  const draft = useInput(state => state.draft)
  const language = t('template.language') === 'zh' ? 'zh' : 'en'

  const [panelOpen, setPanelOpen] = useState(false)
  const [candidates, setCandidates] = useState<readonly ProductPipelineCandidate[] | null>(
    () => getCachedCandidates(),
  )
  const [candidatesLoading, setCandidatesLoading] = useState(false)
  const [candidatesError, setCandidatesError] = useState<string | null>(null)
  // Category verdicts by product folder. They live here rather than in the
  // panel so reopening the panel, or stepping back to a code already
  // classified, narrows the shelves without another round trip.
  const [categories, setCategories] = useState<Readonly<Record<string, ProductPipelineCategoryState>>>({})
  const [templates, setTemplates] = useState<readonly ProductTemplateChoice[] | null>(null)
  const [templatesLoading, setTemplatesLoading] = useState(false)
  const [templatesError, setTemplatesError] = useState<string | null>(null)
  // Fetch requests are counters, 0 meaning "never asked": a request runs its
  // fetch once, so re-renders never re-issue a call, and the refresh controls
  // re-issue one by bumping the counter.
  const [codeRequest, setCodeRequest] = useState<{ seq: number; force: boolean }>({ seq: 0, force: false })
  const [templateRequest, setTemplateRequest] = useState(0)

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
  // Folders this mount has already asked about, so repeated selections of one
  // product code cost one request rather than one per render.
  const categoryAsked = useRef(new Set<string>())

  const listing = useRef({ getCachedCandidates, listCandidates, listTemplates, resolveCategory })
  listing.current = { getCachedCandidates, listCandidates, listTemplates, resolveCategory }

  const position = useAnchoredPosition({
    open: active && panelOpen,
    anchorRef: chipRef,
    panelRef,
    side: 'top',
    gap: 8,
    margin: 16,
  })

  // Opening the panel is what asks for the catalogs, so the product-code list
  // is not refetched on every render of the composer row.
  useEffect(() => {
    if (!panelOpen) return
    setCodeRequest(current => current.seq === 0 ? { seq: 1, force: false } : current)
  }, [panelOpen])

  useEffect(() => {
    if (codeRequest.seq === 0) return
    let cancelled = false
    setCandidatesLoading(true)
    setCandidatesError(null)
    void listing.current.listCandidates(codeRequest.force).then(
      (next) => {
        if (cancelled) return
        setCandidates(next)
        // Verdicts the Host already remembers ride along with the listing, so
        // a code classified earlier narrows its shelves the moment it is
        // picked. Selecting it still asks: this seed is the remembered answer,
        // and only the ask re-reads `原图` to notice it has changed.
        setCategories(current => seedCategories(current, next))
        setCandidatesLoading(false)
      },
      (reason: unknown) => {
        if (cancelled) return
        setCandidates(null)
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
    void listing.current.listTemplates().then(
      (next) => {
        if (cancelled) return
        setTemplates(next)
        setTemplatesLoading(false)
      },
      (reason: unknown) => {
        if (cancelled) return
        setTemplates(null)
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

  const dismiss = (handBack: boolean): void => {
    restoreFocus.current = handBack
    setPanelOpen(false)
  }

  // Both are stable: the panel calls the first from an effect, and an unstable
  // identity there would turn "load it once" into a request per render.
  const ensureTemplates = useCallback((): void => {
    setTemplateRequest(current => current === 0 ? 1 : current)
  }, [])
  const refreshTemplates = useCallback((): void => {
    setTemplateRequest(current => current + 1)
  }, [])
  const refreshCandidates = useCallback((): void => {
    setCodeRequest(current => ({ seq: current.seq + 1, force: true }))
  }, [])

  // Stable for the same reason as the catalog requests: the panel calls it
  // from an effect keyed on the pending product code.
  const requestCategory = useCallback((relativePath: string): void => {
    if (categoryAsked.current.has(relativePath)) return
    categoryAsked.current.add(relativePath)
    // A seeded verdict stays on screen while its re-read is in flight; only a
    // code with nothing known yet shows the pending line.
    setCategories(current => current[relativePath] !== undefined
      ? current
      : { ...current, [relativePath]: { status: 'pending', category: null, reason: null } })
    void listing.current.resolveCategory(relativePath).then(
      (value) => {
        setCategories(current => ({
          ...current,
          [relativePath]: {
            status: 'resolved',
            category: value.category ?? null,
            reason: value.reason ?? null,
          },
        }))
      },
      (reason: unknown) => {
        // A failed classification is not a failed panel: the shelves widen and
        // the notice says no category is known.
        setCategories(current => ({
          ...current,
          [relativePath]: { status: 'resolved', category: null, reason: failureMessage(reason) },
        }))
      },
    )
  }, [])

  const confirm = (selection: ProductPipelineSelection): void => {
    const { relativePath } = selection
    /* v8 ignore next -- the panel's primary action is disabled without a code */
    if (relativePath === null) return
    // `main-sku` carries no detail template: the section is hidden and the
    // parameter is left out of the draft entirely.
    const template = selection.range === 'main-sku'
      ? undefined
      : templates?.find(item => item.workflowId === selection.workflowId)
    const parts = [t('prompt.range', { label: t(`range.${selection.range}`), range: selection.range })]
    if (template !== undefined) {
      parts.push(t('prompt.template', { name: template.name[language], workflowId: template.workflowId }))
    }
    const text = productSetUserMessage(relativePath, parts.join('\n'))
    // Confirming is the only place the store moves: everything the panel
    // showed before this point was pending.
    actions.select(relativePath)
    actions.setRange(selection.range)
    actions.setTemplate(selection.workflowId)
    inputActions.setDraft(text)
    lastFilled.current = text
    dismiss(true)
  }

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
  if (focusedId !== null && !active) return null

  const rangeLabel = t(`range.${range}`)
  const summary = selectedPath === null
    ? t('chip.label')
    : t('chip.summary', { code: selectedPath, range: rangeLabel })
  const selectionText = selectedPath === null
    ? t('chip.summary.unset')
    : t('chip.summary.selection', { code: selectedPath, range: rangeLabel })
  const toggle = (): void => { setPanelOpen(current => !current) }

  return (
    <span ref={chipRef} className={css.anchor}>
      {active ? (
        <ModeChip focused>
          {/* The chip is the panel's opener in both its parts: the identity
              names the mode, the target repeats the confirmed selection. */}
          <ModeChip.Segment
            kind="identity"
            label={t('chip.edit.aria')}
            icon={<IconFolderOpenOutline16 />}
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
            onClick={() => {
              restoreFocus.current = true
              setPanelOpen(false)
              setFocus(null)
            }}
          />
        </ModeChip>
      ) : (
        <ModeChip>
          <ModeChip.Segment
            kind="identity"
            label={t('chip.open.aria')}
            icon={<IconFolderOpenOutline16 />}
            onClick={() => {
              setPanelOpen(true)
              setFocus(PRODUCT_PIPELINE_TOOL_ID)
            }}
          >
            {summary}
          </ModeChip.Segment>
        </ModeChip>
      )}
      {active && panelOpen && createPortal(
        <ProductPipelinePanel
          selection={{ relativePath: selectedPath, range, workflowId }}
          candidates={candidates}
          candidatesLoading={candidatesLoading}
          candidatesError={candidatesError}
          onRefreshCandidates={refreshCandidates}
          templates={templates}
          templatesLoading={templatesLoading}
          templatesError={templatesError}
          onRequestTemplates={ensureTemplates}
          onRefreshTemplates={refreshTemplates}
          categories={categories}
          onRequestCategory={requestCategory}
          draft={draft}
          lastFilled={lastFilled.current}
          onConfirm={confirm}
          onDismiss={dismiss}
          panelRef={panelRef}
          anchorRef={chipRef}
          style={position}
          t={t}
        />,
        document.body,
      )}
    </span>
  )
}
