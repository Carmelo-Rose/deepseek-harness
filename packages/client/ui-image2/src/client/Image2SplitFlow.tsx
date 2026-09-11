/**
 * The two-step panel split of one generated collage: ask the Host where the
 * panels are, show the reader the boxes it found on the picture itself, and
 * cut only once the reader agrees.
 *
 * The confirmation is the point. Detection reads a layout out of pixels, so it
 * can be wrong in ways a person spots instantly — and a split that guessed
 * wrong would otherwise land as a row of committed attachments nobody asked
 * for. Showing the boxes first makes the guess reviewable before it costs
 * anything.
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconCloseOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2PanelBox } from '@deepseek-ai/dsh-image2-mode/types'
import type { GeneratedImage } from './meta.ts'
import type { GenerateImageFace } from './slots.ts'
import css from './Image2SplitFlow.module.css'

/** Host verbs one split needs. */
export interface Image2SplitVerbs {
  /** Ask where the panels of one stored image are, committing nothing. */
  detectPanels: (image: ImageAttachmentRef) => Promise<readonly Image2PanelBox[]>
  /** Commit the confirmed boxes as their own images. */
  splitPanels: (image: ImageAttachmentRef, boxes: readonly Image2PanelBox[]) => Promise<void>
}

/** What the confirmation is waiting on. */
type SplitPhase = 'detecting' | 'ready' | 'empty' | 'splitting' | 'failed'

/** One open confirmation. */
interface SplitPreview {
  readonly image: GeneratedImage
  readonly phase: SplitPhase
  readonly boxes: readonly Image2PanelBox[]
}

/** Percentage rect of one box over the picture it was measured on. */
function boxStyle(box: Image2PanelBox, image: GeneratedImage): CSSProperties {
  return {
    left: `${String((box.left / image.width) * 100)}%`,
    top: `${String((box.top / image.height) * 100)}%`,
    width: `${String((box.width / image.width) * 100)}%`,
    height: `${String((box.height / image.height) * 100)}%`,
  }
}

/** The line under the title: what was found, or why nothing was. */
function summaryOf(preview: SplitPreview, t: TranslateNS<'image2'>): string {
  if (preview.phase === 'detecting') return t('split.detecting')
  if (preview.phase === 'empty') return t('split.empty')
  if (preview.phase === 'failed') return t('split.failed')
  if (preview.phase === 'splitting') return t('split.splitting')
  return t('split.found', { count: preview.boxes.length })
}

/** The confirmation dialog: the picture, the proposed boxes, and the two verbs. */
function SplitDialog({ preview, src, onCancel, onConfirm, t }: {
  preview: SplitPreview
  /** Display-sized picture the boxes are drawn over; null until it resolves. */
  src: string | null
  onCancel: () => void
  onConfirm: (preview: SplitPreview) => void
  t: TranslateNS<'image2'>
}) {
  const name = preview.image.name ?? t('gallery.image')
  return createPortal(
    <div className={css.backdrop} data-image2-split-dialog onClick={onCancel}>
      <div
        className={css.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t('split.title')}
        onClick={(event) => { event.stopPropagation() }}
      >
        <div className={css.header}>
          <div className={css.heading}>
            <span className={css.title}>{t('split.title')}</span>
            <span className={css.summary} data-image2-split-summary>{summaryOf(preview, t)}</span>
          </div>
          <button
            type="button"
            className={css.close}
            aria-label={t('split.close')}
            onClick={onCancel}
          >
            <IconCloseOutline16 size={14} />
          </button>
        </div>
        <div className={css.stage}>
          {src === null
            ? <span className={css.loading}>{t('gallery.loading')}</span>
            : (
              <div className={css.frame}>
                <img className={css.picture} src={src} alt={name} draggable={false} />
                {preview.boxes.map((box, index) => (
                  <span
                    key={`${String(box.left)}:${String(box.top)}:${String(index)}`}
                    className={css.box}
                    style={boxStyle(box, preview.image)}
                    data-image2-split-box
                  >
                    <span className={css.boxIndex}>{index + 1}</span>
                  </span>
                ))}
              </div>
            )}
        </div>
        <div className={css.actions}>
          <button type="button" className={css.secondary} onClick={onCancel}>
            {t('split.cancel')}
          </button>
          <button
            type="button"
            className={css.primary}
            disabled={preview.phase !== 'ready'}
            data-image2-split-confirm
            onClick={() => { onConfirm(preview) }}
          >
            {preview.phase === 'splitting' ? t('split.splitting') : t('split.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * Drive one split from a gallery tile.
 *
 * Every answer carries the token of the confirmation that asked for it, so a
 * reader who closes the dialog, or opens a second tile while the first is still
 * measuring, never has a late answer reopen or overwrite what is on screen.
 * @param verbs - Host verbs behind the two steps.
 * @param loadImage - session-authorized image resolver.
 * @param t - image2 copy.
 * @returns the tile action and the dialog to render.
 */
export function useImage2SplitFlow(
  verbs: Image2SplitVerbs,
  loadImage: GenerateImageFace['loadImage'],
  t: TranslateNS<'image2'>,
): { begin: (image: GeneratedImage) => void; dialog: ReactNode } {
  const [preview, setPreview] = useState<SplitPreview | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const token = useRef(0)
  const open = preview !== null

  const cancel = useCallback(() => {
    token.current += 1
    setPreview(null)
  }, [])

  // Escape closes the confirmation, including mid-detection: the reader asked
  // for a proposal, not for a wait they cannot leave.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [cancel, open])

  const begin = useCallback((image: GeneratedImage) => {
    token.current += 1
    const mine = token.current
    setSrc(null)
    setPreview({ image, phase: 'detecting', boxes: [] })
    void loadImage(image, 'display').then((resolved) => {
      if (token.current === mine) setSrc(resolved)
    }).catch(() => {
      // The picture is the confirmation's evidence: without it the dialog
      // stays on its loading line and the reader can only cancel.
    })
    void verbs.detectPanels(image).then((boxes) => {
      if (token.current !== mine) return
      setPreview({ image, boxes, phase: boxes.length === 0 ? 'empty' : 'ready' })
    }).catch(() => {
      if (token.current !== mine) return
      setPreview({ image, boxes: [], phase: 'failed' })
    })
  }, [loadImage, verbs])

  const confirm = useCallback((confirmed: SplitPreview) => {
    const mine = token.current
    setPreview({ ...confirmed, phase: 'splitting' })
    void verbs.splitPanels(confirmed.image, confirmed.boxes).then(() => {
      if (token.current === mine) setPreview(null)
    }).catch(() => {
      if (token.current !== mine) return
      setPreview({ ...confirmed, phase: 'failed' })
    })
  }, [verbs])

  return {
    begin,
    dialog: preview === null
      ? null
      : <SplitDialog preview={preview} src={src} onCancel={cancel} onConfirm={confirm} t={t} />,
  }
}
