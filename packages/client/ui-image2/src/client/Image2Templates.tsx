import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react'
import {
  Button, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular,
  IconTrashOutlineRegular, Input, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IMAGE2_MINISO_LOGO_TEMPLATE_ID } from '@deepseek-ai/dsh-image2-mode/types'
import type { Image2SavedTemplateId } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_TEMPLATE_TITLE_MAX } from './constants.ts'
import { Image2DeleteConfirmation } from './Image2DeleteConfirmation.tsx'
import { moveImage2TemplateCard, type Image2TemplateCard } from './template-cards.ts'
import css from './Image2Templates.module.css'

/** How far one arrow click advances the inspiration-template track. */
const TRACK_SCROLL_STEP = 176
/**
 * Ignore the track's own horizontal padding / snap resting inset when deciding
 * whether either end still has more cards. The track pads 2px inline; browsers
 * can settle `scrollLeft` at that inset on first paint, which must not look like
 * "already scrolled left".
 */
const TRACK_EDGE_SLOP = 4

/**
 * Whether the reader asked the system to reduce motion. A missing `matchMedia`
 * is treated as motion allowed: the locate scroll still runs either way.
 * @returns true when the reduced-motion media query matches.
 */
function image2PrefersReducedMotion(): boolean {
  return typeof matchMedia === 'function'
    && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Border emphasis for the card a reader just saved. Reduced motion keeps a
 * steady border and does not add the flash class.
 * @param on - whether this card is the one to emphasize.
 * @param base - the card's resting class.
 * @returns the class and, when emphasized, `data-image2-template-highlight`.
 */
function highlightProps(on: boolean, base: string): {
  className: string
  'data-image2-template-highlight'?: 'flash' | 'steady'
} {
  if (!on) return { className: base }
  if (image2PrefersReducedMotion()) {
    return { className: `${base} ${css.highlight}`, 'data-image2-template-highlight': 'steady' }
  }
  return {
    className: `${base} ${css.highlight} ${css.flash}`,
    'data-image2-template-highlight': 'flash',
  }
}

/**
 * Scroll one just-saved card into view.
 * The track uses horizontal scroll-snap. A smooth `scrollIntoView` can be
 * snapped back to the previous card, so the function scrolls instantly and,
 * when the card is still outside the track, sets the track's scroll offset.
 * @param root - the track or the manage list that contains the card.
 * @param attribute - the card or row's identifying attribute.
 * @param id - the saved template to locate.
 * @returns false when that card is not in `root`.
 */
function scrollImage2Template(
  root: HTMLElement,
  attribute: 'data-image2-template-card' | 'data-image2-template-row',
  id: string,
): boolean {
  const target = Array.from(root.querySelectorAll(`[${attribute}]`))
    .find(element => element.getAttribute(attribute) === id)
  if (target === undefined) return false
  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' })
  if (attribute === 'data-image2-template-card') pullCardIntoTrack(root, target)
  return true
}

/**
 * Move the track when snap left the card outside it.
 * `scrollIntoView` has already run; this only corrects a remaining overflow.
 * @param track - the horizontal card scroller.
 * @param card - the card that should be visible.
 */
function pullCardIntoTrack(track: HTMLElement, card: Element): void {
  const trackBox = track.getBoundingClientRect()
  const cardBox = card.getBoundingClientRect()
  let delta: number
  if (cardBox.left < trackBox.left) delta = cardBox.left - trackBox.left
  else if (cardBox.right > trackBox.right) delta = cardBox.right - trackBox.right
  else delta = 0
  if (delta === 0) return
  track.scrollTo({ left: track.scrollLeft + delta, top: track.scrollTop, behavior: 'auto' })
}

/** Host verbs behind the saved half of the template track. */
export interface Image2TemplateVerbs {
  /** Rename one saved template. */
  renameTemplate: (id: Image2SavedTemplateId, title: string) => Promise<void>
  /** Delete one saved template. */
  deleteTemplate: (id: Image2SavedTemplateId) => Promise<void>
  /** Store the whole card arrangement, built-in ids included. */
  setTemplateOrder: (ids: readonly string[]) => Promise<void>
  /** Session-authorized loader for a saved card's thumbnail. */
  loadImage: (ref: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
}

/** Reorder verbs shared by the track and the manage dialog. */
interface CardDrag {
  /** Props for one card's own draggable element. */
  bind: (id: string) => {
    draggable: true
    onDragStart: (event: DragEvent) => void
    onDragOver: (event: DragEvent) => void
    onDrop: (event: DragEvent) => void
    onDragEnd: () => void
    onKeyDown: (event: KeyboardEvent) => void
    'data-dragging'?: true
  }
  /**
   * True when the pointer gesture just finished as a drag, so the click some
   * browsers still fire must not apply the card.
   */
  takeClick: () => boolean
}

/**
 * Drag-to-arrange over one card list. The whole displayed order is submitted on
 * every move, because that is what the Host stores; a keyboard reader moves the
 * focused card with `Alt` and an arrow, which is the same operation without a
 * pointer.
 * @param cards - the cards on screen, in display order.
 * @param onReorder - receives the new whole order.
 * @returns the per-card event bindings, plus `takeClick` for the leftover click.
 */
function useCardDrag(
  cards: readonly Image2TemplateCard[],
  onReorder: (ids: readonly string[]) => void,
): CardDrag {
  const draggingRef = useRef<string | null>(null)
  const skipClickRef = useRef(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const ids = cards.map(card => card.id)

  const move = (moved: string, before: string | null): void => {
    const next = moveImage2TemplateCard(ids, moved, before)
    if (next !== ids) onReorder(next)
  }

  const end = (): void => {
    draggingRef.current = null
    setDragging(null)
  }

  return {
    takeClick: () => {
      if (!skipClickRef.current) return false
      skipClickRef.current = false
      return true
    },
    bind: (id: string) => ({
      draggable: true,
      onDragStart: (event: DragEvent) => {
        const origin = event.target
        const current = event.currentTarget
        // Nested controls keep their own pointer contract; a drag that started
        // on one must not steal the row. Chromium on Windows also refuses to
        // drag a <button>, so the track card is a role=button div instead.
        if (
          origin instanceof Element
          && current instanceof Element
        ) {
          const interactive = origin.closest('button, input, textarea, a')
          if (interactive !== null && interactive !== current && current.contains(interactive)) {
            event.preventDefault()
            return
          }
        }
        draggingRef.current = id
        skipClickRef.current = true
        setDragging(id)
        event.dataTransfer.effectAllowed = 'move'
        // Firefox starts no drag at all without payload on the transfer.
        event.dataTransfer.setData('text/plain', id)
      },
      onDragOver: (event: DragEvent) => {
        // A ref, not render state: native dragover can fire before React
        // commits onDragStart, and without preventDefault the drop is refused.
        if (draggingRef.current === null) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault()
        const moved = draggingRef.current
        if (moved === null) return
        move(moved, id)
        end()
      },
      onDragEnd: () => {
        end()
        window.setTimeout(() => { skipClickRef.current = false }, 0)
      },
      onKeyDown: (event: KeyboardEvent) => {
        const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown'
        if (!event.altKey || (!back && !forward)) return
        event.preventDefault()
        const at = ids.indexOf(id)
        if (back) {
          // Swap with the predecessor: land where it is now.
          if (at > 0) move(id, ids[at - 1] ?? null)
          return
        }
        // Swap with the successor: land in front of whatever follows it, or at
        // the end when nothing does.
        if (at < ids.length - 1) move(id, ids[at + 2] ?? null)
      },
      ...dragging === id ? { 'data-dragging': true as const } : {},
    }),
  }
}

/**
 * One card's picture: a bundled data URL for a built-in, a stored image for a
 * saved one. Shared with the chip's template menu, which shows the same cards.
 * @param props - the card, the Session loader, and the class to draw it with.
 * @returns the image, or an empty frame until it resolves.
 */
export function TemplateCardThumb({ card, loadImage, className }: {
  card: Image2TemplateCard
  loadImage: Image2TemplateVerbs['loadImage']
  // `| undefined` for exactOptionalPropertyTypes: callers forward a CSS Module
  // lookup, whose type already admits undefined.
  className: string | undefined
}) {
  const [src, setSrc] = useState<string | null>(card.thumbnail ?? null)
  const ref = card.thumbnailRef

  useEffect(() => {
    if (ref === undefined) return
    let live = true
    void loadImage(ref, 'display').then((url) => { if (live) setSrc(url) }, () => {
      // A saved card whose picture cannot be read still applies its prompt.
    })
    return () => { live = false }
  }, [ref, loadImage])

  if (src === null) return <span className={className} aria-hidden />
  const imageClass = card.id === IMAGE2_MINISO_LOGO_TEMPLATE_ID ? `${className ?? ''} ${css.logoThumb}` : className
  return <img src={src} alt="" className={imageClass} draggable={false} />
}

/**
 * The inspiration-template track: this build's templates and the reader's saved
 * ones, in the arrangement they dragged them into. Picking one fills the
 * composer; dragging one stores a new arrangement for every later session.
 * Overflow hides the native scrollbar and exposes end fades plus arrow buttons.
 * @param props - the cards, the applied card, the apply/reorder verbs, and the card to emphasize.
 * @returns the horizontal card track.
 */
export function Image2TemplateTrack({
  cards, activeId, onApply, onReorder, loadImage, label, highlightId, highlightSeq, onLocated, t,
}: {
  cards: readonly Image2TemplateCard[]
  activeId: string | null
  onApply: (card: Image2TemplateCard) => void
  onReorder: (ids: readonly string[]) => void
  loadImage: Image2TemplateVerbs['loadImage']
  label: string
  /** Card to scroll into view and emphasize; omitted or undefined, the track rests. */
  highlightId?: string | undefined
  /** Sequence of the pending locate request. */
  highlightSeq?: number | undefined
  /** Acknowledge that the requested card exists and has been scrolled into view. */
  onLocated?: (seq: number) => void
  t: TranslateNS<'image2'>
}) {
  const drag = useCardDrag(cards, onReorder)
  const trackRef = useRef<HTMLDivElement>(null)
  const [canPrev, setCanPrev] = useState(false)
  const [canNext, setCanNext] = useState(false)

  const updateEdges = useCallback(() => {
    const el = trackRef.current
    if (el === null) return
    const { scrollLeft, scrollWidth, clientWidth } = el
    setCanPrev(scrollLeft > TRACK_EDGE_SLOP)
    setCanNext(scrollLeft + clientWidth < scrollWidth - TRACK_EDGE_SLOP)
  }, [])

  useEffect(() => {
    if (highlightId === undefined) return
    const root = trackRef.current
    /* v8 ignore next -- the track element is committed before this effect */
    if (root === null) return
    if (scrollImage2Template(root, 'data-image2-template-card', highlightId) && highlightSeq !== undefined) {
      onLocated?.(highlightSeq)
    }
  }, [highlightId, highlightSeq, cards, onLocated])

  useEffect(() => {
    const el = trackRef.current
    if (el === null) return
    updateEdges()
    el.addEventListener('scroll', updateEdges, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateEdges)
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', updateEdges)
      ro?.disconnect()
    }
  }, [cards, updateEdges])

  const scrollBy = (direction: -1 | 1): void => {
    trackRef.current?.scrollBy({ left: direction * TRACK_SCROLL_STEP, behavior: 'smooth' })
  }

  return (
    <div
      className={css.trackShell}
      data-can-prev={canPrev || undefined}
      data-can-next={canNext || undefined}
    >
      <button
        type="button"
        className={css.trackArrow}
        data-side="prev"
        data-image2-track-arrow="prev"
        aria-label={t('dock.scrollPrev')}
        disabled={!canPrev}
        onClick={() => { scrollBy(-1) }}
      >
        <IconChevronLeftOutlineRegular size={14} />
      </button>
      <div ref={trackRef} className={css.track} role="group" aria-label={label} data-image2-template-track>
        {cards.map((card) => {
          const bind = drag.bind(card.id)
          return (
            <div
              key={card.id}
              role="button"
              tabIndex={0}
              {...highlightProps(card.id === highlightId, css.card ?? '')}
              data-active={activeId === card.id || undefined}
              data-image2-template-card={card.id}
              aria-label={card.title}
              title={card.description ?? card.prompt}
              onClick={() => {
                if (drag.takeClick()) return
                onApply(card)
              }}
              {...bind}
              onKeyDown={(event) => {
                bind.onKeyDown(event)
                if (event.defaultPrevented) return
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                onApply(card)
              }}
            >
              <TemplateCardThumb card={card} loadImage={loadImage} className={css.thumb} />
              <span className={css.copy}>
                <strong className={css.title}>{card.title}</strong>
                <span className={css.desc}>{card.description ?? t('template.savedTag')}</span>
              </span>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        className={css.trackArrow}
        data-side="next"
        data-image2-track-arrow="next"
        aria-label={t('dock.scrollNext')}
        disabled={!canNext}
        onClick={() => { scrollBy(1) }}
      >
        <IconChevronRightOutlineRegular size={14} />
      </button>
    </div>
  )
}

/** One row of the manage dialog: arrange it, apply it, rename it, delete it. */
function ManageRow({ card, drag, onApply, verbs, onChanged, highlight, t }: {
  card: Image2TemplateCard
  drag: CardDrag
  onApply: (card: Image2TemplateCard) => void
  verbs: Image2TemplateVerbs
  onChanged: () => void
  /** Whether this row is the card a reader just asked to see. */
  highlight: boolean
  t: TranslateNS<'image2'>
}) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const saved = card.kind === 'saved'
  // Only the saved rows below read this: a built-in card's id names code, not a
  // stored template, and no manage verb is offered for one.
  const id = card.id as Image2SavedTemplateId
  const bind = drag.bind(card.id)
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setRenaming(event.target.value)
  }, [])
  const renameOnEnter = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || renaming === null || renaming.trim() === '') return
    void verbs.renameTemplate(id, renaming.trim()).then(() => {
      setRenaming(null)
      onChanged()
    })
  }, [renaming, verbs, id, onChanged])
  const applyCard = useCallback(() => { onApply(card) }, [onApply, card])
  const startRename = useCallback(() => { setRenaming(card.title) }, [card.title])
  const saveRename = useCallback(() => {
    if (renaming === null) return
    void verbs.renameTemplate(id, renaming.trim()).then(() => {
      setRenaming(null)
      onChanged()
    })
  }, [renaming, verbs, id, onChanged])
  const confirmDelete = useCallback(() => { void verbs.deleteTemplate(id).then(onChanged) }, [verbs, id, onChanged])
  const cancelDelete = useCallback(() => { setConfirmingDelete(false) }, [])

  return (
    <li {...highlightProps(highlight, css.manageRow ?? '')} data-image2-template-row={card.id} tabIndex={0} {...bind}>
      <span className={css.handle} aria-hidden>⠿</span>
      <TemplateCardThumb card={card} loadImage={verbs.loadImage} className={css.manageThumb} />
      <div className={css.manageCopy}>
        {renaming === null
          ? <strong className={css.title}>{card.title}</strong>
          : (
            <Input
              value={renaming}
              autoFocus
              maxLength={IMAGE2_TEMPLATE_TITLE_MAX}
              aria-label={t('template.rename')}
              onChange={changeName}
              onKeyDown={renameOnEnter}
            />
          )}
        <span className={css.desc}>{card.description ?? t('template.savedTag')}</span>
      </div>
      <div className={css.manageActions}>
        <Button size="sm" variant="outline" onClick={applyCard}>
          {t('template.use')}
        </Button>
        {saved && renaming === null && (
          <Button size="sm" variant="ghost" onClick={startRename}>
            {t('template.rename')}
          </Button>
        )}
        {saved && renaming !== null && (
          <Button
            size="sm"
            variant="ghost"
            disabled={renaming.trim() === ''}
            onClick={saveRename}
          >
            {t('template.renameSave')}
          </Button>
        )}
        {saved && (confirmingDelete
          ? (
            <Image2DeleteConfirmation
              className={css.confirm}
              textClassName={css.confirmText}
              text={t('template.deleteConfirm')}
              marker="template"
              confirmLabel={t('history.deleteYes')}
              cancelLabel={t('history.deleteNo')}
              onConfirm={confirmDelete}
              onCancel={cancelDelete}
            />
          )
          : (
            <button
              type="button"
              className={css.iconAction}
              title={t('template.delete')}
              aria-label={t('template.delete')}
              data-image2-template-delete="ask"
              onClick={() => { setConfirmingDelete(true) }}
            >
              <IconTrashOutlineRegular size={14} />
            </button>
          ))}
      </div>
    </li>
  )
}

