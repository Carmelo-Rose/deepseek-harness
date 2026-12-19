/**
 * Structured result panel for Dewu sourcing `job_output`.
 *
 * Renders the locked wireframe when the Host trailer is present; otherwise
 * falls back to plain tool text so non-Dewu jobs keep a readable row.
 * @module @deepseek-ai/dsh-experimental-ui-dewu-sourcing/client/DewuResultCard
 */

import { useCallback, useMemo, useState } from 'react'
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { logUiAction, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import {
  dewuResultCardModel,
  type DewuResultMeta,
  type DewuResultRow,
  type DewuResultRowStatus,
} from './result-card-model.ts'
import css from './DewuResultCard.module.css'

/** Props for the keyed `job_output` result panel. */
export type DewuResultCardProps = ToolCallViewProps & PropsLocale<'dewuSourcing'> & {
  /** Local click log. */
  recordUiAction?: UiActionRecorder
}

type SectionKey = 'ok' | 'dup' | 'error'

/** Format elapsed milliseconds as a short duration label (`15s`, `1.5s`, `800ms`). */
function formatElapsed(ms: number): string {
  if (ms < 1000) return `${String(Math.round(ms))}ms`
  const seconds = ms / 1000
  return Number.isInteger(seconds) ? `${String(seconds)}s` : `${seconds.toFixed(1)}s`
}

/** Build a same-origin `/api/file` URL for an absolute Host path. */
function hostFileUrl(path: string): string | undefined {
  if (typeof window === 'undefined') return undefined
  const { protocol, origin } = window.location
  if (protocol !== 'http:' && protocol !== 'https:') return undefined
  if (!(path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\'))) return undefined
  return `${origin}/api/file?path=${encodeURIComponent(path)}`
}

/** Basename of a report path for the muted CSV link. */
function csvLabel(path: string): string {
  const parts = path.replaceAll('\\', '/').split('/')
  return parts[parts.length - 1] || path
}

/** One compact offer row. */
function resultBadge(row: DewuResultRow, t: DewuResultCardProps['t']) {
  if (row.status === 'dup') return <span className={`${css.badge} ${css.badgeDup}`}>{t('result.badge.dup')}</span>
  if (row.status === 'error') return <span className={`${css.badge} ${css.badgeErr}`}>{t('result.badge.error')}</span>
  return null
}

function ResultRowView({
  row, showBadge, t, onOpenThumb,
}: {
  row: DewuResultRow
  showBadge: boolean
  t: DewuResultCardProps['t']
  onOpenThumb: ((src: string) => void) | undefined
}) {
  const thumbSrc = row.thumb === undefined ? undefined : hostFileUrl(row.thumb)
  const badge = resultBadge(row, t)
  let thumb = <div className={css.thumbMissing}>{t('result.thumb.missing')}</div>
  if (thumbSrc !== undefined) {
    if (onOpenThumb === undefined) {
      thumb = <img className={css.thumb} src={thumbSrc} alt="" />
    } else {
      thumb = (
        <button
          type="button"
          className={css.thumbButton}
          title={t('result.thumb.open')}
          aria-label={t('result.thumb.openNamed', { title: row.title || row.id })}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onOpenThumb(thumbSrc)
          }}
        >
          <img className={css.thumb} src={thumbSrc} alt="" draggable={false} />
        </button>
      )
    }
  }
  return (
    <div className={showBadge ? `${css.row} ${css.rowWithBadge}` : css.row} data-status={row.status}>
      {thumb}
      <div className={css.meta}>
        <p className={css.title}>{row.title || row.id}</p>
        {row.status === 'error' && row.reason !== undefined
          ? <p className={css.reason}>{row.reason}</p>
          : null}
      </div>
      {showBadge ? badge : null}
      <a className={css.open} href={row.url} target="_blank" rel="noreferrer">{t('result.open')}</a>
    </div>
  )
}

/** One collapsible status section. */
function ResultSection({
  sectionKey, title, rows, defaultOpen, showBadge, t, onOpenThumb,
}: {
  sectionKey: SectionKey
  title: string
  rows: readonly DewuResultRow[]
  defaultOpen: boolean
  showBadge: boolean
  t: DewuResultCardProps['t']
  onOpenThumb: ((src: string) => void) | undefined
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className={css.section} data-section={sectionKey} data-collapsed={open ? undefined : true}>
      <button
        type="button"
        className={css.sectionHead}
        aria-expanded={open}
        onClick={() => { setOpen(value => !value) }}
      >
        <span className={css.chev} aria-hidden>{open ? '▾' : '▸'}</span>
        <span className={css.sectionTitle}>{title}</span>
        <span className={css.count}>{rows.length}</span>
      </button>
      {open ? (
        <div>
          {rows.map(row => (
            <ResultRowView
              key={row.id}
              row={row}
              showBadge={showBadge}
              t={t}
              onOpenThumb={onOpenThumb}
            />
          ))}
        </div>
      ) : null}
    </section>
  )
}

/** Ready-state panel body matching wireframe v2. */
function ResultPanel({
  result, openFile, t,
}: {
  result: DewuResultMeta
  openFile: DewuResultCardProps['openFile']
  t: DewuResultCardProps['t']
}) {
  const [lightbox, setLightbox] = useState<string | undefined>(undefined)
  const closeLightbox = useCallback((): void => { setLightbox(undefined) }, [])
  const groups = useMemo(() => {
    const ok: DewuResultRow[] = []
    const dup: DewuResultRow[] = []
    const error: DewuResultRow[] = []
    for (const row of result.rows) {
      if (row.status === 'ok') ok.push(row)
      else if (row.status === 'dup') dup.push(row)
      else error.push(row)
    }
    return { ok, dup, error }
  }, [result.rows])
  return (
    <div className={css.panel} data-dewu-result-panel>
      <header className={css.summary}>
        <div className={css.summaryMain}>
          <div>{t('result.elapsed')} <span>{formatElapsed(result.elapsedMs)}</span></div>
          <div>{t('result.summary.ok')} <span>{result.counts.ok}</span></div>
          <div>{t('result.summary.dup')} <span>{result.counts.dup}</span></div>
          <div>{t('result.summary.error')} <span>{result.counts.error}</span></div>
        </div>
        <p className={css.csv}>
          <button
            type="button"
            className={css.csvButton}
            title={result.reportPath}
            onClick={() => { openFile(result.reportPath) }}
          >
            {csvLabel(result.reportPath)}
          </button>
        </p>
      </header>
      <ResultSection
        sectionKey="ok"
        title={t('result.section.ok')}
        rows={groups.ok}
        defaultOpen
        showBadge={false}
        t={t}
        onOpenThumb={setLightbox}
      />
      <ResultSection
        sectionKey="dup"
        title={t('result.section.dup')}
        rows={groups.dup}
        defaultOpen={false}
        showBadge
        t={t}
        onOpenThumb={setLightbox}
      />
      <ResultSection
        sectionKey="error"
        title={t('result.section.error')}
        rows={groups.error}
        defaultOpen={false}
        showBadge
        t={t}
        onOpenThumb={setLightbox}
      />
      {lightbox === undefined ? null : (
        <ImageLightbox
          src={lightbox}
          onClose={closeLightbox}
          alt=""
          labels={{ dialog: t('result.lightbox.dialog'), close: t('result.lightbox.close') }}
        />
      )}
    </div>
  )
}

/**
 * Render the Dewu sourcing result panel for `job_output`, or a text fallback.
 * @param props - keyed toolview props plus the dewuSourcing locale seat.
 * @returns the structured panel or a readable fallback.
 */
export function DewuResultCard({ block, openFile, recordUiAction, t }: DewuResultCardProps) {
  const model = dewuResultCardModel(block)
  const openLogged = useCallback((path: string): void => {
    logUiAction(recordUiAction, 'dewu-sourcing', 'open')
    openFile(path)
  }, [openFile, recordUiAction])
  if (model.state === 'running') {
    return <p className={css.statusLine} aria-live="polite">{t('result.reading')}</p>
  }
  if (model.state === 'running-other') {
    return <p className={css.statusLine} aria-live="polite">{t('result.runningOther')}</p>
  }
  if (model.state === 'ready' && model.result !== null) {
    return <ResultPanel result={model.result} openFile={openLogged} t={t} />
  }
  return (
    <pre
      className={css.fallback}
      data-error={model.state === 'error' || undefined}
    >
      {model.fallbackText ?? t('result.fallback.empty')}
    </pre>
  )
}

// Silence unused type import when bundlers tree-shake status helpers.
export type { DewuResultRowStatus }
