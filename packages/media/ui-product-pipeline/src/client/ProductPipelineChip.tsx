import { useEffect, useMemo, useState } from 'react'
import {
  IconFolderOpenOutline16, IconRefreshOutline14, Menu, ModeChip, type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductPipelineCandidate } from '@deepseek-ai/dsh-product-pipeline/types'
import { PRODUCT_PIPELINE_TOOL_ID } from './constants.ts'
import { productSetUserMessage } from './prompt.ts'
import type { createProductPipelineStore } from './store.ts'
import css from './ProductPipelineChip.module.css'

/** Browser-side candidate listing with an in-memory cache for fast reopen. */
export interface ProductPipelineCandidateListing {
  /**
   * Return cached candidates when present and `force` is false; otherwise fetch.
   * @param force - when true, bypass the cache and replace it.
   */
  listCandidates: (force?: boolean) => Promise<readonly ProductPipelineCandidate[]>
  /** Last successful listing, or `null` before the first fetch completes. */
  getCachedCandidates: () => readonly ProductPipelineCandidate[] | null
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

/**
 * The product-set composer tool chip. Focused, its target segment opens the
 * network-drive product-code picker; choosing one writes the product-set
 * prompt into the composer draft and leaves the code on the chip so it can be
 * changed without leaving the mode.
 */
export function ProductPipelineChip({
  useStore, actions, inputActions, useToolFocus, useToolRoster,
  listCandidates, getCachedCandidates, setFocus, t,
}: ProductPipelineChipProps) {
  const focusedId = useToolFocus(id => id)
  const tools = useToolRoster(list => list)
  const active = focusedId === PRODUCT_PIPELINE_TOOL_ID
  const selectedPath = useStore(state => state.selectedPath)
  const [open, setOpen] = useState(false)
  const [candidates, setCandidates] = useState<readonly ProductPipelineCandidate[] | null>(
    () => getCachedCandidates(),
  )
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const cached = getCachedCandidates()
    if (cached !== null) {
      setCandidates(cached)
      setError(null)
      setLoading(false)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    void listCandidates().then(
      (next) => {
        if (cancelled) return
        setCandidates(next)
        setLoading(false)
      },
      (reason: unknown) => {
        if (cancelled) return
        setCandidates([])
        setError(reason instanceof Error ? reason.message : String(reason))
        setLoading(false)
      },
    )
    return () => { cancelled = true }
  }, [open, getCachedCandidates, listCandidates])

  const filtered = useMemo(() => {
    if (candidates === null) return null
    const needle = query.trim().toLowerCase()
    if (needle === '') return candidates
    return candidates.filter(candidate => candidate.relativePath.toLowerCase().includes(needle))
  }, [candidates, query])

  // Another composer tool holds the row: it renders alone, so this entry
  // contributes nothing until focus returns to null.
  if (focusedId !== null && !active) return null

  if (!active) {
    return (
      <ModeChip>
        <ModeChip.Segment
          kind="identity"
          label={t('chip.open.aria')}
          icon={<IconFolderOpenOutline16 />}
          onClick={() => { setFocus(PRODUCT_PIPELINE_TOOL_ID) }}
        >
          {t('chip.label')}
        </ModeChip.Segment>
      </ModeChip>
    )
  }

  const refresh = (): void => {
    setLoading(true)
    setError(null)
    void listCandidates(true).then(
      (next) => {
        setCandidates(next)
        setLoading(false)
      },
      (reason: unknown) => {
        setCandidates([])
        setError(reason instanceof Error ? reason.message : String(reason))
        setLoading(false)
      },
    )
  }

  const select = (relativePath: string): void => {
    actions.select(relativePath)
    inputActions.setDraft(productSetUserMessage(relativePath))
    setOpen(false)
  }

  // One status row stands in for the list while there is nothing to pick:
  // loading, a failed listing, an empty drive, or a query that matched none.
  const statusRow = ((): MenuEntry | undefined => {
    if (loading) return { id: 'status', label: t('picker.loading'), disabled: true }
    if (error !== null) return { id: 'status', label: t('picker.failed', { reason: error }), disabled: true }
    if (candidates !== null && candidates.length === 0) {
      return { id: 'status', label: t('picker.empty'), disabled: true }
    }
    if (filtered !== null && filtered.length === 0) {
      return { id: 'status', label: t('picker.noMatch', { query: query.trim() }), disabled: true }
    }
    return undefined
  })()

  const items: MenuEntry[] = statusRow !== undefined
    ? [statusRow]
    : (filtered ?? []).map(candidate => ({
      id: candidate.relativePath,
      label: (
        <span className={css.row}>
          <span className={css.path}>{candidate.relativePath}</span>
          <span className={css.status}>
            {candidate.hasPublishedOutput ? t('picker.status.output') : t('picker.status.pending')}
          </span>
        </span>
      ),
    }))

  return (
    <ModeChip focused>
      <ModeChip.Back
        label={t('chip.switch.aria')}
        items={tools.map(tool => ({ id: tool.id, label: tool.label }))}
        selectedId={PRODUCT_PIPELINE_TOOL_ID}
        onSelect={setFocus}
      />
      <ModeChip.Segment kind="identity" label={t('chip.label')} icon={<IconFolderOpenOutline16 />}>
        {t('chip.label')}
      </ModeChip.Segment>
      <Menu
        open={open}
        portal
        side="top"
        selectedId={selectedPath ?? undefined}
        items={items}
        header={(
          <div className={css.header}>
            <input
              className={css.search}
              type="search"
              value={query}
              placeholder={t('picker.search.placeholder')}
              aria-label={t('picker.search.aria')}
              autoComplete="off"
              onChange={(event) => { setQuery(event.target.value) }}
            />
            <button
              type="button"
              className={css.refresh}
              aria-label={t('picker.refresh')}
              disabled={loading}
              onClick={refresh}
            >
              <IconRefreshOutline14 />
            </button>
          </div>
        )}
        onSelect={select}
        onClose={() => { setOpen(false) }}
        anchor={(
          <ModeChip.Segment
            kind="target"
            label={t('picker.aria')}
            expanded={open}
            onClick={() => { setOpen(current => !current) }}
          >
            {selectedPath ?? t('picker.choose')}
          </ModeChip.Segment>
        )}
      />
      <ModeChip.Exit
        label={t('chip.close.aria')}
        onClick={() => {
          setOpen(false)
          setFocus(null)
        }}
      />
    </ModeChip>
  )
}
