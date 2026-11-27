/**
 * Right-sidebar detail of one recommendation card: one product at a time,
 * with previous/next stepping in the card's display order. Add to testing,
 * ask, and skip live here. Opening the detail does not ask.
 * Long sheet text keeps its wording, but URLs show as short link names.
 */
import { useEffect, useMemo, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PicksItemsReply, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { webUrl } from './api.ts'
import { buyingText } from './PicksCard.tsx'
import {
  buyingOf, cheapestLead, multipleOf, parsePicksAddress, sellingPriceOf, textSegments, type PickSelection,
} from './picks-view.ts'
import {
  RESULT_KEY, REVIEW_KEY, SIGNAL_KEY, assembleRows, climbTrajectory, orderedReview, reviewKey, showClimbRounds,
  type LibraryEntry, type PickReviewStore, type ReviewRow, type TestResult,
} from './picks-review.ts'
import css from './report.module.css'

const ORIGIN_KEY = { import: 'picks.origin.import', algorithm: 'picks.origin.algorithm' } as const

/** Row loading, the shared selection, and screening actions. */
export interface PicksPanelActions {
  /** Read one card's rows; rejects when the tenant may not read them. */
  loadPicks: (request: PicksItemsRequest, signal: AbortSignal) => Promise<PicksItemsReply>
  selection: PickSelection
  /** Add, skip, library, and preference state shared with the card. */
  review: PickReviewStore
  /** Put text in the Session composer. Does not send. */
  prefill: (sessionId: string, text: string) => 'filled' | 'occupied'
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
  const info = props.useTabInfo()
  const address = info.tab.navigation.address
  const target = parsePicksAddress(address)
  return target === undefined ? <p role="alert">{props.t('unavailable')}</p>
    : <PicksDetail key={address} address={address} target={target} loadPicks={props.loadPicks} selection={props.selection}
      review={props.review} prefill={props.prefill} t={props.t} onClose={() => { info.tab.actions.close() }} />
}

type DetailProps = { address: string; target: PicksItemsRequest; onClose: () => void } & PicksPanelActions & Copy

function PicksDetail({ address, target, loadPicks, selection, review, prefill, t, onClose }: DetailProps) {
  const [reply, setReply] = useState<PicksItemsReply>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [note, setNote] = useState<string>()
  const chosen = selection.useSelected(address)
  const { sessionId, pickId } = target
  const key = reviewKey(sessionId, pickId)
  const line = review.useLine(key)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    loadPicks({ sessionId, pickId }, controller.signal).then(setReply, () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => { controller.abort() }
  }, [loadPicks, sessionId, pickId, attempt])
  const rows = useMemo(() => reply === undefined ? [] : assembleRows(reply.items, reply.card.source), [reply])
  useEffect(() => {
    if (reply === undefined) return
    review.seed(key, rows)
  }, [reply, review, key, rows])
  if (reply === undefined) return <div className={css.message} role="status">{t(failed ? 'picks.failed' : 'picks.loading')}
    {failed && <button type="button" onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>}</div>
  if (line.view === 'prefs' || line.view === 'batch') return <section className={css.panel}>
    <p className={css.message}>{t('picks.sideIdle')}</p>
    <button type="button" className={css.picksQuiet} onClick={onClose}>{t('picks.close')}</button>
  </section>

  const ordered = orderedReview(rows)
  const librarySeqs = new Set(line.library.map(entry => entry.seq))
  const pool = line.view === 'library' ? ordered.filter(row => librarySeqs.has(row.item.seq)) : ordered
  const found = pool.findIndex(row => row.item.seq === chosen)
  const index = found < 0 ? 0 : found
  const row = pool[index]
  const step = (delta: number): void => {
    const next = pool[index + delta]
    if (next !== undefined) selection.select(address, next.item.seq)
  }
  return <section className={css.panel}>
    {row === undefined ? <p className={css.message}>{t('picks.empty')}</p> : <PickDetail key={row.item.seq} row={row}
      entry={line.library.find(entry => entry.seq === row.item.seq)} mode={line.view === 'library' ? 'library' : 'read'}
      index={index} total={pool.length} t={t} note={note}
      onClose={onClose}
      onStep={step}
      onAdd={() => { review.add(key, row.item.seq, today()) }}
      onSkip={() => { review.openSkip(key, row.item.seq) }}
      onResult={(result) => { review.setResult(key, row.item.seq, result) }}
      onAsk={() => { ask(prefill, sessionId, row, t, setNote) }} />}
  </section>
}

