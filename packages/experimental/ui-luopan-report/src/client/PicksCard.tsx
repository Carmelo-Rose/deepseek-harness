/**
 * AI picks card: a quiet list grouped by source and verdict. Choosing a
 * product opens its detail in the right sidebar. Add, skip, the test library,
 * and preferences stay on this card; the first screen does not put those
 * actions on each row.
 * Rows load from the tenant-authorized card-data route. Algorithm climb rows
 * are review samples until a published algorithm sheet exists.
 */
import { useEffect, useMemo, useState } from 'react'
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PickItemView, PicksItemsReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import './picks-definition.ts'
import { webUrl } from './api.ts'
import { RECOMMENDED, buyingOf, cheapestLead, multipleOf, sellingPriceOf, type Buying } from './picks-view.ts'
import {
  RESULT_KEY, SKIP_REASONS, assembleRows, climbCurrent, climbTrajectory, groupReview, orderedReview, reviewKey, showClimbRounds,
  type ClimbInfo, type Decision, type LibraryEntry, type PickOrigin, type PickReviewStore, type ReviewRow, type SkipBanner, type SkipReason,
} from './picks-review.ts'
import css from './report.module.css'

/** Rows a non-推荐 group shows before its 再显示 button. */
const GROUP_PREVIEW = 5

const ORIGIN_KEY = { import: 'picks.origin.import', algorithm: 'picks.origin.algorithm' } as const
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
  const [moreOpen, setMoreOpen] = useState(false)
  const selected = useSelectedPick(card.pickId)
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
            <button type="button" className={css.picksQuiet} onClick={() => { review.setView(key, 'library') }}>
              {libraryCount > 0 ? t('picks.libraryLinkCount', { count: libraryCount }) : t('picks.libraryLink')}
            </button>
            <span className={css.picksMoreWrap}>
              <button type="button" className={css.picksQuiet} aria-expanded={moreOpen} aria-haspopup="menu" onClick={() => { setMoreOpen(open => !open) }}>
                {t('picks.moreMenu')}
              </button>
              {moreOpen && <MenuSurface className={css.picksMenu} role="menu">
                <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); review.setView(key, 'prefs') }}>{t('picks.prefs')}</button>
              </MenuSurface>}
            </span>
          </div>
        </header>
        {card.dataWindow !== '' && <p className={css.picksWindow}>{t('picks.window', { window: card.dataWindow })}</p>}
        {reply === null && !failed && <p className={css.picksNote}>{t('picks.loading')}</p>}
        {failed && <p className={css.picksNote}>
          {t('picks.failed')} <button type="button" onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>
        </p>}
        {rows.length > 0 && <PickList rows={rows} selected={selected} decisions={line.decisions} t={t} onOpen={open} />}
        {decided && <p className={css.picksBatchLink}>
          <button type="button" className={css.picksQuiet} onClick={() => { review.setView(key, 'batch') }}>{t('picks.batch.link')}</button>
        </p>}
        {rows.length > 0 && <p className={css.picksHint}>{t('picks.hint')}</p>}
      </>}
      {line.view === 'library' && <LibraryView line={line.library} rows={rows} selected={selected} t={t}
        onBack={() => { review.setView(key, 'list') }} onOpen={open} />}
      {line.view === 'batch' && <BatchView rows={rows} decisions={line.decisions} t={t}
        onBack={() => { review.setView(key, 'list') }} onLibrary={() => { review.setView(key, 'library') }} />}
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
        review.confirmSkip(key, { seq: skipping.item.seq, title: skipping.item.title, shop: skipping.item.shop, reason: line.skip?.reason ?? 'brand' })
      }} />}
  </>
}

function ConfirmBanner({ banner, t, onPrefs }: { banner: SkipBanner; t: T; onPrefs: () => void }) {
  if (banner.kind === 'plain') return <p className={css.picksBanner}>{t('picks.banner.plain', { title: banner.title })}</p>
  const lead = banner.kind === 'blocked'
    ? t('picks.banner.blockedLead', { title: banner.title, shop: banner.shop })
    : t('picks.banner.downLead', { title: banner.title, category: banner.category })
  return <p className={css.picksBanner}>
    {lead}<button type="button" className={css.picksQuiet} onClick={onPrefs}>{t('picks.prefs')}</button>{t('picks.banner.tail')}
  </p>
}

function PickList({ rows, selected, decisions, t, onOpen }: {
  rows: readonly ReviewRow[]
  selected: number | undefined
  decisions: Readonly<Record<string, Decision>>
  t: T
  onOpen: (seq: number) => void
}) {
  const withImages = rows.some(row => webUrl(row.item.image) !== undefined)
  const origins = (['import', 'algorithm'] as const).filter(origin => rows.some(row => row.origin === origin))
  return <div className={withImages ? `${css.picksTable} ${css.picksWithImages}` : css.picksTable}>
    <div className={css.picksHead} aria-hidden="true">
      {withImages && <span />}
      <span>{t('picks.col.product')}</span><span>{t('picks.col.price')}</span>
      <span>{t('picks.col.buy')}</span><span>{t('picks.col.multiple')}</span>
    </div>
    {origins.map(origin => <section key={origin}>
      <h3 className={css.picksSource}>{t(ORIGIN_KEY[origin])}</h3>
      {groupReview(rows.filter(row => row.origin === origin)).map(group => <PickGroup key={`${origin}/${group.verdict}`}
        origin={origin} verdict={group.verdict} items={group.items} selected={selected} withImages={withImages}
        decisions={decisions} t={t} onOpen={onOpen} />)}
    </section>)}
  </div>
}

