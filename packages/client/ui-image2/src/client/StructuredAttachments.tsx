import { useRef } from 'react'
import { IconCloseOutlineRegular, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerImageAttachment } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { createImage2Store } from './stores.ts'
import { image2Template } from './templates.ts'
import css from './StructuredAttachments.module.css'

type StructuredAttachmentsProps =
  PropsRuntime<'conversation.input.attachments.structured'> & PropsLocale<'image2'> & PropsStore<ReturnType<typeof createImage2Store>>

/**
 * Two template-labeled image slots, filled in order. Removing a slot also
 * clears later slots so a reference cannot silently become the product.
 */
export function StructuredAttachments({
  attachments, canAcceptDrop, onAddFiles, onRemoveAttachment, useStore, t,
}: StructuredAttachmentsProps) {
  const templateId = useStore(state => state.templateId)
  const keys = image2Template(templateId)?.slotKeys ?? ['slot.product', 'slot.reference'] as const
  const input0 = useRef<HTMLInputElement>(null)
  const input1 = useRef<HTMLInputElement>(null)
  const images = attachments.filter((attachment): attachment is ComposerImageAttachment => attachment.kind === 'image')

  const setSlot = (index: 0 | 1, file: File | null): void => {
    if (file === null) {
      for (const image of images.slice(index).reverse()) onRemoveAttachment(image.id)
      return
    }
    const kept: File[] = []
    for (let i = index + 1; i < images.length; i += 1) {
      const item = images[i]
      /* v8 ignore next -- dense-array guard: i stays within [0, images.length). */
      if (item !== undefined) kept.push(item.file)
    }
    for (let i = images.length - 1; i >= index; i -= 1) {
      const existing = images[i]
      /* v8 ignore next -- dense-array guard: i stays within [0, images.length). */
      if (existing !== undefined) onRemoveAttachment(existing.id)
    }
    onAddFiles([file, ...kept])
  }

  const slot = (index: 0 | 1, label: string, input: typeof input0) => {
    const item = images[index]
    const disabled = !canAcceptDrop || (index === 1 && images[0] === undefined)
    return (
      <div className={css.slot}>
        <span className={css.label}>{label}</span>
        {item === undefined ? (
          <button
            type="button"
            className={css.empty}
            disabled={disabled}
            aria-label={label}
            onClick={() => { input.current?.click() }}
          >
            <IconPlusOutlineRegular />
            <span className={css.hint}>{t('slot.empty.hint')}</span>
          </button>
        ) : (
          <div className={css.filled}>
            <img className={css.thumb} src={item.previewUrl} alt={item.file.name} />
            <button
              type="button"
              className={css.remove}
              disabled={!canAcceptDrop}
              aria-label={t('slot.remove')}
              onClick={() => { setSlot(index, null) }}
            >
              <IconCloseOutlineRegular size={12} />
            </button>
          </div>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file !== undefined) setSlot(index, file)
          }}
        />
      </div>
    )
  }

  const promptSlot = images.length === 0 ? input0 : input1
  return (
    <div className={css.column}>
      {images.length < 2 && (
        <button
          type="button"
          className={css.productPrompt}
          disabled={!canAcceptDrop}
          onClick={() => { promptSlot.current?.click() }}
        >
          {t('upload.product')}
        </button>
      )}
      <div className={css.row}>
        {slot(0, t(keys[0]), input0)}
        {slot(1, t(keys[1]), input1)}
      </div>
    </div>
  )
}
