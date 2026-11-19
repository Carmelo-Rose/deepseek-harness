/** Duration controls driven by the selected model catalog. */
import { useId } from 'react'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { VideoModelDescriptor } from '@deepseek-ai/dsh-tool-generate-video/types'
import type { createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/**
 * Edit duration without silently submitting a previous valid value.
 * @param props - scoped draft, model capabilities and localized labels.
 * @returns preset buttons and the whole-second input.
 */
export function VideoDuration({ useStore, actions, t, model }: PropsStore<ReturnType<typeof createVideoStore>>
  & PropsLocale<'generateVideo'> & { model: VideoModelDescriptor }) {
  const settings = useStore(value => value)
  const hintId = useId()
  const range = model.resolutions.find(value => value.id === (settings.resolution ?? model.defaults.resolution))
  if (range === undefined) return <p className={css.error} role="alert">{t('parameters.invalid')}</p>
  const valid = Number.isInteger(settings.duration) && settings.duration >= range.minSeconds && settings.duration <= range.maxSeconds
  return <section className={css.duration} aria-label={t('composer.duration')}>
    <div className={css.durationChoices}>
      {[5, 10, 15].filter(n => n >= range.minSeconds && n <= range.maxSeconds).map(n => <button type="button" key={n}
        className={css.durationChoice} aria-pressed={settings.duration === n}
        onClick={() => { actions.setDuration(n) }}>{t('composer.seconds', { n })}</button>)}
    </div>
    <label className={css.customDuration}><span>{t('duration.custom')}</span>
      <input type="number" min={range.minSeconds} max={range.maxSeconds} step={1} value={settings.duration || ''}
        aria-invalid={!valid} aria-describedby={hintId} aria-label={t('duration.custom')}
        onChange={(event) => { actions.setDuration(Number(event.target.value)) }} />
      <span>{t('duration.unit')}</span>
    </label>
    <p id={hintId} className={valid ? css.hint : css.error} role={valid ? undefined : 'alert'}>
      {t('duration.bounds', { min: range.minSeconds, max: range.maxSeconds })}
    </p>
  </section>
}