function today(): { month: number; day: number } {
  const now = new Date()
  return { month: now.getMonth() + 1, day: now.getDate() }
}

function ask(
  prefill: PicksPanelActions['prefill'], sessionId: string, row: ReviewRow, t: T, setNote: (note: string) => void,
): void {
  const text = row.item.reason === ''
    ? t('picks.askDraftShort', { title: row.item.title })
    : t('picks.askDraft', { title: row.item.title, reason: row.item.reason })
  try {
    if (prefill(sessionId, text) === 'occupied') setNote(t('draftOccupied'))
    else setNote(undefined)
  } catch (_error) {
    // The Session input scope is gone; the reader can reopen the task.
    setNote(t('prefillFailed'))
  }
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

/** Everything the sheet says about one product, with the screening actions above the long sections. */
function PickDetail({ row, entry, mode, index, total, t, note, onClose, onStep, onAdd, onSkip, onResult, onAsk }: {
  row: ReviewRow
  entry: LibraryEntry | undefined
  mode: 'read' | 'library'
  index: number
  total: number
  t: T
  note: string | undefined
  onClose: () => void
  onStep: (delta: number) => void
  onAdd: () => void
  onSkip: () => void
  onResult: (result: TestResult) => void
  onAsk: () => void
}) {
  const item = row.item
  const image = webUrl(item.image)
  const compass = webUrl(item.compassUrl)
  const lead = cheapestLead(item)
  const leadUrl = lead === undefined ? undefined : webUrl(lead.url)
  const buying = buyingOf(item)
  const price = sellingPriceOf(item.priceText)
  const multiple = multipleOf(item)
  const climb = row.origin === 'algorithm' ? row.climb : undefined
  const result = entry?.result ?? null
  const subtitle = mode === 'library' && entry !== undefined
    ? result === null
      ? t('picks.library.pendingDated', { status: t('picks.library.pending'), date: t('picks.library.addedOn', { month: entry.month, day: entry.day }) })
      : t('picks.library.filled', { result: t(RESULT_KEY[result]) })
    : t('picks.sourceLine', { origin: t(ORIGIN_KEY[row.origin]) })
  const prices: Array<[string, string, boolean]> = [
    [t('picks.col.price'), price?.text ?? '—', price?.stated !== true],
    [t('picks.col.buy'), buyingText(buying, t), buying.kind !== 'confirmed'],
    [t('picks.col.multiple'), multiple ?? '—', multiple === undefined],
  ]
  return <div className={css.picksDetail}>
    <header className={css.picksNav}>
      <div>
        <h2 className={css.picksDetailTitle}>{item.title}</h2>
        <p className={css.pickSoft}>{subtitle}</p>
      </div>
      <button type="button" className={css.picksQuiet} onClick={onClose}>{t('picks.close')}</button>
    </header>
    <div className={css.picksHeroBlock}>
      {image !== undefined
        ? <img className={css.picksHero} src={image} alt={t('image.alt', { title: item.title })} referrerPolicy="no-referrer" />
        : <span className={css.picksPlaceholder} />}
      {row.sample && <p className={css.pickSoft}>{t('picks.sampleNote')}</p>}
    </div>
    {item.reason !== '' && <section>
      <h3 className={css.picksLabel}>{t('picks.reason')}</h3>
      <p><RichText text={item.reason} t={t} /></p>
    </section>}
    <dl className={css.picksFacts}>{prices.map(([label, value, soft]) => (
      <div key={label}><dt>{label}</dt><dd className={soft ? css.pickSoft : undefined}>{value}</dd></div>
    ))}</dl>
    {climb !== undefined && <div className={css.picksClimb}>
      <p className={css.pickSoft}>{t(SIGNAL_KEY[climb.signal])}</p>
      {showClimbRounds(climb.rounds) && <p className={css.pickSoft}>{t('picks.climb.rounds', { count: climb.rounds })}</p>}
      <p className={css.pickSoft}>{climbTrajectory(climb.ranks)}</p>
      <p className={css.pickSoft}>{t(climb.basisKey)}</p>
    </div>}
    {mode === 'library' && result !== null && <section>
      <h3 className={css.picksLabel}>{t('picks.library.result')}</h3>
      <p>{t(RESULT_KEY[result])}</p>
      <h3 className={css.picksLabel}>{t('picks.library.review')}</h3>
      <p className={css.pickSoft}>{entry?.sampleReview === true ? t('picks.review.sample') : t(REVIEW_KEY[result])}</p>
    </section>}
    {mode === 'library' && result === null && entry !== undefined && <section>
      <h3 className={css.picksLabel}>{t('picks.library.fill')}</h3>
      <div className={css.picksChoiceList}>
        {(['orders', 'clicks', 'none'] as const).map(result => <button key={result} type="button" className={css.picksChoice} onClick={() => { onResult(result) }}>
          {t(RESULT_KEY[result])}
        </button>)}
      </div>
    </section>}
    {mode === 'read' && <>
      <div className={css.picksActionRow}>
        <button type="button" onClick={onAdd}>{t('picks.add')}</button>
        <button type="button" onClick={onAsk}>{t('picks.askProduct')}</button>
      </div>
      <button type="button" className={css.picksQuiet} onClick={onSkip}>{t('picks.skip')}</button>
      {note !== undefined && <p className={css.picksNote} role="status">{note}</p>}
    </>}
    <div className={css.picksStep}>
      <button type="button" disabled={index === 0} onClick={() => { onStep(-1) }}>{t('picks.prev')}</button>
      <span>{t('picks.position', { index: index + 1, total })}</span>
      <button type="button" disabled={index >= total - 1} onClick={() => { onStep(1) }}>{t('picks.next')}</button>
    </div>
    <div className={css.picksActions}>
      {compass !== undefined && <a href={compass} target="_blank" rel="noreferrer">{t('picks.openCompass')}</a>}
      {leadUrl !== undefined && lead !== undefined && <a href={leadUrl} target="_blank" rel="noreferrer">
        {lead.price === undefined ? t('picks.openLead') : t('picks.openLeadPrice', { price: lead.price })}
      </a>}
    </div>
    <section className={css.picksSection}>
      <h3>{t('picks.section.source')}</h3>
      {item.sourceGrade !== '' && <p className={css.pickSoft}>{t('picks.grade', { grade: item.sourceGrade })}</p>}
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
      <h3>{t('picks.section.market')}</h3>
      <Rows t={t} rows={[
        [t('detail.pay'), item.payBand], [t('picks.orders'), item.ordersBand], [t('picks.rank'), item.rankChange],
        [t('picks.peers'), item.peers], [t('picks.review'), item.review], [t('picks.season'), item.season],
      ]} />
    </section>
    <section className={css.picksSection}>
      <h3>{t('picks.section.basis')}</h3>
      <Rows t={t} rows={[
        [t('picks.filmableFull'), item.filmable], [t('picks.source'), item.sourceText],
        [t('picks.dataDate'), item.dataDate], [t('picks.evidence'), item.evidence],
      ]} />
    </section>
  </div>
}
