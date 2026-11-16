/** Optional reference settings inside the composer's parameter menu. */
import { Button, Checkbox, IconImageOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import { audioReferences, type createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

/** Store-backed input dock props. */
export type VideoDockProps = PropsStore<ReturnType<typeof createVideoStore>> & PropsLocale<'generateVideo'>
  & { pickAttachments: () => void }

/** Explain the active settings and validate optional audio references in place. */
export function VideoDock({ useStore, actions, t, pickAttachments }: VideoDockProps) {
  const settings = useStore(value => value)
  if (settings.template === 'hat-reference-v1') {
    return (
      <section className={css.dock} aria-label={t('composer.settings')}>
        <p>{t('template.hat.attachments')}</p>
        <p>{t('template.hat.scope')}</p>
        <p>{t('template.hat.audio')}</p>
        <p>{t('template.hat.output')}</p>
      </section>
    )
  }
  const invalidAudio = audioReferences(settings.audioUrls) === null
  return (
    <section className={css.dock} aria-label={t('composer.references')}>
      <div className={css.sectionHeading}><IconImageOutlineRegular size={16} />{t('reference.images')}</div>
      <p className={css.hint}>{t('reference.imagesHint')}</p>
      <Button variant="outline" size="sm" onClick={pickAttachments}>{t('reference.addImages')}</Button>
      <Checkbox checked={settings.useImages} onChange={actions.setUseImages} label={t('composer.useImages')} className={css.reference} />
      <div className={css.audio}>
        <div className={css.sectionHeading}>{t('composer.audio')}</div>
        <p className={css.hint}>{t('composer.audioHint')}</p>
        <label>
          <textarea rows={3} value={settings.audioUrls} aria-label={t('composer.audio')}
            onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation() }}
            aria-invalid={invalidAudio} placeholder={t('composer.audioPlaceholder')}
            onChange={(event) => { actions.setAudioUrls(event.target.value) }} />
        </label>
        {invalidAudio && <p className={css.error} role="alert">{t('submit.audioInvalid')}</p>}
      </div>
    </section>
  )
}
