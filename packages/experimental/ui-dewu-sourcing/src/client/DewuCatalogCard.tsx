/**
 * Interactive result card for one `alibaba_catalog` category listing.
 *
 * The card owns only the user choice. Its start action writes a normal
 * conversation message, leaving tool selection and execution with the Agent.
 * @module @deepseek-ai/dsh-experimental-ui-dewu-sourcing/client/DewuCatalogCard
 */

import { useCallback, useState } from 'react'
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
  let dot: 'ongoing' | 'done' | 'error' | 'idle'
  if (state === 'running') dot = 'ongoing'
  else if (state === 'ready') dot = 'done'
  else if (state === 'error') dot = 'error'
  else dot = 'idle'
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
  onSelect: (name: string) => void
  t: DewuCatalogCardProps['t']
}) {
  const select = useCallback(() => { onSelect(category.name) }, [onSelect, category.name])
  return (
    <button
      type="button"
      className={css.category}
      data-selected={selected || undefined}
      aria-pressed={selected}
      onClick={select}
    >
      <span className={css.categoryName}>{category.name}</span>
      {category.count === undefined ? null : <span className={css.categoryCount}>{t('card.categoryCount', { count: category.count })}</span>}
    </button>
  )
}

/** Render one catalog count choice. */
function LimitButton({ value, selected, onLimit, t }: {
  value: number
  selected: boolean
  onLimit: (value: number) => void
  t: DewuCatalogCardProps['t']
}) {
  const select = useCallback(() => { onLimit(value) }, [onLimit, value])
  return (
    <Button
      variant={selected ? 'outline' : 'ghost'}
      className={selected ? `${css.limit} ${css.limitSelected}` : css.limit}
      aria-pressed={selected}
      onClick={select}
    >
      {t('card.limitValue', { count: value })}
    </Button>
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
  const selected = selection?.categories.find(category => category.name === categoryName)
  const chooseCategory = useCallback((name: string): void => { setCategoryName(name); setLimit(null) }, [])
  const chooseLimit = useCallback((value: number): void => { setLimit(value) }, [])
  const start = useCallback((): void => {
    if (selection === null || selected === undefined || limit === null) return
    clearSourcingFocus()
    inputActions.setDraft(t('card.startDraft', {
      url: selection.url,
      category: selected.name,
      count: limit,
    }))
    inputActions.submit()
  }, [selection, selected, limit, clearSourcingFocus, inputActions, t])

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
                onSelect={chooseCategory}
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
                <LimitButton key={value} value={value} selected={limit === value} onLimit={chooseLimit} t={t} />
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
          onClick={start}
        >
          {t('card.start')}
        </Button>
      </div>
    </section>
  )
}
