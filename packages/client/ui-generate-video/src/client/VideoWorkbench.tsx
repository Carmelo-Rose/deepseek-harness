import { useMemo, useState, type ReactNode } from 'react'
import type {
  ComposerFileAttachment, ComposerImageAttachment,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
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
 * Render the Video Studio workbench: leftmost style card + structured product/character/video slots + style modal.
 * @param props - draft attachments, file callbacks, video settings store, and locale seat.
 * @returns the horizontal Video Studio workbench controls.
 */
export function VideoWorkbench({
  attachments,
  canAcceptDrop,
  locked,
  onAddFiles,
  onRemoveAttachment,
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
  const images = attachments.filter(
    (attachment): attachment is ComposerImageAttachment => attachment.kind === 'image',
  )
  const videoFiles = attachments.filter(
    (attachment): attachment is ComposerFileAttachment => attachment.kind === 'file',
  )

  const replaceImageAt = (index: number, files: readonly File[]): void => {
    const first = files[0]
    /* v8 ignore next -- StudioSlotCard only emits non-empty file batches */
    if (first === undefined) return
    const kept: File[] = []
    for (let i = index + 1; i < images.length; i += 1) {
      const item = images[i]
      /* v8 ignore next -- dense-array guard */
      if (item !== undefined) kept.push(item.file)
    }
    for (let i = images.length - 1; i >= index; i -= 1) {
      const existing = images[i]
      /* v8 ignore next -- dense-array guard */
      if (existing !== undefined) onRemoveAttachment(existing.id)
    }
    onAddFiles([first, ...kept])
  }

  const replaceVideoFile = (files: readonly File[]): void => {
    const first = files[0]
    /* v8 ignore next -- StudioSlotCard only emits non-empty file batches */
    if (first === undefined) return
    for (const file of videoFiles) onRemoveAttachment(file.id)
    onAddFiles([first])
  }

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
    actions.setUseImages(true)
    if (spec.id !== 'hat-reference-v1') {
      if (spec.defaultAspectRatio !== undefined) actions.setAspectRatio(spec.defaultAspectRatio)
      const max = settings.resolution === '1080p' ? 10 : 15
      actions.setDuration(Math.min(spec.defaultDuration, max))
    }
    const trimmed = draft.trim()
    if (trimmed === '' || (previousScaffold !== undefined && trimmed === previousScaffold.trim())) {
      inputActions.setDraft(nextScaffold ?? '')
    }
  }

  const hasCharacterSlot = activeSpec.slots.includes('character')
  const isHatRemake = activeSpec.id === 'hat-reference-v1'
  const primaryImage = images[0]
  const characterImage = images[1]
  const primaryVideo = videoFiles[0]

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
              previewUrl={primaryImage?.previewUrl}
              fileName={primaryImage?.file.name}
              disabled={locked || !canAcceptDrop}
              onSelectFiles={(files) => {
                if (primaryImage === undefined) onAddFiles(files.slice(0, 1))
                else replaceImageAt(0, files)
              }}
              onRemove={primaryImage === undefined ? undefined : () => { onRemoveAttachment(primaryImage.id) }}
            />
            <StudioSlotCard
              label={t('studio.slot.video')}
              removeLabel={t('studio.slot.remove')}
              kind="video"
              accept="video/*"
              fileName={primaryVideo?.file.name}
              disabled={locked || !canAcceptDrop}
              onSelectFiles={replaceVideoFile}
              onRemove={primaryVideo === undefined ? undefined : () => { onRemoveAttachment(primaryVideo.id) }}
            />
          </>
        ) : hasCharacterSlot ? (
          <>
            <StudioSlotCard
              label={t('studio.slot.product')}
              removeLabel={t('studio.slot.remove')}
              kind="product"
              previewUrl={primaryImage?.previewUrl}
              fileName={primaryImage?.file.name}
              disabled={locked || !canAcceptDrop}
              onSelectFiles={(files) => {
                if (primaryImage === undefined) onAddFiles(files.slice(0, 1))
                else replaceImageAt(0, files)
              }}
              onRemove={primaryImage === undefined ? undefined : () => { onRemoveAttachment(primaryImage.id) }}
            />
            <StudioSlotCard
              label={t('studio.slot.character')}
              removeLabel={t('studio.slot.remove')}
              kind="character"
              previewUrl={characterImage?.previewUrl}
              fileName={characterImage?.file.name}
              disabled={locked || !canAcceptDrop || primaryImage === undefined}
              onSelectFiles={(files) => {
                if (characterImage === undefined) onAddFiles(files.slice(0, 1))
                else replaceImageAt(1, files)
              }}
              onRemove={characterImage === undefined ? undefined : () => { onRemoveAttachment(characterImage.id) }}
            />
          </>
        ) : (
          <>
            <StudioSlotCard
              label={t('studio.slot.product')}
              removeLabel={t('studio.slot.remove')}
              kind="product"
              previewUrl={primaryImage?.previewUrl}
              fileName={primaryImage?.file.name}
              disabled={locked || !canAcceptDrop}
              onSelectFiles={(files) => {
                if (primaryImage === undefined) onAddFiles(files.slice(0, 9))
                else replaceImageAt(0, files)
              }}
              onRemove={primaryImage === undefined ? undefined : () => { onRemoveAttachment(primaryImage.id) }}
            />
            {images.slice(1).map((extra, offset) => (
              <StudioSlotCard
                key={extra.id}
                label={t('studio.slot.reference')}
                removeLabel={t('studio.slot.remove')}
                kind="reference"
                previewUrl={extra.previewUrl}
                fileName={extra.file.name}
                disabled={locked || !canAcceptDrop}
                onSelectFiles={(files) => { replaceImageAt(offset + 1, files) }}
                onRemove={() => { onRemoveAttachment(extra.id) }}
              />
            ))}
          </>
        )}
      </div>
      <StylePickerModal
        open={styleOpen}
        title={t('style.modal.title')}
        closeLabel={t('style.modal.close')}
        categoriesLabel={t('style.modal.categories')}
        categories={categories}
        items={modalItems}
        selectedId={settings.template}
        onSelect={applyStyle}
        onClose={() => { setStyleOpen(false) }}
      />
    </div>
  )
}
