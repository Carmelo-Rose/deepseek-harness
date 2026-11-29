/**
 * Right-sidebar detail of one recommendation card: one product at a time,
 * with previous/next stepping in the card's display order. Add to testing,
 * ask, and skip live here. Opening the detail does not ask.
 * Long sheet text keeps its wording, but URLs show as short link names.
 * The title opens an http(s) product URL in a new tab. The hero image opens a preview.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PicksItemsReply, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { webUrl } from './api.ts'
import { buyingText } from './PicksCard.tsx'
import {
  buyingOf, cheapestLead, multipleOf, parsePicksAddress, sellingPriceOf, textSegments, type PickSelection,
} from './picks-view.ts'
import {
  RESULT_KEY, REVIEW_KEY, SIGNAL_KEY, assembleRows, climbCurrent, climbTrajectory, groupLibrary, orderedReview, reviewKey, showClimbRounds,
  type ClimbInfo, type LibraryEntry, type PickReviewStore, type ReviewRow, type TestResult,
} from './picks-review.ts'
import css from './report.module.css'

const ORIGIN_KEY = { import: 'picks.origin.import', algorithm: 'picks.origin.algorithm', buyer: 'picks.origin.buyer' } as const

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
  const [addedSeq, setAddedSeq] = useState<number>()
  const panel = useRef<HTMLElement>(null)
  const addedAction = useRef<HTMLButtonElement>(null)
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
  useEffect(() => {
    if (addedSeq !== undefined) addedAction.current?.focus({ preventScroll: true })
  }, [addedSeq])
  if (reply === undefined) return <div className={css.message} role="status">{t(failed ? 'picks.failed' : 'picks.loading')}
    {failed && <button type="button" onClick={() => { setAttempt(value => value + 1) }}>{t('retry')}</button>}</div>
  if (line.view === 'prefs' || line.view === 'batch') return <section className={css.panel}>
    <p className={css.message}>{t('picks.sideIdle')}</p>
    <button type="button" className={css.picksQuiet} onClick={onClose}>{t('picks.close')}</button>
  </section>

  const inLibrary = line.view === 'library'
  const { pending, filled } = groupLibrary(line.library, rows)
  const pool = inLibrary ? [...pending, ...filled].map(item => item.row) : orderedReview(rows)
  const recentlyAdded = !inLibrary && line.library.some(entry => entry.seq === addedSeq)
    ? rows.find(item => item.item.seq === addedSeq)
    : undefined
  const found = pool.findIndex(row => row.item.seq === chosen)
  const index = found < 0 ? 0 : found
  const row = pool[index]
  const entry = line.library.find(item => item.seq === row?.item.seq)
  const openLibrary = (seq: number): void => {
    panel.current?.focus({ preventScroll: true })
    setAddedSeq(undefined)
    selection.select(address, seq)
    review.setView(key, 'library')
  }
  const step = (delta: number): void => {
    const next = pool[index + delta]
    if (next !== undefined) selection.select(address, next.item.seq)
  }
  return <section className={css.panel} ref={panel} tabIndex={-1}>
    <div className={recentlyAdded === undefined ? css.hidden : `${css.picksBanner} ${css.picksActionRow}`}>
      <span role="status">{recentlyAdded !== undefined && t('picks.library.added', { title: recentlyAdded.item.title })}</span>
      {recentlyAdded !== undefined && <button type="button" ref={addedAction}
        onClick={() => { openLibrary(recentlyAdded.item.seq) }}>{t('picks.library.open')}</button>}
    </div>
    {row === undefined ? <p className={css.message}>{t('picks.empty')}</p> : <PickDetail key={row.item.seq} row={row}
      entry={entry} mode={inLibrary ? 'library' : 'read'}
      index={index} total={pool.length} t={t} note={note}
      onClose={onClose}
      onStep={step}
      onAdd={entry === undefined ? () => {
        review.add(key, row.item.seq, today())
        setAddedSeq(row.item.seq)
        step(1)
      } : undefined}
      onOpenLibrary={entry !== undefined && recentlyAdded?.item.seq !== row.item.seq ? () => { openLibrary(row.item.seq) } : undefined}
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
  prefill: PicksPanelActions['prefill'], sessionId: string, row: ReviewRow, t: T,
  setNote: (note: string | undefined) => void,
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

function filledRows(rows: Array<[string, string]>): Array<[string, string]> {
  return rows.filter(([, value]) => value !== '')
}

function Rows({ rows, t }: { rows: Array<[string, string]>; t: T }) {
  if (rows.length === 0) return null
  return <dl className={css.picksRows}>{rows.map(([label, value]) => (
    <div key={label}><dt>{label}</dt><dd><RichText text={value} t={t} /></dd></div>
  ))}</dl>
}

/** Signal, current place, and one trail. A single-rank trail is omitted so the current place is not written twice. */
function ClimbBlock({ climb, t }: { climb: ClimbInfo; t: T }) {
  const current = climbCurrent(climb.ranks)
  const trajectory = climbTrajectory(climb.ranks)
  const parts: string[] = []
  if (showClimbRounds(climb.rounds)) parts.push(t('picks.climb.rounds', { count: climb.rounds }))
  if (trajectory !== current) parts.push(trajectory)
  const rank = current.startsWith('#') ? current.slice(1) : current
  return <div className={css.picksClimb}>
    <p className={css.pickSoft}>{t(SIGNAL_KEY[climb.signal])}</p>
    {rank !== '' && <p className={css.picksRankNow}>{t('picks.climb.now', { rank })}</p>}
    {parts.length > 0 && <p className={css.pickSoft}>{parts.join(' · ')}</p>}
  </div>
}

