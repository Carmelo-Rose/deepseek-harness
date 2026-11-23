/** Model-aware reference materials inside the composer menu. */
import { Button, Checkbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { VideoModelDescriptor } from '@deepseek-ai/dsh-tool-generate-video/types'
import { audioReferences, type createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/** Scoped material controls and the shared upload picker. */
export type VideoDockProps = PropsStore<ReturnType<typeof createVideoStore>> & PropsLocale<'generateVideo'>
  & { pickAttachments: () => void; model: VideoModelDescriptor }

/** Render audio, reference-video, and hat controls for the selected model. */
export function VideoDock({ useStore, actions, t, pickAttachments, model }: VideoDockProps) {
  const settings = useStore(value => value)
  if (settings.workflow === 'hat-reference-v1') return <section className={css.dock} aria-label={t('composer.references')}>
    <p>{t('template.hat.attachments')}</p><p>{t('template.hat.output')}</p><p>{t('template.hat.audio')}</p>
    <Button variant="outline" size="sm" onClick={pickAttachments}>{t('materials.add')}</Button>
  </section>
  const invalidAudio = audioReferences(settings.audioUrls, model.maxAudios) === null
  return <section className={css.dock} aria-label={t('composer.references')}>
    {!model.inputModes.includes(settings.inputMode) && <p className={css.error} role="alert">{t('materials.unsupported')}</p>}
    {settings.inputMode === 'frames' ? <p className={css.hint}>{t('materials.framesHint')}</p> : <>
      <p className={css.hint}>{t('materials.imageLimit', { n: model.maxImages })}</p>
      {settings.inputMode === 'video-reference' ? <>
        <p className={css.hint}>{t('materials.videoHint')}</p>
        <label className={css.field}><span>{t('materials.start')}</span>
          <input type="number" min={0} step="any" value={settings.startSeconds} onChange={(event) => { actions.setStartSeconds(Number(event.target.value)) }} />
        </label>
        <Checkbox checked={settings.requireAudio} onChange={actions.setRequireAudio} label={t('materials.sound')} />
        <p className={css.hint}>{t('materials.soundHint')}</p>
      </> : <>
        <Checkbox checked={settings.useImages} onChange={actions.setUseImages} label={t('composer.useImages')} />
        <details className={css.audio}>
          <summary>{t('composer.audio')}</summary>
          <label><span>{t('materials.audioLimit', { n: model.maxAudios })}</span>
            <textarea rows={3} value={settings.audioUrls} aria-label={t('composer.audio')} aria-invalid={invalidAudio}
              placeholder={t('composer.audioPlaceholder')} onChange={(event) => { actions.setAudioUrls(event.target.value) }} />
          </label>
          {model.maxAudioSeconds !== undefined && <p className={css.hint}>{t('materials.audioSeconds', { n: model.maxAudioSeconds })}</p>}
          {invalidAudio && <p className={css.error} role="alert">{t('materials.audioInvalid', { n: model.maxAudios })}</p>}
        </details>
      </>}
    </>}
  </section>
}
