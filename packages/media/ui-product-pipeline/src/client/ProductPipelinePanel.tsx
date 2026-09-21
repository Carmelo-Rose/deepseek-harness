/**
 * The product-set configuration panel: one surface holding the product code,
 * the deliverable range, and the detail template, confirmed as a whole.
 *
 * It is a viewport-centered dialog, not a menu: the choices form one document
 * with its own validation, so it declares dialog semantics and leaves the
 * shared `Menu`'s arrow-key and Tab arbitration to the menus that need it.
 * Every value it holds is pending — the chip persists the confirmed selection
 * and nothing else, so dismissing the panel (cancel, Escape, or an outside
 * press) restores the last confirmation.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client/ProductPipelinePanel
 */

import { useEffect, useId, useMemo, useState, type MutableRefObject, type ReactNode } from 'react'
import {
  Button, IconCloseOutline16, IconRefreshOutline14, ImageLightbox,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  ProductPipelineCandidate, ProductPipelineRange, ProductTemplateChoice,
} from '@deepseek-ai/dsh-product-pipeline/types'
import css from './ProductPipelinePanel.module.css'

/** The three choices the panel edits and the chip confirms as one. */
export interface ProductPipelineSelection {
  /** Product folder relative to `sourceRoot`, or null before the first pick. */
  relativePath: string | null
  /** Deliverable branch; the internal id never changes with the label. */
  range: ProductPipelineRange
  /** Detail template bundle, or null when none is confirmed. */
  workflowId: string | null
}

/** Deliverable branches offered by the range group, in reading order. */
export const RANGE_IDS: readonly ProductPipelineRange[] = ['main-sku', 'images', 'all']

/** Branches that consume a detail template; `main-sku` never does. */
export const TEMPLATE_RANGES: readonly ProductPipelineRange[] = ['images', 'all']

/** Whether a branch needs a template at all. */
export function rangeNeedsTemplate(range: ProductPipelineRange): boolean {
  return TEMPLATE_RANGES.includes(range)
}

/**
 * Whether one template can serve one branch.
 * @param template - catalog row under test.
 * @param range - branch the panel currently edits.
 * @returns true when the run would accept this pair.
 */
export function templateServesRange(template: ProductTemplateChoice, range: ProductPipelineRange): boolean {
  return template.supportedRanges.includes(range)
}

/** What the panel knows about one product folder's category. */
export interface ProductPipelineCategoryState {
  /** `pending` while the Host is still answering for this folder. */
  readonly status: 'pending' | 'resolved'
  /** Taxonomy id matching `ProductTemplateChoice.category.id`, or null. */
  readonly category: string | null
  /** Why no category was named, when the Host or the transport said. */
  readonly reason: string | null
}

/** Panel props: the confirmed selection, both catalogs, and the draft guard. */
export interface ProductPipelinePanelProps {
  /** Confirmed selection the panel opens on; pending edits never come from here. */
  selection: ProductPipelineSelection
  /** Product-code catalog, owned by the chip so it survives reopening. */
  candidates: readonly ProductPipelineCandidate[] | null
  candidatesLoading: boolean
  candidatesError: string | null
  onRefreshCandidates: () => void
  /** Template catalog, owned by the chip for the same reason. */
  templates: readonly ProductTemplateChoice[] | null
  templatesLoading: boolean
  templatesError: string | null
  /**
   * Ask the owner to load the catalog if it has not asked yet. The panel knows
   * when a template is on screen; the owner is the one that keeps the cache.
   */
  onRequestTemplates: () => void
  /** Re-read the catalog, replacing whatever is cached. */
  onRefreshTemplates: () => void
  /**
   * Category verdicts by product folder, owned by the chip so switching back
   * to a folder already classified narrows the shelves with no round trip.
   */
  categories: Readonly<Record<string, ProductPipelineCategoryState>>
  /**
   * Ask the owner to classify one product folder if it has not asked yet. The
   * panel knows which folder is pending; the owner keeps the verdicts.
   */
  onRequestCategory: (relativePath: string) => void
  /** Live composer draft, read through `useInput` by the chip. */
  draft: string
  /** The exact draft this chip last wrote; equal means the draft is still ours. */
  lastFilled: string | null
  /** Persist the confirmed selection and write the draft. */
  onConfirm: (selection: ProductPipelineSelection) => void
  /**
   * Discard the pending edits and leave the panel.
   * @param restoreFocus - true when the keyboard should return to the chip
   *   entry (cancel, Escape, confirm); false for an outside press, where the
   *   pointer already chose its own target.
   */
  onDismiss: (restoreFocus: boolean) => void
  /** The panel element itself, used as the dismiss root. */
  panelRef: MutableRefObject<HTMLDivElement | null>
  /** The chip that opened the panel: pressing it toggles, it never dismisses. */
  anchorRef: MutableRefObject<HTMLElement | null>
  t: TranslateNS<'productPipeline'>
}

