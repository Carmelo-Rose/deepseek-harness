/** Model-aware reference materials inside the composer menu. */
import { Button, Checkbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { VideoInputMode, VideoModelDescriptor } from '@deepseek-ai/dsh-tool-generate-video/types'
import { audioReferences, type createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/** Scoped material controls and the shared upload picker. */
export type VideoDockProps = PropsStore<ReturnType<typeof createVideoStore>> & PropsLocale<'generateVideo'>
  & { pickAttachments: () => void; model: VideoModelDescriptor; attachmentCount: number }

/** Render only material combinations supported by the selected model. */
export function VideoDock({ useStore, actions, t, pickAttachments, model, attachmentCount }: VideoDockProps) {
  const settings = useStore(value => value)
  const invalidAudio = audioReferences(settings.audioUrls, model.maxAudios) === null
  const canChangeMode = attachmentCount === 0 && settings.audioUrls.trim() === ''
  let modeFields
  if (settings.inputMode === 'frames') {
    modeFields = <>
      <p className={css.hint}>{t('materials.framesHint')}</p>
      {(['first', 'last'] as const).map(role => <label className={css.field} key={role}>
        <span>{t(`materials.${role}`)}</span>
        <select value={role === 'first' ? settings.firstFrameIndex : settings.lastFrameIndex}
          onChange={(event) => { (role === 'first' ? actions.setFirstFrameIndex : actions.setLastFrameIndex)(Number(event.target.value)) }}>
          {Array.from({ length: Math.max(attachmentCount, 2) }, (_, index) => <option key={index} value={index}>{t('materials.imageNumber', { n: index + 1 })}</option>)}
        </select>
      </label>)}
    </>
  } else if (settings.inputMode === 'video-reference') {
    modeFields = <>
      <p className={css.hint}>{t('materials.imageLimit', { n: model.maxImages })}</p>
      <p className={css.hint}>{t('materials.videoHint')}</p>
      <label className={css.field}><span>{t('materials.start')}</span>
        <input type="number" min={0} step="any" value={settings.startSeconds} onChange={(event) => { actions.setStartSeconds(Number(event.target.value)) }} />
      </label>
      <Checkbox checked={settings.requireAudio} onChange={actions.setRequireAudio} label={t('materials.sound')} />
      <p className={css.hint}>{t('materials.soundHint')}</p>
    </>
  } else {
    modeFields = <>
      <p className={css.hint}>{t('materials.imageLimit', { n: model.maxImages })}</p>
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
    </>
  }
  return <section className={css.dock} aria-label={t('composer.references')}>
    <label className={css.field}><span>{t('materials.mode')}</span>
      <select value={settings.inputMode} disabled={!canChangeMode}
        onChange={(event) => { actions.setInputMode(event.target.value as VideoInputMode) }}>
        {!model.inputModes.includes(settings.inputMode) && <option value={settings.inputMode}>{t(`materials.${settings.inputMode}`)}</option>}
        {model.inputModes.map(mode => <option key={mode} value={mode}>{t(`materials.${mode}`)}</option>)}
      </select>
    </label>
    {!canChangeMode && <p className={css.hint}>{t('materials.changeHint')}</p>}
    {!model.inputModes.includes(settings.inputMode) && <p className={css.error} role="alert">{t('materials.unsupported')}</p>}
    {modeFields}
    <Button variant="outline" size="sm" onClick={pickAttachments}>{t('materials.add')}</Button>
  </section>
}
