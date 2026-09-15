import { useEffect, useMemo, useState } from 'react'
import {
  IconFolderOpenOutline16, IconRefreshOutline14, Menu, ModeChip, type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerTool } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductPipelineCandidate, ProductPipelineRange, ProductTemplateChoice } from '@deepseek-ai/dsh-product-pipeline/types'
import { PRODUCT_PIPELINE_TOOL_ID } from './constants.ts'
import { productSetUserMessage } from './prompt.ts'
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

/** Deliverable branches offered by the range segment, in menu order. */
const RANGE_IDS = ['main-sku', 'images', 'all'] as const

/**
 * Lay the catalog out as brand and category shelves.
 *
 * The Host already sorted the catalog by the authored shelf order, so a shelf
 * heading opens wherever the brand or category id changes.
 * @param templates - verified catalog in Host order.
 * @param language - dictionary language selecting the localized labels.
 * @param t - locale accessor supplying the heading copy.
 * @returns headings, separators, and one row per template.
 */
function templateEntries(
  templates: readonly ProductTemplateChoice[],
  language: 'zh' | 'en',
  t: ProductPipelineChipProps['t'],
): MenuEntry[] {
  const entries: MenuEntry[] = []
  let shelf: string | null = null
  for (const template of templates) {
    const next = `${template.brand.id}|${template.category.id}`
    if (next !== shelf) {
      if (shelf !== null) entries.push({ type: 'separator', id: `separator-${next}` })
      entries.push({
        type: 'label',
        id: `shelf-${next}`,
        text: t('template.group', { brand: template.brand[language], category: template.category[language] }),
      })
      shelf = next
    }
    entries.push({
      id: template.workflowId,
      // The shelf heading already says which brand and category this row
      // serves, so the row carries the style name and what it costs to run.
      label: (
        <span className={css.template}>
          <img src={template.preview} alt={template.name[language]} className={css.preview} />
          <span className={css.templateText}>
            <strong>{template.name[language]}</strong>
            <small>{t('template.count', { paid: template.paidCount, information: template.informationCount })}</small>
          </span>
        </span>
      ),
    })
  }
  return entries
}

/**
 * The product-set composer tool chip. Focused, its target segment opens the
 * network-drive product-code picker; choosing one writes the product-set
 * prompt into the composer draft and leaves the code on the chip so it can be
 * changed without leaving the mode.
 */
export function ProductPipelineChip({
  useStore, actions, inputActions, useToolFocus,
  listCandidates, getCachedCandidates, listTemplates, setFocus, t,
}: ProductPipelineChipProps) {
  const focusedId = useToolFocus(id => id)
  const active = focusedId === PRODUCT_PIPELINE_TOOL_ID
  const selectedPath = useStore(state => state.selectedPath)
  const range = useStore(state => state.range ?? 'main-sku')
  const workflowId = useStore(state => state.workflowId)
  const [rangeOpen, setRangeOpen] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  const [templates, setTemplates] = useState<readonly ProductTemplateChoice[] | null>(null)
  const [templateRefresh, setTemplateRefresh] = useState(0)
  const [templateError, setTemplateError] = useState<string | null>(null)
  const language = t('template.language') === 'zh' ? 'zh' : 'en'
  // Falling back to the first row alone would preselect a template that cannot
  // serve the current range — an images-only bundle sorted first while the
  // range still reads 主图＋SKU.
  const selectedTemplate = templates?.find(template => template.workflowId === workflowId)
    ?? templates?.find(template => template.supportedRanges.includes(range))
    ?? templates?.[0]
  const [open, setOpen] = useState(false)
  const [candidates, setCandidates] = useState<readonly ProductPipelineCandidate[] | null>(
    () => getCachedCandidates(),
  )
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!active) return
    let cancelled = false
    void listTemplates().then((value) => {
      if (!cancelled) { setTemplates(value); setTemplateError(null) }
    }, (reason: unknown) => {
      if (!cancelled) setTemplateError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => { cancelled = true }
  }, [active, listTemplates, templateRefresh])

  const writeDraft = (folder: string | null, nextRange: ProductPipelineRange, template = selectedTemplate): void => {
    if (folder === null) return
    if (nextRange !== 'main-sku' && template === undefined) return
    const parts = [t('prompt.range', { label: t(`range.${nextRange}`), range: nextRange })]
    if (nextRange !== 'main-sku' && template !== undefined) {
      parts.push(t('prompt.template', { name: template.name[language], workflowId: template.workflowId }))
    }
    inputActions.setDraft(productSetUserMessage(folder, parts.join('\n')))
  }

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
    writeDraft(relativePath, range)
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
      <Menu
        open={rangeOpen}
        portal
        side="top"
        selectedId={range}
        items={RANGE_IDS.map((id) => {
          const offered = selectedTemplate === undefined
            ? id === 'main-sku'
            : selectedTemplate.supportedRanges.includes(id)
          return {
            id,
            label: offered ? t(`range.${id}`) : t('range.unsupported', { label: t(`range.${id}`) }),
            disabled: !offered,
          }
        })}
        onSelect={(id) => {
          const next = id as ProductPipelineRange
          actions.setRange(next)
          writeDraft(selectedPath, next)
          setRangeOpen(false)
          if (next !== 'main-sku') setTemplateOpen(true)
        }}
        onClose={() => { setRangeOpen(false) }}
        anchor={<ModeChip.Segment kind="target" label={t('range.aria')} expanded={rangeOpen}
          onClick={() => { setRangeOpen(value => !value) }}>{t(`range.${range}`)}</ModeChip.Segment>}
      />
      <Menu
        open={templateOpen}
        portal
        side="top"
        selectedId={selectedTemplate?.workflowId}
        header={<button type="button" className={css.refresh} aria-label={t('template.refresh')}
          onClick={() => { setTemplateRefresh(value => value + 1) }}><IconRefreshOutline14 /></button>}
        items={templateError !== null
          ? [{ id: 'error', label: t('template.failed', { reason: templateError }), disabled: true }]
          : templates === null ? [{ id: 'loading', label: t('template.loading'), disabled: true }]
            : templates.length === 0 ? [{ id: 'empty', label: t('template.empty'), disabled: true }]
              : templateEntries(templates, language, t)}
        onSelect={(id) => {
          const template = templates?.find(item => item.workflowId === id)
          if (template === undefined) return
          // A template that does not serve the current range carries the range
          // with it, so picking 围巾 from 主图＋SKU lands on its detail pages
          // instead of silently keeping a range the run would refuse.
          const next = template.supportedRanges.includes(range) ? range : template.supportedRanges[0] ?? range
          if (next !== range) actions.setRange(next)
          actions.setTemplate(id)
          writeDraft(selectedPath, next, template)
          setTemplateOpen(false)
        }}
        onClose={() => { setTemplateOpen(false) }}
        anchor={<ModeChip.Segment kind="target" label={t('template.aria')} expanded={templateOpen}
          onClick={() => { setTemplateOpen(value => !value) }}>
          {selectedTemplate?.name[language] ?? t('template.choose')}
        </ModeChip.Segment>}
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