/**
 * Render the configuration panel.
 * @param props - see {@link ProductPipelinePanelProps}.
 * @returns the centered dialog surface.
 */
export function ProductPipelinePanel({
  selection, candidates, candidatesLoading, candidatesError, onRefreshCandidates,
  templates, templatesLoading, templatesError,
  draft, lastFilled, onConfirm, onDismiss, onRequestTemplates, onRefreshTemplates,
  categories, onRequestCategory,
  panelRef, anchorRef, t,
}: ProductPipelinePanelProps) {
  const groupName = useId()
  const [path, setPath] = useState(selection.relativePath)
  const [range, setRange] = useState(selection.range)
  const [workflowId, setWorkflowId] = useState(selection.workflowId)
  const [query, setQuery] = useState('')
  const [replaceOpen, setReplaceOpen] = useState(false)
  // A branch change can strand the stored template; the notice explains the
  // emptied picker instead of leaving the operator guessing.
  const [resetRange, setResetRange] = useState<ProductPipelineRange | null>(null)
  const [enlarged, setEnlarged] = useState<ProductTemplateChoice | null>(null)
  // The category narrows the shelves; it never removes the operator's ability
  // to reach a template, so the widening is one press away and never sticky
  // across product codes.
  const [showAllTemplates, setShowAllTemplates] = useState(false)
  const language = t('template.language') === 'zh' ? 'zh' : 'en'
  const needsTemplate = rangeNeedsTemplate(range)
  const chosen = templates?.find(item => item.workflowId === workflowId)
  const category = path === null ? undefined : categories[path]
  const categoryId = category?.status === 'resolved' ? category.category : null

  // The template is never swapped for another one: a branch the stored
  // template cannot serve clears it and says so, which is the one behavior a
  // silent substitution would otherwise hide. `main-sku` needs no template at
  // all, so switching there keeps the stored one for the way back.
  useEffect(() => {
    if (!needsTemplate || workflowId === null || templates === null) return
    const stored = templates.find(item => item.workflowId === workflowId)
    if (stored !== undefined && templateServesRange(stored, range)) return
    setWorkflowId(null)
    setResetRange(range)
  }, [needsTemplate, range, templates, workflowId])

  // The template catalog is read only once a branch that needs one is on
  // screen — the pending range decides that, not the confirmed one.
  useEffect(() => {
    if (needsTemplate) onRequestTemplates()
  }, [needsTemplate, onRequestTemplates])

  // Classifying is only worth a round trip once a branch that reads templates
  // is on screen: `main-sku` never shows a shelf to narrow.
  useEffect(() => {
    if (needsTemplate && path !== null) onRequestCategory(path)
  }, [needsTemplate, onRequestCategory, path])

  // A different product code asks its own question, so the widening it may
  // have needed does not carry over to the next one.
  useEffect(() => {
    setShowAllTemplates(false)
  }, [path])

  /**
   * Shelves this product code's category can use, or null when no category is
   * known. An empty match is treated as no match: a category whose shelf the
   * catalog no longer carries must not empty the picker.
   */
  const matched = useMemo(() => {
    if (categoryId === null || templates === null) return null
    const rows = templates.filter(item => item.category.id === categoryId)
    return rows.length === 0 ? null : rows
  }, [categoryId, templates])

  const narrowed = matched !== null && !showAllTemplates
  const shown = narrowed ? matched : templates

  // The localized shelf label comes from the catalog rather than from a
  // dictionary: the template bundles own their category names, and the picker
  // must not invent a second spelling of one.
  const categoryLabel = matched?.[0]?.category[language] ?? categoryId

  // A stored template the new category hides would otherwise vanish without
  // explanation. Widening keeps it on screen and says what happened, which is
  // the same stance the range reset takes: never a silent substitution.
  useEffect(() => {
    if (workflowId === null || categoryId === null || templates === null) return
    const stored = templates.find(item => item.workflowId === workflowId)
    if (stored === undefined || stored.category.id === categoryId) return
    setShowAllTemplates(true)
  }, [categoryId, templates, workflowId])

  // The panel is a dialog: take the keyboard on open, and treat Escape as a
  // dismissal. The enlarged preview owns Escape while it is showing — its own
  // handler closes the lightbox, and the panel stays where it was.
  useEffect(() => {
    panelRef.current?.focus()
  }, [panelRef])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || enlarged !== null) return
      if (replaceOpen) {
        setReplaceOpen(false)
        return
      }
      onDismiss(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [enlarged, onDismiss, replaceOpen])

  // An outside press dismisses, and a preview opened on top of the panel is
  // not "outside": while the lightbox is up the guard steps aside so clicking
  // the enlarged image does not tear the panel down behind it. The chip counts
  // as inside too — pressing it toggles the panel rather than dismissing it.
  useDismissOnOutsidePointer(panelRef, enlarged === null, () => { onDismiss(false) }, anchorRef)

  const filtered = useMemo(() => {
    if (candidates === null) return null
    const needle = query.trim().toLowerCase()
    if (needle === '') return candidates
    return candidates.filter(candidate => candidate.relativePath.toLowerCase().includes(needle))
  }, [candidates, query])

  // What still blocks the primary action, named rather than merely disabled.
  const missing = ((): string | null => {
    const codeMissing = path === null
    const templateMissing = needsTemplate && (chosen === undefined || !templateServesRange(chosen, range))
    if (codeMissing && templateMissing) return t('panel.missing.both')
    if (codeMissing) return t('panel.missing.code')
    if (templateMissing) return t('panel.missing.template')
    if (needsTemplate && templatesLoading) return t('template.loading')
    return null
  })()

  useEffect(() => {
    setReplaceOpen(false)
  }, [path, range, workflowId, draft, templates, templatesLoading])

  const commit = (): void => {
    if (missing !== null) return
    onConfirm({ relativePath: path, range, workflowId })
  }

  const fill = (): void => {
    if (missing !== null) return
    // The composer is ours to overwrite only while it is empty or still holds
    // exactly what this chip wrote. Anything else is the operator's text, and
    // replacing it is their decision to make explicitly — never inferred from
    // comparing strings they typed.
    if (draft !== '' && draft !== lastFilled) {
      setReplaceOpen(true)
      return
    }
    commit()
  }

  const codeRows = ((): ReactNode => {
    if (candidatesError !== null) {
      return (
        <div className={css.failure} role="alert">
          <p className={css.note}>{t('picker.failed', { reason: candidatesError })}</p>
          <Button size="sm" variant="outline" onClick={onRefreshCandidates}>{t('picker.retry')}</Button>
        </div>
      )
    }
    if (candidates === null) return <p className={css.note}>{t('picker.loading')}</p>
    if (candidates.length === 0) return <p className={css.note}>{t('picker.empty')}</p>
    if (filtered !== null && filtered.length === 0) {
      return <p className={css.note}>{t('picker.noMatch', { query: query.trim() })}</p>
    }
    return (filtered ?? []).map(candidate => (
      <label key={candidate.relativePath} className={css.codeRow} data-selected={candidate.relativePath === path || undefined}>
        <input
          className={css.radio}
          type="radio"
          name={`${groupName}-code`}
          checked={candidate.relativePath === path}
          onChange={() => { setPath(candidate.relativePath) }}
        />
        <span className={css.codeText}>
          <span className={css.codePath}>{candidate.relativePath}</span>
          <span className={css.status}>
            <span className={css.statusDot} data-state={candidate.hasPublishedOutput ? 'output' : 'pending'} />
            {candidate.hasPublishedOutput ? t('picker.status.output') : t('picker.status.pending')}
          </span>
        </span>
      </label>
    ))
  })()

  /**
   * One line above the shelves saying why they look the way they do, and the
   * control that widens or re-narrows them. Nothing here blocks the operator:
   * an unclassified code simply says so and leaves every shelf on screen.
   */
  const categoryNotice = ((): ReactNode => {
    if (path === null || templatesError !== null || templates === null) return null
    if (category?.status === 'pending') {
      return <p className={css.category} role="status">{t('category.pending')}</p>
    }
    if (category === undefined) return null
    if (categoryLabel === null || matched === null) {
      return <p className={css.category} role="status">{t('category.unknown')}</p>
    }
    return (
      <p className={css.category} role="status">
        <span>{t(narrowed ? 'category.filtered' : 'category.widened', { label: categoryLabel })}</span>
        <button
          type="button"
          className={css.categoryAction}
          onClick={() => { setShowAllTemplates(current => !current) }}
        >
          {t(narrowed ? 'category.showAll' : 'category.showMatched', { label: categoryLabel })}
        </button>
      </p>
    )
  })()

  const templateRows = ((): ReactNode => {
    if (templatesError !== null) {
      return (
        <div className={css.failure} role="alert">
          <p className={css.note}>{t('template.failed', { reason: templatesError })}</p>
          <Button size="sm" variant="outline" onClick={onRefreshTemplates}>{t('template.retry')}</Button>
        </div>
      )
    }
    if (templates === null || shown === null) return <p className={css.note}>{t('template.loading')}</p>
    if (templates.length === 0) return <p className={css.note}>{t('template.empty')}</p>
    const rows: ReactNode[] = []
    let shelf: string | null = null
    for (const template of shown) {
      const next = `${template.brand.id}|${template.category.id}`
      if (next !== shelf) {
        rows.push(
          <p key={`shelf-${next}`} className={css.shelf}>
            {t('template.group', { brand: template.brand[language], category: template.category[language] })}
          </p>,
        )
        shelf = next
      }
      const serves = templateServesRange(template, range)
      const name = template.name[language]
      rows.push(
        <div key={template.workflowId} className={css.templateCard}
          data-selected={template.workflowId === workflowId || undefined} data-disabled={!serves || undefined}>
          <button
            type="button"
            className={css.previewButton}
            aria-label={t('template.preview.aria', { name })}
            disabled={!serves}
            onClick={() => { setEnlarged(template) }}
          >
            <img className={css.preview} src={template.preview} alt={name} />
          </button>
          <label className={css.templateBody} data-selected={template.workflowId === workflowId || undefined}>
            <input
              className={css.radio}
              type="radio"
              name={`${groupName}-template`}
              checked={template.workflowId === workflowId}
              disabled={!serves}
              onChange={() => {
                setWorkflowId(template.workflowId)
                setResetRange(null)
              }}
            />
            <span className={css.templateText}>
              <strong className={css.templateName}>{name}</strong>
              <span className={css.templateDesc}>{template.description[language]}</span>
              {!serves && (
                <span className={css.templateReason}>{t('template.disabled', { label: t(`range.${range}`) })}</span>
              )}
            </span>
          </label>
        </div>,
      )
    }
    return rows
  })()

  return (
    <div
      ref={panelRef}
      className={css.panel}
      role="dialog"
      aria-label={t('panel.aria')}
      tabIndex={-1}
    >
      <div className={css.head}>
        <strong className={css.title}>{t('panel.title')}</strong>
        <button
          type="button"
          className={css.iconButton}
          aria-label={t('panel.close')}
          onClick={() => { onDismiss(true) }}
        >
          <IconCloseOutline16 size={14} />
        </button>
      </div>
      <div className={css.body}>
        <section className={`${css.section} ${css.codePane}`}>
          <div className={css.sectionHead}>
            <span className={css.sectionTitle}>{t('panel.section.code')}</span>
            <span className={css.searchRow}>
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
                className={css.iconButton}
                aria-label={t('picker.refresh')}
                disabled={candidatesLoading}
                onClick={onRefreshCandidates}
              >
                <IconRefreshOutline14 />
              </button>
            </span>
          </div>
          <div className={css.codeList} role="radiogroup" aria-label={t('picker.aria')}>{codeRows}</div>
        </section>
        <div className={css.cfgPane}>
          <section className={css.section}>
            <div className={css.sectionHead}>
              <span className={css.sectionTitle}>{t('panel.section.range')}</span>
            </div>
            <div className={css.ranges} role="radiogroup" aria-label={t('range.aria')}>
              {RANGE_IDS.map(id => (
                <label key={id} className={css.rangeCard} data-selected={id === range || undefined}>
                  <input
                    className={css.radio}
                    type="radio"
                    name={`${groupName}-range`}
                    checked={id === range}
                    onChange={() => { setRange(id) }}
                  />
                  <span className={css.rangeText}>
                    <strong className={css.rangeName}>{t(`range.${id}`)}</strong>
                    <span className={css.rangeHint}>{t(`range.${id}.hint`)}</span>
                  </span>
                </label>
              ))}
            </div>
          </section>
          <section className={css.section}>
            <div className={css.sectionHead}>
              <span className={css.sectionTitle}>{t('panel.section.template')}</span>
              {needsTemplate && (
                <button
                  type="button"
                  className={css.iconButton}
                  aria-label={t('template.refresh')}
                  disabled={templatesLoading}
                  onClick={onRefreshTemplates}
                >
                  <IconRefreshOutline14 />
                </button>
              )}
            </div>
            {needsTemplate ? (
              <>
                {resetRange !== null && (
                  <p className={css.reset} role="status">
                    {t('range.reset', { label: t(`range.${resetRange}`) })}
                  </p>
                )}
                {categoryNotice}
                <div className={css.tplGrid} role="radiogroup" aria-label={t('template.aria')}>{templateRows}</div>
              </>
            ) : (
              // The section never leaves the layout: a range that reads no
              // template shows why the shelf is empty instead of tearing the
              // panel's height out from under the operator.
              <div className={css.guide}>
                <strong className={css.guideTitle}>{t('template.guide.title')}</strong>
                <span className={css.guideDesc}>{t('template.guide.desc')}</span>
              </div>
            )}
          </section>
        </div>
      </div>
      <div className={css.footer}>
        {missing !== null ? (
          <span className={css.missing} role="status">{missing}</span>
        ) : (
          <span className={css.summary} role="status">
            {[path, t(`range.${range}`), needsTemplate && chosen !== undefined ? chosen.name[language] : null]
              .filter((part): part is string => part !== null)
              .join(' · ')}
          </span>
        )}
        {replaceOpen ? (
          <div className={css.replace}>
            <span className={css.replaceBody}>{t('panel.replace.body')}</span>
            <Button size="sm" variant="ghost" onClick={() => { setReplaceOpen(false) }}>
              {t('panel.cancel')}
            </Button>
            <Button size="sm" variant="primary" disabled={missing !== null} onClick={commit}>{t('panel.replace.accept')}</Button>
          </div>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={() => { onDismiss(true) }}>
              {t('panel.cancel')}
            </Button>
            <Button size="sm" variant="primary" disabled={missing !== null} onClick={fill}>
              {t('panel.fill')}
            </Button>
          </>
        )}
      </div>
      {enlarged !== null && (
        <ImageLightbox
          src={enlarged.preview}
          alt={enlarged.name[language]}
          labels={{ dialog: t('template.preview.dialog'), close: t('template.preview.close') }}
          onClose={() => { setEnlarged(null) }}
        />
      )}
    </div>
  )
}
