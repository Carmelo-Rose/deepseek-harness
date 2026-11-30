/**
 * AI picks card. Each recommendation group shows the leg label.
 * Other verdicts stay in one collapsed 不建议跟 group. After the rows load,
 * the first 推荐 opens in the right sidebar. Add, skip, and ask stay on that
 * detail. The test library lists unfilled rows first.
 * Rows load from the tenant-authorized card-data route. Algorithm climb is on
 * those rows when a published batch was scored. The list does not repeat that climb.
 * A title with an http(s) product URL opens that page in a new tab. The main
 * image opens a preview. The rest of the row opens the sidebar detail.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Button, IconCloseOutlineRegular, IconLayersOutlineRegular, IconSettingsOutlineRegular, IconSlidersTwoOutlineRegular,
  ImageLightbox, Modal, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PickItemView, PicksItemsReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import './picks-definition.ts'
import { webUrl } from './api.ts'
import { RECOMMENDED, buyingOf, multipleOf, sellingPriceOf, type Buying } from './picks-view.ts'
import {
  RESULT_KEY, assembleRows, compareReviewLegs, groupLibrary, orderedReview, reviewKey, reviewLegOf,
  type Decision, type LibraryEntry, type PickReviewStore, type ReviewLeg, type ReviewRow, type SkipBanner, type SkipReason,
} from './picks-review.ts'
import css from './report.module.css'

const LEG_KEY = { import: 'picks.origin.import', algorithm: 'picks.origin.algorithm' } as const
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

/**
 * Display the leg's configured name or its built-in translation.
 * @param leg - the row or delivery group.
 * @param t - the report locale translator.
 * @returns the same title used on the card and in product detail.
 */
export function reviewLegTitle(leg: ReviewLeg, t: T): string {
  return leg.kind === 'configured' ? leg.label : t(LEG_KEY[leg.id])
}

