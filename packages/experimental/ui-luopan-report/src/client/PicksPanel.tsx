/** Source reports, formal product evidence and saved test results in the right sidebar. */
import { useCallback, useRef, useState } from 'react'
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PickProductView, PicksItemsReply, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { picksApi, webUrl } from './api.ts'
import { buyingText } from './PicksCard.tsx'
import { RECOMMENDED, buyingOf, cheapestLead, multipleOf, parsePicksAddress, sellingPriceOf, textSegments, type PickSelection } from './picks-view.ts'
import { usePickData, usePickWriter, type LibraryApi } from './picks-data.ts'
import {
  ORIGIN_KEY, RESULT_KEY, REVIEW_KEY, SIGNAL_KEY, climbCurrent, climbTrajectory, reviewKey, rowsFor, selectedRowIndex, showClimbRounds,
  type ClimbInfo, type PickReviewStore, type ReviewRow, type TestResult,
} from './picks-review.ts'
import css from './report.module.css'

/** Tenant-authorized row loading, mutations and selection for the sidebar. */
export interface PicksPanelActions {
  loadPicks: (request: PicksItemsRequest, signal: AbortSignal) => Promise<PicksItemsReply>
  selection: PickSelection
  review: PickReviewStore
  prefill: (sessionId: string, text: string) => 'filled' | 'occupied'
  libraryApi?: LibraryApi
}
type Copy = PropsLocale<'luopanReport'>
type T = Copy['t']
type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & Copy & PicksPanelActions

/**
 * @param props - sidebar tab address, locale and published-card actions.
 * @returns details for the selected product or a localized loading or error state.
 */
export function PicksPanel(props: PanelProps) {
  const info = props.useTabInfo()
  const address = info.tab.navigation.address
  const target = parsePicksAddress(address)
  const closePanel = useCallback(() => { info.tab.actions.close() }, [info.tab.actions])
  return target === undefined ? <p role="alert">{props.t('unavailable')}</p>
    : <PicksDetail key={address} {...props} address={address} target={target} onClose={closePanel} />
}

type DetailProps = { address: string; target: PicksItemsRequest; onClose: () => void } & PicksPanelActions & Copy

function emptyPicksText(library: boolean, view: string, t: T): string {
  if (library) return t('picks.library.empty')
  if (view === 'list') return t('picks.noRecommendations')
  return t('picks.empty')
}

function detailScope(library: boolean, view: string, category: string, pickId: string, t: T): string {
  if (library) return t('picks.libraryLink')
  if (view === 'report') return t('picks.originalNamed', { category, id: pickId })
  return t('picks.feed')
}

function detailMode(library: boolean, view: string): 'read' | 'library' | 'report' {
  if (library) return 'library'
  if (view === 'report') return 'report'
  return 'read'
}

function PicksDetail({ address, target, loadPicks, selection, review, prefill, t, onClose, libraryApi = picksApi }: DetailProps) {
  const { sessionId, pickId } = target
  const key = reviewKey(sessionId, pickId)
  const line = review.useLine(key)
  const chosen = selection.useSelected(address)
  const load = useCallback((signal: AbortSignal) => loadPicks({ sessionId, pickId }, signal), [loadPicks, sessionId, pickId])
  const data = usePickData(load, review)
  const { reply, failed, retry } = data
  const writer = usePickWriter(review, libraryApi, target, load, data)
  if (!reply) return <div className={css.message} role="status">{t(failed ? 'picks.failed' : 'picks.loading')}
    {failed && <button type="button" onClick={retry}>{t('retry')}</button>}</div>
  if (line.view === 'prefs' || line.view === 'batch') return <section className={css.panel}>
    <p className={css.message}>{t('picks.sideIdle')}</p>
    <button type="button" className={css.picksQuiet} onClick={onClose}>{t('picks.close')}</button>
  </section>
  return <section className={css.panel}>
    {writer.failure && <p className={css.picksNote} role="alert">
      {t(writer.failure === 'unknown' ? 'picks.writeUnknown' : 'picks.writeFailed')}
    </p>}
    <PicksDetailBody address={address} cardKey={key} pickId={pickId} line={line} reply={reply} writer={writer} selection={selection}
      review={review} prefill={prefill} sessionId={sessionId} t={t} onClose={onClose} chosen={chosen} />
  </section>
}