/** One verdict group; long non-推荐 groups show their first rows until asked for more. */
function PickGroup({ origin, verdict, items, selected, withImages, decisions, t, onOpen }: {
  origin: PickOrigin
  verdict: string
  items: ReviewRow[]
  selected: number | undefined
  withImages: boolean
  decisions: Readonly<Record<string, Decision>>
  t: T
  onOpen: (seq: number) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const capped = verdict !== RECOMMENDED && !expanded && items.length > GROUP_PREVIEW
  const shown = capped ? items.slice(0, GROUP_PREVIEW) : items
  return <div role="group" aria-label={`${t(ORIGIN_KEY[origin])} ${verdict} ${String(items.length)}`} className={css.picksGroup}>
    <div className={css.picksGroupTitle}>{verdict}</div>
    {shown.map(row => {
      const decision = decisions[String(row.item.seq)]
      const status = decision === undefined ? undefined : t(decision.status === 'added' ? 'picks.status.added' : 'picks.status.skipped')
      return <PickRow key={row.item.seq} row={row} active={row.item.seq === selected} withImage={withImages} status={status} t={t}
        onOpen={() => { onOpen(row.item.seq) }} />
    })}
    {capped && <button type="button" className={css.picksMore} onClick={() => { setExpanded(true) }}>
      {t('picks.more', { count: items.length - GROUP_PREVIEW })}
    </button>}
  </div>
}

function PickRow({ row, active, withImage, status, t, onOpen }: {
  row: ReviewRow
  active: boolean
  withImage: boolean
  status: string | undefined
  t: T
  onOpen: () => void
}) {
  const item = row.item
  const image = webUrl(item.image)
  const price = sellingPriceOf(item.priceText)
  const buying = buyingOf(item)
  const multiple = multipleOf(item)
  const links: Array<[string, string | undefined]> = [
    [t('picks.link.douyin'), webUrl(item.productUrl)],
    [t('picks.link.compass'), webUrl(item.compassUrl)],
    ['1688', webUrl(cheapestLead(item)?.url ?? '')],
  ]
  const climb = row.origin === 'algorithm' ? row.climb : undefined
  return <div className={climb === undefined ? css.pickRow : `${css.pickRow} ${css.picksClimbRow}`} data-active={active || undefined}>
    {withImage && (image === undefined
      ? <span className={css.pickThumb} />
      : <img className={css.pickThumb} src={image} alt={t('image.alt', { title: item.title })} loading="lazy" referrerPolicy="no-referrer" />)}
    <div className={css.pickMain}>
      <button type="button" className={css.pickOpen} aria-current={active ? 'true' : undefined} onClick={onOpen}>
        <span className={css.pickTitleText}>{item.title}</span>
        {status !== undefined && <span className={css.picksStatus}>{status}</span>}
      </button>
      <span className={css.pickLinks}>
        {links.map(([label, url]) => url !== undefined && <a key={label} href={url} target="_blank" rel="noreferrer">{label}</a>)}
        {climb !== undefined && showClimbRounds(climb.rounds) && <span className={css.picksClimbRounds}>{t('picks.climb.rounds', { count: climb.rounds })}</span>}
      </span>
      {climb !== undefined && <ClimbLines climb={climb} t={t} />}
    </div>
    <span className={price?.stated === true ? css.pickNum : `${css.pickNum} ${css.pickSoft}`}
      title={price?.stated === false ? item.priceText : undefined}>{price?.text ?? '—'}</span>
    <span className={buying.kind === 'confirmed' ? css.pickNum : `${css.pickNum} ${css.pickSoft}`}
      title={buying.kind === 'lead' ? item.sourceGrade : undefined}>{buyingText(buying, t)}</span>
    <span className={multiple === undefined ? `${css.pickNum} ${css.pickSoft}` : css.pickNum}>{multiple ?? '—'}</span>
  </div>
}

/** List climb: current rank, trajectory, and the basis sentence. The signal name stays in the detail. */
function ClimbLines({ climb, t }: { climb: ClimbInfo; t: T }) {
  const trajectory = climbTrajectory(climb.ranks)
  return <>
    <span className={css.picksRankLine}>
      <span className={css.picksRankNow}>{climbCurrent(climb.ranks)}</span>
      <span className={css.picksRankTrail}>{trajectory}</span>
    </span>
    <span className={css.picksBasis}>{t(climb.basisKey)}</span>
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
  const pending = line.filter(entry => entry.result === null).length
  return <>
    <header className={css.picksHeader}>
      <strong className={css.picksTitle}>{t('picks.library.title', { count: line.length })}</strong>
      <button type="button" className={css.picksQuiet} onClick={onBack}>{t('picks.back')}</button>
    </header>
    {pending > 0 && <p className={css.picksWindow}>{t('picks.library.pendingNote', { count: pending })}</p>}
    {line.length === 0 && <p className={css.picksNote}>{t('picks.library.empty')}</p>}
    {line.map(entry => {
      const row = rows.find(candidate => candidate.item.seq === entry.seq)
      if (row === undefined) return null
      const sub = entry.sampleReview
        ? t('picks.library.seeReview')
        : t('picks.library.addedOn', { month: entry.month, day: entry.day })
      const status = entry.result === null ? t('picks.library.pending') : t(RESULT_KEY[entry.result])
      return <button key={entry.seq} type="button" className={css.picksLibraryRow} aria-current={entry.seq === selected ? 'true' : undefined}
        onClick={() => { onOpen(entry.seq) }}>
        <span className={css.pickTitleText}>{row.item.title}</span>
        <span className={css.picksStatus}>{status}</span>
        <span className={css.picksWindow}>{sub}</span>
      </button>
    })}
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
      <ul className={css.picksPlainList}>{skipped.map(row => {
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
