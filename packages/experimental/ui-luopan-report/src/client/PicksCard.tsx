/** Daily formal recommendations, the complete source report and this tenant's saved test list. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PickItemView, PicksItemsReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import './picks-definition.ts'
import { picksApi, webUrl } from './api.ts'
import { usePickData, usePickWriter, type LibraryApi } from './picks-data.ts'
import { ORIGIN_KEY, RESULT_KEY, SKIP_REASONS, recommendingOrigins, reviewKey, rowsFor, selectedRowIndex,
  type Decision, type PickReviewStore, type ReviewRow, type RowKey, type SkipBanner, type SkipReason,
} from './picks-review.ts'
import { RECOMMENDED, sellingPriceOf, type Buying } from './picks-view.ts'
import css from './report.module.css'

const SKIP_LABEL = {
  brand: 'picks.skip.brand', supply: 'picks.skip.supply', style: 'picks.skip.style',
  selling: 'picks.skip.selling', direct: 'picks.skip.direct',
} as const

/** Data access and sidebar navigation of a mounted recommendation card. */
export interface PicksCardActions {
  sessionId: string
  loadPicks: (pickId: string, signal: AbortSignal) => Promise<PicksItemsReply>
  openPick: (pickId: string, seq: RowKey) => void
  openBoard?: (pickId: string, automatic: boolean) => void
  useSelectedPick: (pickId: string) => RowKey | undefined
  review: PickReviewStore
  libraryApi?: LibraryApi
}

type Props = PropsRuntime<'conversation.chat.node', 'luopan-picks'> & PropsLocale<'luopanReport'> & PicksCardActions
type T = Props['t']

/** Buying-price cell text, e.g. `¥52`, `≈¥18`, `未找到`. */
export function buyingText(buying: Buying, t: T): string {
  if (buying.kind === 'confirmed') return buying.price
  if (buying.kind === 'lead') return t('picks.buyLead', { price: buying.price })
  return t(buying.kind === 'missing' ? 'picks.buyMissing' : 'picks.buyUnconfirmed')
}

function skipEffect(reason: SkipReason, item: PickItemView, t: T): string {
  if (reason === 'brand') return item.shop === '' ? t('picks.skip.only') : t('picks.skip.brandEffect', { shop: item.shop })
  if (reason === 'style') return t('picks.skip.styleEffect', { title: item.title })
  if (reason === 'direct') return t('picks.skip.directEffect')
  return t('picks.skip.only')
}

function decisionNote(decision: Decision | undefined, t: T): string {
  if (decision === undefined) return ''
  if (decision.reason === 'brand' && decision.shop !== undefined) return t('picks.batch.blocked', { shop: decision.shop })
  if (decision.reason === 'style' && decision.category !== undefined) return t('picks.batch.down', { category: decision.category })
  if (decision.reason === 'direct') return t('picks.skip.direct')
  if (decision.reason === 'supply') return t('picks.skip.supply')
  if (decision.reason === 'selling') return t('picks.skip.selling')
  return t('picks.status.skipped')
}

function picksNoteText(report: boolean, library: boolean, hasSaved: boolean, t: T): string {
  if (report) return t('picks.reportHint')
  if (library) return t('picks.savedHint')
  if (!hasSaved) return t('picks.readHint')
  return t('picks.feedHint')
}

function emptyText(library: boolean, main: boolean, t: T): string {
  if (library) return t('picks.library.empty')
  if (main) return t('picks.noRecommendations')
  return t('picks.empty')
}

/**
 * @param props - published card, tenant reads, navigation and localized copy.
 * @returns the daily product list or an earlier card's original report.
 */