/**
 * Arrange, rename, and retire the inspiration templates. The track itself only
 * shows on a blank Session, so this dialog is where a reader who has been
 * generating all afternoon still reaches their own cards.
 * @param props - open state, the cards, the apply/manage verbs, and the row to emphasize.
 * @returns the dialog; the Modal renders nothing while closed.
 */
export function Image2TemplatesDialog({
  open, onClose, cards, onApply, verbs, onChanged, highlightId, highlightSeq, onLocated, t,
}: {
  open: boolean
  onClose: () => void
  cards: readonly Image2TemplateCard[]
  onApply: (card: Image2TemplateCard) => void
  verbs: Image2TemplateVerbs
  /** Re-read the Host's templates after a rename, delete, or arrangement. */
  onChanged: () => void
  /** Row to scroll into view and emphasize; omitted or undefined, no row is emphasized. */
  highlightId?: string | undefined
  /** Sequence of the pending locate request. */
  highlightSeq?: number | undefined
  /** Acknowledge that the requested row exists and has been scrolled into view. */
  onLocated?: (seq: number) => void
  t: TranslateNS<'image2'>
}) {
  const drag = useCardDrag(cards, (ids) => {
    void verbs.setTemplateOrder(ids).then(onChanged)
  })
  const listRef = useRef<HTMLUListElement>(null)
  const applyAndClose = useCallback((applied: Image2TemplateCard) => {
    onApply(applied)
    onClose()
  }, [onApply, onClose])
  useEffect(() => {
    if (highlightId === undefined || !open) return
    const root = listRef.current
    /* v8 ignore next -- the list is committed while the dialog is open */
    if (root === null) return
    if (scrollImage2Template(root, 'data-image2-template-row', highlightId) && highlightSeq !== undefined) {
      onLocated?.(highlightSeq)
    }
  }, [highlightId, highlightSeq, open, cards, onLocated])
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('template.manage.title')}
      description={t('template.manage.description')}
      closeLabel={t('template.manage.close')}
      className={css.manageDialog}
      contentClassName={css.manageContent}
    >
      <ul ref={listRef} className={css.manageList}>
        {cards.map(card => (
          <ManageRow
            key={card.id}
            card={card}
            drag={drag}
            onApply={applyAndClose}
            verbs={verbs}
            onChanged={onChanged}
            highlight={card.id === highlightId}
            t={t}
          />
        ))}
      </ul>
    </Modal>
  )
}