/** Everything the sheet says about one product, with the screening actions above the long sections. */
function PickDetail({ row, entry, mode, index, total, t, note, onClose, onStep, onAdd, onOpenLibrary, onSkip, onResult, onAsk }: {
  row: ReviewRow
  entry: LibraryEntry | undefined
  mode: 'read' | 'library'
  index: number
  total: number
  t: T
  note: string | undefined
  onClose: () => void
  onStep: (delta: number) => void
  onAdd: (() => void) | undefined
  onOpenLibrary: (() => void) | undefined
  onSkip: () => void
  onResult: (result: TestResult | null) => void
  onAsk: () => void
}) {
  const item = row.item
  const image = webUrl(item.image)
  const product = webUrl(item.productUrl)
  const [zoom, setZoom] = useState(false)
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
        <h2 className={css.picksDetailTitle}>
          {product === undefined
            ? item.title
            : <a href={product} target="_blank" rel="noopener noreferrer">{item.title}</a>}
        </h2>
        <p className={css.pickSoft}>{subtitle}</p>
      </div>
      <button type="button" className={css.picksQuiet} onClick={onClose}>{t('picks.close')}</button>
    </header>
    {mode === 'library' && entry !== undefined && <LibraryResult entry={entry} t={t} onResult={onResult} />}
    <div className={css.picksHeroBlock}>
      {image !== undefined
        ? <button type="button" className={css.pickZoom} title={t('image.open')} aria-label={t('image.openNamed', { title: item.title })}
          onClick={() => { setZoom(true) }}>
          <img className={css.pickThumb} src={image} alt="" draggable={false} referrerPolicy="no-referrer" />
        </button>
        : <span className={css.pickThumb} data-pick-thumb="" />}
      {zoom && image !== undefined && <ImageLightbox src={image} alt={t('image.alt', { title: item.title })}
        labels={{ dialog: t('lightbox.dialog'), close: t('lightbox.close') }}
        onClose={() => { setZoom(false) }} />}
      {row.sample && <p className={css.picksSampleNote}>{t('picks.sampleNote')}</p>}
    </div>
    {item.reason !== '' && <section>
      <h3 className={css.picksLabel}>{t('picks.reason')}</h3>
      <p><RichText text={item.reason} t={t} /></p>
    </section>}
    <dl className={css.picksFacts}>{prices.map(([label, value, soft]) => (
      <div key={label}><dt>{label}</dt><dd className={soft ? css.pickSoft : undefined}>{value}</dd></div>
    ))}</dl>
    {climb !== undefined && <ClimbBlock climb={climb} t={t} />}
    {mode === 'read' && <>
      <div className={css.picksActionRow}>
        {onAdd !== undefined && <button type="button" className={css.picksPrimary} onClick={onAdd}>{t('picks.add')}</button>}
        {onOpenLibrary !== undefined && <button type="button" onClick={onOpenLibrary}>{t('picks.library.openProduct')}</button>}
        <button type="button" className={css.picksQuiet} onClick={onAsk}>{t('picks.askProduct')}</button>
      </div>
      <button type="button" className={`${css.picksQuiet} ${css.picksSkip}`} onClick={onSkip}>{t('picks.skip')}</button>
      {note !== undefined && <p className={css.picksNote} role="status">{note}</p>}
    </>}
    <div className={css.picksStep}>
      <button type="button" className={css.picksQuiet} disabled={index === 0} onClick={() => { onStep(-1) }}>{t('picks.prev')}</button>
      <span>{t('picks.position', { index: index + 1, total })}</span>
      <button type="button" className={css.picksQuiet} disabled={index >= total - 1} onClick={() => { onStep(1) }}>{t('picks.next')}</button>
    </div>
    <div className={css.picksActions}>
      {compass !== undefined && <a href={compass} target="_blank" rel="noreferrer">{t('picks.openCompass')}</a>}
      {leadUrl !== undefined && lead !== undefined && <a href={leadUrl} target="_blank" rel="noreferrer">
        {lead.price === undefined ? t('picks.openLead') : t('picks.openLeadPrice', { price: lead.price })}
      </a>}
    </div>
    {(item.sourceGrade !== '' || item.sourceLinks.length > 0) && <section className={css.picksSection}>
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
    </section>}
    {filledRows([
      [t('detail.pay'), item.payBand], [t('picks.orders'), item.ordersBand], [t('picks.rank'), item.rankChange],
      [t('picks.peers'), item.peers], [t('picks.review'), item.review], [t('picks.season'), item.season],
    ]).length > 0 && <section className={css.picksSection}>
      <h3>{t('picks.section.market')}</h3>
      <Rows t={t} rows={filledRows([
        [t('detail.pay'), item.payBand], [t('picks.orders'), item.ordersBand], [t('picks.rank'), item.rankChange],
        [t('picks.peers'), item.peers], [t('picks.review'), item.review], [t('picks.season'), item.season],
      ])} />
    </section>}
    {filledRows([
      [t('picks.filmableFull'), item.filmable], [t('picks.source'), item.sourceText],
      [t('picks.dataDate'), item.dataDate], [t('picks.evidence'), item.evidence],
    ]).length > 0 && <section className={css.picksSection}>
      <h3>{t('picks.section.basis')}</h3>
      <Rows t={t} rows={filledRows([
        [t('picks.filmableFull'), item.filmable], [t('picks.source'), item.sourceText],
        [t('picks.dataDate'), item.dataDate], [t('picks.evidence'), item.evidence],
      ])} />
    </section>}
  </div>
}