export function PicksCard({ node, sessionId, loadPicks, openPick, openBoard, useSelectedPick, review, libraryApi = picksApi, t }: Props) {
  const { pickId, date, category } = node.data
  const key = reviewKey(sessionId, pickId)
  const line = review.useLine(key)
  const selected = useSelectedPick(pickId)
  const load = useCallback((signal: AbortSignal) => loadPicks(pickId, signal), [loadPicks, pickId])
  const data = usePickData(load, review)
  const { reply, failed, retry } = data
  const writer = usePickWriter(review, libraryApi, { sessionId, pickId }, load, data)
  const view = line.view
  const rows = useMemo(() => reply ? rowsFor(view, reply, line) : [], [reply, view, line])
  const activeKey = reply && selected !== undefined ? rows[selectedRowIndex(rows, selected, reply, sessionId)]?.key : undefined
  const saved = useMemo(() => new Set(reply?.saved?.map(product => product.key) ?? []), [reply])
  const archived = reply?.latestPickId !== undefined && reply.latestPickId !== pickId
  const autoOpenedPickId = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (reply === undefined || archived || openBoard === undefined || autoOpenedPickId.current === pickId) return
    autoOpenedPickId.current = pickId
    openBoard(pickId, true)
  }, [archived, openBoard, pickId, reply])
  const choices = useMemo(() => {
    const sources = (reply?.recommendations ?? []).flatMap(product => product.sources).filter(source => source.item.verdict === RECOMMENDED)
    return {
      origins: [...new Set((reply?.recommendations ?? []).flatMap(recommendingOrigins))],
      categories: [...new Set(sources.map(source => source.category).filter(Boolean))],
    }
  }, [reply])
  const skipping = line.skip === null ? undefined : rows.find(row => row.key === line.skip?.key)
  const openRow = useCallback((rowKey: RowKey): void => { openPick(pickId, rowKey) }, [openPick, pickId])
  useEffect(() => {
    if (line.skip === null) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') review.cancelSkip(key)
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [line.skip, review, key])
  const main = view === 'list'
  const library = view === 'library'
  const report = view === 'report'
  const show = useCallback((next: 'list' | 'library' | 'report'): void => { review.setView(key, next) }, [review, key])
  const openPrefs = useCallback((): void => { review.setView(key, 'prefs') }, [review, key])
  const backToList = useCallback((): void => { show('list') }, [show])
  const unblockShop = useCallback((shop: string): void => { review.unblockShop(key, shop) }, [review, key])
  const restoreCategory = useCallback((name: string): void => { review.restoreCategory(key, name) }, [review, key])
  const resetPrefs = useCallback((): void => { review.resetPreferences(key) }, [review, key])
  const chooseSkipReason = useCallback((reason: SkipReason): void => { review.chooseSkipReason(key, reason) }, [review, key])
  const cancelSkip = useCallback((): void => { review.cancelSkip(key) }, [review, key])
  const confirmSkip = useCallback((): void => {
    if (line.skip === null || skipping === undefined) return
    review.confirmSkip(key, skipping, line.skip.reason)
    const next = rows[rows.findIndex(row => row.key === skipping.key) + 1]
    if (next) openRow(next.key)
  }, [line.skip, review, key, skipping, rows, openRow])
  if (archived && main) return <section className={css.archiveCard} data-luopan-picks={pickId}>
    <button type="button" className={css.picksQuiet} onClick={() => { show('report') }}>
      {t('picks.originalNamed', { category, id: pickId })}
    </button>
  </section>
  return <>
    {line.banner && <ConfirmBanner banner={line.banner} t={t} onPrefs={openPrefs} />}
    <section className={css.card} data-luopan-picks={pickId}>
      {(main || library || report) && <>
        <header className={css.picksHeader}>
          <h2 className={css.picksTitle}>{archived ? t('picks.originalNamed', { category, id: pickId }) : t('picks.dailyTitle')}</h2>
          <time className={css.pickDate} dateTime={date}>{date}</time>
          {openBoard && !archived && <button type="button" className={css.boardReturn}
            onClick={() => { openBoard(pickId, false) }}>{t('board.open')}</button>}
          {archived && <button type="button" className={css.picksQuiet} onClick={() => { show('list') }}>{t('picks.collapse')}</button>}
        </header>
        {!archived && <div className={css.picksHeadActions} role="group" aria-label={t('picks.dailyTitle')}>
          <button type="button" aria-pressed={main} onClick={() => { show('list') }}>{t('picks.feed')}</button>
          {reply?.saved !== undefined && <button type="button" aria-pressed={library} onClick={() => { show('library') }}>
            {saved.size > 0 ? t('picks.libraryLinkCount', { count: saved.size }) : t('picks.libraryLink')}
          </button>}
          <button type="button" aria-pressed={report} onClick={() => { show('report') }}>{t('picks.original')}</button>
        </div>}
        {reply && <>
          {report && !archived && <h3 className={css.reportScope}>{t('picks.reportScope', { category, id: pickId })}</h3>}
          <p className={css.picksNote}>{picksNoteText(report, library, reply.saved !== undefined, t)}</p>
          {report && node.data.dataWindow !== '' && <p className={css.picksWindow}>{t('picks.window', { window: node.data.dataWindow })}</p>}
        </>}
        {reply === undefined && !failed && <p className={css.picksNote} role="status">{t('picks.loading')}</p>}
        {failed && <p className={css.picksNote} role="alert">{t('picks.failed')} <button type="button" onClick={retry}>{t('retry')}</button></p>}
        {writer.failure && <p className={css.picksNote} role="alert">
          {t(writer.failure === 'unknown' ? 'picks.writeUnknown' : 'picks.writeFailed')}
        </p>}
        {reply && <>
          {main && <div className={css.picksFilters}>
            <span className={css.pickCount}>{t('picks.visibleCount', { count: rows.length })}</span>
            {choices.origins.length > 1 && <select aria-label={t('picks.sourceFilter')} value={line.originFilter}
              onChange={(event) => { review.filter(key, { originFilter: choices.origins.find(origin => event.target.value === origin) ?? '' }) }}>
              <option value="">{t('picks.allSources')}</option>
              {choices.origins.map(origin => <option key={origin} value={origin}>{t(ORIGIN_KEY[origin])}</option>)}
            </select>}
            {choices.categories.length > 1 && <select aria-label={t('picks.categoryFilter')} value={line.categoryFilter}
              onChange={(event) => { review.filter(key, { categoryFilter: event.target.value }) }}>
              <option value="">{t('picks.allCategories')}</option>
              {choices.categories.map(name => <option key={name} value={name}>{name}</option>)}
            </select>}
          </div>}
          {rows.length === 0 ? <p className={css.picksNote}>{emptyText(library, main, t)}
            {main && (line.originFilter || line.categoryFilter) && <button type="button"
              onClick={() => { review.filter(key, { originFilter: '', categoryFilter: '' }) }}>{t('picks.clearFilters')}</button>}
          </p>
            : <div className={css.picksTable}>
              {rows.map((row) => {
                const product = row.product
                const added = product !== undefined && saved.has(product.key)
                let status: string | undefined
                if (report) status = row.item.verdict
                else if (library) status = product?.result ? t(RESULT_KEY[product.result]) : t('picks.library.pending')
                else if (!added && line.decisions[row.key]) status = t('picks.status.skipped')
                const addedLabel = added ? 'picks.status.added' : 'picks.add'
                return <PickRow key={row.key} row={row} active={activeKey === row.key} t={t}
                  status={status}
                  open={openRow}
                  action={main && product && reply.saved !== undefined ? <button type="button" disabled={added || writer.blocked}
                    className={css.pickSave} onClick={() => { void writer.write(product, 'put') }}>
                    {t(addedLabel)}
                  </button> : undefined} />
              })}
            </div>}
          {main && Object.keys(line.decisions).length > 0 && <p className={css.picksBatchLink}>
            <button type="button" className={css.picksQuiet} onClick={() => { review.setView(key, 'batch') }}>{t('picks.batch.link')}</button>
          </p>}
        </>}
      </>}
      {view === 'batch' && <><header className={css.picksHeader}><strong>{t('picks.batch.title')}</strong>
        <button type="button" onClick={() => { show('list') }}>{t('picks.back')}</button></header>
      <ul className={css.picksPlainList}>{rows.filter(row => line.decisions[row.key]).map(row => <li key={row.key}>
        {row.item.title}<span>{decisionNote(line.decisions[row.key], t)}</span>
      </li>)}</ul></>}
      {view === 'prefs' && <PrefsView shops={line.blockedShops} categories={line.downweighted} t={t}
        onBack={backToList} onUnblock={unblockShop}
        onRestore={restoreCategory} onReset={resetPrefs} />}
    </section>
    {skipping && line.skip && <SkipSheet item={skipping.item} reason={line.skip.reason} t={t}
      onReason={chooseSkipReason} onCancel={cancelSkip}
      onPrefs={openPrefs}
      onConfirm={confirmSkip} />}
  </>
}

