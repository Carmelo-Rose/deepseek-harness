/** Prominent product-image picker shown while an Image2 template still needs a source image. */
import { useRef } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './ProductImagePrompt.module.css'

type ProductImagePromptProps =
  PropsRuntime<'conversation.input.attachments.product'> & PropsLocale<'image2'>

/**
 * One large control that adds a product image through the composer intake.
 * @param props - intake permission, the add-files callback, and Image2 copy.
 * @returns the upload control, or nothing the caller should show in its place.
 */
export function ProductImagePrompt({ canAcceptDrop, onAddFiles, t }: ProductImagePromptProps) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className={css.wrap}>
      <button
        type="button"
        className={css.button}
        disabled={!canAcceptDrop}
        onClick={() => { input.current?.click() }}
      >
        {t('upload.product')}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file !== undefined) onAddFiles([file])
        }}
      />
    </div>
  )
}
