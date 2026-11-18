import { useMemo, useState, type ReactNode } from 'react'
import {
  StudioStyleCard, StylePickerModal,
  type StylePickerCategory, type StylePickerItem,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createVideoStore } from './settings.ts'
import { VIDEO_STYLE_SPECS, videoStyleSpecOf, type VideoStyleId } from './video-styles.ts'
import css from './VideoWorkbench.module.css'

/** Props assembled for the Video Studio workbench slot. */
export type VideoWorkbenchProps =
  PropsRuntime<'conversation.input.workbench'>
  & PropsStore<ReturnType<typeof createVideoStore>>
  & PropsLocale<'generateVideo'>

function styleTitleOf(id: VideoStyleId, t: VideoWorkbenchProps['t']): string {
  if (id === 'hat-reference-v1') return t('template.hat')
  if (id === 'standard') return t('template.standard')
  return t(`style.${id}.title`)
}

/**
 * Render the video workbench: style card, local placeholder materials, and the style modal.
 * Placeholder clicks stay in this component. They do not upload files or call a generation service.
 * @param props - video settings store and locale seat.
 * @returns the video workbench controls.
 */
export function VideoWorkbench({
  locked,
  useStore,
  actions,
  t,
}: VideoWorkbenchProps): ReactNode {
  const settings = useStore(state => state)
  const [styleOpen, setStyleOpen] = useState(false)
  const activeSpec = videoStyleSpecOf(settings.template)

  const categories = useMemo((): readonly StylePickerCategory[] => [
    { id: 'all', label: t('style.category.all') },
    { id: 'talking', label: t('style.category.talking') },
    { id: 'showcase', label: t('style.category.showcase') },
    { id: 'creative', label: t('style.category.creative') },
  ], [t])

  const modalItems = useMemo((): readonly StylePickerItem[] => VIDEO_STYLE_SPECS.map(spec => ({
    id: spec.id,
    title: styleTitleOf(spec.id, t),
    category: spec.category,
    thumbnailSrc: spec.thumbnail,
  })), [t])

  const applyStyle = (id: string): void => {
    actions.setTemplate(videoStyleSpecOf(id).id)
  }

  const materials = activeSpec.id === 'hat-reference-v1'
    ? [
      { id: 'product', label: t('material.product') },
      { id: 'source-video', label: t('material.sourceVideo') },
    ] as const
    : [
      { id: 'product', label: t('material.product') },
      { id: 'reference', label: t('material.reference') },
    ] as const

  return (
    <div className={css.workbench} data-video-workbench>
      <StudioStyleCard
        title={styleTitleOf(activeSpec.id, t)}
        changeLabel={t('style.change')}
        thumbnailSrc={activeSpec.thumbnail}
        disabled={locked}
        onClick={() => { setStyleOpen(true) }}
      />
      <div className={css.slots}>
        {materials.map(material => {
          const selected = settings.materials.includes(material.id)
          return (
            <button
              key={material.id}
              type="button"
              className={css.placeholder}
              aria-pressed={selected}
              disabled={locked}
              onClick={() => { actions.toggleMaterial(material.id) }}
            >
              {material.label}
            </button>
          )
        })}
      </div>
      <StylePickerModal
        open={styleOpen}
        title={t('style.modal.title')}
        closeLabel={t('style.modal.close')}
        categoriesLabel={t('style.modal.categories')}
        notice={t('preview.cannotGenerate')}
        categories={categories}
        items={modalItems}
        selectedId={settings.template}
        onSelect={applyStyle}
        onClose={() => { setStyleOpen(false) }}
      />
    </div>
  )
}
