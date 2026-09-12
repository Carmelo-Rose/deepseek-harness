/**
 * Per-panel ratio override for the split confirmation dialog. Detection
 * proposes a box's shape from where the collage happens to have gutters; this
 * lets a reader retarget any one box to a chosen output ratio before
 * committing, independently of every other box.
 */
import type { Image2AspectRatio } from '@deepseek-ai/dsh-image2-mode/types'
import { image2RatioShape } from './constants.ts'

/** One box in the source image's own pixel space, panel or file agnostic. */
export interface RatioBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** A candidate box's chosen output shape: its own detected shape, or a ratio to retarget it to. */
export type Image2SplitRatio = 'original' | Image2AspectRatio

/**
 * The largest box of one target width:height ratio that fits centered inside
 * a detected panel, in whole pixels.
 *
 * A reader retargeting one panel's shape must never reach past what
 * detection already carved out — the pixels just outside a panel belong to
 * its neighbour or to the gutter between them, and bleeding into either would
 * turn a shape change into a content change nobody asked for. So this only
 * ever shrinks inward from the panel's own centre, on whichever axis the
 * target ratio is relatively taller or wider than the panel.
 * @param box - the panel to retarget, in the source image's pixel space.
 * @param ratioWidth - target ratio's width term; must be positive.
 * @param ratioHeight - target ratio's height term; must be positive.
 * @returns a box no larger than `box` on either axis, sharing its centre, at
 * the requested ratio (rounded to whole pixels, at least one on each axis).
 */
export function fitPanelRatio(box: RatioBox, ratioWidth: number, ratioHeight: number): RatioBox {
  const byWidth = box.width / ratioWidth <= box.height / ratioHeight
  const width = byWidth ? box.width : Math.min(box.width, Math.max(1, Math.round(box.height * (ratioWidth / ratioHeight))))
  const height = byWidth ? Math.min(box.height, Math.max(1, Math.round(box.width * (ratioHeight / ratioWidth)))) : box.height
  return {
    left: box.left + Math.max(0, Math.min(box.width - width, Math.round((box.width - width) / 2))),
    top: box.top + Math.max(0, Math.min(box.height - height, Math.round((box.height - height) / 2))),
    width,
    height,
  }
}

/**
 * Apply one chosen ratio to a box, or hand it back untouched.
 * @param box - the panel in the source image's pixel space.
 * @param ratio - `'original'` keeps the detected shape; any other tag retargets it.
 * @returns the box to actually cut.
 */
export function resolvePanelRatio(box: RatioBox, ratio: Image2SplitRatio): RatioBox {
  if (ratio === 'original') return box
  const [width, height] = image2RatioShape(ratio)
  return fitPanelRatio(box, width, height)
}