function ConfirmBanner({ banner, t, onPrefs }: { banner: SkipBanner; t: T; onPrefs: () => void }) {
  let lead: string
  if (banner.kind === 'plain') lead = t('picks.banner.plainLead', { title: banner.title })
  else if (banner.kind === 'blocked') lead = t('picks.banner.blockedLead', { title: banner.title, shop: banner.shop })
  else lead = t('picks.banner.downLead', { title: banner.title, category: banner.category })
  return <p className={css.picksBanner}>
    {lead}<button type="button" className={css.picksQuiet} onClick={onPrefs}>{t('picks.prefs')}</button>{t('picks.banner.tail')}
  </p>
}


function PickRow({ row, active, status, action, t, open }: {
  row: ReviewRow
  active: boolean
  status: string | undefined
  action: React.ReactNode
  t: T
  open: (key: RowKey) => void
}) {
  const { item, product } = row
  const origins = product ? recommendingOrigins(product) : []
  const image = webUrl(item.image)
  const url = webUrl(item.productUrl)
  const [zoom, setZoom] = useState(false)
  const openRow = useCallback(() => { open(row.key) }, [open, row.key])
  const closeZoom = useCallback(() => { setZoom(false) }, [])
  const price = sellingPriceOf(item.priceText)?.text
  return <div className={css.pickRow} data-active={active || undefined}>
    {image ? <button type="button" className={css.pickZoom} aria-label={t('image.openNamed', { title: item.title })}
      onClick={() => { setZoom(true) }}><img className={css.pickThumb} src={image} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" /></button>
      : <span className={css.pickThumb} data-pick-thumb="" />}
    <button type="button" className={css.pickRowOpen} onClick={openRow} aria-current={active ? 'true' : undefined}
      aria-label={t('picks.openDetail', { title: item.title })}>
      <span className={css.pickTitleText}>{item.title}</span>
      {item.reason && <span className={css.pickReason}>{item.reason}</span>}
      <span className={css.pickMeta}>
        {price && <span className={css.pickPrice}>{price}</span>}
        {item.shop && <span>{item.shop}</span>}
        {origins.length > 1 && origins.map(origin => (
          <span key={origin} className={css.pickOrigin}>{t(ORIGIN_KEY[origin])}</span>
        ))}
        {status && <span>{status}</span>}
        <span className={css.detailLabel}>{t('picks.details')}</span>
      </span>
    </button>
    {(action || url) && <div className={css.rowActions}>
      {action}
      {url && <a href={url} target="_blank" rel="noopener noreferrer">{t('picks.productPage')}</a>}
    </div>}
    {zoom && image && <ImageLightbox src={image} alt={t('image.alt', { title: item.title })}
      labels={{ dialog: t('lightbox.dialog'), close: t('lightbox.close') }} onClose={closeZoom} />}
  </div>
}

