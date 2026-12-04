/** Duration controls driven by the selected model catalog. */
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { VideoModelDescriptor } from '@deepseek-ai/dsh-tool-generate-video/types'
import type { createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/**
 * Edit duration without silently submitting a previous valid value.
 * @param props - scoped draft, model capabilities and localized labels.
 * @returns The supported whole-second choices for the current resolution.
 */
export function VideoDuration({ useStore, actions, t, model }: PropsStore<ReturnType<typeof createVideoStore>>
  & PropsLocale<'generateVideo'> & { model: VideoModelDescriptor }) {
  const settings = useStore(value => value)
  const range = model.resolutions.find(value => value.id === (settings.resolution ?? model.defaults.resolution))
  if (range === undefined) return <p className={css.error} role="alert">{t('parameters.invalid')}</p>
  const valid = Number.isInteger(settings.duration) && settings.duration >= range.minSeconds && settings.duration <= range.maxSeconds
  const options = Array.from({ length: range.maxSeconds - range.minSeconds + 1 }, (_, index) => range.minSeconds + index)
  return <label className={css.outputField}><span>{t('composer.duration')}</span>
    <select value={valid ? settings.duration : ''} aria-invalid={!valid}
      onChange={(event) => { actions.setDuration(Number(event.target.value)) }}>
      {!valid && <option value="" disabled>{t('duration.choose')}</option>}
      {options.map(n => <option key={n} value={n}>{t('composer.seconds', { n })}</option>)}
    </select>
  </label>
}
