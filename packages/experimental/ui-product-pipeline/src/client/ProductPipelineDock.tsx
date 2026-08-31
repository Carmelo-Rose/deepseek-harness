import { useEffect, useMemo, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductPipelineCandidate } from '@deepseek-ai/dsh-experimental-product-pipeline/types'
import type { createProductPipelineStore } from './store.ts'
import { productSetUserMessage } from './prompt.ts'
import css from './ProductPipelineDock.module.css'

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

/** Injected browser operations used by the product-pipeline folder picker. */
export type ProductPipelineDockInjected = ProductPipelineCandidateListing

/** Product-pipeline dock props. */
export type ProductPipelineDockProps =
  PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createProductPipelineStore>>
  & InjectFace<ProductPipelineDockInjected>
  & PropsLocale<'productPipeline'>

/** List network-drive product folders and place one prompt into the composer draft. */
export function ProductPipelineDock({
  useStore, actions, listCandidates, getCachedCandidates, inputActions, t,
}: ProductPipelineDockProps) {
  const active = useStore(state => state.active)
  const [candidates, setCandidates] = useState<readonly ProductPipelineCandidate[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!active) {
      setQuery('')
      return
    }
    let cancelled = false
    const cached = getCachedCandidates()
    if (cached !== null) {
      setCandidates(cached)
      setError(null)
      setLoading(false)
      return
    }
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
  }, [active, getCachedCandidates, listCandidates])

  const filtered = useMemo(() => {
    if (candidates === null) return null
    const needle = query.trim().toLowerCase()
    if (needle === '') return candidates
    return candidates.filter(candidate => candidate.relativePath.toLowerCase().includes(needle))
  }, [candidates, query])

  if (!active) return null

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
    inputActions.setDraft(productSetUserMessage(relativePath))
    actions.setActive(false)
  }

  const selectFromQuery = (): void => {
    const needle = query.trim()
    if (needle === '' || filtered === null || filtered.length === 0) return
    const exact = filtered.find(candidate => candidate.relativePath === needle)
    const first = filtered[0]
    if (first === undefined) return
    select((exact ?? first).relativePath)
  }

  return (
    <section className={css.panel} aria-label={t('dock.panel.aria')}>
      <header className={css.header}>
        <h2 className={css.title}>{t('dock.title')}</h2>
        <span className={css.badge}>{t('dock.badge')}</span>
      </header>

      <input
        className={css.search}
        type="search"
        value={query}
        placeholder={t('dock.search.placeholder')}
        aria-label={t('dock.search.aria')}
        autoComplete="off"
        onChange={(event) => { setQuery(event.target.value) }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            selectFromQuery()
          }
        }}
      />

      {error !== null ? <p className={css.error} role="alert">{error}</p> : null}
      {loading ? <p className={css.description}>{t('dock.loading')}</p> : null}
      {!loading && candidates !== null && candidates.length === 0 && error === null
        ? <p className={css.description}>{t('dock.empty')}</p>
        : null}
      {!loading && filtered !== null && candidates !== null && candidates.length > 0 && filtered.length === 0
        ? <p className={css.description}>{t('dock.noMatch', { query: query.trim() })}</p>
        : null}

      {filtered !== null && filtered.length > 0 ? (
        <ul className={css.list} aria-label={t('dock.list.aria')}>
          {filtered.map(candidate => (
            <li key={candidate.relativePath}>
              <button
                type="button"
                className={css.row}
                aria-label={t('dock.select.aria', { path: candidate.relativePath })}
                onClick={() => { select(candidate.relativePath) }}
              >
                <span className={css.path}>{candidate.relativePath}</span>
                <span className={css.status}>
                  {candidate.hasPublishedOutput ? t('dock.status.output') : t('dock.status.pending')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <footer className={css.footer}>
        <button type="button" className={css.secondary} onClick={refresh} disabled={loading}>
          {t('dock.refresh')}
        </button>
        <button type="button" className={css.close} onClick={() => { actions.setActive(false) }}>
          {t('dock.close')}
        </button>
      </footer>
    </section>
  )
}
