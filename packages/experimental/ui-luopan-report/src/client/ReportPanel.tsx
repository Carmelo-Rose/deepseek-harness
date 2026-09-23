/** Cancellable, paged report reading with a bounded virtual product list. */
import { useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { ReportMetaReply, ReportAccessRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { parseReportAddress, webUrl, type ReportApi, type ReportRow } from './api.ts'
import css from './report.module.css'

/** Query and explicit model submission callbacks. */
export interface ReportPanelActions {
  api: ReportApi
  /** Send a user-authored question with the selected report coordinates. */
  ask: (sessionId: string, text: string) => Promise<void>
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
    : <ReportBody key={address} coordinates={coordinates} api={props.api} ask={props.ask} t={props.t} />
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
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<'delta' | 'rank'>('delta')
  const [question, setQuestion] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState(false)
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
  if (meta === undefined) return <div className={css.message} role="status">{props.t(error ? 'failed' : 'loading')}
    {error && <button onClick={() => { setRetry(value => value + 1) }}>{props.t('retry')}</button>}</div>
  const filters = { runId, scopeKey, eventType, category, search, sort }
  return <section className={css.panel}>
    <header>
      <h2>{meta.laneLabel} · {meta.date}</h2>
      <small>{meta.executedAt}</small>
      <p>{props.t('summary', { events: meta.eventCount, categories: meta.categoriesCollected, failed: meta.failedCount })}</p>
      {meta.includesBacklog && <p>{props.t('backlog')}</p>}
    </header>
    <nav className={css.tabs}>
      {(['events', 'board'] as const).map(value => (
        <button key={value} aria-pressed={view === value} onClick={() => { setView(value) }}>
          {props.t(value)}
        </button>
      ))}
    </nav>
    <div className={css.filters}>
      <label>{props.t('round')}<select value={runId} onChange={(event) => { setRunId(event.target.value) }}>
        {view === 'events' && <option value="">{props.t('all')}</option>}
        {view === 'board' && <option value="">{meta.runIds.at(-1)}</option>}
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
          <label>{props.t('sort')}<select value={sort} onChange={(event) => { setSort(event.target.value === 'rank' ? 'rank' : 'delta') }}>
            <option value="delta">{props.t('delta')}</option>
            <option value="rank">{props.t('rank')}</option>
          </select></label>
        </>}
      <label>{props.t('category')}<input value={category} maxLength={100} onChange={(event) => { setCategory(event.target.value) }} /></label>
      <label>{props.t('search')}<input value={search} maxLength={100} onChange={(event) => { setSearch(event.target.value) }} /></label>
    </div>
    <ReportRows key={JSON.stringify([view, filters])} coordinates={coordinates} api={api} view={view} filters={filters} t={props.t} />
    <form className={css.ask} onSubmit={(event) => {
      event.preventDefault()
      if (sending || question.trim() === '') return
      setSending(true); setSendError(false)
      void props.ask(coordinates.sessionId, props.t('prompt', {
        reportId: coordinates.reportId,
        date: meta.date,
        time: meta.executedAt,
        question: question.trim(),
      })).then(() => { setQuestion('') })
        .catch(() => { setSendError(true) })
        .finally(() => { setSending(false) })
    }}>
      <label>{props.t('ask')}<textarea aria-label={props.t('question')} value={question} onChange={(event) => { setQuestion(event.target.value) }} disabled={sending} /></label>
      {sendError && <p role="alert">{props.t('failed')}</p>}
      <button disabled={sending || question.trim() === ''}>{props.t(sending ? 'sending' : 'send')}</button>
    </form>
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
      sessionId, reportId, cursor, sort: filters.sort,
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
    estimateSize: () => 176,
    overscan: 3,
  })
  return <>
    <div role="status">{data === undefined ? props.t(failed ? 'failed' : 'loading') : props.t('total', { total: data.total })}
      {failed && <button onClick={() => { setRetry(value => value + 1) }}>{props.t('retry')}</button>}
      {data?.total === 0 && <p>{props.t('empty')}</p>}
    </div>
    <div ref={scroller} className={css.rows} aria-label={props.t(view)} tabIndex={0}>
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map((item) => {
          const row = data?.rows[item.index]
          if (row === undefined) return null
          const url = webUrl(row.url)
          const image = webUrl(row.image)
          return <article key={item.key} data-index={item.index} ref={(element) => { virtual.measureElement(element) }} className={css.row} style={{ transform: `translateY(${item.start}px)` }}>
            {image !== undefined && <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
            <div className={css.details}>
              {url === undefined ? <strong>{row.title || row.productId}</strong> : <a href={url} target="_blank" rel="noopener noreferrer">{row.title || row.productId}</a>}
              <small>{row.shop} · {row.leafCategory || row.category} · {row.scopeKey}</small>
              <p>{props.t('movement', { current: ('rank' in row ? row.rank : row.rankCurrent) ?? '—', previous: row.rankPrevious ?? '—', delta: row.rankDelta ?? '—' })}</p>
              <p>{props.t('metrics', { price: 'priceRange' in row ? row.priceRange : row.price, amount: row.payAmount })}</p>
              {'clicks' in row && <p>{props.t('extra', { clicks: row.clicks, orders: row.cardOrderCount })}</p>}
            </div>
          </article>
        })}
      </div>
    </div>
    <footer className={css.pager}>
      <button disabled={pageIndex === 0 || data === undefined} onClick={() => { setPageIndex(value => value - 1) }}>{props.t('previous')}</button>
      <span>{pageIndex + 1}</span>
      <button disabled={data === undefined || data.nextCursor === null} onClick={() => {
        const nextCursor = data?.nextCursor
        if (nextCursor === null || nextCursor === undefined) return
        setCursors(values => [...values.slice(0, pageIndex + 1), nextCursor])
        setPageIndex(value => value + 1)
      }}>{props.t('next')}</button>
    </footer>
  </>
}
