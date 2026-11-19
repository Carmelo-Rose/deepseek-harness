import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import { Button, StylePickerModal, type StylePickerCategory, type StylePickerItem } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2TemplateCard } from './template-cards.ts'
import { IMAGE2_FREE_STYLE_THUMBNAIL } from './thumbnails.ts'

/** Reserved card identifier representing free-form generation (`templateId === null`). */
export const IMAGE2_FREE_STYLE_ID = '__free__'

/** Props for the Image2 visual style-picker modal. */
export interface Image2StyleModalProps {
  readonly open: boolean
  readonly cards: readonly Image2TemplateCard[]
  readonly activeTemplateId: string | null
  readonly loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
  readonly onSelectCard: (card: Image2TemplateCard | null) => void
  readonly onManageTemplates: () => void
  readonly onClose: () => void
  readonly t: TranslateNS<'image2'>
}

/**
 * Present built-in and saved Image2 templates in a categorized 5-column visual modal.
 * @param props - modal open state, template cards, active id, image loader, and callbacks.
 * @returns the portaled style-picker modal.
 */
export function Image2StyleModal({
  open,
  cards,
  activeTemplateId,
  loadImage,
  onSelectCard,
  onManageTemplates,
  onClose,
  t,
}: Image2StyleModalProps): ReactNode {
  const [resolvedThumbs, setResolvedThumbs] = useState<ReadonlyMap<string, string>>(new Map())

  useEffect(() => {
    if (!open) return
    let live = true
    for (const card of cards) {
      const ref = card.thumbnailRef
      if (ref === undefined) continue
      const key = String(ref.attachmentId)
      void loadImage(ref, 'display').then((url) => {
        /* v8 ignore next -- unmounted modal cleanup guard */
        if (live) setResolvedThumbs(previous => new Map(previous).set(key, url))
      }, (loadError) => {
        // Unreadable saved thumbnails fall back to the default sparkle artwork.
        void loadError
      })
    }
    return () => { live = false }
  }, [open, cards, loadImage])

  const categories = useMemo((): readonly StylePickerCategory[] => [
    { id: 'all', label: t('style.category.all') },
    { id: 'product', label: t('style.category.product') },
    { id: 'scene', label: t('style.category.scene') },
    { id: 'creative', label: t('style.category.creative') },
    { id: 'saved', label: t('style.category.saved') },
  ], [t])

  const items = useMemo((): readonly StylePickerItem[] => [
    ...cards.map((card): StylePickerItem => ({
      id: card.id,
      title: card.title,
      description: card.description ?? t('template.savedTag'),
      category: card.category,
      thumbnailSrc: card.thumbnail ?? (card.thumbnailRef === undefined
        ? undefined
        : resolvedThumbs.get(String(card.thumbnailRef.attachmentId))),
      ...(card.kind === 'saved' ? { badge: t('template.savedTag') } : {}),
    })),
    {
      id: IMAGE2_FREE_STYLE_ID,
      title: t('style.free.title'),
      description: t('style.free.description'),
      category: 'creative',
      thumbnailSrc: IMAGE2_FREE_STYLE_THUMBNAIL,
    },
  ], [cards, resolvedThumbs, t])

  return (
    <StylePickerModal
      open={open}
      title={t('style.modal.title')}
      closeLabel={t('style.modal.close')}
      categoriesLabel={t('style.modal.categories')}
      categories={categories}
      items={items}
      selectedId={activeTemplateId ?? IMAGE2_FREE_STYLE_ID}
      emptyText={t('style.emptySaved')}
      headerActions={(
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onClose()
            onManageTemplates()
          }}
        >
          {t('template.manage.open')}
        </Button>
      )}
      onSelect={(id) => {
        if (id === IMAGE2_FREE_STYLE_ID) {
          onSelectCard(null)
          return
        }
        const picked = cards.find(card => card.id === id)
        /* v8 ignore next -- modal items are built exclusively from cards plus IMAGE2_FREE_STYLE_ID */
        if (picked !== undefined) onSelectCard(picked)
      }}
      onClose={onClose}
    />
  )
}
