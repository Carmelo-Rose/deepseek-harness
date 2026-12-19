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
 *
 * Reviewable is not enough on its own, though: a reader who can only approve
 * or abandon is stuck the moment detection reads a seamless collage as one
 * picture. So every box here is also editable — dragged, resized, added,
 * removed, laid out as an even grid, or retargeted to a chosen output ratio —
 * and a picture detection found nothing in is still splittable by hand. What
 * the Host is asked to cut is whatever the boxes say at the moment the reader
 * confirms, so its `splitPanels` verb never learns that any of this exists.
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconCloseOutlineRegular, Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Image2PanelBox } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_ASPECT_RATIOS } from './constants.ts'
import type { GeneratedImage } from './meta.ts'
import {
  addedPanel, movePanel, panelGrid, resizePanel,
  IMAGE2_SPLIT_MAX_PANELS, PANEL_HANDLES, type PanelBounds, type PanelHandle,
} from './panel-edit.ts'
import { resolvePanelRatio, type Image2SplitRatio } from './panel-ratio.ts'
import { RatioGlyph } from './RatioGlyph.tsx'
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

/** One box on the picture, with the shape it was proposed at. */
interface SplitPanel {
  /** Identity across edits, so React and the open ratio menu track one box rather than one position. */
  readonly id: string
  /** The box that will be cut, in the source image's pixel space. */
  readonly box: Image2PanelBox
  /**
   * The box before a ratio was fitted into it — the region the reader last
   * said they wanted. Every ratio is fitted into this rather than into the
   * box a previous ratio left behind, so switching between ratios cannot
   * whittle a panel down a step at a time.
   */
  readonly base: Image2PanelBox
  /** What detection proposed here; null for a box the reader drew. */
  readonly detected: Image2PanelBox | null
  /** The box's chosen output shape. */
  readonly ratio: Image2SplitRatio
}

/** One open confirmation. */
interface SplitPreview {
  readonly image: GeneratedImage
  readonly phase: SplitPhase
  readonly panels: readonly SplitPanel[]
  /** What detection answered, kept so the reader can get back to it. */
  readonly detection: readonly Image2PanelBox[]
  /** Whether the panels have been changed by hand since detection answered. */
  readonly edited: boolean
}

/** Every ratio a box may be retargeted to, `original` (its own detected shape) first. */
const RATIO_CHOICES: readonly Image2SplitRatio[] = ['original', ...IMAGE2_ASPECT_RATIOS]

/** Even divisions offered when the picture has to be split by hand, as `[rows, columns]`. */
const GRID_CHOICES: readonly (readonly [number, number])[] = [
  [2, 1], [1, 2], [2, 2], [3, 1], [1, 3], [2, 3], [3, 2], [4, 1], [1, 4], [3, 3], [4, 4],
]

/** Identity for one box, unique for as long as the page lives. */
let panels = 0
function panelId(): string {
  panels += 1
  return `panel-${String(panels)}`
}

/** One box exactly as detection proposed it, ratio untouched. */
function asPanel(box: Image2PanelBox): SplitPanel {
  return { id: panelId(), box, base: box, detected: box, ratio: 'original' }
}

/** One box the reader drew, which detection never proposed. */
function drawnPanel(box: Image2PanelBox): SplitPanel {
  return { id: panelId(), box, base: box, detected: null, ratio: 'original' }
}

