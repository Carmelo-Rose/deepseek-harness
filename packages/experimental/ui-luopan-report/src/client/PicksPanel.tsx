/**
 * Right-sidebar detail of one recommendation card: one product at a time,
 * with previous/next stepping in the card's display order. Long sheet text
 * keeps its wording, but URLs show as short link names.
 */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PickItemView, PicksItemsReply, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { webUrl } from './api.ts'
import { buyingText } from './PicksCard.tsx'
import {
  RECOMMENDED, buyingOf, cheapestLead, multipleOf, orderedItems, parsePicksAddress, sellingPriceOf, short, textSegments, type PickSelection,
} from './picks-view.ts'
import css from './report.module.css'

/** Row loading and the selection shared with the Chat card. */
export interface PicksPanelActions {
  /** Read one card's rows; rejects when the tenant may not read them. */
  loadPicks: (request: PicksItemsRequest, signal: AbortSignal) => Promise<PicksItemsReply>
  selection: PickSelection
}
type Copy = PropsLocale<'luopanReport'>
type T = Copy['t']
type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & Copy & PicksPanelActions

/**
 * Resolve a sidebar address into one card's detail view.
 * @param props - sidebar identity, row loader, selection, and localized copy.
 * @returns the detail view, or an invalid-address message.
 */
export function PicksPanel(props: PanelProps) {
  const address = props.useTabInfo().tab.navigation.address
  const target = parsePicksAddress(address)
  return target === undefined ? <p role="alert">{props.t('unavailable')}</p>
    : <PicksDetail key={address} address={address} target={target} loadPicks={props.loadPicks} selection={props.selection} t={props.t} />
}

type DetailProps = { address: string; target: PicksItemsRequest } & PicksPanelActions & Copy

function PicksDetail({ address, target, loadPicks, selection, t }: DetailProps) {
  const [reply, setReply] = useState<PicksItemsReply>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const chosen = selection.useSelected(address)
  const { sessionId, pickId } = target
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    loadPicks({ sessionId, pickId }, controller.signal).then(setReply, () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => { controller.abort() }
  }, [loadPicks, sessionId, pickId, attempt])
  if (reply === undefined) return <div className={css.message} role="status">{t(failed ? 'picks.failed' : 'picks.loading')}
    {failed && <button type="button" onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>}</div>

  const ordered = orderedItems(reply.items)
  const found = ordered.findIndex(item => item.seq === chosen)
  const index = found < 0 ? 0 : found
  const item = ordered[index]
  const step = (delta: number): void => {
    const next = ordered[index + delta]
    if (next !== undefined) selection.select(address, next.seq)
  }
  return <section className={css.panel}>
    <header className={css.picksNav}>
      <h2>{t('picks.panelHeading', { category: reply.card.category, total: reply.card.total })}</h2>
      <div className={css.picksStep}>
        <button type="button" disabled={index === 0} onClick={() => { step(-1) }}>{t('picks.prev')}</button>
        <span>{t('picks.position', { index: index + 1, total: ordered.length })}</span>
        <button type="button" disabled={index >= ordered.length - 1} onClick={() => { step(1) }}>{t('picks.next')}</button>
      </div>
    </header>
    {item === undefined ? <p className={css.message}>{t('picks.empty')}</p> : <PickDetail key={item.seq} item={item} t={t} />}
  </section>
}

/** Free text with URLs shown as short named links. */
function RichText({ text, t }: { text: string; t: T }) {
  return <>{textSegments(text).map((segment, index) => {
    if ('text' in segment) return <span key={index}>{segment.text}</span>
    const url = webUrl(segment.url)
    const label = t(`picks.link.${segment.kind}`)
    return url === undefined ? <span key={index}>{label}</span>
      : <a key={index} href={url} target="_blank" rel="noreferrer" title={url}>{label}</a>
  })}</>
}

