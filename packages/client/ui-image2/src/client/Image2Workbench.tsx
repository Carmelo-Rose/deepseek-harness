import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ComposerImageAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { StudioSlotCard, StudioStyleCard, type StudioSlotKind } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import { IMAGE2_MAX_IMAGES } from './constants.ts'
import { Image2StyleModal } from './Image2StyleModal.tsx'
import type { Image2SavedTemplatesState } from './saved-templates.ts'
import type { createImage2Store } from './stores.ts'
import { image2TemplateCard, image2TemplateCards, type Image2TemplateCard } from './template-cards.ts'
import { applyImage2Template, image2Template, type Image2SlotKey } from './templates.ts'
import { IMAGE2_FREE_STYLE_THUMBNAIL } from './thumbnails.ts'
import css from './Image2Workbench.module.css'

/** Injected dependencies of the Image2 Studio workbench slot. */
export interface Image2WorkbenchInjected {
  readonly loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  readonly hooks: {
    readonly savedTemplates: ObservableSnapshot<Image2SavedTemplatesState>
  }
}

/** Props assembled for the Image2 Studio workbench registration. */
export type Image2WorkbenchProps =
  PropsRuntime<'conversation.input.workbench'>
  & PropsStore<ReturnType<typeof createImage2Store>>
  & InjectFace<Image2WorkbenchInjected>
  & PropsLocale<'image2'>

function structuredSlotMeta(key: Image2SlotKey, t: Image2WorkbenchProps['t']): { kind: StudioSlotKind; label: string } {
  switch (key) {
    case 'slot.design':
      return { kind: 'design', label: t('studio.slot.design') }
    case 'slot.photo':
      return { kind: 'photo', label: t('studio.slot.photo') }
    case 'slot.inspiration':
      return { kind: 'scene', label: t('studio.slot.inspiration') }
    case 'slot.scene':
      return { kind: 'scene', label: t('studio.slot.scene') }
    case 'slot.product':
      return { kind: 'product', label: t('studio.slot.product') }
  }
}

/**
 * Render the Image2 Studio workbench: leftmost style card + structured product/reference slots + style modal.
 * @param props - draft attachments, file callbacks, Image2 store, saved templates, and locale seat.
 * @returns the horizontal Studio workbench controls.
 */
