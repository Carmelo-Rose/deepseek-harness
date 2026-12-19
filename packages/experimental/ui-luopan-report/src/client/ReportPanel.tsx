/** Report reading with category chips, scroll-loaded rows, and one report-level follow-up. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ImageLightbox, MenuSurface, Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { logUiAction, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type { ReportMetaReply, ReportAccessRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { parseReportAddress, webUrl, type ReportApi, type ReportRow } from './api.ts'
import type { ReportKey } from './locales.ts'
import css from './report.module.css'
import { beijingTimestamp } from './report-time.ts'

const PAGE_SIZE = 40
/** Start the next page once the reader is this many rows from the loaded end. */
const LOAD_AHEAD = 6
const EVENT_TYPES = ['NEW_ENTRY', 'RANK_UP_50', 'RANK_UP_100', 'RANK_UP_150'] as const
/** Products per grid line; the grid virtualizes whole lines. */
const GRID_COLUMNS = 3
/** Browser-local key of the reader's list/grid choice, shared by every report. */
const LAYOUT_STORAGE_KEY = 'dsh.luopanReport.layout'
/** Category chips kept in the toolbar; the rest open from 全部品类. */
const VISIBLE_CATEGORY_LIMIT = 3

type View = 'events' | 'board'
type Sort = 'delta' | 'rank'
type Layout = 'list' | 'grid'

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
  recordUiAction?: UiActionRecorder
}
type Copy = PropsLocale<'luopanReport'>
type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & Copy & ReportPanelActions

/** `MM-DD` of a report's `YYYY-MM-DD` date; other values stay as the collector wrote them. */
function shortDate(date: string): string {
  return /^\d{4}-(\d{2}-\d{2})$/.exec(date)?.[1] ?? date
}

/** The layout this browser last chose; unreadable storage falls back to the list. */
function storedLayout(): Layout {
  try {
    return localStorage.getItem(LAYOUT_STORAGE_KEY) === 'grid' ? 'grid' : 'list'
  } catch (_error) { return 'list' /* Storage is blocked (e.g. privacy mode); the list is the default layout. */ }
}

function storeLayout(layout: Layout): void {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, layout)
  } catch (_error) { /* Storage is blocked or full; the choice then lasts only for this panel. */ }
}

/** `1234` → `1.23k` for amounts of a thousand and more; smaller amounts stay unchanged. */
function thousands(value: string): string {
  const amount = Number(value)
  return amount < 1000 ? value : `${String(Number((amount / 1000).toFixed(2)))}k`
}

/**
 * Compact a collector band such as `5000~7500` into `5k–7.5k`.
 * @param band - collector band text; non-numeric parts are kept.
 * @returns the band with thousands abbreviated and an en dash between its ends.
 */
function compactBand(band: string): string {
  return band.replace(/\d+(?:\.\d+)?/g, thousands).replace(/\s*[~-]\s*/g, '–')
}

/**
 * Compact a collector price such as `¥21-¥44.8` into `¥21–44.8`.
 * @param price - collector price or price range text.
 * @returns the price with one leading currency sign and an en dash between its ends.
 */
