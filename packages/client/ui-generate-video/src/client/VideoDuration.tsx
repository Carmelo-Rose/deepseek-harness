/** Quick duration choices with an exact integer input. */
import { useEffect, useId, useState } from 'react'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import { resolveComposerDuration, type createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/**
 * Commit supported durations while keeping invalid text for correction.
 * @param props - scoped settings, localized copy, draft reporting, and menu dismissal.
 * @returns preset duration cards and a duration field.
 */
export function VideoDuration({ useStore, actions, t, close, onText }: PropsStore<ReturnType<typeof createVideoStore>>
  & PropsLocale<'generateVideo'> & { close: () => void; onText: (text: string) => void }) {
  const settings = useStore(value => value)
  const [custom, setCustom] = useState(String(settings.duration))
  const hintId = useId()
  const errorId = useId()
  const resolved = resolveComposerDuration(custom, settings.resolution)
  const max = settings.resolution === '1080p' ? 10 : 15
  const hint = t(settings.resolution === '1080p' ? 'duration.hdLimit' : 'duration.range', { max })
  useEffect(() => { onText(custom) }, [custom, onText])
  return <section className={css.duration} aria-label={t('composer.duration')}>
    <div className={css.sectionHeading}>{t('composer.duration')}</div>
    <div className={css.durationChoices}>
      {([5, 10, 15] as const).filter(n => n <= max).map(n => <button type="button" role="menuitemradio" key={n}
        className={css.durationChoice} aria-label={t('composer.seconds', { n })} aria-checked={settings.duration === n}
        onClick={() => { actions.setDuration(n); setCustom(String(n)); close() }}>
        <span className={css.durationValue}>{t('composer.seconds', { n })}</span>
        <span className={css.hint}>{t(`duration.${n}`)}</span>
      </button>)}
    </div>
    <label className={css.customDuration}>
      <span>{t('duration.field')}</span>
      <span className={css.durationField}>
        <input type="text" inputMode="numeric" value={custom} aria-label={t('duration.field')}
          aria-invalid={!resolved.ok} aria-describedby={resolved.ok ? hintId : errorId}
          title={hint}
          onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}
          onChange={(event) => {
            const next = resolveComposerDuration(event.target.value, settings.resolution)
            setCustom(next.text)
            if (next.ok) actions.setDuration(next.duration)
          }} />
        {resolved.ok ? <span id={hintId} className={css.durationPopover} role="tooltip">{hint}</span> : null}
      </span>
      <span>{t('duration.unit')}</span>
    </label>
    {!resolved.ok ? <p id={errorId} className={css.error} role="alert">
      {t(resolved.reason === 'hd' ? 'duration.hdLimit' : 'duration.invalid', { max })}
    </p> : null}
  </section>
}
