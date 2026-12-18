/** Duration controls driven by the selected model catalog. */
import { useId, type CSSProperties } from 'react'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { VideoModelDescriptor } from '@deepseek-ai/dsh-tool-generate-video/types'
import type { createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/**
 * Edit duration without silently submitting a previous valid value.
 * @param props - scoped draft, model capabilities and localized labels.
 * @returns The supported whole-second slider for the current resolution.
 */
export function VideoDuration({ useStore, actions, t, model }: PropsStore<ReturnType<typeof createVideoStore>>
  & PropsLocale<'generateVideo'> & { model: VideoModelDescriptor }) {
  const sliderId = useId()
  const settings = useStore(value => value)
  const range = model.resolutions.find(value => value.id === (settings.resolution ?? model.defaults.resolution))
  if (range === undefined) return <p className={css.error} role="alert">{t('parameters.invalid')}</p>
  const valid = Number.isInteger(settings.duration) && settings.duration >= range.minSeconds && settings.duration <= range.maxSeconds
  const sliderValue = valid ? settings.duration : Math.max(range.minSeconds, Math.min(settings.duration, range.maxSeconds))
  const pct = range.maxSeconds === range.minSeconds ? 100
    : ((sliderValue - range.minSeconds) / (range.maxSeconds - range.minSeconds)) * 100
  return <div className={css.durationField}>
    <div className={css.fieldHeader}>
      <label htmlFor={sliderId} className={css.sectionHeading}>{t('composer.duration')}</label>
      <span className={valid ? css.durationBadge : css.durationInvalid}>
        {valid ? t('composer.seconds', { n: settings.duration }) : t('duration.choose')}
      </span>
    </div>
    <input id={sliderId} type="range" className={css.durationSlider}
      min={range.minSeconds} max={range.maxSeconds} step={1} value={sliderValue}
      aria-invalid={!valid}
      aria-valuetext={valid ? t('composer.seconds', { n: settings.duration }) : t('duration.choose')}
      style={{ '--dsh-slider-pct': `${pct}%` } as CSSProperties}
      onChange={(event) => { actions.setDuration(Number(event.target.value)) }} />
  </div>
}
