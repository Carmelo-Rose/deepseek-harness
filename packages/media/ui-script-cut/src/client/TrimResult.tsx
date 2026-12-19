/** Delivered pause-trim cut: one playable result, with the rest behind Details. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ScriptCutKey } from './locales.ts'
import type { View } from './wire.ts'
import css from './TrimResult.module.css'

type Translate = PropsLocale<'scriptCut'>['t']
const failedStages = new Set(['failed', 'stopped', 'interrupted'])

/**
 * The runtime lists the later-take result first. That entry is the delivered cut.
 * @param view - persisted trim task.
 * @returns the primary variant, when one exists.
 */
function primaryVariant(view: View) {
  return view.trim?.variants[0]
}

/**
 * First nonempty line of a task or tool failure.
 * @param error - persisted or tool failure text.
 * @param fallback - stage sentence used when the failure text is empty.
 * @returns one reason line.
 */
function oneReason(error: string, fallback: string): string {
  const line = error.split('\n').map(part => part.trim()).find(part => part !== '')
  return line ?? fallback
}

/**
 * Localized label for a retake-keep choice.
 * @param keep - variant keep rule.
 * @param automatic - whether a retake was removed automatically.
 * @param t - localized copy.
 * @returns the variant label.
 */
function variantLabel(keep: 'later' | 'earlier' | 'off', automatic: boolean, t: Translate): string {
  if (!automatic) return t('trim.variant.default')
  if (keep === 'earlier') return t('trim.variant.earlier')
  if (keep === 'later') return t('trim.variant.later')
  return t('trim.variant.default')
}

/**
 * Localized explanation of one removed interval.
 * @param reason - calculator reason text.
 * @param t - localized copy.
 * @returns the joined explanation.
 */
function cutReason(reason: string, t: Translate): string {
  return reason.split('；').map((part) => {
    if (part === '手动 --drop') return t('trim.cut.manual')
    if (part === '停顿') return t('trim.cut.pause')
    if (part === '重拍，留后一遍') return t('trim.cut.later')
    if (part === '重拍，留第一遍') return t('trim.cut.earlier')
    return part
  }).join(' · ')
}

/** Version menu and retry actions for one trim result. */
export interface TrimResultProps {
  view: View
  t: Translate
  version: number | undefined
  onVersion: (version: number | undefined) => void
  sending: boolean
  /** Show Retry beside a failed attempt. The sidebar header owns its own Retry. */
  showRetry: boolean
  onRetry?: () => void
}

/**
 * Play the delivered cut and keep review material in a collapsed disclosure.
 * @param props - persisted trim view and version navigation.
 * @returns the result card.
 */
export function TrimResult({ view, t, version, onVersion, sending, showRetry, onRetry }: TrimResultProps) {
  const trim = view.trim
  const primary = primaryVariant(view)
  const failed = failedStages.has(view.stage)
  const reason = oneReason(view.error, t(`stage.${view.stage}` as ScriptCutKey))
  const verdict = view.versions.find(item => item.version === view.selectedVersion)?.review ?? ''
  const automatic = trim?.retakes.some(retake => retake.auto) === true
  const others = trim?.variants.slice(1) ?? []
  return <section className={css.result} data-script-cut-result>
    {primary !== undefined && trim !== null && <>
      <p className={css.duration}>{t('trim.duration', { source: trim.duration.toFixed(2), output: primary.rendered.toFixed(2) })}</p>
      <video className={css.player} src={primary.video} controls preload="metadata" />
      <a className={css.download} href={primary.download} download>{t('trim.download.main')}</a>
    </>}
    {failed && <p className={css.reason} role="alert">{reason}</p>}
    {failed && showRetry && onRetry !== undefined && <Button size="sm" disabled={sending} onClick={onRetry}>{t('retry')}</Button>}
    {trim !== null && <details className={css.details}>
      <summary>{t('details')}</summary>
      <label className={css.version}>{t('version')}<select aria-label={t('version')} value={version ?? ''} onChange={(event) => { onVersion(event.target.value === '' ? undefined : Number(event.target.value)) }}><option value="">{t('current')} · {view.currentVersion}</option>{view.versions.map(item => <option key={item.version} value={item.version}>{item.version} · {item.createdAt}</option>)}</select></label>
      {verdict !== '' && <p className={css.verdict}>{verdict}</p>}
      {view.error !== '' && <pre className={css.verdict}>{view.error}</pre>}
      {!trim.transcriptionAvailable && trim.retake !== 'off' && <p className={css.block}>{t('trim.noTranscription')}</p>}
      {trim.transcriptionAvailable && trim.retakes.length === 0 && trim.retake !== 'off' && <p className={css.block}>{t('trim.noRetakes')}</p>}
      {trim.retakes.length > 0 && <section className={css.block} aria-label={t('trim.retakes')}>
        <h3>{t('trim.retakes')}</h3>
        {trim.retakes.map((retake, index) => <p key={index}>{t(retake.auto ? 'trim.retake.auto' : 'trim.retake.manual', {
          earlierStart: retake.earlier[0].toFixed(2), earlierEnd: retake.earlier[1].toFixed(2),
          laterStart: retake.later[0].toFixed(2), laterEnd: retake.later[1].toFixed(2), similarity: (retake.similarity * 100).toFixed(0),
        })}</p>)}
      </section>}
      {primary !== undefined && primary.checkImage !== '' && <figure className={css.block}>
        <figcaption>{t('trim.checkImage')}</figcaption>
        <img className={css.image} src={primary.checkImage} alt={t('trim.checkImageAlt')} loading="lazy" />
      </figure>}
      {primary !== undefined && <section className={css.block} aria-label={t('trim.cuts')}>
        <h3>{t('trim.cuts')}</h3>
        {primary.cuts.length === 0 ? <p>{t('trim.noCuts')}</p> : <ol className={css.cuts}>{primary.cuts.map((cut, index) => <li key={`${cut.from}-${cut.to}-${index}`}>
          <span>{t('trim.cut.range', { start: cut.from.toFixed(2), end: cut.to.toFixed(2), duration: (cut.to - cut.from).toFixed(2) })}</span>
          <p>{cutReason(cut.reason, t)}</p>
        </li>)}</ol>}
      </section>}
      {others.map(item => <figure className={css.variant} key={item.id}>
        <figcaption>{variantLabel(item.keep, automatic, t)}</figcaption>
        <video src={item.video} controls preload="metadata" />
        <a href={item.download} download>{t('trim.download')}</a>
        {item.checkImage !== '' && <img className={css.image} src={item.checkImage} alt={t('trim.checkImageAlt')} loading="lazy" />}
      </figure>)}
    </details>}
  </section>
}

/** One-line failure with the existing trim retry request. */
export function TrimFailure({
  reason, sending, onRetry, t,
}: {
  reason: string
  sending: boolean
  onRetry?: (() => void) | undefined
  t: Translate
}) {
  return <div data-script-cut-failure>
    <p role="alert">{reason}</p>
    {onRetry !== undefined && <Button size="sm" disabled={sending} onClick={onRetry}>{t('retry')}</Button>}
  </div>
}
