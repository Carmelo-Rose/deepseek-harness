/** Full-width shopping surface for a published picks Session. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  IconCheckOutlineMedium, IconImageOutlineRegular, IconPlusOutlineMedium, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PickItemView, PickProductView, PicksItemsReply, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import { picksApi, webUrl } from './api.ts'
import { usePickData, usePickWriter, type LibraryApi } from './picks-data.ts'
import { buyingText } from './PicksCard.tsx'
import { RECOMMENDED, buyingOf, sellingPriceOf } from './picks-view.ts'
import { RESULT_KEY, SIGNAL_KEY, recommendingOrigins, reviewKey, rowsFor, type PickReviewStore, type TestResult } from './picks-review.ts'
import css from './board.module.css'

type Copy = PropsLocale<'luopanReport'>
type T = Copy['t']
type Actions = {
  getTarget: () => PicksItemsRequest | undefined
  loadPicks: (target: PicksItemsRequest, signal: AbortSignal) => Promise<PicksItemsReply>
  review: PickReviewStore
  watch: (sessionId: string, refresh: () => void) => () => void
  dismissBoard: () => void
  libraryApi?: LibraryApi
}

/**
 * Show the current daily publication without mounting the conversation composer.
 * @param props - authorized card coordinates and connection-owned operations.
 * @returns the shopping board or a route back to the conversation.
 */
export function PicksBoard(props: PropsRuntime<'main'> & Copy & Actions) {
  const target = props.getTarget()
  return target ? <Board key={reviewKey(target.sessionId, target.pickId)} {...props} target={target} />
    : <button type="button" onClick={() => { props.dismissBoard() }}>{props.t('dismiss')}</button>
}

type Overlay = { kind: 'photo'; key: string } | { kind: 'list'; edit?: string; remove?: string }

function boardTitle(sessionId: string, algorithm: boolean | undefined, t: T): string {
  if (sessionId.startsWith('luopan-picks-acc-')) return t('board.acc')
  if (sessionId.startsWith('luopan-picks-main-')) return t('board.main')
  if (algorithm) return t('picks.origin.algorithm')
  return t('picks.dailyTitle')
}

function scoreLabel(
  sort: 'score' | 'new' | 'rise',
  item: PickItemView,
  ranking: NonNullable<PickProductView['ranking']>,
  t: T,
): string {
  if (sort === 'rise' && ranking.delta !== undefined) {
    return t('board.delta', { count: (ranking.delta > 0 ? '+' : '') + String(ranking.delta) })
  }
  if (sort === 'new' && item.climb?.signal === 'new') return t('event.NEW_ENTRY')
  return t('board.score', { score: ranking.score.toFixed(1) })
}

function recordLabel(editing: boolean, result: PickProductView['result'], t: T): string {
  if (editing) return t('board.collapse')
  if (result) return t('picks.library.edit')
  return t('board.result')
}