function PrefsView({ shops, categories, t, onBack, onUnblock, onRestore, onReset }: {
  shops: readonly string[]
  categories: readonly string[]
  t: T
  onBack: () => void
  onUnblock: (shop: string) => void
  onRestore: (category: string) => void
  onReset: () => void
}) {
  return <>
    <header className={css.picksHeader}>
      <h2 className={css.picksTitle}>{t('picks.prefs.title')}</h2>
      <button type="button" className={css.picksQuiet} onClick={onBack}>{t('picks.back')}</button>
    </header>
    <section className={css.picksPref}>
      <h3>{t('picks.prefs.shops')}</h3>
      {shops.length === 0 && <p className={css.picksNote}>{t('picks.prefs.shopsEmpty')}</p>}
      {shops.map(shop => <p key={shop} className={css.picksPrefRow}>{shop}
        <button type="button" className={css.picksQuiet} onClick={() => { onUnblock(shop) }}>{t('picks.prefs.unblock')}</button>
      </p>)}
    </section>
    <section className={css.picksPref}>
      <h3>{t('picks.prefs.categories')}</h3>
      {categories.length === 0 && <p className={css.picksNote}>{t('picks.prefs.categoriesEmpty')}</p>}
      {categories.map(category => <p key={category} className={css.picksPrefRow}>{category}
        <button type="button" className={css.picksQuiet} onClick={() => { onRestore(category) }}>{t('picks.prefs.restore')}</button>
      </p>)}
    </section>
    <p><button type="button" className={css.picksQuiet} onClick={onReset}>{t('picks.prefs.reset')}</button></p>
  </>
}

function SkipSheet({ item, reason, t, onReason, onCancel, onPrefs, onConfirm }: {
  item: PickItemView
  reason: SkipReason
  t: T
  onReason: (reason: SkipReason) => void
  onCancel: () => void
  onPrefs: () => void
  onConfirm: () => void
}) {
  return <div className={css.picksOverlay} role="dialog" aria-modal="true" aria-labelledby="picks-skip-title">
    <div className={css.picksSheet}>
      <h2 id="picks-skip-title">{t('picks.skip.title')}</h2>
      <p>{t('picks.skip.lead', { title: item.title })}</p>
      {SKIP_REASONS.map(choice => <button key={choice} type="button" className={css.picksChoice} aria-pressed={choice === reason}
        onClick={() => { onReason(choice) }}>
        <span>{t(SKIP_LABEL[choice])}</span>
        <span className={css.pickSoft}>{skipEffect(choice, item, t)}</span>
      </button>)}
      <div className={css.picksSheetFoot}>
        <button type="button" className={css.picksQuiet} onClick={onPrefs}>{t('picks.prefs')}</button>
        <span className={css.picksActionRow}>
          <button type="button" onClick={onCancel}>{t('picks.skip.cancel')}</button>
          <button type="button" onClick={onConfirm}>{t('picks.skip.confirm')}</button>
        </span>
      </div>
    </div>
  </div>
}
