/** Visual starting points that populate an editable video description. */
import { useCallback, useState } from 'react'
import { Button, IconPlayOutlineRegular, IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import { PROMPT_TEMPLATE_IDS, type createVideoStore } from './settings.ts'
import css from './VideoDock.module.css'

type PromptTemplateId = typeof PROMPT_TEMPLATE_IDS[number]

/**
 * Preview a starting point before explicitly replacing the composer description.
 * @param props - scoped selection, draft replacement, localized copy, and dismissal.
 * @returns shot illustrations and an explicit template application action.
 */
export function VideoTemplates({ useStore, actions, t, hasDraft, setDraft, close }: PropsStore<ReturnType<typeof createVideoStore>>
  & PropsLocale<'generateVideo'> & { hasDraft: boolean; setDraft: (text: string) => void; close: () => void }) {
  const selected = useStore(value => value.template)
  const [preview, setPreview] = useState<PromptTemplateId>(
    PROMPT_TEMPLATE_IDS.find(id => id === selected) ?? 'product')
  const applyTemplate = useCallback((): void => {
    actions.setTemplate(preview)
    setDraft(t(`template.${preview}.prompt`))
    close()
  }, [actions, close, preview, setDraft, t])
  return <section className={css.templates} aria-label={t('composer.templates')}>
    <div className={css.sectionHeading}><span>{t('composer.templates')}</span><span className={css.hint}>{t('template.illustration')}</span></div>
    <p className={css.hint}>{t('template.hint')}</p>
    <div className={css.templateGrid}>
      {PROMPT_TEMPLATE_IDS.map(id => <button key={id} type="button" role="menuitemradio" className={css.templateCard}
        aria-label={t(`template.${id}`)} aria-checked={preview === id} onClick={() => { setPreview(id) }}>
        <span className={css.storyboard} data-template={id} aria-hidden="true">
          {[0, 1, 2].map(frame => <span key={frame} className={css.shot} data-frame={frame}>
            <span className={css.subject} /><IconPlayOutlineRegular size={14} />
          </span>)}
        </span>
        <span className={css.templateName}>{t(`template.${id}`)}</span>
        <span className={css.hint}>{t(`template.${id}.hint`)}</span>
      </button>)}
    </div>
    <div className={css.templatePreview}>
      <span className={css.sectionHeading}><IconSparkleRegular size={14} />{t(`template.${preview}`)}</span>
      <p>{t(`template.${preview}.prompt`)}</p>
    </div>
    <div className={css.templateFooter}>
      <span className={css.hint}>{t(hasDraft ? 'template.replaceHint' : 'template.editHint')}</span>
      <Button variant="primary" size="sm" onClick={applyTemplate}>{t(hasDraft ? 'template.replace' : 'template.use')}</Button>
    </div>
  </section>
}