function Board({ target, loadPicks, review, libraryApi = picksApi, watch, t }: Actions & Copy & { target: PicksItemsRequest }) {
  const { sessionId, pickId } = target
  const load = useCallback((signal: AbortSignal) => loadPicks({ sessionId, pickId }, signal), [loadPicks, sessionId, pickId])
  const data = usePickData(load, review)
  const { reply, failed, refreshing, retry } = data
  useEffect(() => watch(sessionId, review.invalidate), [sessionId, watch, review])
  const latest = reply?.latestPickId ?? pickId
  const current = reviewKey(sessionId, latest)
  const line = review.useLine(current)
  const writer = usePickWriter(review, libraryApi, { sessionId, pickId: latest }, load, data)
  const [overlay, setOverlay] = useState<Overlay>()
  const editTrigger = useRef<HTMLButtonElement | null>(null)
  const close = useCallback((): void => { setOverlay(undefined) }, [])
  const list = useCallback((): void => { setOverlay({ kind: 'list' }) }, [])
  const busy = writer.blocked
  const saved = useMemo(() => new Set(reply?.saved?.map(item => item.key)), [reply])
  const products = reply?.recommendations
  const categories = useMemo(() => [...new Set(products?.flatMap(product => product.sources
    .filter(source => source.item.verdict === RECOMMENDED && source.category !== '')
    .map(source => source.category)))], [products])
  const category = categories.includes(line.categoryFilter) ? line.categoryFilter : ''
  const [sort, setSort] = useState<'score' | 'new' | 'rise'>('score')
  const [includeTested, setIncludeTested] = useState(false)
  const filtered = useMemo(() => reply ? rowsFor('list', reply, { categoryFilter: category, originFilter: '' }) : [], [reply, category])
  const tested = filtered.filter(row => row.product?.recentlyTested).length
  const visible = useMemo(() => {
    const rows = filtered.filter(row => includeTested || !row.product?.recentlyTested)
    if (sort === 'rise') return rows.sort((a, b) =>
      (b.product?.ranking?.delta ?? -Infinity) - (a.product?.ranking?.delta ?? -Infinity))
    if (sort === 'new') return rows.sort((a, b) =>
      Number(b.item.climb?.signal === 'new') - Number(a.item.climb?.signal === 'new')
      || (b.product?.ranking?.observedAt ?? b.product?.firstPublishedAt ?? '').localeCompare(
        a.product?.ranking?.observedAt ?? a.product?.firstPublishedAt ?? ''))
    return rows
  }, [filtered, includeTested, sort])
  const algorithm = products?.length
    ? products.every(product => recommendingOrigins(product).includes('algorithm'))
    : reply?.card.source === 'algorithm'
  const photo = overlay?.kind === 'photo' ? products?.find(product => product.key === overlay.key) : undefined
  const addProduct = useCallback((product: PickProductView): void => { void writer.write(product, 'put') }, [writer])
  const saveButton = (product: PickProductView) => reply?.saved !== undefined && (
    <SaveButton product={product} added={saved.has(product.key)} busy={busy} t={t}
      onAdd={addProduct} onList={list} />
  )
  const saveResult = useCallback(async (entry: PickProductView, result: TestResult | null): Promise<void> => {
    const trigger = editTrigger.current
    if (!await writer.write(entry, { result })) return
    setOverlay(active => active === overlay ? { kind: 'list' } : active)
    if (trigger?.isConnected && trigger === editTrigger.current) trigger.focus({ preventScroll: true })
  }, [editTrigger, overlay, setOverlay, writer])
  const notice = failed ? <div role="alert" className={css.notice}>{t('picks.failed')}
    <button type="button" onClick={retry}>{t('retry')}</button></div>
    : writer.failure && <p role="alert" className={css.notice}>{t(writer.failure === 'unknown' ? 'picks.writeUnknown' : 'picks.writeFailed')}</p>
  return <section className={css.board} data-luopan-picks={latest} data-picks-board="" aria-busy={refreshing}>
    <header className={css.header} data-window-drag="">
      <div className={css.bar}>
        <div className={css.brand}>
          <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" strokeWidth="2.4" />
            <path d="M23 9 19 19 9 23 13 13Z" fill="currentColor" /><circle cx="16" cy="16" r="1.6" className={css.center} /></svg>
          {t('title')}
          {reply && <time dateTime={reply.card.date}>{reply.card.date}</time>}
        </div>
        {reply?.saved !== undefined && <button className={css.basket} type="button" onClick={list} aria-haspopup="dialog">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14l1.4 13H3.6L5 7Z M8 9V6a4 4 0 0 1 8 0v3" /></svg>
          {t('board.list')}<span aria-live="polite" data-filled={saved.size > 0}>{saved.size}</span>
        </button>}
      </div>
    </header>
    <div className={css.body}>
      {(!photo && !(overlay?.kind === 'list' && reply?.saved !== undefined)) && notice}
      {!reply && !failed && <div className={css.grid} role="status" aria-label={t('picks.loading')}>
        {[0, 1, 2, 3].map(i => <div className={css.skeleton} key={i} />)}
      </div>}
      {reply && <>
        <div className={css.intro}>
          <div className={css.head}>
            <h1>{boardTitle(sessionId, algorithm, t)}</h1>
            <p>
              {t('picks.visibleCount', { count: visible.length })}
              {products?.some(p => p.ranking?.samples) ? ' · ' + t('board.personal') : ''}
            </p>
          </div>
          <div className={css.toolbar}>
            {categories.length > 1 && <div className={css.filters} role="group" aria-label={t('picks.categoryFilter')}>
              {['', ...categories].map(name => <button key={name} type="button" aria-pressed={category === name}
                onClick={() => { review.filter(current, { categoryFilter: name, originFilter: '' }) }}>
                {name || t('board.all')}
              </button>)}
            </div>}
            <div className={css.sorts}>
              {tested > 0 && <label><input type="checkbox" checked={includeTested}
                onChange={(event) => { setIncludeTested(event.target.checked) }} />{t('board.tested', { count: tested })}</label>}
              <div role="group" aria-label={t('board.order')}>
                {(['score', 'new', 'rise'] as const).map(key => <button key={key} type="button"
                  aria-pressed={key === sort} onClick={() => { setSort(key) }}>{t(`board.sort.${key}`)}</button>)}
              </div>
            </div>
          </div>
        </div>
        {visible.length === 0 && <p className={css.empty}>{t('picks.noRecommendations')}</p>}
        <div className={css.grid}>
          {visible.map(({ product, item, key }) => product && <article key={key} className={css.tile} data-saved={saved.has(product.key)}>
            <button className={css.photo} type="button" onClick={() => { setOverlay({ kind: 'photo', key: product.key }) }}
              aria-label={t('picks.openDetail', { title: item.title })} aria-haspopup="dialog">
              <ProductImage item={item} t={t} />
              {product.ranking && <span className={css.score}>
                {scoreLabel(sort, item, product.ranking, t)}
              </span>}
            </button>
            <div className={css.info}>
              <h2 title={item.title}>{item.title}</h2>
              {item.reason && <p className={css.signal} title={item.reason}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 17 6-6 4 4 8-9m-7 0h7v7" /></svg>
                <span>{item.reason}</span>
              </p>}
              <div className={css.foot}><Prices item={item} t={t} />{saveButton(product)}</div>
            </div>
          </article>)}
        </div>
      </>}
    </div>
    {photo && <Modal open onClose={close} title={photo.item.title} closeLabel={t('picks.close')}
      className={css.modal} contentClassName={css.content}
      footer={<div className={css.actions}>
        <ProductLink item={photo.item} t={t} />
        {saveButton(photo)}
      </div>}>
      <div className={css.preview}>
        {notice}
        <ProductImage item={photo.item} t={t} />
        {photo.item.shop && <small>{photo.item.shop}</small>}
        {photo.ranking && <div className={css.breakdown}>
          <strong>{t('board.score', { score: photo.ranking.score.toFixed(1) })}</strong>
          <span>{t('board.market', { score: photo.ranking.market.toFixed(1) })}</span>
          {photo.ranking.samples > 0 && <span>{t('board.adjust', {
            count: photo.ranking.samples, change: (photo.ranking.score > photo.ranking.market ? '+' : '')
              + (photo.ranking.score - photo.ranking.market).toFixed(1),
          })}</span>}
        </div>}
        <ProductFacts item={photo.item} t={t} />
      </div>
    </Modal>}
    {overlay?.kind === 'list' && reply?.saved !== undefined && <Modal open onClose={close} title={t('board.list')} closeLabel={t('picks.close')}
      className={css.modal} contentClassName={css.content} footer={<button className={css.back} type="button" onClick={close}>{t('board.continue')}</button>}>
      <div>
        {notice}
        {saved.size > 0 && <p className={css.hint}>{t('board.feedback')}</p>}
        {saved.size === 0 && <p className={css.empty}>{t('board.empty')}</p>}
        {reply.saved.map(entry => <div key={entry.key} className={css.entry}>
          <div className={css.line}>
            <ProductImage item={entry.item} t={t} />
            <div><h3>{entry.item.title}</h3><Prices item={entry.item} t={t} /></div>
          </div>
          <div className={css.tools}>
            <span className={css.status} data-result={entry.result ?? 'pending'} role="status">
              {entry.result ? t(RESULT_KEY[entry.result]) : t('board.pending')}
            </span>
            <button type="button" className={css.record} aria-expanded={overlay.edit === entry.key}
              aria-disabled={busy} onClick={(event) => {
                if (busy) return
                editTrigger.current = event.currentTarget
                if (overlay.edit === entry.key) list()
                else setOverlay({ kind: 'list', edit: entry.key })
              }}>
              {recordLabel(overlay.edit === entry.key, entry.result, t)}
            </button>
            <button type="button" disabled={busy} onClick={() => {
              if (entry.result) setOverlay({ kind: 'list', remove: entry.key })
              else void writer.write(entry, 'remove')
            }}>{t('board.remove')}</button>
          </div>
          {overlay.remove === entry.key && <div className={css.tools}>
            <p>{t('board.removeHint')}</p>
            <button type="button" disabled={busy} onClick={() => { void writer.write(entry, 'remove') }}>{t('board.confirmRemove')}</button>
            <button type="button" onClick={list}>{t('picks.library.cancel')}</button>
          </div>}
          {overlay.edit === entry.key && <ResultEditor entry={entry} disabled={busy} t={t}
            onSave={saveResult} />}
        </div>)}
      </div>
    </Modal>}
  </section>
}

