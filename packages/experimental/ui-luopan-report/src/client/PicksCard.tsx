/**
 * Read-only recommendation card: the 推荐 rows up front, every other verdict
 * folded below. Rows load from the tenant-authorized card-data route; the
 * header renders from the Session event alone, so a failed read never hides
 * that a card was published.
 */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PickItemView, PicksItemsReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import './picks-definition.ts'
import { webUrl } from './api.ts'
import css from './report.module.css'

/** Verdict the card lists up front. */
const RECOMMENDED = '推荐'
/** Order of the folded verdicts; anything else follows in sheet order. */
const FOLDED_ORDER = ['候补', '预备', '需要人看', '不跑']

/** Row loading supplied by the plugin's Session-scoped registration. */
export interface PicksCardActions {
  /** Read this card's rows; rejects when the tenant may not read them. */
  loadPicks: (pickId: string, signal: AbortSignal) => Promise<PicksItemsReply>
}

type Props = PropsRuntime<'conversation.chat.node', 'luopan-picks'> & PropsLocale<'luopanReport'> & PicksCardActions

/** The first clause of a free-text cell, without its parenthetical evidence. */
function short(text: string): string {
  return text.split(/[（(]/)[0]?.trim() || text
}

/** The cheapest priced 1688 lead, else the first one. */
export function cheapestLead(item: PickItemView): PickItemView['sourceLinks'][number] | undefined {
  const priced = item.sourceLinks.filter(link => link.price !== undefined)
  if (priced.length === 0) return item.sourceLinks[0]
  return priced.reduce((best, link) => (link.price ?? Infinity) < (best.price ?? Infinity) ? link : best)
}

/** Verdict → count text such as `需要人看 1 · 候补 2`, in folded order. */
function foldedSummary(counts: Record<string, number>): string {
  const entries = Object.entries(counts).filter(([verdict]) => verdict !== RECOMMENDED)
  entries.sort((a, b) => rank(a[0]) - rank(b[0]))
  return entries.map(([verdict, count]) => `${verdict} ${String(count)}`).join(' · ')
}

function rank(verdict: string): number {
  const index = FOLDED_ORDER.indexOf(verdict)
  return index < 0 ? FOLDED_ORDER.length : index
}

/**
 * Render one recommendation card.
 * @param props - replayed node, locale, and the row loader.
 * @returns the card.
 */
export function PicksCard({ node, loadPicks, t }: Props) {
  const card = node.data
  const [reply, setReply] = useState<PicksItemsReply | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    loadPicks(card.pickId, controller.signal).then(setReply, () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => { controller.abort() }
  }, [card.pickId, loadPicks, attempt])

  const recommended = card.counts[RECOMMENDED] ?? 0
  const folded = card.total - recommended
  const items = reply?.items ?? []
  const primary = items.filter(item => item.verdict === RECOMMENDED)
  const rest = items.filter(item => item.verdict !== RECOMMENDED).sort((a, b) => rank(a.verdict) - rank(b.verdict) || a.seq - b.seq)
  const source = card.source === 'grok' ? 'Grok' : card.source

  return <section className={css.card} data-luopan-picks={card.pickId}>
    <header className={css.cardHeader}>
      <strong>
        {t('picks.title', { category: card.category, recommended, folded })}
        {card.revision > 1 && <span className={css.picksBadge}>{t('picks.revision')}</span>}
      </strong>
      <small>{card.dataWindow === '' ? source : t('picks.window', { source, window: card.dataWindow })}</small>
    </header>
    {reply === null && !failed && <p className={css.picksNote}>{t('picks.loading')}</p>}
    {failed && <p className={css.picksNote}>
      {t('picks.failed')} <button type="button" onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>
    </p>}
    {reply !== null && primary.length === 0 && <p className={css.picksNote}>{t('picks.none')}</p>}
    {primary.length > 0 && <ul className={css.picks}>{primary.map(item => <PickRow key={item.seq} item={item} t={t} />)}</ul>}
    {reply !== null && rest.length > 0 && <details className={css.picksRest} open={primary.length === 0}>
      <summary>{t('picks.rest', { count: folded, summary: foldedSummary(card.counts) })}</summary>
      <ul className={`${css.picks} ${css.picksSmall}`}>{rest.map(item => <PickRow key={item.seq} item={item} t={t} showVerdict />)}</ul>
    </details>}
  </section>
}

/** One product row: image, facts line, reason, links, and folded details. */
function PickRow({ item, t, showVerdict = false }: { item: PickItemView; t: Props['t']; showVerdict?: boolean }) {
  const image = webUrl(item.image)
  const compass = webUrl(item.compassUrl)
  const lead = cheapestLead(item)
  const leadUrl = lead === undefined ? undefined : webUrl(lead.url)
  const buying = item.sourcePrice !== ''
    ? t('picks.buy', { price: item.sourcePrice })
    : lead?.price !== undefined
      ? t('picks.buyLead', { price: `¥${String(lead.price)}`, grade: item.sourceGrade })
      : t(item.sourceGrade === '未找到' ? 'picks.buyMissing' : 'picks.buyUnconfirmed')
  const facts = [
    item.priceText === '' ? '' : t('picks.price', { price: short(item.priceText) }),
    buying,
    /^\d/.test(item.multiple) ? t('picks.multiple', { multiple: item.multiple }) : '',
    item.filmable === '' ? '' : t('picks.filmable', { filmable: short(item.filmable) }),
  ].filter(text => text !== '')
  const otherLeads = item.sourceLinks.filter(link => link !== lead)
  const details: Array<[string, string]> = [
    [t('detail.shop'), item.shop], [t('detail.pay'), item.payBand], [t('picks.orders'), item.ordersBand],
    [t('picks.rank'), item.rankChange], [t('picks.peers'), item.peers], [t('picks.review'), item.review],
    [t('picks.season'), item.season], [t('picks.filmableFull'), item.filmable], [t('picks.source'), item.sourceText],
    [t('picks.dataDate'), item.dataDate], [t('picks.evidence'), item.evidence],
  ]
  // Without a collector image the row takes the full width instead of keeping an empty tile.
  return <li className={image === undefined ? `${css.pick} ${css.pickNoImage}` : css.pick}>
    {image !== undefined
      && <img className={css.pickImage} src={image} alt={t('image.alt', { title: item.title })} loading="lazy" referrerPolicy="no-referrer" />}
    <div className={css.pickBody}>
      <p className={css.pickTitle}>
        {showVerdict && <span className={css.picksBadge}>{item.verdict}</span>}
        {item.title}
      </p>
      <p className={css.pickFacts}>{facts.join(' · ')}</p>
      {item.reason !== '' && <p className={css.pickReason}>{item.reason}</p>}
      <div className={css.pickLinks}>
        {compass !== undefined && <a href={compass} target="_blank" rel="noreferrer">{t('picks.compass')}</a>}
        {leadUrl !== undefined && <a href={leadUrl} target="_blank" rel="noreferrer">{t('picks.lead')}</a>}
        <details className={css.pickDetail}>
          <summary>{t('details')}</summary>
          <dl>{details.filter(([, value]) => value !== '').map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          {otherLeads.length > 0 && <ul>{otherLeads.map((link) => {
            const url = webUrl(link.url)
            const text = `${link.label === '' ? '1688' : link.label}${link.price === undefined ? '' : ` ¥${String(link.price)}`}`
            return <li key={link.url}>{url === undefined ? text : <a href={url} target="_blank" rel="noreferrer">{text}</a>}</li>
          })}</ul>}
        </details>
      </div>
    </div>
  </li>
}