/** Buying-price cell text, e.g. `¥52`, `≈¥18`, `未找到`. */
export function buyingText(buying: Buying, t: T): string {
  if (buying.kind === 'confirmed') return buying.price
  if (buying.kind === 'lead') return t('picks.buyLead', { price: buying.price })
  return t(buying.kind === 'missing' ? 'picks.buyMissing' : 'picks.buyUnconfirmed')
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
    if (line.view !== 'list' || rows.length === 0 || openedList.current || selected !== undefined) return
    const first = orderedReview(rows).find(row => row.item.verdict === RECOMMENDED)
    if (first === undefined) return
    openedList.current = true
    openPick(card.pickId, first.item.seq)
  }, [line.view, rows, selected, openPick, card.pickId])
  const total = reply === null ? card.total : rows.length
  const { pending, filled } = groupLibrary(line.library, rows)
  const libraryCount = pending.length + filled.length
  const skip = line.skip
  const skipping = skip === null ? undefined : rows.find(row => row.item.seq === skip.seq)
  const decided = Object.keys(line.decisions).length > 0
  const open = (seq: number): void => { openPick(card.pickId, seq) }
  const openLibrary = (): void => {
    review.setView(key, 'library')
    const first = pending[0] ?? filled[0]
    if (first !== undefined) open(first.row.item.seq)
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
            <button type="button" className={css.picksLibraryEntry} disabled={line.libraryState !== 'ready' || line.libraryBusy}
              onClick={openLibrary}>
              {libraryCount > 0 ? t('picks.libraryLinkCount', { count: libraryCount }) : t('picks.libraryLink')}
            </button>
          </div>
        </header>
        {line.libraryState === 'loadFailed' && <p className={css.picksNote} role="alert">
          {t('picks.library.loadFailed')} <button type="button" onClick={() => { void review.loadLibrary(key) }}>{t('retry')}</button>
        </p>}
        {card.dataWindow !== '' && <p className={css.picksWindow}>{t('picks.window', { window: card.dataWindow })}</p>}
        {reply === null && !failed && <p className={css.picksNote}>{t('picks.loading')}</p>}
        {failed && <p className={css.picksNote}>
          {t('picks.failed')} <button type="button" onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>
        </p>}
        {(rows.length > 0 || reply?.sources !== undefined || (reply?.deliveryLegs?.length ?? 0) > 0) && <PickList
          rows={rows}
          sources={reply?.sources}
          deliveryLegs={reply?.deliveryLegs}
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
    {skipping !== undefined && skip !== null && <SkipSheet item={skipping.item} reason={skip.reason} t={t}
      inLibrary={line.library.some(entry => entry.productKey === skipping.productKey)}
      busy={line.libraryBusy} failed={line.librarySaveFailed}
      onReason={(reason) => { review.chooseSkipReason(key, reason) }}
      onCancel={() => { review.cancelSkip(key) }}
      onPrefs={() => { review.setView(key, 'prefs') }}
      onConfirm={() => {
        const seq = skipping.item.seq
        const subject = { productKey: skipping.productKey, title: skipping.item.title, shop: skipping.item.shop, reason: skip.reason }
        void review.confirmSkip(key, subject).then((saved) => {
          if (!saved) return
          const ordered = orderedReview(rows)
          const next = ordered[ordered.findIndex(row => row.item.seq === seq) + 1]
          if (next !== undefined) open(next.item.seq)
        })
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

interface PickListGroup {
  leg: ReviewLeg
  recommended: ReviewRow[]
  hasProducts: boolean
  emptyDelivery: boolean
}

function PickList({ rows, sources, deliveryLegs, selected, decisions, t, onOpen }: {
  rows: readonly ReviewRow[]
  sources: PicksItemsReply['sources']
  deliveryLegs: PicksItemsReply['deliveryLegs']
  selected: number | undefined
  decisions: Readonly<Record<string, Decision>>
  t: T
  onOpen: (seq: number) => void
}) {
  const ordered = orderedReview(rows)
  const held = ordered.filter(row => row.item.verdict !== RECOMMENDED)
  const groups = new Map<string, PickListGroup>()
  const groupOf = (leg: ReviewLeg): PickListGroup => {
    const previous = groups.get(leg.id)
    if (previous !== undefined) return previous
    const group = { leg, recommended: [], hasProducts: false, emptyDelivery: false }
    groups.set(leg.id, group)
    return group
  }
  for (const delivery of deliveryLegs ?? []) {
    groupOf(reviewLegOf('buyer', delivery)).emptyDelivery ||= delivery.empty
  }
  const algorithm = groupOf(reviewLegOf('algorithm'))
  for (const row of ordered) {
    const group = groupOf(row.leg)
    group.hasProducts = true
    if (row.item.verdict === RECOMMENDED) group.recommended.push(row)
  }
  const notes = sources === undefined ? [] : (['algorithm', 'buyer'] as const).flatMap((origin) => {
    const status = sources[origin]
    if (status === 'ready' || ordered.some(row => row.leg.id === 'algorithm' && row.origin === origin)) return []
    if (origin === 'buyer' && status === 'empty' && algorithm.emptyDelivery) return []
    return [SOURCE_NOTE[origin][status]]
  })
  return <>
    <div className={css.picksTable}>
      <div className={css.picksHead} aria-hidden="true">
        <span />
        <span>{t('picks.col.product')}</span><span>{t('picks.col.price')}</span>
        <span>{t('picks.col.buy')}</span><span>{t('picks.col.multiple')}</span>
      </div>
      {[...groups.values()]
        .sort((left, right) => compareReviewLegs(left.leg, right.leg))
        .map(({ leg, recommended, hasProducts, emptyDelivery }) => {
          const messages = leg.id === 'algorithm' ? notes : []
          const showEmpty = emptyDelivery && !hasProducts
          if (recommended.length === 0 && messages.length === 0 && !showEmpty) return null
          const title = reviewLegTitle(leg, t)
          const label = recommended.length === 0 ? title : `${title} ${RECOMMENDED} ${String(recommended.length)}`
          return <section key={leg.id} role="group" aria-label={label}>
            <h3 className={css.picksSource}>{title}</h3>
            {messages.map(message => <p key={message} className={css.picksNote}>{t(message)}</p>)}
            {showEmpty && <p className={css.picksNote}>{t('picks.delivery.empty')}</p>}
            {recommended.length > 0 && <div className={css.picksGroupTitle}>{RECOMMENDED}</div>}
            {recommended.map(row => <PickRow key={row.item.seq} row={row} active={row.item.seq === selected}
              status={statusOf(decisions[row.productKey], t)} t={t} onOpen={() => { onOpen(row.item.seq) }} />)}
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
        {...row.leg.kind === 'configured' ? { meta: row.leg.label } : {}} status={statusOf(decisions[row.productKey], t)}
        t={t} onOpen={() => { onOpen(row.item.seq) }} />)}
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
      const sub = t('picks.library.addedOn', { month: entry.month, day: entry.day })
      const status = entry.result === null ? undefined : t(RESULT_KEY[entry.result])
      const action = entry.result === null
        ? { label: t('picks.library.fillAction'), name: t('picks.library.fillNamed', { title: row.item.title }) }
        : { label: t('picks.library.viewAction'), name: t('picks.library.viewNamed', { title: row.item.title }) }
      return <PickRow key={entry.productKey} row={row} active={row.item.seq === selected} status={status} meta={sub} action={action} t={t}
        onOpen={() => { onOpen(row.item.seq) }} />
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
  const count = pending.length + filled.length
  return <>
    <header className={css.picksHeader}>
      <strong className={css.picksTitle}>{t('picks.library.title', { count })}</strong>
      <button type="button" className={css.picksQuiet} onClick={onBack}>{t('picks.back')}</button>
    </header>
    {count === 0 && <p className={css.picksNote}>{t('picks.library.empty')}</p>}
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
  const added = ordered.filter(row => decisions[row.productKey]?.status === 'added')
  const skipped = ordered.filter(row => decisions[row.productKey]?.status === 'skipped')
  return <>
    <header className={css.picksHeader}>
      <strong className={css.picksTitle}>{t('picks.batch.title')}</strong>
      <button type="button" className={css.picksQuiet} onClick={onBack}>{t('picks.back')}</button>
    </header>
    {added.length > 0 && <div>
      <h3 className={css.picksSource}>{t('picks.batch.added', { count: added.length })}</h3>
      <ul className={css.picksPlainList}>{added.map(row => <li key={row.item.seq}>
        {row.item.title}<span>{reviewLegTitle(row.leg, t)}</span>
      </li>)}</ul>
    </div>}
    {skipped.length > 0 && <div>
      <h3 className={css.picksSource}>{t('picks.batch.skipped', { count: skipped.length })}</h3>
      <ul className={css.picksPlainList}>{skipped.map((row) => {
        const decision = decisions[row.productKey]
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
    <p className={css.picksSkipScope}>{t('picks.skip.scope')}</p>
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

type SkipChoice = { reason: SkipReason; detail?: string }

function SkipSheet({ item, reason, inLibrary, busy, failed, t, onReason, onCancel, onPrefs, onConfirm }: {
  item: PickItemView
  reason: SkipReason
  inLibrary: boolean
  busy: boolean
  failed: boolean
  t: T
  onReason: (reason: SkipReason) => void
  onCancel: () => void
  onPrefs: () => void
  onConfirm: () => void
}) {
  const id = useId()
  const local: SkipChoice[] = [{ reason: 'direct' }, { reason: 'supply' }, { reason: 'selling' }]
  const future: SkipChoice[] = []
  if (item.shop === '') local.push({ reason: 'brand' })
  else future.push({ reason: 'brand', detail: t('picks.skip.brandEffect', { shop: item.shop }) })
  future.push({ reason: 'style', detail: t('picks.skip.styleEffect') })
  const title = t('picks.skip.title')
  const close = (): void => { if (!busy) onCancel() }
  const renderChoice = (choice: SkipChoice) => {
    const labelId = `${id}-${choice.reason}`
    const detailId = `${labelId}-detail`
    return <label key={choice.reason} className={css.picksSkipChoice}>
      <input type="radio" name={id} value={choice.reason} checked={choice.reason === reason} disabled={busy}
        aria-labelledby={labelId} aria-describedby={choice.detail === undefined ? undefined : detailId}
        data-modal-autofocus={choice.reason === 'direct' || undefined} onChange={() => { onReason(choice.reason) }} />
      <span>
        <span id={labelId}>{t(SKIP_LABEL[choice.reason])}</span>
        {choice.detail !== undefined && <small id={detailId}>{choice.detail}</small>}
      </span>
    </label>
  }
  return <Modal open headless title={title} onClose={close} className={css.picksSkipDialog}>
    <form className={css.picksSkipForm} onSubmit={(event) => {
      event.preventDefault()
      if (!busy) onConfirm()
    }}>
      <header className={css.picksSkipHeader}>
        <h2>{title}</h2>
        <Tooltip label={t('picks.close')} side="top" portal disabled={busy}>
          <Button className={css.picksSkipClose} aria-label={t('picks.close')} disabled={busy} onClick={close}>
            <IconCloseOutlineRegular size={18} aria-hidden="true" />
          </Button>
        </Tooltip>
      </header>
      <div className={css.picksSkipBody}>
        <p className={css.picksSkipProduct}>{item.title}</p>
        <section className={css.picksSkipGroup} role="group" aria-labelledby={id + '-local'}>
          <h3 id={id + '-local'}><IconLayersOutlineRegular size={18} aria-hidden="true" />{t('picks.skip.local')}</h3>
          <div className={css.picksSkipChoices}>{local.map(renderChoice)}</div>
        </section>
        <section className={css.picksSkipGroup} role="group" aria-labelledby={id + '-future'}>
          <h3 id={id + '-future'}><IconSlidersTwoOutlineRegular size={18} aria-hidden="true" />{t('picks.skip.future')}</h3>
          <div className={css.picksSkipChoices}>{future.map(renderChoice)}</div>
          <p className={css.picksSkipScope}>{t('picks.skip.scope')}</p>
        </section>
        {inLibrary && <p className={css.picksSkipScope}>{t('picks.skip.libraryEffect')}</p>}
        {busy && <p role="status" className={css.picksSkipScope}>{t('picks.library.saving')}</p>}
        {failed && <p role="alert" className={css.picksSkipFailure}>{t('picks.library.saveFailed')}</p>}
      </div>
      <footer className={css.picksSkipFooter}>
        <Button className={css.picksSkipPreferences} icon={<IconSettingsOutlineRegular aria-hidden="true" />}
          onClick={onPrefs} disabled={busy}>{t('picks.prefs')}</Button>
        <div>
          <Button variant="outline" disabled={busy} onClick={close}>{t('picks.skip.cancel')}</Button>
          <Button type="submit" variant="primary" className={css.picksSkipConfirm} disabled={busy}>{t('picks.skip.confirm')}</Button>
        </div>
      </footer>
    </form>
  </Modal>
}
