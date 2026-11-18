import { useMemo, useState, type ReactNode } from 'react'
import {
  StudioSlotCard, StudioStyleCard, StylePickerModal,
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

function stylePromptOf(id: VideoStyleId, t: VideoWorkbenchProps['t']): string | undefined {
  if (id === 'hat-reference-v1' || id === 'standard') return undefined
  if (id === 'product' || id === 'lifestyle' || id === 'cinematic') return t(`template.${id}.prompt`)
  return t(`style.${id}.prompt`)
}

/**
 * Render the video workbench: style card, product and reference slots, and the style modal.
 * Slots keep the Studio card appearance and do not read or upload files.
 * @param props - video settings store, composer draft, and locale seat.
 * @returns the video workbench controls.
 */
export function VideoWorkbench({
  locked,
  useStore,
  actions,
  useInput,
  inputActions,
  t,
}: VideoWorkbenchProps): ReactNode {
  const settings = useStore(state => state)
  const draft = useInput(state => state.draft)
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
    const spec = videoStyleSpecOf(id)
    const previousScaffold = stylePromptOf(settings.template, t)
    const nextScaffold = stylePromptOf(spec.id, t)
    actions.setTemplate(spec.id)
    const trimmed = draft.trim()
    if (trimmed === '' || (previousScaffold !== undefined && trimmed === previousScaffold.trim())) {
      inputActions.setDraft(nextScaffold ?? '')
    }
  }

  const hasCharacterSlot = activeSpec.slots.includes('character')
  const isHatRemake = activeSpec.id === 'hat-reference-v1'
  const ignoreFiles = (): void => {}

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
        {isHatRemake ? (
          <>
            <StudioSlotCard
              label={t('studio.slot.product')}
              removeLabel={t('studio.slot.remove')}
              kind="product"
              disabled={locked}
              selectFiles={false}
              onSelectFiles={ignoreFiles}
            />
            <StudioSlotCard
              label={t('studio.slot.video')}
              removeLabel={t('studio.slot.remove')}
              kind="video"
              disabled={locked}
              selectFiles={false}
              onSelectFiles={ignoreFiles}
            />
          </>
        ) : hasCharacterSlot ? (
          <>
            <StudioSlotCard
              label={t('studio.slot.product')}
              removeLabel={t('studio.slot.remove')}
              kind="product"
              disabled={locked}
              selectFiles={false}
              onSelectFiles={ignoreFiles}
            />
            <StudioSlotCard
              label={t('studio.slot.character')}
              removeLabel={t('studio.slot.remove')}
              kind="character"
              disabled={locked}
              selectFiles={false}
              onSelectFiles={ignoreFiles}
            />
          </>
        ) : (
          <StudioSlotCard
            label={t('studio.slot.product')}
            removeLabel={t('studio.slot.remove')}
            kind="product"
            disabled={locked}
            selectFiles={false}
            onSelectFiles={ignoreFiles}
          />
        )}
      </div>
      <StylePickerModal
        open={styleOpen}
        title={t('style.modal.title')}
        closeLabel={t('style.modal.close')}
        categoriesLabel={t('style.modal.categories')}
        notice={t('preview.cannotGenerate')}
        contained
        categories={categories}
        items={modalItems}
        selectedId={settings.template}
        onSelect={applyStyle}
        onClose={() => { setStyleOpen(false) }}
      />
    </div>
  )
}