export function Image2Workbench({
  attachments,
  canAcceptDrop,
  locked,
  onAddFiles,
  onRemoveAttachment,
  useStore,
  actions,
  inputActions,
  useSavedTemplates,
  loadImage,
  t,
}: Image2WorkbenchProps): ReactNode {
  const templateId = useStore(state => state.templateId)
  const saved = useSavedTemplates(state => state)
  const [styleOpen, setStyleOpen] = useState(false)
  const [savedThumbUrl, setSavedThumbUrl] = useState<string | undefined>(undefined)

  const cards = useMemo(
    () => image2TemplateCards({ saved: saved.items, order: saved.order, t }),
    [saved.items, saved.order, t],
  )
  const activeCard = image2TemplateCard(cards, templateId)
  const builtin = image2Template(templateId)
  const structured = activeCard?.structuredMode !== undefined
  const baseSlots = (builtin?.baseImages?.length ?? 0) === 0 ? 0 : 1
  const maxImages = IMAGE2_MAX_IMAGES - baseSlots

  useEffect(() => {
    const ref = activeCard?.thumbnailRef
    if (ref === undefined) {
      setSavedThumbUrl(undefined)
      return
    }
    let live = true
    void loadImage(ref, 'display').then((url) => {
      /* v8 ignore next -- unmounted workbench cleanup guard */
      if (live) setSavedThumbUrl(url)
    }, (thumbError) => {
      void thumbError
      /* v8 ignore next -- unmounted workbench cleanup guard */
      if (live) setSavedThumbUrl(undefined)
    })
    return () => { live = false }
  }, [activeCard?.thumbnailRef, loadImage])

  const images = attachments.filter(
    (attachment): attachment is ComposerImageAttachment => attachment.kind === 'image',
  )

  const replaceAt = (index: number, files: readonly File[]): void => {
    const first = files[0]
    /* v8 ignore next -- StudioSlotCard invokes onSelectFiles only with non-empty batches */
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

  const clearStructuredFrom = (index: 0 | 1): void => {
    for (const image of images.slice(index).reverse()) onRemoveAttachment(image.id)
  }

  const applySelection = (card: Image2TemplateCard | null): void => {
    if (card === null) {
      const previousCard = activeCard
      actions.setTemplateId(null)
      if (previousCard !== undefined) {
        inputActions.setDraft('')
      }
      return
    }
    applyImage2Template(card, {
      setTemplateId: actions.setTemplateId,
      setAspectRatio: actions.setAspectRatio,
      setModel: actions.setModel,
      setVariants: actions.setVariants,
      setDraft: (prompt: string) => { inputActions.setDraft(prompt) },
    })
  }

  const slotKeys = builtin?.slotKeys ?? (['slot.product', 'slot.scene'] as const)
  const slot0Meta = structuredSlotMeta(slotKeys[0], t)
  const slot1Meta = structuredSlotMeta(slotKeys[1], t)
  const styleTitle = activeCard?.title ?? t('style.free.title')
  const styleThumb = activeCard === undefined
    ? IMAGE2_FREE_STYLE_THUMBNAIL
    : (activeCard.thumbnail ?? savedThumbUrl)
  const primaryImage = images[0]

  return (
    <div className={css.workbench} data-image2-workbench>
      <StudioStyleCard
        title={styleTitle}
        changeLabel={t('style.change')}
        thumbnailSrc={styleThumb}
        disabled={locked}
        onClick={() => { setStyleOpen(true) }}
      />
      <div className={css.slots}>
        {structured ? (
          <>
            <StudioSlotCard
              label={slot0Meta.label}
              removeLabel={t('slot.remove')}
              kind={slot0Meta.kind}
              previewUrl={images[0]?.previewUrl}
              fileName={images[0]?.file.name}
              disabled={locked || !canAcceptDrop}
              onSelectFiles={(files) => { replaceAt(0, files) }}
              onRemove={() => { clearStructuredFrom(0) }}
            />
            <StudioSlotCard
              label={slot1Meta.label}
              removeLabel={t('slot.remove')}
              kind={slot1Meta.kind}
              previewUrl={images[1]?.previewUrl}
              fileName={images[1]?.file.name}
              disabled={locked || !canAcceptDrop || images[0] === undefined}
              onSelectFiles={(files) => { replaceAt(1, files) }}
              onRemove={() => { clearStructuredFrom(1) }}
            />
          </>
        ) : (
          <>
            <StudioSlotCard
              label={t('studio.slot.product')}
              removeLabel={t('slot.remove')}
              kind="product"
              previewUrl={primaryImage?.previewUrl}
              fileName={primaryImage?.file.name}
              disabled={locked || !canAcceptDrop}
              onSelectFiles={(files) => {
                if (primaryImage === undefined) onAddFiles(files.slice(0, maxImages))
                else replaceAt(0, files)
              }}
              onRemove={primaryImage === undefined ? undefined : () => { onRemoveAttachment(primaryImage.id) }}
            />
            {images.slice(1).map((extra, offset) => (
              <StudioSlotCard
                key={extra.id}
                label={t('studio.slot.more')}
                removeLabel={t('slot.remove')}
                kind="reference"
                previewUrl={extra.previewUrl}
                fileName={extra.file.name}
                disabled={locked || !canAcceptDrop}
                onSelectFiles={(files) => { replaceAt(offset + 1, files) }}
                onRemove={() => { onRemoveAttachment(extra.id) }}
              />
            ))}
          </>
        )}
      </div>
      <Image2StyleModal
        open={styleOpen}
        cards={cards}
        activeTemplateId={templateId}
        loadImage={loadImage}
        onSelectCard={applySelection}
        onManageTemplates={() => { actions.setTemplatesOpen(true) }}
        onClose={() => { setStyleOpen(false) }}
        t={t}
      />
    </div>
  )
}
