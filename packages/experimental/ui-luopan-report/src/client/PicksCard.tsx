/**
 * AI picks card: imported checks, algorithm picks, then buyer selections, each showing 推荐.
 * Other verdicts stay in one collapsed 不建议跟 group. After the rows load,
 * the first 推荐 opens in the right sidebar. Add, skip, and ask stay on that
 * detail. The test library lists unfilled rows first.
 * Rows load from the tenant-authorized card-data route. Algorithm climb is on
 * those rows when a published batch was scored. The list does not repeat that climb.
 * A title with an http(s) product URL opens that page in a new tab. The main
 * image opens a preview. The rest of the row opens the sidebar detail.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PickItemView, PicksItemsReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import './picks-definition.ts'
import { webUrl } from './api.ts'
import { RECOMMENDED, buyingOf, multipleOf, sellingPriceOf, type Buying } from './picks-view.ts'
import {
  RESULT_KEY, SKIP_REASONS, assembleRows, groupLibrary, orderedReview, reviewKey,
  type Decision, type LibraryEntry, type PickReviewStore, type ReviewRow, type SkipBanner, type SkipReason,
} from './picks-review.ts'
import css from './report.module.css'

const ORIGIN_KEY = { import: 'picks.origin.import', algorithm: 'picks.origin.algorithm', buyer: 'picks.origin.buyer' } as const
const SOURCE_NOTE = {
  algorithm: { empty: 'picks.algorithm.empty', unconfigured: 'picks.algorithm.unconfigured', unavailable: 'picks.algorithm.unavailable' },
  buyer: { empty: 'picks.buyer.empty', unconfigured: 'picks.buyer.unconfigured', unavailable: 'picks.buyer.unavailable' },
} as const
const SKIP_LABEL = {
  brand: 'picks.skip.brand', supply: 'picks.skip.supply', style: 'picks.skip.style',
  selling: 'picks.skip.selling', direct: 'picks.skip.direct',
} as const

/** Row loading, detail opening, and the screening store shared with the sidebar. */
export interface PicksCardActions {
  /** Recommendation Session that owns this card. */
  sessionId: string
  /** Read this card's rows; rejects when the tenant may not read them. */
  loadPicks: (pickId: string, signal: AbortSignal) => Promise<PicksItemsReply>
  /** Show one product of this card in the right sidebar. */
  openPick: (pickId: string, seq: number) => void
  /** The product this card's sidebar detail shows, if any. */
  useSelectedPick: (pickId: string) => number | undefined
  /** Add, skip, library, and preference state for this page. */
  review: PickReviewStore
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

function decisionNote(decision: Decision, t: T): string {
  if (decision.reason === 'brand' && decision.shop !== undefined) return t('picks.batch.blocked', { shop: decision.shop })
  if (decision.reason === 'style' && decision.category !== undefined) return t('picks.batch.down', { category: decision.category })
  if (decision.reason === 'direct') return t('picks.skip.direct')
  if (decision.reason === 'supply') return t('picks.skip.supply')
  if (decision.reason === 'selling') return t('picks.skip.selling')
  return t('picks.status.skipped')
}

/**
 * Render one recommendation card.
 * @param props - replayed node, locale, row loader, and the screening store.
 * @returns the card.
 */
export function PicksCard({ node, sessionId, loadPicks, openPick, useSelectedPick, review, t }: Props) {
  const card = node.data
  const key = reviewKey(sessionId, card.pickId)
  const line = review.useLine(key)
  const [reply, setReply] = useState<PicksItemsReply | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const selected = useSelectedPick(card.pickId)
  const openedList = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    loadPicks(card.pickId, controller.signal).then(setReply, () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => { controller.abort() }
  }, [card.pickId, loadPicks, attempt])
  const rows = useMemo(() => reply === null ? [] : assembleRows(reply.items, card.source), [reply, card.source])
  useEffect(() => {
    if (reply === null) return
    review.seed(key, rows)
  }, [reply, review, key, rows])
  useEffect(() => {
    if (line.view !== 'list' || rows.length === 0 || openedList.current || selected !== undefined) return
    const first = orderedReview(rows).find(row => row.item.verdict === RECOMMENDED)
    if (first === undefined) return
    openedList.current = true
    openPick(card.pickId, first.item.seq)
  }, [line.view, rows, selected, openPick, card.pickId])
  useEffect(() => {
    if (line.skip === null) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') review.cancelSkip(key)
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [line.skip, review, key])

  const total = reply === null ? card.total : rows.length
  const libraryCount = line.library.length
  const skipping = line.skip === null ? undefined : rows.find(row => row.item.seq === line.skip?.seq)
  const decided = Object.keys(line.decisions).length > 0
  const open = (seq: number): void => { openPick(card.pickId, seq) }
  const openLibrary = (): void => {
    review.setView(key, 'library')
    const first = line.library.find(entry => entry.result === null) ?? line.library[0]
    if (first !== undefined) open(first.seq)
  }

  return <>
    {line.view === 'list' && line.banner !== null && <ConfirmBanner banner={line.banner} t={t} onPrefs={() => { review.setView(key, 'prefs') }} />}
    <section className={css.card} data-luopan-picks={card.pickId}>
      {line.view === 'list' && <>
        <header className={css.picksHeader}>
          <strong className={css.picksTitle}>
            {t('picks.title', { category: card.category, total })}
            {card.revision > 1 && <span className={css.picksBadge}>{t('picks.revision')}</span>}
          </strong>
          <div className={css.picksHeadActions}>
            <button type="button" onClick={openLibrary}>
              {libraryCount > 0 ? t('picks.libraryLinkCount', { count: libraryCount }) : t('picks.libraryLink')}
            </button>
          </div>
        </header>
        {card.dataWindow !== '' && <p className={css.picksWindow}>{t('picks.window', { window: card.dataWindow })}</p>}
        {reply === null && !failed && <p className={css.picksNote}>{t('picks.loading')}</p>}
        {failed && <p className={css.picksNote}>
          {t('picks.failed')} <button type="button" onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>
        </p>}
        {(rows.length > 0 || reply?.sources !== undefined) && <PickList
          rows={rows}
          sources={reply?.sources}
          selected={selected}
          decisions={line.decisions}
          t={t}
          onOpen={open}
        />}
        {decided && <p className={css.picksBatchLink}>
          <button type="button" className={css.picksQuiet} onClick={() => { review.setView(key, 'batch') }}>{t('picks.batch.link')}</button>
        </p>}
      </>}
      {line.view === 'library' && <LibraryView line={line.library} rows={rows} selected={selected} t={t}
        onBack={() => { review.setView(key, 'list') }} onOpen={open} />}
      {line.view === 'batch' && <BatchView rows={rows} decisions={line.decisions} t={t}
        onBack={() => { review.setView(key, 'list') }} onLibrary={openLibrary} />}
      {line.view === 'prefs' && <PrefsView shops={line.blockedShops} categories={line.downweighted} t={t}
        onBack={() => { review.setView(key, 'list') }}
        onUnblock={(shop) => { review.unblockShop(key, shop) }}
        onRestore={(category) => { review.restoreCategory(key, category) }}
        onReset={() => { review.resetPreferences(key) }} />}
    </section>
    {skipping !== undefined && line.skip !== null && <SkipSheet item={skipping.item} reason={line.skip.reason} t={t}
      onReason={(reason) => { review.chooseSkipReason(key, reason) }}
      onCancel={() => { review.cancelSkip(key) }}
      onPrefs={() => { review.setView(key, 'prefs') }}
      onConfirm={() => {
        const seq = skipping.item.seq
        review.confirmSkip(key, { seq, title: skipping.item.title, shop: skipping.item.shop, reason: line.skip?.reason ?? 'brand' })
        const ordered = orderedReview(rows)
        const next = ordered[ordered.findIndex(row => row.item.seq === seq) + 1]
        if (next !== undefined) open(next.item.seq)
      }} />}
  </>
}

function ConfirmBanner({ banner, t, onPrefs }: { banner: SkipBanner; t: T; onPrefs: () => void }) {
  const lead = banner.kind === 'plain'
    ? t('picks.banner.plainLead', { title: banner.title })
    : banner.kind === 'blocked'
      ? t('picks.banner.blockedLead', { title: banner.title, shop: banner.shop })
      : t('picks.banner.downLead', { title: banner.title, category: banner.category })
  return <p className={css.picksBanner}>
    {lead}<button type="button" className={css.picksQuiet} onClick={onPrefs}>{t('picks.prefs')}</button>{t('picks.banner.tail')}
  </p>
}

function statusOf(decision: Decision | undefined, t: T): string | undefined {
  if (decision === undefined) return undefined
  return t(decision.status === 'added' ? 'picks.status.added' : 'picks.status.skipped')
}

function emptySourceNote(
  origin: 'import' | 'algorithm' | 'buyer',
  sources: PicksItemsReply['sources'],
  count: number,
  t: T,
): string | undefined {
  if (count > 0 || origin === 'import' || sources === undefined) return undefined
  const status = sources[origin]
  if (status === 'ready') return undefined
  return t(SOURCE_NOTE[origin][status])
}

function PickList({ rows, sources, selected, decisions, t, onOpen }: {
  rows: readonly ReviewRow[]
  sources: PicksItemsReply['sources']
  selected: number | undefined
  decisions: Readonly<Record<string, Decision>>
  t: T
  onOpen: (seq: number) => void
}) {
  const ordered = orderedReview(rows)
  const held = ordered.filter(row => row.item.verdict !== RECOMMENDED)
  const origins = (['import', 'algorithm', 'buyer'] as const).filter((origin) => {
    const has = ordered.some(row => row.origin === origin && row.item.verdict === RECOMMENDED)
    if (has) return true
    if (origin === 'import' || sources === undefined) return false
    return sources[origin] !== 'ready'
  })
  return <>
    <div className={css.picksTable}>
      <div className={css.picksHead} aria-hidden="true">
        <span />
        <span>{t('picks.col.product')}</span><span>{t('picks.col.price')}</span>
        <span>{t('picks.col.buy')}</span><span>{t('picks.col.multiple')}</span>
      </div>
      {origins.map((origin) => {
        const items = ordered.filter(row => row.origin === origin && row.item.verdict === RECOMMENDED)
        const note = emptySourceNote(origin, sources, items.length, t)
        const label = note ?? `${t(ORIGIN_KEY[origin])} ${RECOMMENDED} ${String(items.length)}`
        return <section key={origin} role="group" aria-label={label}>
          <h3 className={css.picksSource}>{t(ORIGIN_KEY[origin])}</h3>
          {note !== undefined
            ? <p className={css.picksNote}>{note}</p>
            : <>
              <div className={css.picksGroupTitle}>{RECOMMENDED}</div>
              {items.map(row => <PickRow key={row.item.seq} row={row} active={row.item.seq === selected}
                status={statusOf(decisions[String(row.item.seq)], t)} t={t} onOpen={() => { onOpen(row.item.seq) }} />)}
            </>}
        </section>
      })}
    </div>
    {held.length > 0 && <HeldGroup items={held} selected={selected} decisions={decisions} t={t} onOpen={onOpen} />}
  </>
}

/** Sheet verdicts other than 推荐. Collapsed until the reader opens it. */
function HeldGroup({ items, selected, decisions, t, onOpen }: {
  items: ReviewRow[]
  selected: number | undefined
  decisions: Readonly<Record<string, Decision>>
  t: T
  onOpen: (seq: number) => void
}) {
  const [expanded, setExpanded] = useState(false)
  return <div className={css.picksHold}>
    <button type="button" className={css.picksHoldToggle} aria-expanded={expanded} onClick={() => { setExpanded(open => !open) }}>
      <span>{t('picks.holdCount', { count: items.length })}</span>
      <span className={css.picksHoldNote}>{t('picks.holdNote')}</span>
    </button>
    {expanded && <div className={css.picksHoldBody}>
      {items.map(row => <PickRow key={row.item.seq} row={row} active={row.item.seq === selected}
        status={statusOf(decisions[String(row.item.seq)], t)} t={t} onOpen={() => { onOpen(row.item.seq) }} />)}
    </div>}
  </div>
}

function PickRow({ row, active, status, meta, action, t, onOpen }: {
  row: ReviewRow
  active: boolean
  status: string | undefined
  meta?: string
  action?: { label: string; name: string }
  t: T
  onOpen: () => void
}) {
  const item = row.item
  const image = webUrl(item.image)
  const product = webUrl(item.productUrl)
  const [zoom, setZoom] = useState(false)
  const price = sellingPriceOf(item.priceText)
  const buying = buyingOf(item)
  const multiple = multipleOf(item)
  const title = item.title
  return <div className={css.pickRow} data-active={active || undefined}>
    {action === undefined && <button type="button" className={css.pickRowOpen} aria-current={active ? 'true' : undefined}
      aria-label={t('picks.openDetail', { title })} onClick={onOpen} />}
    {image === undefined
      ? <span className={css.pickThumb} data-pick-thumb="" />
      : <button type="button" className={css.pickZoom} title={t('image.open')} aria-label={t('image.openNamed', { title })}
        onClick={() => { setZoom(true) }}>
        <img className={css.pickThumb} src={image} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" />
      </button>}
    <div className={css.pickMain}>
      <div className={css.pickTitleLine}>
        {product === undefined
          ? <span className={css.pickTitleText}>{title}</span>
          : <a className={css.pickTitleText} href={product} target="_blank" rel="noopener noreferrer">{title}</a>}
        {status !== undefined && <span className={css.picksStatus}>{status}</span>}
      </div>
      {(meta !== undefined || action !== undefined) && <div className={css.pickMeta}>
        {action !== undefined && <button type="button" className={css.pickLibraryAction} aria-current={active ? 'true' : undefined}
          aria-label={action.name} onClick={onOpen}>{action.label}</button>}
        {meta !== undefined && <span>{meta}</span>}
      </div>}
    </div>
    <span className={price?.stated === true ? css.pickNum : `${css.pickNum} ${css.pickSoft}`}
      title={price?.stated === false ? item.priceText : undefined} onClick={onOpen}>{price?.text ?? '—'}</span>
    <span className={buying.kind === 'confirmed' ? css.pickNum : `${css.pickNum} ${css.pickSoft}`}
      title={buying.kind === 'lead' ? item.sourceGrade : undefined} onClick={onOpen}>{buyingText(buying, t)}</span>
    <span className={multiple === undefined ? `${css.pickNum} ${css.pickSoft}` : css.pickNum} onClick={onOpen}>{multiple ?? '—'}</span>
    {zoom && image !== undefined && <ImageLightbox src={image} alt={t('image.alt', { title })}
      labels={{ dialog: t('lightbox.dialog'), close: t('lightbox.close') }}
      onClose={() => { setZoom(false) }} />}
  </div>
}

function LibraryRows({ title, items, selected, t, onOpen }: {
  title: string
  items: ReadonlyArray<{ entry: LibraryEntry; row: ReviewRow }>
  selected: number | undefined
  t: T
  onOpen: (seq: number) => void
}) {
  if (items.length === 0) return null
  return <>
    <h3 className={css.picksSource}>{title}</h3>
    {items.map(({ entry, row }) => {
      const sub = entry.sampleReview
        ? t('picks.library.seeReview')
        : t('picks.library.addedOn', { month: entry.month, day: entry.day })
      const status = entry.result === null ? undefined : t(RESULT_KEY[entry.result])
      const action = entry.result === null
        ? { label: t('picks.library.fillAction'), name: t('picks.library.fillNamed', { title: row.item.title }) }
        : { label: t('picks.library.viewAction'), name: t('picks.library.viewNamed', { title: row.item.title }) }
      return <PickRow key={entry.seq} row={row} active={entry.seq === selected} status={status} meta={sub} action={action} t={t}
        onOpen={() => { onOpen(entry.seq) }} />
    })}
  </>
}

function LibraryView({ line, rows, selected, t, onBack, onOpen }: {
  line: readonly LibraryEntry[]
  rows: readonly ReviewRow[]
  selected: number | undefined
  t: T
  onBack: () => void
  onOpen: (seq: number) => void
}) {
  const { pending, filled } = groupLibrary(line, rows)
  return <>
    <header className={css.picksHeader}>
      <strong className={css.picksTitle}>{t('picks.library.title', { count: line.length })}</strong>
      <button type="button" className={css.picksQuiet} onClick={onBack}>{t('picks.back')}</button>
    </header>
    {line.length === 0 && <p className={css.picksNote}>{t('picks.library.empty')}</p>}
    {(pending.length > 0 || filled.length > 0) && <div className={css.picksTable}>
      <LibraryRows title={t('picks.library.pendingGroup', { count: pending.length })} items={pending} selected={selected} t={t} onOpen={onOpen} />
      <LibraryRows title={t('picks.library.filledGroup', { count: filled.length })} items={filled} selected={selected} t={t} onOpen={onOpen} />
    </div>}
  </>
}

function BatchView({ rows, decisions, t, onBack, onLibrary }: {
  rows: readonly ReviewRow[]
  decisions: Readonly<Record<string, Decision>>
  t: T
  onBack: () => void
  onLibrary: () => void
}) {
  const ordered = orderedReview(rows)
  const added = ordered.filter(row => decisions[String(row.item.seq)]?.status === 'added')
  const skipped = ordered.filter(row => decisions[String(row.item.seq)]?.status === 'skipped')
  return <>
    <header className={css.picksHeader}>
      <strong className={css.picksTitle}>{t('picks.batch.title')}</strong>
      <button type="button" className={css.picksQuiet} onClick={onBack}>{t('picks.back')}</button>
    </header>
    {added.length > 0 && <div>
      <h3 className={css.picksSource}>{t('picks.batch.added', { count: added.length })}</h3>
      <ul className={css.picksPlainList}>{added.map(row => <li key={row.item.seq}>
        {row.item.title}<span>{t(ORIGIN_KEY[row.origin])}</span>
      </li>)}</ul>
    </div>}
    {skipped.length > 0 && <div>
      <h3 className={css.picksSource}>{t('picks.batch.skipped', { count: skipped.length })}</h3>
      <ul className={css.picksPlainList}>{skipped.map((row) => {
        const decision = decisions[String(row.item.seq)]
        return <li key={row.item.seq}>{row.item.title}<span>{decision === undefined ? '' : decisionNote(decision, t)}</span></li>
      })}</ul>
    </div>}
    <div className={css.picksActionRow}>
      <button type="button" onClick={onLibrary}>{t('picks.batch.fill')}</button>
      <button type="button" onClick={onBack}>{t('picks.back')}</button>
    </div>
  </>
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
      <strong className={css.picksTitle}>{t('picks.prefs.title')}</strong>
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