/** Whether two boxes cover the same pixels. */
function sameBox(one: Image2PanelBox, other: Image2PanelBox): boolean {
  return one.left === other.left && one.top === other.top
    && one.width === other.width && one.height === other.height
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

/** The line under the title: what was found, what is there now, or why nothing is. */
function summaryOf(preview: SplitPreview, t: TranslateNS<'image2'>): string {
  if (preview.phase === 'detecting') return t('split.detecting')
  if (preview.phase === 'splitting') return t('split.splitting')
  if (preview.phase === 'failed') {
    return preview.panels.length === 0 ? t('split.failed') : t('split.cutFailed')
  }
  if (preview.panels.length === 0) return t('split.empty')
  if (preview.edited) return t('split.edited', { count: preview.panels.length })
  return t('split.found', { count: preview.panels.length })
}

/** Shared ratio-choice list for both the per-panel and the apply-to-all pickers. */
function ratioMenuItems(t: TranslateNS<'image2'>): MenuEntry[] {
  return RATIO_CHOICES.map(ratio => ({
    id: ratio,
    label: ratio === 'original' ? t('split.ratio.original') : ratio,
    icon: ratio === 'original' ? undefined : <RatioGlyph ratio={ratio} />,
  }))
}

/** One toolbar control that opens a menu. */
function ToolMenu({ label, items, open, disabled, mark, onOpenChange, onSelect }: {
  label: string
  items: MenuEntry[]
  open: boolean
  disabled: boolean
  /** Test hook naming which control this is. */
  mark: string
  onOpenChange: (open: boolean) => void
  onSelect: (id: string) => void
}) {
  const handleSelect = useCallback((id: string): void => {
    onSelect(id)
    onOpenChange(false)
  }, [onOpenChange, onSelect])
  const handleClose = useCallback((): void => { onOpenChange(false) }, [onOpenChange])
  return (
    <Menu
      open={open}
      portal
      compact
      items={items}
      onSelect={handleSelect}
      onClose={handleClose}
      anchor={(
        <button
          type="button"
          className={css.tool}
          disabled={disabled}
          aria-expanded={open}
          data-image2-split-tool={mark}
          onClick={() => { onOpenChange(!open) }}
        >
          {label}
        </button>
      )}
    />
  )
}

/** Compact ratio-picker badge overlaid on one candidate box. */
function PanelRatioBadge({ ratio, index, open, disabled, onOpenChange, onSelect, t }: {
  ratio: Image2SplitRatio
  index: number
  open: boolean
  disabled: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (ratio: Image2SplitRatio) => void
  t: TranslateNS<'image2'>
}) {
  const handleSelect = useCallback((id: string): void => {
    onSelect(id as Image2SplitRatio)
    onOpenChange(false)
  }, [onOpenChange, onSelect])
  const handleClose = useCallback((): void => { onOpenChange(false) }, [onOpenChange])
  return (
    <Menu
      open={open}
      portal
      compact
      className={css.boxRatioAnchor}
      selectedId={ratio}
      items={ratioMenuItems(t)}
      onSelect={handleSelect}
      onClose={handleClose}
      anchor={(
        <button
          type="button"
          className={css.boxRatio}
          disabled={disabled}
          aria-label={t('split.ratio.forPanel', { index: index + 1 })}
          aria-expanded={open}
          data-image2-split-ratio
          onClick={() => { onOpenChange(!open) }}
        >
          {ratio === 'original' ? t('split.ratio.originalShort') : ratio}
        </button>
      )}
    />
  )
}

/** Every edit the confirmation can make to its own boxes. */
interface SplitEdits {
  setRatio: (id: string, ratio: Image2SplitRatio) => void
  setAllRatios: (ratio: Image2SplitRatio) => void
  setBox: (id: string, box: Image2PanelBox) => void
  remove: (id: string) => void
  add: () => void
  grid: (rows: number, columns: number) => void
  reset: () => void
}

/** Ratio badge with handlers bound to one candidate box's identity and edit verbs. */
function SplitPanelRatio({ panel, index, open, disabled, edits, onOpenRatio, t }: {
  panel: SplitPanel
  index: number
  open: boolean
  disabled: boolean
  edits: SplitEdits
  onOpenRatio: (id: string | null) => void
  t: TranslateNS<'image2'>
}) {
  const handleOpenChange = useCallback((next: boolean): void => {
    onOpenRatio(next ? panel.id : null)
  }, [onOpenRatio, panel.id])
  const handleSelect = useCallback((next: Image2SplitRatio): void => {
    edits.setRatio(panel.id, next)
  }, [edits, panel.id])
  return <PanelRatioBadge ratio={panel.ratio} index={index} open={open} disabled={disabled}
    onOpenChange={handleOpenChange} onSelect={handleSelect} t={t} />
}

/** A drag in flight, frozen at the moment it began. */
interface PanelDrag {
  readonly id: string
  readonly handle: PanelHandle
  readonly box: Image2PanelBox
  readonly ratio: Image2SplitRatio
  readonly clientX: number
  readonly clientY: number
  /** Source pixels per rendered pixel, so a drag reads in the image's own space. */
  readonly scaleX: number
  readonly scaleY: number
}

/** The picture with the proposed boxes drawn over it, each one editable. */
function SplitStage({ preview, src, locked, edits, openRatio, onOpenRatio, t }: {
  preview: SplitPreview
  src: string
  locked: boolean
  edits: SplitEdits
  openRatio: string | null
  onOpenRatio: (id: string | null) => void
  t: TranslateNS<'image2'>
}) {
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<PanelDrag | null>(null)
  const bounds: PanelBounds = { width: preview.image.width, height: preview.image.height }
  const name = preview.image.name ?? t('gallery.image')

  const begin = (event: ReactPointerEvent<HTMLElement>, panel: SplitPanel, handle: PanelHandle): void => {
    const element = frame.current
    if (locked || element === null) return
    // A press that landed on one of the box's own controls is that control
    // being used, not the box being dragged — including the ratio menu, which
    // is portaled out to the document but still reaches here, because React
    // propagates events over its own tree rather than the DOM's. Taking the
    // press anyway would capture the pointer and leave the browser with no
    // click to synthesize, so the menu would open and then refuse to answer.
    if (event.target instanceof Element && event.target.closest('button, [role="menu"]') !== null) return
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    event.preventDefault()
    event.stopPropagation()
    drag.current = {
      id: panel.id,
      handle,
      box: panel.box,
      ratio: panel.ratio,
      clientX: event.clientX,
      clientY: event.clientY,
      scaleX: bounds.width / rect.width,
      scaleY: bounds.height / rect.height,
    }
    // An improvement, not a requirement: without capture a fast drag that
    // outruns the pointer still lands, it just stops at the frame's edge. Not
    // every environment implements it, and none of them owe us the pointer id.
    try {
      element.setPointerCapture(event.pointerId)
    } catch (_captureFailed) {
      // Left to the frame's own pointer events.
    }
  }

  const move = (event: ReactPointerEvent<HTMLElement>): void => {
    const current = drag.current
    if (current === null) return
    const dx = (event.clientX - current.clientX) * current.scaleX
    const dy = (event.clientY - current.clientY) * current.scaleY
    edits.setBox(current.id, current.handle === 'move'
      ? movePanel(current.box, dx, dy, bounds)
      : resizePanel(current.box, current.handle, dx, dy, bounds, current.ratio))
  }

  const end = (): void => { drag.current = null }

  return (
    <div
      ref={frame}
      className={css.frame}
      data-image2-split-frame
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <img className={css.picture} src={src} alt={name} draggable={false} />
      {preview.panels.map((panel, index) => {
        // Only worth drawing once the box has moved off it: otherwise it is
        // the same rectangle twice.
        const detected = panel.detected !== null && !sameBox(panel.detected, panel.box) ? panel.detected : null
        return (
          <Fragment key={panel.id}>
            {detected !== null && (
              <span
                className={css.boxOriginal}
                style={boxStyle(detected, preview.image)}
                data-image2-split-box-original
              />
            )}
            <div
              className={css.box}
              style={boxStyle(panel.box, preview.image)}
              role="group"
              aria-label={t('split.panel.box', { index: index + 1 })}
              data-image2-split-box
              data-locked={locked || undefined}
              onPointerDown={(event) => { begin(event, panel, 'move') }}
            >
              <span className={css.boxIndex}>{index + 1}</span>
              <button
                type="button"
                className={css.boxRemove}
                disabled={locked}
                aria-label={t('split.panel.remove', { index: index + 1 })}
                data-image2-split-remove
                onClick={() => { edits.remove(panel.id) }}
              >
                <IconCloseOutlineRegular size={10} />
              </button>
              <SplitPanelRatio
                panel={panel}
                index={index}
                open={openRatio === panel.id}
                disabled={locked}
                edits={edits}
                onOpenRatio={onOpenRatio}
                t={t}
              />
              {PANEL_HANDLES.map(handle => (
                <span
                  key={handle}
                  className={css.handle}
                  data-image2-split-handle={handle}
                  onPointerDown={(event) => { begin(event, panel, handle) }}
                />
              ))}
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}

/** The confirmation dialog: the picture, the boxes over it, and the two verbs. */
function SplitDialog({ preview, src, onCancel, onConfirm, edits, t }: {
  preview: SplitPreview
  /** Display-sized picture the boxes are drawn over; null until it resolves. */
  src: string | null
  onCancel: () => void
  onConfirm: (preview: SplitPreview) => void
  edits: SplitEdits
  t: TranslateNS<'image2'>
}) {
  // At most one menu is open at a time: a box's id, one of the toolbar
  // controls, or none.
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const locked = preview.phase === 'splitting'
  const full = preview.panels.length >= IMAGE2_SPLIT_MAX_PANELS
  const restorable = preview.edited && preview.detection.length > 0
  const ready = preview.panels.length > 0 && preview.phase !== 'detecting' && !locked
  const gridItems = useMemo((): MenuEntry[] => GRID_CHOICES.map(([rows, columns]) => ({
    id: `${String(rows)}x${String(columns)}`,
    label: t('split.grid.option', { rows, columns }),
  })), [t])
  const setGridOpen = useCallback((next: boolean): void => { setOpenMenu(next ? 'grid' : null) }, [])
  const selectGrid = useCallback((id: string): void => {
    const [rows, columns] = id.split('x')
    edits.grid(Number(rows), Number(columns))
  }, [edits])
  const setRatioAllOpen = useCallback((next: boolean): void => { setOpenMenu(next ? 'ratio-all' : null) }, [])
  const selectRatioAll = useCallback((id: string): void => {
    edits.setAllRatios(id as Image2SplitRatio)
  }, [edits])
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
            <IconCloseOutlineRegular size={14} />
          </button>
        </div>
        {src !== null && (
          <div className={css.toolbar}>
            <ToolMenu
              label={t('split.grid')}
              items={gridItems}
              mark="grid"
              open={openMenu === 'grid'}
              disabled={locked}
              onOpenChange={setGridOpen}
              onSelect={selectGrid}
            />
            <button
              type="button"
              className={css.tool}
              disabled={locked || full}
              title={full ? t('split.full', { count: IMAGE2_SPLIT_MAX_PANELS }) : undefined}
              data-image2-split-add
              onClick={edits.add}
            >
              {t('split.panel.add')}
            </button>
            {preview.panels.length > 0 && (
              <ToolMenu
                label={t('split.ratio.applyAll')}
                items={ratioMenuItems(t)}
                mark="ratio-all"
                open={openMenu === 'ratio-all'}
                disabled={locked}
                onOpenChange={setRatioAllOpen}
                onSelect={selectRatioAll}
              />
            )}
            {restorable && (
              <button
                type="button"
                className={css.tool}
                disabled={locked}
                data-image2-split-reset
                onClick={edits.reset}
              >
                {t('split.reset')}
              </button>
            )}
            <span className={css.count} data-image2-split-count>
              {t('split.count', { count: preview.panels.length, max: IMAGE2_SPLIT_MAX_PANELS })}
            </span>
          </div>
        )}
        <div className={css.stage}>
          {src === null
            ? <span className={css.loading}>{t('gallery.loading')}</span>
            : (
              <SplitStage
                preview={preview}
                src={src}
                locked={locked}
                edits={edits}
                openRatio={openMenu}
                onOpenRatio={setOpenMenu}
                t={t}
              />
            )}
        </div>
        <div className={css.actions}>
          <button type="button" className={css.secondary} onClick={onCancel}>
            {t('split.cancel')}
          </button>
          <button
            type="button"
            className={css.primary}
            disabled={!ready}
            data-image2-split-confirm
            onClick={() => { onConfirm(preview) }}
          >
            {locked ? t('split.splitting') : t('split.confirm')}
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
    setPreview({ image, phase: 'detecting', panels: [], detection: [], edited: false })
    void loadImage(image, 'display').then((resolved) => {
      if (token.current === mine) setSrc(resolved)
    }).catch(() => {
      // The picture is the confirmation's evidence: without it the dialog
      // stays on its loading line and the reader can only cancel.
    })
    // A reader who started laying out the picture by hand while detection was
    // still measuring keeps their layout: the answer is recorded either way,
    // so the toolbar can still offer to go back to it.
    void verbs.detectPanels(image).then((boxes) => {
      if (token.current !== mine) return
      setPreview((current) => {
        /* v8 ignore next -- the token guard above abandons every closed confirmation's answer, so this preview is never null. */
        if (current === null) return current
        if (current.edited) return { ...current, detection: boxes }
        return {
          ...current,
          panels: boxes.map(asPanel),
          detection: boxes,
          phase: boxes.length === 0 ? 'empty' : 'ready',
        }
      })
    }).catch(() => {
      if (token.current !== mine) return
      setPreview(current => current === null || current.edited ? current : { ...current, phase: 'failed' })
    })
  }, [loadImage, verbs])

  // One edit answers for the picture as a whole: it is now the reader's
  // layout, and a confirmation that had nothing to cut has something again.
  const rework = useCallback((
    change: (current: SplitPreview) => readonly SplitPanel[],
  ) => {
    setPreview(current => current === null || current.phase === 'splitting' ? current : {
      ...current,
      panels: change(current),
      edited: true,
      phase: 'ready',
    })
  }, [])

  const edits = useMemo((): SplitEdits => {
    const retarget = (panel: SplitPanel, ratio: Image2SplitRatio): SplitPanel =>
      ({ ...panel, ratio, box: resolvePanelRatio(panel.base, ratio) })
    return {
      setRatio: (id, ratio) => {
        rework(current => current.panels.map(panel => panel.id === id ? retarget(panel, ratio) : panel))
      },
      setAllRatios: (ratio) => {
        rework(current => current.panels.map(panel => retarget(panel, ratio)))
      },
      setBox: (id, box) => {
        // A box the reader shaped by hand is the new base: a ratio chosen
        // afterwards is fitted into what they drew, not into what was found.
        rework(current => current.panels.map(panel => panel.id === id ? { ...panel, box, base: box } : panel))
      },
      remove: (id) => { rework(current => current.panels.filter(panel => panel.id !== id)) },
      add: () => {
        rework((current) => {
          /* v8 ignore next -- the add control disables itself at the cap, so nothing on screen reaches a confirmation already this full. */
          if (current.panels.length >= IMAGE2_SPLIT_MAX_PANELS) return current.panels
          return [...current.panels, drawnPanel(addedPanel(current.panels.map(panel => panel.box), current.image))]
        })
      },
      grid: (rows, columns) => {
        rework(current => panelGrid(current.image, rows, columns).map(drawnPanel))
      },
      reset: () => {
        setPreview((current) => {
          /* v8 ignore next -- the reset control is offered only while the reader's layout stands, and a running cut disables it. */
          if (current === null || current.phase === 'splitting') return current
          return {
            ...current,
            panels: current.detection.map(asPanel),
            edited: false,
            /* v8 ignore next -- the reset control shows only once detection answered with boxes, so one is there to restore. */
            phase: current.detection.length === 0 ? 'empty' : 'ready',
          }
        })
      },
    }
  }, [rework])

  const confirm = useCallback((confirmed: SplitPreview) => {
    const mine = token.current
    setPreview({ ...confirmed, phase: 'splitting' })
    void verbs.splitPanels(confirmed.image, confirmed.panels.map(panel => panel.box)).then(() => {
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
      : (
        <SplitDialog
          preview={preview}
          src={src}
          onCancel={cancel}
          onConfirm={confirm}
          edits={edits}
          t={t}
        />
      ),
  }
}
