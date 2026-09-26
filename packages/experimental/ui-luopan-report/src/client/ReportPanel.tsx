/** Cancellable, paged report reading with report-local candidates and editable follow-ups. */
import { useEffect, useId, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { z } from 'zod'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ReportMetaReply, ReportAccessRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { parseReportAddress, webUrl, type ReportApi, type ReportRow } from './api.ts'
import css from './report.module.css'

const PAGE_SIZE = 40
const candidateSchema = z.object({ productId: z.string(), scopeKey: z.string(), title: z.string(), category: z.string(), url: z.string() })
type Candidate = z.infer<typeof candidateSchema>
type Product = ReportRow | Candidate

function candidateKey(product: Product): string { return JSON.stringify([product.scopeKey, product.productId]) }
function storageKey(batchId: string): string { return `luopan-candidates:${batchId}` }

function readCandidates(batchId: string): Candidate[] {
  try {
    const raw = localStorage.getItem(storageKey(batchId))
    if (raw === null) return []
    const parsed = z.array(candidateSchema).safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : []
  } catch (_error) {
    return [] // A disabled or invalid local store cannot prevent the report from opening.
  }
}

/** Query and draft insertion callbacks. */
export interface ReportPanelActions {
  api: ReportApi
  /**
   * Insert a report question without submitting or replacing an existing draft.
   * @param sessionId - the report's Session.
   * @param text - report-aware question to insert.
   * @returns whether the input received the text or already holds user work.
   */
  prefill: (sessionId: string, text: string) => 'filled' | 'occupied'
}
type Copy = PropsLocale<'luopanReport'>
type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & Copy & ReportPanelActions

/**
 * Resolve a sidebar address and isolate each report's local filters.
 * @param props - sidebar identity, queries, and localized copy.
 * @returns report contents, or an invalid-address message.
 */
export function ReportPanel(props: PanelProps) {
  const address = props.useTabInfo().tab.navigation.address
  const coordinates = parseReportAddress(address)
  return coordinates === undefined ? <p role="alert">{props.t('unavailable')}</p>
    : <ReportBody key={address} coordinates={coordinates} api={props.api} prefill={props.prefill} t={props.t} />
}

function ReportBody(props: { coordinates: ReportAccessRequest } & ReportPanelActions & Copy) {
  const { coordinates, api } = props
  const { sessionId, reportId } = coordinates
  const [meta, setMeta] = useState<ReportMetaReply>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [view, setView] = useState<'events' | 'board'>('events')
  const [runId, setRunId] = useState('')
  const [scopeKey, setScopeKey] = useState('')
  const [eventType, setEventType] = useState('')
  const [categoryInput, setCategoryInput] = useState('')
  const [category, setCategory] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<'delta' | 'rank'>('delta')
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [toast, setToast] = useState<{ seq: number; text: string; tone?: 'success' } | null>(null)
  const categoryListId = useId()
  const toastSeq = useRef(0)
  useEffect(() => {
    const controller = new AbortController()
    setError(false)
    void api.meta({ sessionId, reportId }, controller.signal).then((value) => {
      if (!controller.signal.aborted) setMeta(value)
    }).catch(() => {
      if (!controller.signal.aborted) setError(true)
    })
    return () => { controller.abort() }
  }, [api, sessionId, reportId, retry])
  useEffect(() => {
    if (meta !== undefined) setCandidates(readCandidates(meta.batchId))
  }, [meta?.batchId])
  useEffect(() => {
    const timer = setTimeout(() => { setCategory(categoryInput.trim()); setSearch(searchInput.trim()) }, 300)
    return () => { clearTimeout(timer) }
  }, [categoryInput, searchInput])
  if (meta === undefined) return <div className={css.message} role="status">{props.t(error ? 'failed' : 'loading')}
    {error && <button onClick={() => { setRetry(value => value + 1) }}>{props.t('retry')}</button>}</div>
  const filters = { runId, scopeKey, eventType, category, search, sort }
  const activeFilters = [runId, scopeKey, eventType, categoryInput].filter(Boolean).length
  const showToast = (text: string, tone?: 'success'): void => {
    setToast({ seq: ++toastSeq.current, text, ...tone === undefined ? {} : { tone } })
  }
  const ask = (product?: Product): void => {
    const question = product === undefined ? props.t('reportQuestion') : props.t('productQuestion', {
      title: product.title || product.productId,
      productId: product.productId,
      scopeKey: product.scopeKey,
      question: 'change' in product && product.change === 'down'
        ? props.t('productQuestion.down')
        : ('eventType' in product && product.eventType === 'NEW_ENTRY') || ('change' in product && product.change === 'new')
          ? props.t('productQuestion.new')
          : props.t('productQuestion.trend'),
    })
    const text = props.t('prompt', { reportId, date: meta.date, time: meta.executedAt, question })
    try {
      if (props.prefill(sessionId, text) === 'occupied') showToast(props.t('draftOccupied'))
    } catch (_error) {
      showToast(props.t('prefillFailed'))
    }
  }
  const toggleCandidate = (row: ReportRow): void => {
    const key = candidateKey(row)
    const present = candidates.some(item => candidateKey(item) === key)
    const next = present ? candidates.filter(item => candidateKey(item) !== key) : [...candidates, {
      productId: row.productId, scopeKey: row.scopeKey, title: row.title,
      category: row.leafCategory || row.category, url: row.url,
    }]
    try {
      localStorage.setItem(storageKey(meta.batchId), JSON.stringify(next))
      setCandidates(next)
      showToast(props.t(present ? 'candidateRemoved' : 'candidateAdded'), 'success')
    } catch (_error) {
      showToast(props.t('candidateSaveFailed'))
    }
  }
  const removeCandidate = (item: Candidate): void => {
    const next = candidates.filter(value => candidateKey(value) !== candidateKey(item))
    try {
      localStorage.setItem(storageKey(meta.batchId), JSON.stringify(next))
      setCandidates(next)
      showToast(props.t('candidateRemoved'), 'success')
    } catch (_error) {
      showToast(props.t('candidateSaveFailed'))
    }
  }
  const copyLink = async (row: ReportRow): Promise<void> => {
    const url = webUrl(row.url)
    if (url === undefined) return
    try {
      await navigator.clipboard.writeText(url)
      showToast(props.t('copied'), 'success')
    } catch (_error) {
      showToast(props.t('copyFailed'))
    }
  }
  const resetFilters = (): void => {
    setRunId(''); setScopeKey(''); setEventType(''); setCategoryInput(''); setCategory('')
    setSearchInput(''); setSearch(''); setSort('delta')
  }
  return <section className={css.panel}>
    <header className={css.header}>
      <div>
        <h2>{meta.laneLabel} · {meta.date}</h2>
        <p>{props.t('summary', { events: meta.eventCount, categories: meta.categoriesCollected, failed: meta.failedCount })}</p>
        <small>{meta.executedAt}{meta.includesBacklog ? ` · ${props.t('backlog')}` : ''}</small>
      </div>
      <button onClick={() => { ask() }}>{props.t('ask')}</button>
    </header>
    <nav className={css.tabs} aria-label={props.t('title')}>
      {(['events', 'board'] as const).map(value => (
        <button key={value} aria-pressed={view === value} onClick={() => { setView(value) }}>
          {props.t(value)}
        </button>
      ))}
    </nav>
    <div className={css.primaryFilters}>
      <label>{props.t('search')}<input value={searchInput} maxLength={100} onChange={(event) => { setSearchInput(event.target.value) }} /></label>
      {view === 'events' && <label>{props.t('sort')}<select value={sort} onChange={(event) => { setSort(event.target.value === 'rank' ? 'rank' : 'delta') }}>
        <option value="delta">{props.t('delta')}</option><option value="rank">{props.t('rank')}</option>
      </select></label>}
    </div>
    <details className={css.moreFilters}>
      <summary>{props.t('filters')}{activeFilters > 0 ? ` (${activeFilters})` : ''}</summary>
      <div className={css.filters}>
        <label>{props.t('round')}<select value={runId} onChange={(event) => { setRunId(event.target.value) }}>
          <option value="">{view === 'events' ? props.t('all') : props.t('latestRound')}</option>
          {meta.runIds.map(id => <option key={id} value={id}>{id}</option>)}
        </select></label>
        {view === 'board'
          ? <label>{props.t('scope')}<select value={scopeKey} onChange={(event) => { setScopeKey(event.target.value) }}>
            <option value="">{props.t('all')}</option>
            {meta.scopes.map(scope => <option key={scope}>{scope}</option>)}
          </select></label>
          : <>
            <label>{props.t('eventType')}<select value={eventType} onChange={(event) => { setEventType(event.target.value) }}>
              <option value="">{props.t('all')}</option>
              {meta.eventTypes.map(type => (
                <option key={type} value={type}>
                  {type === 'NEW_ENTRY' || type === 'RANK_UP_50' || type === 'RANK_UP_100' || type === 'RANK_UP_150'
                    ? props.t(`event.${type}`)
                    : type}
                </option>
              ))}
            </select></label>
          </>}
        <label>{props.t('category')}<input value={categoryInput} maxLength={100} list={categoryListId} onChange={(event) => { setCategoryInput(event.target.value) }} /></label>
        <datalist id={categoryListId}>{Object.keys(meta.l1Counts).map(value => <option key={value} value={value} />)}</datalist>
        <button onClick={resetFilters}>{props.t('reset')}</button>
      </div>
    </details>
    <ReportRows key={JSON.stringify([view, filters])} coordinates={coordinates} api={api} view={view}
      filters={filters} candidates={candidates} onToggle={toggleCandidate} onAsk={ask} onCopy={copyLink} t={props.t} />
    <details className={css.candidates}>
      <summary>{props.t('candidates', { count: candidates.length })}</summary>
      {candidates.length === 0 ? <p>{props.t('noCandidates')}</p> : <ul>{candidates.map(item => <li key={candidateKey(item)}>
        <span>{item.title || item.productId}<small>{item.scopeKey}</small></span>
        <button onClick={() => { ask(item) }}>{props.t('askProduct')}</button>
        <button onClick={() => { removeCandidate(item) }}>{props.t('removeCandidate')}</button>
      </li>)}</ul>}
    </details>
    {toast !== null && <Toast key={toast.seq} text={toast.text}
      {...toast.tone === undefined ? {} : { tone: toast.tone }} onDone={() => { setToast(null) }} />}
  </section>
}

interface Filters {
  runId: string
  scopeKey: string
  eventType: string
  category: string
  search: string
  sort: 'delta' | 'rank'
}

interface ReportPage {
  rows: ReportRow[]
  total: number
  nextCursor: string | null
}

interface ReportRowsProps {
  coordinates: ReportAccessRequest
  api: ReportApi
  view: 'events' | 'board'
  filters: Filters
  candidates: Candidate[]
  onToggle: (row: ReportRow) => void
  onAsk: (product: Product) => void
  onCopy: (row: ReportRow) => Promise<void>
}

function ReportRows(props: ReportRowsProps & Copy) {
  const { coordinates, api, view, filters } = props
  const { sessionId, reportId } = coordinates
  const [cursors, setCursors] = useState<string[]>(['0'])
  const [pageIndex, setPageIndex] = useState(0)
  const [retry, setRetry] = useState(0)
  const [data, setData] = useState<ReportPage>()
  const [failed, setFailed] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const cursor = cursors[pageIndex] ?? '0'
  useEffect(() => {
    const controller = new AbortController()
    setData(undefined); setFailed(false)
    const body = {
      sessionId, reportId, cursor, limit: PAGE_SIZE, sort: filters.sort,
      ...filters.runId === '' ? {} : { runId: filters.runId },
      ...filters.category === '' ? {} : { category: filters.category },
      ...filters.search === '' ? {} : { search: filters.search },
      ...filters.eventType === '' ? {} : { eventType: filters.eventType },
      ...filters.scopeKey === '' ? {} : { scopeKey: filters.scopeKey },
    }
    void api[view](body, controller.signal).then((value) => {
      if (controller.signal.aborted) return
      setData(value)
      scroller.current?.scrollTo({ top: 0 })
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => { controller.abort() }
  }, [
    api, view, sessionId, reportId, cursor, filters.runId, filters.scopeKey,
    filters.eventType, filters.category, filters.search, filters.sort, retry,
  ])
  const virtual = useVirtualizer({
    count: data?.rows.length ?? 0,
    getScrollElement: () => scroller.current,
    estimateSize: () => 84,
    overscan: 3,
  })
  return <>
    <div className={css.status} role="status">{data === undefined ? props.t(failed ? 'failed' : 'loading') : props.t('total', { total: data.total })}
      {failed && <button onClick={() => { setRetry(value => value + 1) }}>{props.t('retry')}</button>}
    </div>
    <div ref={scroller} className={css.rows} aria-label={props.t(view)} tabIndex={0}>
      {data?.total === 0 && <p className={css.empty}>{props.t('empty')}</p>}
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map((item) => {
          const row = data?.rows[item.index]
          if (row === undefined) return null
          const url = webUrl(row.url)
          const image = webUrl(row.image)
          const current = 'rank' in row ? row.rank : row.rankCurrent
          const isNew = 'eventType' in row ? row.eventType === 'NEW_ENTRY' : row.change === 'new'
          const delta = row.rankDelta
          const selected = props.candidates.some(value => candidateKey(value) === candidateKey(row))
          return <article key={item.key} data-index={item.index} ref={(element) => { virtual.measureElement(element) }} className={css.row} style={{ transform: `translateY(${item.start}px)` }}>
            <div className={css.rowMain}>
              {image === undefined ? <span className={css.noImage} aria-hidden="true" /> : <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
              <div className={css.details}>
                {url === undefined ? <strong>{row.title || row.productId}</strong> : <a href={url} target="_blank" rel="noopener noreferrer">{row.title || row.productId}</a>}
                <small>{row.leafCategory || row.category} · {row.shop} · {row.scopeKey}</small>
              </div>
              <div className={css.rank}>
                <strong>{current === undefined ? '—' : `#${current}`}</strong>
                <small>{props.t('previousRank', { rank: row.rankPrevious === undefined ? '—' : `#${row.rankPrevious}` })}</small>
                {isNew ? <span className={css.new}>{props.t('newEntry')}</span> : <span className={delta === undefined ? undefined : delta > 0 ? css.up : delta < 0 ? css.down : undefined}>
                  {delta === undefined ? '—' : delta > 0 ? `↑${delta}` : delta < 0 ? `↓${Math.abs(delta)}` : '—'}
                </span>}
              </div>
            </div>
            <div className={css.rowFoot}>
              <span>{props.t('payment', { amount: row.payAmount || '—' })}{'clicks' in row && ` · ${props.t('boardMetrics', { clicks: row.clicks || '—', orders: row.cardOrderCount || '—' })}`}</span>
              <div className={css.actions}>
                <button aria-pressed={selected} onClick={() => { props.onToggle(row) }}>{props.t(selected ? 'removeCandidate' : 'addCandidate')}</button>
                <button onClick={() => { props.onAsk(row) }}>{props.t('askProduct')}</button>
                {url !== undefined && <button onClick={() => { void props.onCopy(row) }}>{props.t('copyLink')}</button>}
              </div>
            </div>
          </article>
        })}
      </div>
    </div>
    <footer className={css.pager}>
      <button disabled={pageIndex === 0 || data === undefined} onClick={() => { setPageIndex(value => value - 1) }}>{props.t('previous')}</button>
      <span>{data === undefined ? '—' : props.t('pageOf', { page: pageIndex + 1, pages: Math.max(1, Math.ceil(data.total / PAGE_SIZE)) })}</span>
      <button disabled={data === undefined || data.nextCursor === null} onClick={() => {
        const nextCursor = data?.nextCursor
        if (nextCursor === null || nextCursor === undefined) return
        setCursors(values => [...values.slice(0, pageIndex + 1), nextCursor])
        setPageIndex(value => value + 1)
      }}>{props.t('next')}</button>
    </footer>
  </>
}
