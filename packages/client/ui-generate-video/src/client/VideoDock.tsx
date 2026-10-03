/** Reference settings and generation expectations above the video composer. */
import { Checkbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerToolChipInjected } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import { VIDEO_TOOL_ID, audioReferences, type createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/** Store-backed input dock props. */
export type VideoDockProps = PropsRuntime<'conversation.input.dock'>
  & PropsStore<ReturnType<typeof createVideoStore>> & InjectFace<ComposerToolChipInjected> & PropsLocale<'generateVideo'>

/** Explain the active settings and validate optional audio references in place. */
export function VideoDock({ useToolFocus, useStore, actions, t }: VideoDockProps) {
  const active = useToolFocus(value => value === VIDEO_TOOL_ID)
  const settings = useStore(value => value)
  if (!active) return null
  const invalidAudio = audioReferences(settings.audioUrls) === null
  return (
    <section className={css.dock} aria-label={t('composer.settings')}>
      <div className={css.heading}>
        <span className={css.model}>{t('composer.model')}</span>
        <span>{t('composer.limit', { seconds: settings.resolution === '1080p' ? 10 : 15 })}</span>
      </div>
      <p className={css.hint}>{t('composer.hint')}</p>
      <Checkbox checked={settings.useImages} onChange={actions.setUseImages} label={t('composer.useImages')} className={css.reference} />
      <details className={css.audio}>
        <summary>{t('composer.audio')}</summary>
        <label>
          <span>{t('composer.audioHint')}</span>
          <textarea rows={3} value={settings.audioUrls} aria-label={t('composer.audio')}
            aria-invalid={invalidAudio} placeholder={t('composer.audioPlaceholder')}
            onChange={(event) => { actions.setAudioUrls(event.target.value) }} />
        </label>
        {invalidAudio && <p className={css.error} role="alert">{t('submit.audioInvalid')}</p>}
      </details>
    </section>
  )
}
