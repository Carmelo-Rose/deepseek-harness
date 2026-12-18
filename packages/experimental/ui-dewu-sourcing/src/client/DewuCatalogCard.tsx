/**
 * Interactive result card for one `alibaba_catalog` category listing.
 *
 * The card owns only the user choice. Its start action writes a normal
 * conversation message, leaving tool selection and execution with the Agent.
 * @module @deepseek-ai/dsh-experimental-ui-dewu-sourcing/client/DewuCatalogCard
 */

import { useState } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from './locales.ts'
import { dewuCatalogCardModel, type DewuCatalogCategory } from './catalog-card-model.ts'
import css from './DewuCatalogCard.module.css'

const LIMITS = [3, 5, 10, 20] as const

/** Browser callback consumed before the card sends its follow-up request. */
export interface DewuCatalogCardInjected {
  /** Release the composer chip so it does not amend the task-card message. */
  clearSourcingFocus: () => void
}

/** Props for the keyed `alibaba_catalog` tool card. */
export type DewuCatalogCardProps = ToolCallViewProps
  & InjectFace<DewuCatalogCardInjected>
  & PropsLocale<'dewuSourcing'>

/** Render the shared title and explicit lifecycle state for the card. */
function CardHeader({
  state, status, t,
}: {
  state: 'running' | 'ready' | 'error' | 'fallback'
  status: string
  t: DewuCatalogCardProps['t']
}) {
  const dot = state === 'running' ? 'ongoing' : state === 'ready' ? 'done' : state === 'error' ? 'error' : 'idle'
  return (
    <div className={css.header}>
      <StateDot state={dot} />
      <div>
        <h3 className={css.title}>{t('card.title')}</h3>
        <p className={css.status} aria-live="polite">{status}</p>
      </div>
    </div>
  )
}

/** Render a category choice with its optional catalog count. */
function CategoryButton({
  category, selected, onSelect, t,
}: {
  category: DewuCatalogCategory
  selected: boolean
  onSelect: () => void
  t: DewuCatalogCardProps['t']
}) {
  return (
    <button
      type="button"
      className={css.category}
      data-selected={selected || undefined}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className={css.categoryName}>{category.name}</span>
      {category.count === undefined ? null : <span className={css.categoryCount}>{t('card.categoryCount', { count: category.count })}</span>}
    </button>
  )
}

/**
 * Render a category result as a task card and submit its confirmed choice normally.
 * @param props - keyed toolview props plus the composer-focus release callback.
 * @returns an interactive category-selection card or a safe tool-result fallback.
 */
export function DewuCatalogCard({ block, clearSourcingFocus, inputActions, t }: DewuCatalogCardProps) {
  const model = dewuCatalogCardModel(block)
  const selection = model.selection
  const [categoryName, setCategoryName] = useState<string | null>(null)
  const [limit, setLimit] = useState<number | null>(null)

  if (model.state === 'running') {
    return (
      <section className={css.card} data-state="running">
        <CardHeader state="running" status={t('card.reading')} t={t} />
      </section>
    )
  }

  if (model.state === 'error') {
    return (
      <section className={css.card} data-state="error">
        <CardHeader state="error" status={t('card.failed')} t={t} />
        {model.fallbackText === null ? null : <pre className={css.fallback} data-error>{model.fallbackText}</pre>}
      </section>
    )
  }

  if (model.state === 'fallback' || selection === null) {
    return (
      <section className={css.card} data-state="fallback">
        <CardHeader state="fallback" status={t('card.title')} t={t} />
        {model.fallbackText === null ? null : <pre className={css.fallback}>{model.fallbackText}</pre>}
      </section>
    )
  }

  const selected = selection.categories.find(category => category.name === categoryName)
  const canStart = selected !== undefined && limit !== null
  return (
    <section className={css.card} data-state="ready">
      <CardHeader
        state="ready"
        status={t('card.ready', { count: selection.categories.length })}
        t={t}
      />
      {selection.categories.length === 0 ? <p className={css.empty}>{t('card.empty')}</p> : (
        <fieldset className={css.choiceGroup}>
          <legend className={css.legend}>{t('card.chooseCategory')}</legend>
          <div className={css.categories}>
            {selection.categories.map(category => (
              <CategoryButton
                key={category.name}
                category={category}
                selected={category.name === selected?.name}
                onSelect={() => { setCategoryName(category.name); setLimit(null) }}
                t={t}
              />
            ))}
          </div>
        </fieldset>
      )}
      {selected === undefined ? null : (
        <>
          <p className={css.selected}>{t('card.selected', { category: selected.name })}</p>
          <fieldset className={css.choiceGroup}>
            <legend className={css.legend}>{t('card.chooseLimit')}</legend>
            <div className={css.limits}>
              {LIMITS.map(value => (
                <Button
                  key={value}
                  variant={limit === value ? 'outline' : 'ghost'}
                  className={limit === value ? `${css.limit} ${css.limitSelected}` : css.limit}
                  aria-pressed={limit === value}
                  onClick={() => { setLimit(value) }}
                >
                  {t('card.limitValue', { count: value })}
                </Button>
              ))}
            </div>
          </fieldset>
        </>
      )}
      <div className={css.actions}>
        <Button
          variant="primary"
          className={css.start}
          disabled={!canStart}
          onClick={() => {
            if (selected === undefined || limit === null) return
            clearSourcingFocus()
            inputActions.setDraft(t('card.startDraft', {
              url: selection.url,
              category: selected.name,
              count: limit,
            }))
            inputActions.submit()
          }}
        >
          {t('card.start')}
        </Button>
      </div>
    </section>
  )
}