function Rows({ rows, t }: { rows: Array<[string, string]>; t: T }) {
  const shown = rows.filter(([, value]) => value !== '')
  if (shown.length === 0) return null
  return <dl className={css.picksRows}>{shown.map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd><RichText text={value} t={t} /></dd></div>
  ))}</dl>
}

/** Everything the sheet says about one product, sectioned for reading. */
function PickDetail({ item, t }: { item: PickItemView; t: T }) {
  const image = webUrl(item.image)
  const compass = webUrl(item.compassUrl)
  const lead = cheapestLead(item)
  const leadUrl = lead === undefined ? undefined : webUrl(lead.url)
  const buying = buyingOf(item)
  const facts: Array<[string, string, boolean]> = [
    [t('picks.col.price'), sellingPriceOf(item.priceText)?.text ?? '—', sellingPriceOf(item.priceText)?.stated !== true],
    [t('picks.col.buy'), buyingText(buying, t), buying.kind !== 'confirmed'],
    [t('picks.col.multiple'), multipleOf(item) ?? '—', multipleOf(item) === undefined],
    [t('picks.fact.filmable'), item.filmable === '' ? '—' : short(item.filmable), false],
  ]
  return <div className={css.picksDetail}>
    {image !== undefined && <img className={css.picksHero} src={image} alt={t('image.alt', { title: item.title })} referrerPolicy="no-referrer" />}
    <p className={css.picksDetailVerdict}>
      <span className={item.verdict === RECOMMENDED ? `${css.picksBadge} ${css.picksBadgeMain}` : css.picksBadge}>{item.verdict}</span>
      {item.shop !== '' && <span>{item.shop}</span>}
    </p>
    <h3 className={css.picksDetailTitle}>{item.title}</h3>
    <div className={css.picksActions}>
      {compass !== undefined && <a href={compass} target="_blank" rel="noreferrer">{t('picks.openCompass')}</a>}
      {leadUrl !== undefined && lead !== undefined && <a href={leadUrl} target="_blank" rel="noreferrer">
        {lead.price === undefined ? t('picks.openLead') : t('picks.openLeadPrice', { price: lead.price })}
      </a>}
    </div>
    <dl className={css.picksFacts}>{facts.map(([label, value, soft]) => (
      <div key={label}><dt>{label}</dt><dd className={soft ? css.pickSoft : undefined}>{value}</dd></div>
    ))}</dl>
    {item.reason !== '' && <section className={css.picksSection}>
      <h4>{t('picks.reason')}</h4><p><RichText text={item.reason} t={t} /></p>
    </section>}
    <section className={css.picksSection}>
      <h4>{t('picks.section.source')}</h4>
      <p className={css.pickSoft}>{t('picks.grade', { grade: item.sourceGrade })}</p>
      {item.sourceLinks.length > 0 && <ul className={css.picksLeads}>{item.sourceLinks.map((link) => {
        const url = webUrl(link.url)
        const name = link.label === '' ? t('picks.link.offer') : link.label
        return <li key={link.url}>
          {url === undefined ? <span>{name}</span> : <a href={url} target="_blank" rel="noreferrer">{name}</a>}
          <span>{link.price === undefined ? '—' : `¥${String(link.price)}`}</span>
        </li>
      })}</ul>}
    </section>
    <section className={css.picksSection}>
      <h4>{t('picks.section.market')}</h4>
      <Rows t={t} rows={[
        [t('detail.pay'), item.payBand], [t('picks.orders'), item.ordersBand], [t('picks.rank'), item.rankChange],
        [t('picks.peers'), item.peers], [t('picks.review'), item.review], [t('picks.season'), item.season],
      ]} />
    </section>
    <section className={css.picksSection}>
      <h4>{t('picks.section.basis')}</h4>
      <Rows t={t} rows={[
        [t('picks.filmableFull'), item.filmable], [t('picks.source'), item.sourceText],
        [t('picks.dataDate'), item.dataDate], [t('picks.evidence'), item.evidence],
      ]} />
    </section>
  </div>
}