function ResultEditor({ entry, disabled, t, onSave }: {
  entry: PickProductView
  disabled: boolean
  t: T
  onSave: (entry: PickProductView, result: TestResult | null) => Promise<void>
}) {
  const [draft, setDraft] = useState<TestResult | undefined>(entry.result)
  return <form className={css.editor} onSubmit={(event) => {
    event.preventDefault()
    if (!disabled && draft !== undefined && draft !== entry.result) void onSave(entry, draft)
  }}>
    <div className={css.options} role="radiogroup" aria-label={t('picks.library.result')}>
      {(['orders', 'clicks', 'none'] as const).map(choice => <label key={choice}>
        <input type="radio" name="result" checked={draft === choice} disabled={disabled}
          onChange={() => { setDraft(choice) }} />
        {t(RESULT_KEY[choice])}
      </label>)}
    </div>
    <div className={css.tools}>
      {entry.result && <button type="button" disabled={disabled}
        onClick={() => { void onSave(entry, null) }}>{t('picks.library.withdraw')}</button>}
      <button type="submit" className={css.record} disabled={disabled || draft === undefined || draft === entry.result}>
        {t('picks.library.save')}
      </button>
    </div>
  </form>
}

function ProductLink({ item, t }: { item: PickItemView; t: T }) {
  const url = webUrl(item.productUrl)
  if (!url) return null
  const host = new URL(url).hostname
  const douyin = ['jinritemai.com', 'douyin.com'].some(domain => host === domain || host.endsWith(`.${domain}`))
  return <a href={url} target="_blank" rel="noopener noreferrer">{t(douyin ? 'board.douyin' : 'picks.productPage')}</a>
}

