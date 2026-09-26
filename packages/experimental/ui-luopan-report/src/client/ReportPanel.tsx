/** Report reading with board chips, scroll-loaded rows, lane candidates, and contract-shaped follow-ups. */
import { useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { LuopanCandidateInput, ReportMetaReply, ReportAccessRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { parseReportAddress, webUrl, type Candidate, type ReportApi, type ReportRow } from './api.ts'
import type { ReportKey } from './locales.ts'
import css from './report.module.css'

const PAGE_SIZE = 40
/** Start the next page once the reader is this many rows from the loaded end. */
const LOAD_AHEAD = 6
const EVENT_TYPES = ['NEW_ENTRY', 'RANK_UP_50', 'RANK_UP_100', 'RANK_UP_150'] as const

type Product = ReportRow | Candidate
type View = 'events' | 'board'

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

/** `HH:mm` of a Beijing-time ISO instant as the collector wrote it. */
function clockOf(executedAt: string): string {
  return /T(\d{2}:\d{2})/.exec(executedAt)?.[1] ?? executedAt
}

/** A round id (UTC ISO, microsecond precision) rendered as Beijing `MM-DD HH:mm`. */
function roundLabel(runId: string): string {
  const time = Date.parse(runId.replace(/(\.\d{3})\d+/, '$1'))
  if (Number.isNaN(time)) return runId
  return new Date(time + 8 * 3_600_000).toISOString().slice(5, 16).replace('T', ' ')
}

/** A board key without the lane's scope prefix, e.g. `video_acc_帽子` → `帽子`. */
function boardLabel(scopeKey: string, prefixes: readonly string[]): string {
  const prefix = prefixes.find(value => value !== '' && scopeKey.startsWith(value))
  const rest = prefix === undefined ? scopeKey : scopeKey.slice(prefix.length).replace(/^_/, '')
  return rest === '' ? scopeKey : rest
}

function isEventType(value: string): value is typeof EVENT_TYPES[number] {
  return (EVENT_TYPES as readonly string[]).includes(value)
}

/** The product fields a candidate keeps, read from whichever row it was picked on. */
function candidateInput(row: ReportRow): LuopanCandidateInput {
  const rank = 'rank' in row ? row.rank : row.rankCurrent
  return {
    productId: row.productId, scopeKey: row.scopeKey, title: row.title, shop: row.shop,
    category: row.leafCategory || row.category, url: row.url, image: row.image,
    ...rank === undefined ? {} : { rank },
    payAmount: row.payAmount, price: 'priceRange' in row ? row.priceRange : row.price,
  }
}

/** One spreadsheet cell: tabs and line breaks would split the pasted table. */
function cell(value: string): string {
  return value.replace(/[\t\r\n]+/g, ' ')
}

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
  const { coordinates, api, t } = props
  const { sessionId, reportId } = coordinates
  const [meta, setMeta] = useState<ReportMetaReply>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [view, setView] = useState<View>('events')
  const [runId, setRunId] = useState('')
  const [scopeKey, setScopeKey] = useState('')
  const [eventType, setEventType] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<'delta' | 'rank'>('delta')
  // `null` means this backend keeps no candidates; the controls then stay hidden.
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const [manage, setManage] = useState(false)
  const [toast, setToast] = useState<{ seq: number; text: string; tone?: 'success' } | null>(null)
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
    const controller = new AbortController()
    void api.candidates({ sessionId, reportId }, controller.signal).then((value) => {
      if (!controller.signal.aborted) setCandidates(value.candidates)
    }).catch(() => {
      if (!controller.signal.aborted) setCandidates(null)
    })
    return () => { controller.abort() }
  }, [api, sessionId, reportId])
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(searchInput.trim()) }, 300)
    return () => { clearTimeout(timer) }
  }, [searchInput])
  if (meta === undefined) return <div className={css.message} role="status">{t(error ? 'failed' : 'loading')}
    {error && <button onClick={() => { setRetry(value => value + 1) }}>{t('retry')}</button>}</div>

  const time = clockOf(meta.executedAt)
  const board = (key: string): string => boardLabel(key, meta.scopePrefixes)
  const filters = { runId, scopeKey, eventType, search, sort }
  const showToast = (text: string, tone?: 'success'): void => {
    setToast({ seq: ++toastSeq.current, text, ...tone === undefined ? {} : { tone } })
  }
  const insert = (question: string, format: 'format.product' | 'format.list'): void => {
    const text = t('prompt', {
      reportId, date: meta.date, time, question, format: t(format, { rules: t('format.rules') }),
    })
    try {
      if (props.prefill(sessionId, text) === 'occupied') showToast(t('draftOccupied'))
    } catch (_error) {
      showToast(t('prefillFailed'))
    }
  }
  const askReport = (): void => { insert(t('reportQuestion'), 'format.list') }
  const askProduct = (product: Product): void => {
    const direction: ReportKey = 'change' in product && product.change === 'down'
      ? 'productQuestion.down'
      : ('eventType' in product && product.eventType === 'NEW_ENTRY') || ('change' in product && product.change === 'new')
        ? 'productQuestion.new'
        : 'productQuestion.trend'
    insert(t('productQuestion', {
      title: product.title || product.productId, productId: product.productId, scopeKey: product.scopeKey, question: t(direction),
    }), 'format.product')
  }
  const askCandidates = (): void => {
    if (candidates === null || candidates.length === 0) return
    const list = candidates.map(item => t('candidateLine', {
      title: item.title || item.productId, productId: item.productId, scopeKey: item.scopeKey,
    })).join('\n')
    insert(t('candidatesQuestion', { count: candidates.length, list }), 'format.list')
  }
  const busy = (productId: string, on: boolean): void => {
    setPending((values) => {
      const next = new Set(values)
      if (on) next.add(productId)
      else next.delete(productId)
      return next
    })
  }
  const toggleCandidate = async (row: ReportRow): Promise<void> => {
    if (candidates === null || pending.has(row.productId)) return
    const present = candidates.some(item => item.productId === row.productId)
    busy(row.productId, true)
    try {
      const signal = new AbortController().signal
      if (present) {
        await api.removeCandidate({ sessionId, reportId, productId: row.productId }, signal)
        setCandidates(values => values?.filter(item => item.productId !== row.productId) ?? values)
      } else {
        const { candidate } = await api.addCandidate({ sessionId, reportId, candidate: candidateInput(row) }, signal)
        setCandidates(values => values === null ? values : [candidate, ...values.filter(item => item.productId !== candidate.productId)])
      }
      showToast(t(present ? 'candidateRemoved' : 'candidateAdded'), 'success')
    } catch (_error) {
      showToast(t('candidateSaveFailed'))
    } finally {
      busy(row.productId, false)
    }
  }
  const removeCandidate = async (item: Candidate): Promise<void> => {
    busy(item.productId, true)
    try {
      await api.removeCandidate({ sessionId, reportId, productId: item.productId }, new AbortController().signal)
      setCandidates(values => values?.filter(value => value.productId !== item.productId) ?? values)
    } catch (_error) {
      showToast(t('candidateSaveFailed'))
    } finally {
      busy(item.productId, false)
    }
  }
  const copyText = async (text: string, done: ReportKey): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      showToast(t(done), 'success')
    } catch (_error) {
      showToast(t('copyFailed'))
    }
  }
  const copyTable = (): void => {
    if (candidates === null) return
    const lines = candidates.map(item => [
      item.title || item.productId, item.productId, board(item.scopeKey),
      item.rank === undefined ? '' : `#${item.rank}`, item.payAmount, item.price, item.source.date, item.url,
    ].map(cell).join('\t'))
    void copyText([t('tableHeader'), ...lines].join('\n'), 'tableCopied')
  }
  const switchView = (next: View): void => {
    setView(next); setRunId('')
  }

  const latest = meta.runIds.at(-1)
  const roundOptions = view === 'events'
    ? meta.runIds.length > 1
      ? [['', t('allRounds')], ...meta.runIds.map(id => [id, roundLabel(id)])]
      : meta.runIds.map(id => [id === latest ? '' : id, roundLabel(id)])
    : [['', t('latestRound', { round: latest === undefined ? '—' : roundLabel(latest) })],
        ...meta.runIds.filter(id => id !== latest).map(id => [id, roundLabel(id)])]
  const firstRound = meta.runIds[0]
  const backlog = meta.includesBacklog
    ? meta.runIds.length > 1 && firstRound !== undefined
      ? t('rounds', { count: meta.runIds.length, from: roundLabel(firstRound) })
      : t('backlog')
    : undefined
  const picked = new Set(candidates?.map(item => item.productId) ?? [])

  return <section className={css.panel}>
    <header className={css.header}>
      <div>
        <h2>{meta.laneLabel} · {meta.date}</h2>
        <p>{t('summaryShort', { events: meta.eventCount, categories: meta.categoriesCollected })}
          {' · '}<span className={meta.failedCount > 0 ? css.failWarn : css.fail}>{t('failedCategories', { failed: meta.failedCount })}</span></p>
        <small>{t('executed', { time })}{backlog === undefined ? '' : ` · ${backlog}`}</small>
      </div>
      <button className={css.primary} onClick={askReport}><AskIcon />{t('ask')}</button>
    </header>

    <div className={css.tabsRow}>
      <div className={css.seg} role="group" aria-label={t('title')}>
        {(['events', 'board'] as const).map(value => (
          <button key={value} aria-pressed={view === value} onClick={() => { switchView(value) }}>{t(value)}</button>
        ))}
      </div>
      <label className={css.roundPill} title={t('round')}>
        <span className={css.hidden}>{t('round')}</span>
        <select value={runId} onChange={(event) => { setRunId(event.target.value) }}>
          {roundOptions.map(([value = '', label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </div>

    <div className={css.tools}>
      <label className={css.search}>
        <SearchIcon />
        <span className={css.hidden}>{t('search')}</span>
        <input type="search" value={searchInput} maxLength={100} placeholder={t('search')}
          onChange={(event) => { setSearchInput(event.target.value) }} />
      </label>
      {view === 'events' && <div className={css.seg} role="group" aria-label={t('sort')}>
        {(['delta', 'rank'] as const).map(value => (
          <button key={value} aria-pressed={sort === value} onClick={() => { setSort(value) }}>{t(value)}</button>
        ))}
      </div>}
    </div>

    {(meta.scopes.length > 1 || view === 'events') && <div className={css.chips}>
      {view === 'events' && (eventType === ''
        ? <label className={css.ghostChip}>
          <span className={css.hidden}>{t('eventType')}</span>
          <select value="" onChange={(event) => { setEventType(event.target.value) }}>
            <option value="">{t('addEventType')}</option>
            {meta.eventTypes.filter(isEventType).map(type => <option key={type} value={type}>{t(`event.${type}`)}</option>)}
          </select>
        </label>
        : <button className={css.activeChip} aria-label={t('removeFilter', { name: isEventType(eventType) ? t(`event.${eventType}`) : eventType })}
          onClick={() => { setEventType('') }}>{isEventType(eventType) ? t(`event.${eventType}`) : eventType}<span aria-hidden="true">×</span></button>)}
      {meta.scopes.length > 1 && <div className={css.boards} role="group" aria-label={t('scope')}>
        <button aria-pressed={scopeKey === ''} onClick={() => { setScopeKey('') }}>
          {t('allBoards')}{view === 'events' && <b>{meta.eventCount}</b>}
        </button>
        {meta.scopes.map(scope => <button key={scope} aria-pressed={scopeKey === scope} title={scope} onClick={() => { setScopeKey(scope) }}>
          {board(scope)}{view === 'events' && <b>{meta.scopeCounts[scope] ?? 0}</b>}
        </button>)}
      </div>}
    </div>}

    <ReportRows key={JSON.stringify([view, filters])} coordinates={coordinates} api={api} view={view} filters={filters}
      picked={candidates === null ? null : picked} pending={pending}
      onToggle={(row) => { void toggleCandidate(row) }} onAsk={askProduct}
      onCopy={(url) => { void copyText(url, 'copied') }} t={t} />

    {candidates !== null && candidates.length > 0 && <div className={css.dock}>
      {manage && <ul className={css.dockList}>{candidates.map(item => <li key={item.productId}>
        <span>{item.title || item.productId}<small>{board(item.scopeKey)} · {t('addedOn', { date: item.source.date })}</small></span>
        <button onClick={() => { askProduct(item) }}>{t('askProduct')}</button>
        <button disabled={pending.has(item.productId)} onClick={() => { void removeCandidate(item) }}>{t('remove')}</button>
      </li>)}</ul>}
      <div className={css.dockBar}>
        <span className={css.dockCount}><b>{t('candidates', { count: candidates.length })}</b><small>{t('candidatesHint')}</small></span>
        <button aria-expanded={manage} onClick={() => { setManage(value => !value) }}>{t(manage ? 'collapse' : 'manage')}</button>
        <button onClick={copyTable}>{t('copyTable')}</button>
        <button className={css.primary} onClick={askCandidates}>{t('askCandidates', { count: candidates.length })}</button>
      </div>
    </div>}

    {toast !== null && <Toast key={toast.seq} text={toast.text}
      {...toast.tone === undefined ? {} : { tone: toast.tone }} onDone={() => { setToast(null) }} />}
  </section>
}

interface Filters {
  runId: string
  scopeKey: string
  eventType: string
  search: string
  sort: 'delta' | 'rank'
}

interface ReportRowsProps {
  coordinates: ReportAccessRequest
  api: ReportApi
  view: View
  filters: Filters
  /** Picked product ids, or `null` when this backend keeps no candidates. */
  picked: ReadonlySet<string> | null
  pending: ReadonlySet<string>
  onToggle: (row: ReportRow) => void
  onAsk: (row: ReportRow) => void
  onCopy: (url: string) => void
}

/** Rows load page after page as the reader scrolls; a filter change remounts this list. */
function ReportRows(props: ReportRowsProps & Copy) {
  const { coordinates, api, view, filters, t } = props
  const { sessionId, reportId } = coordinates
  const [rows, setRows] = useState<ReportRow[]>([])
  const [total, setTotal] = useState<number>()
  const [next, setNext] = useState<string | null>('0')
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => { controller.current?.abort() }, [])
  const load = (cursor: string): void => {
    const own = new AbortController()
    controller.current = own
    setLoading(true); setFailed(false)
    const body = {
      sessionId, reportId, cursor, limit: PAGE_SIZE, sort: filters.sort,
      ...filters.runId === '' ? {} : { runId: filters.runId },
      ...filters.search === '' ? {} : { search: filters.search },
      ...filters.scopeKey === '' ? {} : { scopeKey: filters.scopeKey },
      ...view === 'events' && filters.eventType !== '' ? { eventType: filters.eventType } : {},
    }
    void api[view](body, own.signal).then((value) => {
      if (own.signal.aborted) return
      setRows(values => [...values, ...value.rows])
      setTotal(value.total)
      setNext(value.nextCursor)
    }).catch(() => {
      if (!own.signal.aborted) setFailed(true)
    }).finally(() => {
      if (!own.signal.aborted) setLoading(false)
    })
  }
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 100,
    overscan: 4,
    // A viewport before the first measurement, so the opening page paints rows instead of nothing.
    initialRect: { width: 0, height: 600 },
  })
  const items = virtual.getVirtualItems()
  const lastIndex = items.at(-1)?.index ?? -1
  useEffect(() => {
    if (loading || failed || next === null) return
    if (total === undefined || lastIndex >= rows.length - LOAD_AHEAD) load(next)
  })
  const initial = total === undefined
  return <>
    <div className={css.status} role="status">
      {initial
        ? failed ? t('failed') : t('loading')
        : <>
          <span>{t('total', { total, loaded: rows.length })}</span>
          <span className={css.progress} aria-hidden="true"><i style={{ width: `${total === 0 ? 100 : Math.min(100, rows.length / total * 100)}%` }} /></span>
        </>}
      {failed && <button onClick={() => { if (next !== null) load(next) }}>{t('retry')}</button>}
    </div>
    <div ref={scroller} className={css.rows} aria-label={t(view)} tabIndex={0}>
      {total === 0 && <p className={css.empty}>{t('empty')}</p>}
      {initial && !failed && [0, 1, 2, 3].map(index => <div key={index} className={css.skeleton} aria-hidden="true"><i /><span><i /><i /></span><i /></div>)}
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {items.map((item) => {
          const row = rows[item.index]
          if (row === undefined) return null
          return <Row key={item.key} row={row} index={item.index} start={item.start} measure={virtual.measureElement} {...props} />
        })}
      </div>
      {!initial && rows.length > 0 && <div className={css.loadingLine}>
        {loading ? <><span className={css.spin} aria-hidden="true" />{t('loadingMore')}</>
          : failed ? t('loadMoreFailed') : next === null ? t('end') : null}
      </div>}
    </div>
  </>
}

