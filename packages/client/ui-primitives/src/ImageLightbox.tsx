import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconCloseOutlineRegular } from './icons/index.tsx'
import css from './ImageLightbox.module.css'

/** Lightbox strings the owner resolves from its own locale namespace. */
export interface ImageLightboxLabels {
  /** Accessible name of the preview dialog. */
  dialog: string
  /** Accessible label of the close control. */
  close: string
  /** Accessible label of the previous-image control when navigation is enabled. */
  prev?: string
  /** Accessible label of the next-image control when navigation is enabled. */
  next?: string
}

/**
 * Document-level original-image preview opened by clicking a thumbnail.
 * Closes on Escape, backdrop press, or the close control, and restores focus
 * to the opener on unmount. Rendered through a body portal: an opener inside
 * a transformed or filtered ancestor would otherwise trap the fixed backdrop
 * in that ancestor's box instead of covering the viewport.
 *
 * Optional `onPrev` / `onNext` add arrow-key and on-screen gallery navigation.
 *
 * @param props.src - the original image URL.
 * @param props.alt - the image's alt text.
 * @param props.labels - dialog and close-control strings.
 * @param props.onClose - dismiss callback owned by the opener.
 * @param props.onPrev - go to the previous image in the owning gallery.
 * @param props.onNext - go to the next image in the owning gallery.
 * @returns the modal preview dialog.
 */
export function ImageLightbox({ src, alt, labels, onClose, onPrev, onNext }: {
  src: string
  alt: string
  labels: ImageLightboxLabels
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  const onPrevRef = useRef(onPrev)
  const onNextRef = useRef(onNext)
  onPrevRef.current = onPrev
  onNextRef.current = onNext

  useEffect(() => {
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key === 'Tab') {
        // Keep focus inside the dialog: cycle its own controls only.
        event.preventDefault()
        const controls = [...(dialogRef.current?.querySelectorAll('button') ?? [])]
        const index = controls.indexOf(document.activeElement as HTMLButtonElement)
        const step = event.shiftKey ? -1 : 1
        controls[(index + step + controls.length) % controls.length]?.focus()
        return
      }
      if (event.key === 'ArrowLeft') onPrevRef.current?.()
      else if (event.key === 'ArrowRight') onNextRef.current?.()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      restoreRef.current?.focus()
    }
  }, [onClose])

  return createPortal(
    <div
      ref={dialogRef}
      className={css.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label={labels.dialog}
    >
      <div className={css.stage}>
        <div className={css.mask} aria-hidden="true" onMouseDown={onClose} />
        {onPrev !== undefined && labels.prev !== undefined && (
          <button type="button" className={css.prev} aria-label={labels.prev} onClick={onPrev}>
            <IconChevronLeftOutlineRegular size={16} />
          </button>
        )}
        <img className={css.image} src={src} alt={alt} />
        {onNext !== undefined && labels.next !== undefined && (
          <button type="button" className={css.next} aria-label={labels.next} onClick={onNext}>
            <IconChevronRightOutlineRegular size={16} />
          </button>
        )}
        <button ref={closeRef} type="button" className={css.close} aria-label={labels.close} onClick={onClose}>
          <IconCloseOutlineRegular size={16} />
        </button>
      </div>
    </div>,
    document.body,
  )
}
