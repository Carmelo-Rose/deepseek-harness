/**
 * Read-only recommendation card: a compact list grouped by verdict, one line
 * per product. Choosing a product opens its full detail in the right sidebar.
 * Rows load from the tenant-authorized card-data route; the header renders
 * from the Session event alone, so a failed read never hides that a card was
 * published.
 */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PickItemView, PicksItemsReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import './picks-definition.ts'
import { webUrl } from './api.ts'
import { RECOMMENDED, buyingOf, groupItems, multipleOf, orderedCounts, short, type Buying } from './picks-view.ts'
import css from './report.module.css'

/** Rows a non-推荐 group shows before its 再显示 button. */
const GROUP_PREVIEW = 5

/** Row loading and detail opening supplied by the plugin's Session-scoped registration. */
export interface PicksCardActions {
  /** Read this card's rows; rejects when the tenant may not read them. */
  loadPicks: (pickId: string, signal: AbortSignal) => Promise<PicksItemsReply>
  /** Show one product of this card in the right sidebar. */
  openPick: (pickId: string, seq: number) => void
  /** The product this card's sidebar detail shows, if any. */
  useSelectedPick: (pickId: string) => number | undefined
}

type Props = PropsRuntime<'conversation.chat.node', 'luopan-picks'> & PropsLocale<'luopanReport'> & PicksCardActions
type T = Props['t']

/** Buying-price cell text, e.g. `¥52`, `≈¥18`, `未找到`. */
export function buyingText(buying: Buying, t: T): string {
  if (buying.kind === 'confirmed') return buying.price
  if (buying.kind === 'lead') return t('picks.buyLead', { price: buying.price })
  return t(buying.kind === 'missing' ? 'picks.buyMissing' : 'picks.buyUnconfirmed')
}

/**
 * Render one recommendation card.
 * @param props - replayed node, locale, row loader, and the detail opener.
 * @returns the card.
 */
export function PicksCard({ node, loadPicks, openPick, useSelectedPick, t }: Props) {
  const card = node.data
  const [reply, setReply] = useState<PicksItemsReply | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const selected = useSelectedPick(card.pickId)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    loadPicks(card.pickId, controller.signal).then(setReply, () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => { controller.abort() }
  }, [card.pickId, loadPicks, attempt])

  const items = reply?.items ?? []
  const withImages = items.some(item => webUrl(item.image) !== undefined)
  const source = card.source === 'grok' ? 'Grok' : card.source

  return <section className={css.card} data-luopan-picks={card.pickId}>
    <header className={css.cardHeader}>
      <strong>
        {t('picks.title', { category: card.category, total: card.total })}
        {card.revision > 1 && <span className={css.picksBadge}>{t('picks.revision')}</span>}
      </strong>
      <small>{card.dataWindow === '' ? source : t('picks.window', { source, window: card.dataWindow })}</small>
    </header>
    <p className={css.picksCounts}>
      {orderedCounts(card.counts).map(([verdict, count]) => (
        <span key={verdict} className={verdict === RECOMMENDED ? css.picksCountMain : undefined}>{verdict} {count}</span>
      ))}
    </p>
    {reply === null && !failed && <p className={css.picksNote}>{t('picks.loading')}</p>}
    {failed && <p className={css.picksNote}>
      {t('picks.failed')} <button type="button" onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>
    </p>}
    {items.length > 0 && <div className={withImages ? `${css.picksTable} ${css.picksWithImages}` : css.picksTable}>
      <div className={css.picksHead} aria-hidden="true">
        {withImages && <span />}
        <span>{t('picks.col.product')}</span><span>{t('picks.col.price')}</span>
        <span>{t('picks.col.buy')}</span><span>{t('picks.col.multiple')}</span>
      </div>
      {groupItems(items).map(group => <PickGroup key={group.verdict} verdict={group.verdict} items={group.items}
        selected={selected} withImages={withImages} t={t} onOpen={(seq) => { openPick(card.pickId, seq) }} />)}
    </div>}
    {items.length > 0 && <p className={css.picksHint}>{t('picks.hint')}</p>}
  </section>
}

interface GroupProps {
  verdict: string
  items: PickItemView[]
  selected: number | undefined
  withImages: boolean
  t: T
  onOpen: (seq: number) => void
}

/** One verdict group; long non-推荐 groups show their first rows until asked for more. */
function PickGroup({ verdict, items, selected, withImages, t, onOpen }: GroupProps) {
  const [expanded, setExpanded] = useState(false)
  const capped = verdict !== RECOMMENDED && !expanded && items.length > GROUP_PREVIEW
  const shown = capped ? items.slice(0, GROUP_PREVIEW) : items
  return <div role="group" aria-label={`${verdict} ${String(items.length)}`} className={css.picksGroup}>
    <div className={verdict === RECOMMENDED ? `${css.picksGroupTitle} ${css.picksGroupMain}` : css.picksGroupTitle}>
      {verdict}<span>{items.length}</span>
    </div>
    {shown.map(item => <PickRow key={item.seq} item={item} active={item.seq === selected} withImage={withImages} t={t}
      onOpen={() => { onOpen(item.seq) }} />)}
    {capped && <button type="button" className={css.picksMore} onClick={() => { setExpanded(true) }}>
      {t('picks.more', { count: items.length - GROUP_PREVIEW })}
    </button>}
  </div>
}

/** One product line: thumbnail, title with a one-line reason, and three aligned numbers. */
interface RowProps {
  item: PickItemView
  active: boolean
  withImage: boolean
  t: T
  onOpen: () => void
}

function PickRow({ item, active, withImage, t, onOpen }: RowProps) {
  const image = webUrl(item.image)
  const buying = buyingOf(item)
  const multiple = multipleOf(item)
  return <button type="button" className={css.pickRow} aria-current={active ? 'true' : undefined} onClick={onOpen}>
    {withImage && (image === undefined
      ? <span className={css.pickThumb} />
      : <img className={css.pickThumb} src={image} alt={t('image.alt', { title: item.title })} loading="lazy" referrerPolicy="no-referrer" />)}
    <span className={css.pickMain}>
      <span className={css.pickTitle}>{item.title}</span>
      {item.reason !== '' && <span className={css.pickReason}>{item.reason}</span>}
    </span>
    <span className={css.pickNum}>{item.priceText === '' ? '—' : short(item.priceText)}</span>
    <span className={buying.kind === 'confirmed' ? css.pickNum : `${css.pickNum} ${css.pickSoft}`}
      title={buying.kind === 'lead' ? item.sourceGrade : undefined}>{buyingText(buying, t)}</span>
    <span className={multiple === undefined ? `${css.pickNum} ${css.pickSoft}` : css.pickNum}>{multiple ?? '—'}</span>
  </button>
}