function Row(props: ReportRowsProps & Copy & { row: ReportRow; index: number; start: number; measure: (element: Element | null) => void }) {
  const { row, t, picked } = props
  const url = webUrl(row.url)
  const image = webUrl(row.image)
  const current = 'rank' in row ? row.rank : row.rankCurrent
  const isNew = 'eventType' in row ? row.eventType === 'NEW_ENTRY' : row.change === 'new'
  const delta = row.rankDelta
  const selected = picked?.has(row.productId) === true
  const metrics: Array<[ReportKey, string]> = 'priceRange' in row
    ? [['metric.priceRange', row.priceRange], ['metric.payAmount', row.payAmount], ['metric.clicks', row.clicks], ['metric.orders', row.cardOrderCount]]
    : [['metric.price', row.price], ['metric.payAmount', row.payAmount]]
  const title = row.title || row.productId
  return <article data-index={props.index} ref={props.measure} className={selected ? `${css.row} ${css.picked}` : css.row}
    style={{ transform: `translateY(${props.start}px)` }}>
    <div className={css.rowMain}>
      {image === undefined ? <span className={css.noImage} aria-hidden="true" /> : <img src={image} alt="" loading="lazy" referrerPolicy="no-referrer" />}
      <div className={css.details}>
        <div className={css.title}>
          {isNew && <span className={css.badgeNew}>{t('newEntry')}</span>}
          {url === undefined ? <strong>{title}</strong> : <a href={url} target="_blank" rel="noopener noreferrer">{title}</a>}
        </div>
        <small>{[row.leafCategory || row.category, row.shop].filter(Boolean).join(' · ')}</small>
      </div>
      <div className={css.side}>
        <div className={css.rank}>
          <strong>{current === undefined ? '—' : `#${current}`}</strong>
          {!isNew && delta !== undefined && delta !== 0 && <span className={delta > 0 ? css.up : css.down}>{delta > 0 ? `↑${delta}` : `↓${Math.abs(delta)}`}</span>}
        </div>
        <small>{isNew || row.rankPrevious === undefined ? t('notRanked') : t('previousRank', { rank: `#${row.rankPrevious}` })}</small>
        {picked !== null && <button className={css.pick} aria-pressed={selected} disabled={props.pending.has(row.productId)}
          aria-label={t(selected ? 'removeCandidate' : 'addCandidate')} onClick={() => { props.onToggle(row) }}>
          {t(selected ? 'picked' : 'pick')}
        </button>}
      </div>
    </div>
    <dl className={css.metrics}>
      {metrics.map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{value || '—'}</dd></div>)}
    </dl>
    <div className={css.ops}>
      <button title={t('askProduct')} aria-label={t('askProduct')} onClick={() => { props.onAsk(row) }}><AskIcon /></button>
      {url !== undefined && <button title={t('copyLink')} aria-label={t('copyLink')} onClick={() => { props.onCopy(url) }}><CopyIcon /></button>}
      {url !== undefined && <a href={url} target="_blank" rel="noopener noreferrer" title={t('openProduct')} aria-label={t('openProduct')}><OpenIcon /></a>}
    </div>
  </article>
}

function SearchIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" strokeLinecap="round" /></svg>
}

function AskIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 3.5h10v7H7l-3 2.5v-2.5H3z" strokeLinejoin="round" /></svg>
}

function CopyIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-1h-8v8h1" /></svg>
}

function OpenIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M9 3h4v4M13 3 7.5 8.5M11.5 9.5V13h-8.5V4.5H6.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}