function ProductFacts({ item, t }: { item: PickItemView; t: T }) {
  const price = sellingPriceOf(item.priceText)
  const cost = buyingOf(item)
  const ranks = item.climb?.ranks.join(' → ') || item.rankChange
  const lastRank = item.climb?.ranks.at(-1)
  const signal = item.climb?.signal === 'steady' && lastRank !== undefined
    ? t('board.streak', { count: item.climb.rounds, rank: lastRank })
    : item.climb && t(SIGNAL_KEY[item.climb.signal])
  // The algorithm publisher also writes its rank series into the free-text reason.
  const reason = ranks && item.reason.includes(ranks) ? signal || item.reason : item.reason || signal
  const showRanks = ranks && !reason?.includes(ranks)
  return <>
    {(reason || showRanks) && <dl className={css.insight}>
      {reason && <div><dt>{t('board.reason')}</dt><dd>{reason}</dd></div>}
      {showRanks && <div><dt>{t('board.ranks')}</dt><dd>{ranks}</dd></div>}
    </dl>}
    <dl className={css.market}>
      {price && <div><dt>{t('board.selling')}</dt><dd>{price.text}</dd></div>}
      {(cost.kind === 'confirmed' || cost.kind === 'lead') && <div>
        <dt>{t('picks.col.buy')}</dt><dd>{buyingText(cost, t)}</dd>
      </div>}
      {item.payBand && <div><dt>{t('detail.pay')}</dt><dd>{item.payBand}</dd></div>}
      {item.ordersBand && <div><dt>{t('picks.orders')}</dt><dd>{item.ordersBand}</dd></div>}
    </dl>
  </>
}

function SaveButton({ product, added, busy, t, onAdd, onList }: {
  product: PickProductView
  added: boolean
  busy: boolean
  t: T
  onAdd: (product: PickProductView) => void
  onList: () => void
}) {
  const add = useCallback((): void => { onAdd(product) }, [onAdd, product])
  return <button type="button" className={css.add} data-added={added} disabled={busy && !added}
    title={added ? t('board.savedAction') : product.item.title} onClick={added ? onList : add}>
    {added ? <IconCheckOutlineMedium size={15} /> : <IconPlusOutlineMedium size={15} />}
    {t(added ? 'board.added' : 'board.add')}
  </button>
}

function ProductImage({ item, t }: { item: PickItemView; t: T }) {
  const [broken, setBroken] = useState<string>()
  const src = webUrl(item.image)
  return src && src !== broken ? <img loading="lazy" src={src} alt={item.title}
    referrerPolicy="no-referrer" draggable={false} onError={() => { setBroken(src) }} />
    : <span className={css.missing}><IconImageOutlineRegular size={28} />{t('board.noImage')}</span>
}

function Prices({ item, t }: { item: PickItemView; t: T }) {
  const price = sellingPriceOf(item.priceText)
  const cost = buyingOf(item)
  return <dl className={css.prices}>
    <div><dt>{t('board.selling')}</dt><dd data-soft={!price?.stated}>{price?.text ?? '—'}</dd></div>
    <div><dt>{t('picks.col.buy')}</dt><dd data-soft={cost.kind !== 'confirmed'}>{buyingText(cost, t)}</dd></div>
  </dl>
}
