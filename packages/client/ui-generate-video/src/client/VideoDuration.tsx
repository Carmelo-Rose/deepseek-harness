/** Quick duration choices with an exact integer input. */
import { useId, useState } from 'react'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/**
 * Commit supported durations while retaining invalid input for correction.
 * @param props - scoped settings, localized copy, and menu dismissal.
 * @returns preset duration cards and an integer duration field.
 */
export function VideoDuration({ useStore, actions, t, close }: PropsStore<ReturnType<typeof createVideoStore>>
  & PropsLocale<'generateVideo'> & { close: () => void }) {
  const settings = useStore(value => value)
  const [custom, setCustom] = useState(String(settings.duration))
  const hintId = useId()
  const max = settings.resolution === '1080p' ? 10 : 15
  const inRange = (text: string): boolean => /^\d+$/u.test(text) && Number(text) >= 1 && Number(text) <= max
  const valid = inRange(custom)
  return <section className={css.duration} aria-label={t('composer.duration')}>
    <div className={css.sectionHeading}>{t('composer.duration')}</div>
    <div className={css.durationChoices}>
      {([5, 10, 15] as const).filter(n => n <= max).map(n => <button type="button" role="menuitemradio" key={n}
        className={css.durationChoice} aria-label={t('composer.seconds', { n })} aria-checked={settings.duration === n}
        onClick={() => { actions.setDuration(n); close() }}>
        <span className={css.durationValue}>{t('composer.seconds', { n })}</span>
        <span className={css.hint}>{t(`duration.${n}`)}</span>
      </button>)}
    </div>
    <label className={css.customDuration}><span>{t('duration.custom')}</span>
      <input type="number" min={1} max={max} step={1} value={custom} aria-label={t('duration.custom')}
        aria-invalid={!valid} aria-describedby={hintId}
        onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}
        onChange={(event) => {
          const value = event.target.value
          setCustom(value)
          if (inRange(value)) actions.setDuration(Number(value))
        }} />
      <span>{t('duration.unit')}</span>
    </label>
    <p id={hintId} className={valid ? css.hint : css.error} role={valid ? undefined : 'alert'}>
      {t(settings.resolution === '1080p' ? 'duration.hdLimit' : 'duration.range', { max })}
    </p>
  </section>
}