function LibraryResult({ entry, t, onResult }: {
  entry: LibraryEntry
  t: T
  onResult: (result: TestResult | null) => void
}) {
  const [draft, setDraft] = useState<TestResult>()
  const section = useRef<HTMLElement>(null)
  const result = entry.result
  return <section className={css.picksResult} ref={section} tabIndex={-1}>
    {result !== null && draft === undefined ? <>
      <h3 className={css.picksLabel}>{t('picks.library.result')}</h3>
      <p>{t(RESULT_KEY[result])}</p>
      <h3 className={css.picksLabel}>{t('picks.library.review')}</h3>
      <p>{t(entry.sampleReview ? 'picks.review.sample' : REVIEW_KEY[result])}</p>
      <div className={css.picksActionRow}>
        <button type="button" onClick={() => {
          section.current?.focus()
          setDraft(result)
        }}>{t('picks.library.edit')}</button>
        <button type="button" className={css.picksQuiet} onClick={() => {
          section.current?.focus()
          onResult(null)
        }}>{t('picks.library.withdraw')}</button>
      </div>
    </> : <form onSubmit={(event) => {
      event.preventDefault()
      if (draft === undefined) return
      section.current?.focus()
      onResult(draft)
      setDraft(undefined)
    }}>
      <h3 className={css.picksLabel}>{t(result === null ? 'picks.library.fill' : 'picks.library.edit')}</h3>
      <div className={css.picksChoiceList} role="radiogroup" aria-label={t('picks.library.result')}>
        {(['orders', 'clicks', 'none'] as const).map(choice => <label key={choice} className={css.picksRadio}>
          <input type="radio" name="result" checked={draft === choice} onChange={() => { setDraft(choice) }} />
          {t(RESULT_KEY[choice])}
        </label>)}
      </div>
      <div className={css.picksActionRow}>
        <button type="submit" className={css.picksPrimary} disabled={draft === undefined}>{t('picks.library.save')}</button>
        <button type="button" className={css.picksQuiet} disabled={draft === undefined} onClick={() => {
          section.current?.focus()
          setDraft(undefined)
        }}>{t('picks.library.cancel')}</button>
      </div>
    </form>}
  </section>
}