function PicksDetailBody({
  address, cardKey, pickId, line, reply, writer, selection, review, prefill, sessionId, t, onClose, chosen,
}: {
  address: string
  cardKey: string
  pickId: string
  line: ReturnType<PickReviewStore['useLine']>
  reply: PicksItemsReply
  writer: ReturnType<typeof usePickWriter>
  selection: PickSelection
  review: PickReviewStore
  prefill: PicksPanelActions['prefill']
  sessionId: string
  t: T
  onClose: () => void
  chosen: ReturnType<PickSelection['useSelected']>
}) {
  const [note, setNote] = useState<{ key: ReviewRow['key']; text: string | undefined }>()
  const library = line.view === 'library'
  const rows = rowsFor(line.view, reply, line)
  const index = selectedRowIndex(rows, chosen, reply, sessionId)
  const row = rows[index]
  const product = row?.product
  const saved = product && reply.saved?.find(entry => entry.key === product.key)
  const step = useCallback((delta: number): void => {
    const next = rows[index + delta]
    if (next) { selection.select(address, next.key); setNote(undefined) }
  }, [address, index, rows, selection])
  const addProduct = useCallback(async (): Promise<void> => {
    if (product === undefined) return
    await writer.write(product, 'put')
  }, [product, writer])
  const openLibrary = useCallback((): void => {
    if (saved === undefined) return
    review.setView(cardKey, 'library')
    selection.select(address, saved.key)
  }, [address, cardKey, review, saved, selection])
  const removeProduct = useCallback((): void => {
    if (saved === undefined) return
    void writer.write(saved, 'remove')
  }, [saved, writer])
  const skipProduct = useCallback((): void => {
    if (row === undefined) return
    review.openSkip(cardKey, row.key)
  }, [cardKey, review, row])
  const writeResult = useCallback(async (result: TestResult | null): Promise<boolean> =>
    saved !== undefined && await writer.write(saved, { result }), [saved, writer])
  const askProduct = useCallback((): void => {
    if (row === undefined) return
    ask(prefill, sessionId, row, t, (text) => { setNote({ key: row.key, text }) })
  }, [prefill, row, sessionId, t])
  let body: React.ReactNode
  if (row === undefined) {
    body = <div className={css.message}>
      <p>{emptyPicksText(library, line.view, t)}</p>
      <button type="button" onClick={onClose}>{t('picks.close')}</button>
    </div>
  } else {
    body = <PickDetail key={row.key}
      scope={detailScope(library, line.view, reply.card.category, pickId, t)}
      row={row} entry={saved} mode={detailMode(library, line.view)} disabled={writer.blocked}
      index={index} total={rows.length} t={t} note={note?.key === row.key ? note.text : undefined} onClose={onClose} onStep={step}
      onAdd={product && !saved && reply.saved !== undefined ? addProduct : undefined}
      onOpenLibrary={saved ? openLibrary : undefined}
      onRemove={saved ? removeProduct : undefined}
      onSkip={skipProduct}
      onResult={writeResult}
      onAsk={askProduct} />
  }
  return body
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
function ClimbBlock({ climb, reason, t }: { climb: ClimbInfo; reason: string; t: T }) {
  const current = climbCurrent(climb.ranks)
  const trajectory = climbTrajectory(climb.ranks)
  const parts: string[] = []
  if (showClimbRounds(climb.rounds)) parts.push(t('picks.climb.rounds', { count: climb.rounds }))
  const inReason = climb.ranks.length > 1 && reason.includes(climb.ranks.join(' → '))
  if (trajectory !== current && !inReason) parts.push(trajectory)
  const rank = current.startsWith('#') ? current.slice(1) : current
  return <div className={css.picksClimb}>
    <p className={css.pickSoft}>{t(SIGNAL_KEY[climb.signal])}</p>
    {rank !== '' && !inReason && <p className={css.picksRankNow}>{t('picks.climb.now', { rank })}</p>}
    {parts.length > 0 && <p className={css.pickSoft}>{parts.join(' · ')}</p>}
  </div>
}

/** Everything the sheet says about one product, with the screening actions above the long sections. */
function PickDetail({
  row, entry, mode, scope, disabled, index, total, t, note, onClose, onStep, onAdd, onOpenLibrary, onRemove, onSkip, onResult, onAsk,
}: {
  row: ReviewRow
  entry: PickProductView | undefined
  mode: 'read' | 'library' | 'report'
  scope: string
  disabled: boolean
  index: number
  total: number
  t: T
  note: string | undefined
  onClose: () => void
  onStep: (delta: number) => void
  onAdd: (() => Promise<void>) | undefined
  onOpenLibrary: (() => void) | undefined
  onRemove: (() => void) | undefined
  onSkip: () => void
  onResult: (result: TestResult | null) => Promise<boolean>
  onAsk: () => void
}) {
  const item = row.item
  const [failedImage, setFailedImage] = useState<string>()
  const imageUrl = webUrl(item.image)
  const image = failedImage === imageUrl ? undefined : imageUrl
  const product = webUrl(item.productUrl)
  const [zoom, setZoom] = useState(false)
  const closeZoom = useCallback(() => { setZoom(false) }, [])
  const compass = webUrl(item.compassUrl)
  const lead = cheapestLead(item)
  const leadUrl = lead === undefined ? undefined : webUrl(lead.url)
  const buying = buyingOf(item)
  const price = sellingPriceOf(item.priceText)
  const multiple = multipleOf(item)
  const climb = row.origin === 'algorithm' ? item.climb : undefined
  const marketRows = filledRows([
    [t('detail.pay'), item.payBand], [t('picks.orders'), item.ordersBand],
    [t('picks.rank'), climb && mode !== 'report' ? '' : item.rankChange],
    [t('picks.peers'), item.peers], [t('picks.review'), item.review], [t('picks.season'), item.season],
  ])
  const originalFields = filledRows([
    [t('picks.filmableFull'), item.filmable], [t('picks.source'), item.sourceText],
    [t('picks.dataDate'), mode === 'report' || row.origin !== 'algorithm' ? item.dataDate : ''],
    [t('picks.evidence'), mode === 'report' ? item.evidence : ''],
  ])
  const result = entry?.result ?? null
  let subtitle: string
  if (mode === 'library') {
    subtitle = result === null
      ? t('picks.library.pending')
      : t('picks.library.filled', { result: t(RESULT_KEY[result]) })
  } else {
    subtitle = [item.shop, mode === 'report' ? item.verdict : undefined,
      mode === 'report' ? t(ORIGIN_KEY[row.origin]) : undefined].filter(Boolean).join(' · ')
  }
  const prices: Array<[string, string, boolean]> = []
  if (price || mode === 'report') prices.push([t('picks.col.price'), price?.text ?? '—', price?.stated !== true])
  if (mode === 'report' || buying.kind === 'confirmed' || buying.kind === 'lead') {
    prices.push([t('picks.col.buy'), buyingText(buying, t), buying.kind !== 'confirmed'])
  }
  if (multiple || mode === 'report') prices.push([t('picks.col.multiple'), multiple ?? '—', multiple === undefined])
  return <div className={css.picksDetail}>
    <div className={css.picksStep}>
      <strong>{scope}</strong>
      <button type="button" className={css.picksQuiet} disabled={index === 0} onClick={() => { onStep(-1) }}>{t('picks.prev')}</button>
      <span>{t('picks.position', { index: index + 1, total })}</span>
      <button type="button" className={css.picksQuiet} disabled={index >= total - 1} onClick={() => { onStep(1) }}>{t('picks.next')}</button>
      <button type="button" className={css.picksQuiet} onClick={onClose}>{t('picks.close')}</button>
    </div>
    <header className={css.picksNav}>
      {image !== undefined && <>
        <button type="button" className={css.pickZoom} title={t('image.open')} aria-label={t('image.openNamed', { title: item.title })}
          onClick={() => { setZoom(true) }}>
          <img className={css.pickThumb} src={image} alt="" draggable={false} referrerPolicy="no-referrer"
            onError={() => { setFailedImage(image); setZoom(false) }} />
        </button>
        {zoom && <ImageLightbox src={image} alt={t('image.alt', { title: item.title })}
          labels={{ dialog: t('lightbox.dialog'), close: t('lightbox.close') }}
          onClose={closeZoom} />}
      </>}
      <div>
        <h2 className={css.picksDetailTitle}>{item.title}</h2>
        <p className={css.pickSoft}>{subtitle}</p>
      </div>
    </header>
    {prices.length > 0 && <dl className={css.picksFacts}>{prices.map(([label, value, soft]) => (
      <div key={label}><dt>{label}</dt><dd className={soft ? css.pickSoft : undefined}>{value}</dd></div>
    ))}</dl>}
    {mode === 'library' && entry !== undefined && <LibraryResult entry={entry} disabled={disabled} t={t} onResult={onResult} />}
    {row.product !== undefined && row.product.sources.length > 0 && <section className={css.picksSection}>
      <h3>{t('picks.evidenceTitle')}</h3>
      {row.product.sources.map(source => <div className={css.pickEvidence}
        key={`${source.sessionId}/${source.pickId}/${source.item.seq}`}>
        <strong>{t(ORIGIN_KEY[source.origin])}
          {source.item.verdict !== RECOMMENDED && <span> · {source.item.verdict}</span>}
        </strong>
        {source.item.reason && <p><RichText text={source.item.reason} t={t} /></p>}
        {source.origin === 'algorithm' && source.item.climb && <ClimbBlock climb={source.item.climb} reason={source.item.reason} t={t} />}
        {source.origin !== 'algorithm' && source.item.evidence && <p><RichText text={source.item.evidence} t={t} /></p>}
        <a href={`?${new URLSearchParams({ session: source.sessionId, picks: source.pickId, view: 'report', seq: String(source.item.seq) })}`}>
          {t('picks.originalNamed', { category: source.category, id: source.pickId })}
        </a>
      </div>)}
    </section>}
    {row.product === undefined && item.reason !== '' && <section>
      <h3 className={css.picksLabel}>{t('picks.reason')}</h3>
      <p><RichText text={item.reason} t={t} /></p>
    </section>}
    {mode === 'report' && climb !== undefined && <ClimbBlock climb={climb} reason={item.reason} t={t} />}
    {mode !== 'library' && <>
      <div className={css.picksActionRow}>
        {onAdd !== undefined && <button type="button" className={css.picksPrimary} disabled={disabled}
          onClick={() => { void onAdd() }}>{t('picks.add')}</button>}
        {onOpenLibrary !== undefined && <span role="status">{t('picks.status.added')}</span>}
        {onOpenLibrary !== undefined && <button type="button" onClick={onOpenLibrary}>{t('picks.library.open')}</button>}
        {mode === 'read' && entry === undefined && <button type="button" className={css.picksQuiet} disabled={disabled} onClick={onSkip}>{t('picks.skip')}</button>}
        <button type="button" className={css.picksQuiet} onClick={onAsk}>{t('picks.askProduct')}</button>
      </div>
      {note !== undefined && <p className={css.picksNote} role="status">{note}</p>}
    </>}
    {mode === 'library' && onRemove && <button type="button" className={css.picksQuiet} disabled={disabled} onClick={onRemove}>{t('picks.remove')}</button>}
    {(product || compass || leadUrl) && <div className={css.picksActions}>
      {product !== undefined && <a href={product} target="_blank" rel="noopener noreferrer">{t('picks.productPage')}</a>}
      {compass !== undefined && <a href={compass} target="_blank" rel="noreferrer">{t('picks.openCompass')}</a>}
      {leadUrl !== undefined && lead !== undefined && <a href={leadUrl} target="_blank" rel="noreferrer">
        {lead.price === undefined ? t('picks.openLead') : t('picks.openLeadPrice', { price: lead.price })}
      </a>}
    </div>}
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
    {marketRows.length > 0 && <section className={css.picksSection}>
      <h3>{t('picks.section.market')}</h3>
      <Rows t={t} rows={marketRows} />
    </section>}
    {originalFields.length > 0 && <details className={css.picksSection}>
      <summary>{t('picks.section.basis')}</summary>
      <Rows t={t} rows={originalFields} />
    </details>}
  </div>
}

function libraryFormTitle(result: TestResult | null, t: T): string {
  if (result === null) return t('picks.library.fill')
  return t('picks.library.edit')
}

function LibraryResult({ entry, disabled, t, onResult }: {
  entry: PickProductView
  disabled: boolean
  t: T
  onResult: (result: TestResult | null) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<TestResult>()
  const section = useRef<HTMLElement>(null)
  const result = entry.result ?? null
  return <section className={css.picksResult} ref={section} tabIndex={-1}>
    {result !== null && draft === undefined ? <>
      <h3 className={css.picksLabel}>{t('picks.library.result')}</h3>
      <p>{t(RESULT_KEY[result])}</p>
      <h3 className={css.picksLabel}>{t('picks.library.review')}</h3>
      <p>{t(REVIEW_KEY[result])}</p>
      <div className={css.picksActionRow}>
        <button type="button" disabled={disabled} onClick={() => {
          section.current?.focus()
          setDraft(result)
        }}>{t('picks.library.edit')}</button>
        <button type="button" className={css.picksQuiet} disabled={disabled} onClick={() => {
          section.current?.focus()
          void onResult(null)
        }}>{t('picks.library.withdraw')}</button>
      </div>
    </> : <form onSubmit={(event) => {
      event.preventDefault()
      if (disabled || draft === undefined) return
      section.current?.focus()
      void onResult(draft).then((ok) => { if (ok) setDraft(undefined) })
    }}>
      <h3 className={css.picksLabel}>{libraryFormTitle(result, t)}</h3>
      <div className={css.picksChoiceList} role="radiogroup" aria-label={t('picks.library.result')}>
        {(['orders', 'clicks', 'none'] as const).map(choice => <label key={choice} className={css.picksRadio}>
          <input type="radio" name="result" checked={draft === choice} disabled={disabled} onChange={() => { setDraft(choice) }} />
          {t(RESULT_KEY[choice])}
        </label>)}
      </div>
      <div className={css.picksActionRow}>
        <button type="submit" className={css.picksPrimary} disabled={disabled || draft === undefined}>{t('picks.library.save')}</button>
        <button type="button" className={css.picksQuiet} disabled={draft === undefined} onClick={() => {
          section.current?.focus()
          setDraft(undefined)
        }}>{t('picks.library.cancel')}</button>
      </div>
    </form>}
  </section>
}