function compactPrice(price: string): string {
  const [first = '', ...rest] = price.split(/\s*[~-]\s*/)
  return [first, ...rest.map(part => part.replace(/^[¥￥]/, ''))].join('–')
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

/**
 * Categories kept as toolbar chips: the largest frozen event counts, plus the
 * current selection when it falls outside that set.
 * @param scopes - boards in collector order.
 * @param counts - frozen event count of each board.
 * @param selected - current board, or `''` for every board.
 * @returns board keys to render beside 全部 and 全部品类.
 */
function visibleCategories(scopes: readonly string[], counts: Record<string, number>, selected: string): string[] {
  const ranked = scopes
    .map((scope, index) => ({ scope, index, count: counts[scope] ?? 0 }))
    .sort((left, right) => right.count - left.count || left.index - right.index)
    .slice(0, VISIBLE_CATEGORY_LIMIT)
    .map(item => item.scope)
  if (selected !== '' && scopes.includes(selected) && !ranked.includes(selected)) ranked.push(selected)
  return ranked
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
  const [sort, setSort] = useState<Sort>('delta')
  const [layout, setLayout] = useState<Layout>(storedLayout)
  // The search field stays collapsed behind its icon until the reader opens it or has typed a query.
  const [searchOpen, setSearchOpen] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [toast, setToast] = useState<{ seq: number; text: string; tone?: 'success' } | null>(null)
  // The row image the reader enlarged, or `null` while no preview is open.
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  const toastSeq = useRef(0)
  const catalogRef = useRef<HTMLDivElement>(null)
  const handleZoom = useCallback((image: { src: string; alt: string }): void => {
    logUiAction(props.recordUiAction, 'luopan-report', 'zoom')
    setPreview(image)
  }, [props.recordUiAction])
  const closePreview = useCallback((): void => { setPreview(null) }, [])
  const dismissToast = useCallback((): void => { setToast(null) }, [])
  useEffect(() => {
    if (!catalogOpen) return
    const close = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && catalogRef.current?.contains(target) === true) return
      setCatalogOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setCatalogOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [catalogOpen])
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
    const timer = setTimeout(() => { setSearch(searchInput.trim()) }, 300)
    return () => { clearTimeout(timer) }
  }, [searchInput])
  if (meta === undefined) return <div className={css.message} role="status">{t(error ? 'failed' : 'loading')}
    {error && <button onClick={() => { setRetry(value => value + 1) }}>{t('retry')}</button>}</div>

  const time = beijingTimestamp(meta.executedAt)
  const board = (key: string): string => boardLabel(key, meta.scopePrefixes)
  const filters = { runId, scopeKey, eventType, search, sort }
  const showToast = (text: string, tone?: 'success'): void => {
    setToast({ seq: ++toastSeq.current, text, ...tone === undefined ? {} : { tone } })
  }
  const insert = (question: string): void => {
    const text = t('prompt', {
      reportId, date: meta.date, time: time.slice(11), question, format: t('format.list', { rules: t('format.rules') }),
    })
    try {
      if (props.prefill(sessionId, text) === 'occupied') showToast(t('draftOccupied'))
    } catch (_error) {
      showToast(t('prefillFailed'))
    }
  }
  const askReport = (): void => { insert(t('reportQuestion')) }
  const chooseScope = (scope: string): void => {
    setScopeKey(scope)
    setCatalogOpen(false)
  }
  const switchView = (next: View): void => {
    setView(next); setRunId(''); setCatalogOpen(false)
  }
  const switchLayout = (next: Layout): void => {
    setLayout(next); storeLayout(next)
  }

  const latest = meta.runIds.at(-1)
  let roundOptions: string[][]
  if (view === 'events') {
    roundOptions = meta.runIds.length > 1
      ? [['', t('allRounds')], ...meta.runIds.map(id => [id, roundLabel(id)])]
      : meta.runIds.map(id => [id === latest ? '' : id, roundLabel(id)])
  } else {
    roundOptions = [['', t('latestRound', { round: latest === undefined ? '—' : roundLabel(latest) })],
      ...meta.runIds.filter(id => id !== latest).map(id => [id, roundLabel(id)])]
  }
  const eventLabel = isEventType(eventType) ? t(`event.${eventType}`) : eventType
  const shownCategories = visibleCategories(meta.scopes, meta.scopeCounts, scopeKey)

  return <section className={css.panel}>
    <header className={css.header}>
      <div>
        <h2 title={meta.date} aria-label={`${meta.laneLabel} · ${shortDate(meta.date)}`}>{meta.laneLabel}<span className={css.date}> · {shortDate(meta.date)}</span></h2>
      </div>
      <div className={css.headerActions}>
        {roundOptions.length > 1 && <label className={css.roundPill} title={t('round')}>
          <span className={css.hidden}>{t('round')}</span>
          <select value={runId} onChange={(event) => { setRunId(event.target.value) }}>
            {roundOptions.map(([value = '', label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        <button className={css.primary} title={t('ask')} onClick={askReport}><AskIcon />{t('ask')}</button>
      </div>
    </header>

    <div className={css.toolbar}>
      <div className={css.seg} role="group" aria-label={t('title')}>
        {(['events', 'board'] as const).map(value => (
          <button key={value} aria-pressed={view === value} onClick={() => { switchView(value) }}>{t(value)}</button>
        ))}
      </div>
      {meta.scopes.length > 1 && <div className={css.boards} role="group" aria-label={t('categories')}>
        <button type="button" aria-pressed={scopeKey === ''} onClick={() => { chooseScope('') }}>{t('allBoards')}</button>
        {shownCategories.map(scope => <button type="button" key={scope} aria-pressed={scopeKey === scope} title={board(scope)}
          onClick={() => { chooseScope(scope) }}>
          <span className={css.boardName}>{board(scope)}</span>
        </button>)}
        <div className={css.catalogAnchor} ref={catalogRef}>
          <button type="button" aria-expanded={catalogOpen} aria-haspopup="listbox"
            onClick={() => { setCatalogOpen(open => !open) }}>{t('allCategories')}</button>
          {catalogOpen && <MenuSurface className={css.catalog} role="listbox" aria-label={t('allCategories')}>
            <button type="button" className={css.catalogOption} role="option" aria-selected={scopeKey === ''} onClick={() => { chooseScope('') }}>{t('allBoards')}</button>
            {meta.scopes.map(scope => <button type="button" className={css.catalogOption} role="option" key={scope} aria-selected={scopeKey === scope}
              onClick={() => { chooseScope(scope) }}>{board(scope)}</button>)}
          </MenuSurface>}
        </div>
      </div>}
      {view === 'events' && (eventType === ''
        ? <label className={css.ghostChip}>
          <FilterIcon />
          <span className={css.hidden}>{t('eventType')}</span>
          <select value="" onChange={(event) => { setEventType(event.target.value) }}>
            <option value="">{t('filter')}</option>
            {meta.eventTypes.filter(isEventType).map(type => <option key={type} value={type}>{t(`event.${type}`)}</option>)}
          </select>
        </label>
        : <button className={css.activeChip} aria-label={t('removeFilter', { name: eventLabel })}
          onClick={() => { setEventType('') }}>{eventLabel}<span aria-hidden="true">×</span></button>)}
      <div className={css.toolEnd}>
        {searchOpen || searchInput !== ''
          ? <label className={css.search}>
            <SearchIcon />
            <span className={css.hidden}>{t('search')}</span>
            <input type="search" value={searchInput} maxLength={100} placeholder={t('search')} autoFocus
              onChange={(event) => { setSearchInput(event.target.value) }}
              onBlur={() => { setSearchOpen(false) }}
              onKeyDown={(event) => { if (event.key === 'Escape') { setSearchInput(''); setSearchOpen(false) } }} />
          </label>
          : <button className={css.iconButton} title={t('search')} aria-label={t('search')}
            onClick={() => { setSearchOpen(true) }}><SearchIcon /></button>}
        {view === 'events' && <div className={css.seg} role="group" aria-label={t('sort')}>
          {(['delta', 'rank'] as const).map(value => (
            <button key={value} aria-pressed={sort === value} onClick={() => { setSort(value) }}>{t(value)}</button>
          ))}
        </div>}
        <div className={`${css.seg} ${css.iconSeg}`} role="group" aria-label={t('layout')}>
          <button aria-pressed={layout === 'list'} title={t('layout.list')} aria-label={t('layout.list')} onClick={() => { switchLayout('list') }}><ListIcon /></button>
          <button aria-pressed={layout === 'grid'} title={t('layout.grid')} aria-label={t('layout.grid')} onClick={() => { switchLayout('grid') }}><GridIcon /></button>
        </div>
      </div>
    </div>

    <ReportRows key={JSON.stringify([view, filters])} coordinates={coordinates} api={api} view={view} filters={filters} layout={layout}
      onZoom={handleZoom} t={t} />

    {preview !== null && <ImageLightbox src={preview.src} alt={preview.alt}
      labels={{ dialog: t('lightbox.dialog'), close: t('lightbox.close') }}
      onClose={closePreview} />}

    {toast !== null && <Toast key={toast.seq} text={toast.text}
      {...toast.tone === undefined ? {} : { tone: toast.tone }} onDone={dismissToast} />}
  </section>
}

interface Filters {
  runId: string
  scopeKey: string
  eventType: string
  search: string
  sort: Sort
}

interface ReportRowsProps {
  coordinates: ReportAccessRequest
  api: ReportApi
  view: View
  filters: Filters
  layout: Layout
  onZoom: (preview: { src: string; alt: string }) => void
}

/** Rows load page after page as the reader scrolls; a filter change remounts this list, a layout change keeps its rows. */
function ReportRows(props: ReportRowsProps & Copy) {
  const { coordinates, api, view, filters, layout, t } = props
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
  const columns = layout === 'grid' ? GRID_COLUMNS : 1
  const virtual = useVirtualizer({
    count: Math.ceil(rows.length / columns),
    getScrollElement: () => scroller.current,
    estimateSize: () => layout === 'grid' ? 300 : 132,
    overscan: 4,
    // A viewport before the first measurement, so the opening page paints rows instead of nothing.
    initialRect: { width: 0, height: 600 },
  })
  // Sizes measured in one layout do not apply to the other.
  useEffect(() => { virtual.measure() }, [virtual, layout])
  const items = virtual.getVirtualItems()
  const lastIndex = ((items.at(-1)?.index ?? -1) + 1) * columns - 1
  useEffect(() => {
    if (loading || failed || next === null) return
    if (total === undefined || lastIndex >= rows.length - LOAD_AHEAD) load(next)
  })
  const initial = total === undefined
  // Board rows are already ordered by rank, so they lead with the rank.
  const emphasis: Sort = view === 'board' ? 'rank' : filters.sort
  let status: React.ReactNode
  if (total === undefined) status = failed ? t('failed') : t('loading')
  else if (total > 0) {
    status = <>
      {loading && <span className={css.spin} aria-hidden="true" />}
      <span>{t('loaded', { loaded: rows.length, total })}</span>
      {failed && <span>{t('loadMoreFailed')}</span>}
    </>
  }
  return <>
    <div ref={scroller} className={css.rows} aria-label={t(view)} tabIndex={0}>
      {total === 0 && <p className={css.empty}>{t('empty')}</p>}
      {initial && !failed && [0, 1, 2, 3].map(index => <div key={index} className={css.skeleton} aria-hidden="true"><i /><span><i /><i /></span><i /></div>)}
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {items.map((item) => {
          const line = rows.slice(item.index * columns, (item.index + 1) * columns)
          const style = { transform: `translateY(${item.start}px)` }
          return layout === 'grid'
            ? <div key={item.key} data-index={item.index} ref={virtual.measureElement} className={css.gridLine} style={style}>
              {line.map((row, offset) => <Tile key={item.index * columns + offset} row={row} emphasis={emphasis} {...props} />)}
            </div>
            : line.map(row => <Row key={item.key} row={row} index={item.index} style={style} measure={virtual.measureElement}
              emphasis={emphasis} {...props} />)
        })}
      </div>
    </div>
    <div className={css.status} role="status">
      {status}
      {failed && <button onClick={() => { if (next !== null) load(next) }}>{t('retry')}</button>}
    </div>
  </>
}

/** Rank and movement texts of one row; which of them leads follows the sort. */
function movementOf(row: ReportRow, t: Copy['t']) {
  const current = 'rank' in row ? row.rank : row.rankCurrent
  const rank = current === undefined ? '—' : `#${current}`
  const delta = row.rankDelta ?? 0
  const isNew = ('eventType' in row ? row.eventType === 'NEW_ENTRY' : row.change === 'new') || row.rankPrevious === undefined
  let move: { text: string; tone: string | undefined }
  if (isNew) move = { text: t('newEntry'), tone: css.fresh }
  else if (delta > 0) move = { text: `↑${delta}`, tone: css.up }
  else if (delta < 0) move = { text: `↓${Math.abs(delta)}`, tone: css.down }
  else move = { text: t('unchanged'), tone: css.flat }
  const path = isNew || current === undefined ? rank : `#${String(row.rankPrevious)} → ${rank}`
  return { rank, move, path }
}

/** Image, title, and price shown on every product; shop and payment stay in the detail. */
function factsOf(row: ReportRow) {
  const price = 'priceRange' in row ? row.priceRange : row.price
  return {
    title: row.title || row.productId,
    url: webUrl(row.url),
    image: webUrl(row.image),
    price: price === '' ? '—' : compactPrice(price),
  }
}

/** Shop, payment band, and the board's extra counts. */
function ProductDetails(props: { row: ReportRow; t: Copy['t'] }) {
  const { row, t } = props
  const category = row.leafCategory || row.category
  const extras: Array<[ReportKey, string]> = 'priceRange' in row
    ? [['detail.clicks', row.clicks], ['detail.orders', row.cardOrderCount]]
    : []
  return <div className={css.detail}>
    <dl>
      <div><dt>{t('detail.shop')}</dt><dd>{row.shop === '' ? '—' : row.shop}</dd></div>
      <div><dt>{t('detail.pay')}</dt><dd>{row.payAmount === '' ? '—' : compactBand(row.payAmount)}</dd></div>
      {category !== '' && <div><dt>{t('detail.category')}</dt><dd>{category}</dd></div>}
      {extras.map(([key, value]) => value === '' ? null : <div key={key}><dt>{t(key)}</dt><dd>{value}</dd></div>)}
    </dl>
  </div>
}

type ItemProps = ReportRowsProps & Copy & { row: ReportRow; emphasis: Sort }

function Row(props: ItemProps & { index: number; style: { transform: string }; measure: (element: Element | null) => void }) {
  const { row, t } = props
  const { title, url, image, price } = factsOf(row)
  const { rank, move, path } = movementOf(row, t)
  return <article data-index={props.index} ref={props.measure} className={css.row} style={props.style}>
    {image === undefined ? <span className={css.noImage} aria-hidden="true" /> : <button type="button" className={css.thumb}
      title={t('image.open')} aria-label={t('image.openNamed', { title })}
      onClick={() => { props.onZoom({ src: image, alt: t('image.alt', { title }) }) }}>
      <img src={image} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" />
    </button>}
    <div className={css.details}>
      <div className={css.title} title={title}>
        {url === undefined ? <strong>{title}</strong> : <a href={url} target="_blank" rel="noopener noreferrer">{title}</a>}
      </div>
      <div className={css.metrics}>
        <strong className={css.price} title={t('metric.price')}>{price}</strong>
      </div>
      <ProductDetails row={row} t={t} />
    </div>
    <div className={css.side}>
      {props.emphasis === 'delta'
        ? <><strong className={`${css.lead} ${move.tone}`}>{move.text}</strong><small className={css.follow}>{path}</small></>
        : <><strong className={css.lead}>{rank}</strong><small className={`${css.follow} ${move.tone}`}>{move.text}</small></>}
    </div>
  </article>
}

function Tile(props: ItemProps) {
  const { row, t } = props
  const { title, url, image, price } = factsOf(row)
  const { rank, move } = movementOf(row, t)
  const [lead, follow] = props.emphasis === 'delta'
    ? [<b key="lead" className={move.tone}>{move.text}</b>, <span key="follow">{rank}</span>]
    : [<b key="lead">{rank}</b>, <span key="follow" className={move.tone}>{move.text}</span>]
  return <article className={css.tile}>
    <div className={css.media}>
      {image === undefined ? <span className={css.noImage} aria-hidden="true" /> : <button type="button" className={css.cover}
        title={t('image.open')} aria-label={t('image.openNamed', { title })}
        onClick={() => { props.onZoom({ src: image, alt: t('image.alt', { title }) }) }}>
        <img src={image} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" />
      </button>}
      <span className={css.tileBadge}>{lead}{follow}</span>
    </div>
    <div className={css.title} title={title}>
      {url === undefined ? <strong>{title}</strong> : <a href={url} target="_blank" rel="noopener noreferrer">{title}</a>}
    </div>
    <div className={css.tileMeta}>
      <strong className={css.price} title={t('metric.price')}>{price}</strong>
    </div>
    <ProductDetails row={row} t={t} />
  </article>
}

function SearchIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" strokeLinecap="round" /></svg>
}

function AskIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 3.5h10v7H7l-3 2.5v-2.5H3z" strokeLinejoin="round" /></svg>
}

function FilterIcon() {
  return <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M2.5 3.5h11l-4.25 5v4l-2.5 1v-5z" strokeLinejoin="round" /></svg>
}

function ListIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 4.5h10M3 8h10M3 11.5h10" strokeLinecap="round" /></svg>
}

function GridIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></svg>
}
