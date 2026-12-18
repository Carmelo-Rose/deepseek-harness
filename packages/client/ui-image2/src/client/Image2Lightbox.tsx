/**
 * Image2's lightbox entry shared by the gallery, the history dialog, and the
 * reference-model result list: the same labels, with prev and next offered only
 * where a neighbour exists in the caller's list.
 */
import { ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'

type Image2LightboxProps = {
  /** Loaded frame, or nothing to show while the row has no image yet. */
  readonly src: string | null | undefined
  /** Stored filename, when the row carries one. */
  readonly name: string | undefined
  readonly t: TranslateNS<'image2'>
  /** Position of the visible image within `total`, or null when nothing is open. */
  readonly cursor: number | null
  readonly total: number
  readonly onCursor: (next: number) => void
  readonly onClose: () => void
  /** Save the visible frame; omitted when the opener has no save path. */
  readonly onDownload?: () => void
}

/**
 * Render the lightbox for one visible Image2 result.
 * @param props - Loaded frame, its position, and the caller's navigation and close handlers.
 * @returns the lightbox element, or null while no image is on screen.
 */
export function Image2Lightbox({ src, name, t, cursor, total, onCursor, onClose, onDownload }: Image2LightboxProps) {
  if (src === null || src === undefined || cursor === null) return null
  return <ImageLightbox src={src} alt={name ?? t('gallery.image')} labels={{
    dialog: t('lightbox.dialog'),
    close: t('lightbox.close'),
    prev: t('lightbox.prev'),
    next: t('lightbox.next'),
    ...onDownload === undefined ? {} : { download: t('lightbox.download') },
  }} onClose={onClose}
  {...onDownload === undefined ? {} : { onDownload }}
  {...cursor > 0 ? { onPrev: () => { onCursor(cursor - 1) } } : {}}
  {...cursor < total - 1 ? { onNext: () => { onCursor(cursor + 1) } } : {}} />
}
