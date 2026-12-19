/**
 * Hand editing of the boxes one split will cut: laying a grid over the
 * picture, adding a box, dragging one, and resizing one from an edge or a
 * corner.
 *
 * Detection proposes; it does not decide. A reader who sees it miss a seam, or
 * find one that isn't there, needs to be able to say so on the picture itself
 * rather than abandon the split — so every box the confirmation shows is
 * movable, and a picture detection read as one whole can still be divided by
 * hand. All of it is plain geometry over the source image's own pixel space,
 * which is the space the Host's `splitPanels` verb takes.
 * @module
 */
import { image2RatioShape } from './constants.ts'
import { fitPanelRatio, type Image2SplitRatio, type RatioBox } from './panel-ratio.ts'

/**
 * Most panels one split may commit. Mirrors `IMAGE2_MAX_PANELS` in image2-mode,
 * which the Host enforces on the way in; the controls stop at the same number
 * so a reader never composes a split that would be refused.
 */
export const IMAGE2_SPLIT_MAX_PANELS = 16

/** Smallest side a box may be dragged down to, in source pixels. */
const MIN_SIDE = 8

/** The picture a box lives in, in its own pixels. */
export interface PanelBounds {
  readonly width: number
  readonly height: number
}

/** What one drag moves: the whole box, or the named edge or corner of it. */
export type PanelHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

/** Every edge and corner a box resizes from, clockwise from the top left. */
export const PANEL_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const satisfies readonly PanelHandle[]

/**
 * Hold one number inside a range.
 * @param value - the number to place.
 * @param low - lowest allowed value.
 * @param high - highest allowed value; never below `low`.
 * @returns the nearest allowed value.
 */
function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value))
}

/**
 * Hold one box inside the picture, at whole pixels.
 * @param box - the box to place, in source pixels.
 * @param bounds - the picture's own size.
 * @returns a whole-pixel box wholly inside the picture.
 */
export function clampPanel(box: RatioBox, bounds: PanelBounds): RatioBox {
  const width = clamp(Math.round(box.width), 1, bounds.width)
  const height = clamp(Math.round(box.height), 1, bounds.height)
  return {
    left: clamp(Math.round(box.left), 0, bounds.width - width),
    top: clamp(Math.round(box.top), 0, bounds.height - height),
    width,
    height,
  }
}

/**
 * Divide the whole picture evenly, the layout a reader reaches for when
 * detection found nothing to go on.
 *
 * The pieces are cut on rounded edges rather than a rounded size, so they tile
 * the picture exactly: no seam is counted twice and no column of pixels is
 * left out between two of them.
 * @param bounds - the picture's own size.
 * @param rows - rows to divide into; at least one.
 * @param columns - columns to divide into; at least one.
 * @returns the boxes in reading order.
 */
export function panelGrid(bounds: PanelBounds, rows: number, columns: number): RatioBox[] {
  const edge = (index: number, count: number, extent: number): number => Math.round((extent * index) / count)
  const boxes: RatioBox[] = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const left = edge(column, columns, bounds.width)
      const top = edge(row, rows, bounds.height)
      boxes.push({
        left,
        top,
        width: edge(column + 1, columns, bounds.width) - left,
        height: edge(row + 1, rows, bounds.height) - top,
      })
    }
  }
  return boxes
}

/**
 * A box to add to the ones already on the picture, placed where it can be seen
 * and dragged rather than where it would be right — only the reader knows that.
 * @param taken - the boxes already proposed; only their number is read, to
 * stagger a run of additions instead of stacking them on one spot.
 * @param bounds - the picture's own size.
 * @returns a box inside the picture.
 */
export function addedPanel(taken: readonly RatioBox[], bounds: PanelBounds): RatioBox {
  const share = taken.length === 0 ? 2 : 3
  const width = Math.max(MIN_SIDE, Math.round(bounds.width / share))
  const height = Math.max(MIN_SIDE, Math.round(bounds.height / share))
  const stagger = (taken.length % 5) * Math.round(Math.min(bounds.width, bounds.height) / 20)
  return clampPanel({
    left: Math.round((bounds.width - width) / 2) + stagger,
    top: Math.round((bounds.height - height) / 2) + stagger,
    width,
    height,
  }, bounds)
}

/**
 * Move one box by a drag.
 * @param box - the box as it was when the drag began.
 * @param dx - horizontal drag distance in source pixels.
 * @param dy - vertical drag distance in source pixels.
 * @param bounds - the picture's own size.
 * @returns the moved box, still wholly inside the picture and its own size.
 */
export function movePanel(box: RatioBox, dx: number, dy: number, bounds: PanelBounds): RatioBox {
  return clampPanel({ ...box, left: box.left + dx, top: box.top + dy }, bounds)
}

/**
 * Resize one box by a drag on one of its edges or corners.
 *
 * A box under a chosen ratio keeps it: the axis the drag moves drives the
 * other, and the edge or corner opposite the one being dragged holds still, so
 * the pointer stays on the handle it grabbed instead of sliding off a box that
 * reshaped itself around it.
 * @param box - the box as it was when the drag began.
 * @param handle - the edge or corner being dragged.
 * @param dx - horizontal drag distance in source pixels.
 * @param dy - vertical drag distance in source pixels.
 * @param bounds - the picture's own size.
 * @param ratio - the box's chosen output shape; `'original'` resizes freely.
 * @returns the resized box, inside the picture and at the chosen ratio.
 */
export function resizePanel(
  box: RatioBox,
  handle: PanelHandle,
  dx: number,
  dy: number,
  bounds: PanelBounds,
  ratio: Image2SplitRatio,
): RatioBox {
  if (handle === 'move') return movePanel(box, dx, dy, bounds)
  const right = box.left + box.width
  const bottom = box.top + box.height
  const west = handle.endsWith('w')
  const east = handle.endsWith('e')
  const north = handle.startsWith('n')
  const south = handle.startsWith('s')
  const left = west ? clamp(box.left + dx, 0, right - MIN_SIDE) : box.left
  const top = north ? clamp(box.top + dy, 0, bottom - MIN_SIDE) : box.top
  let width: number
  if (west) width = right - left
  else if (east) width = clamp(box.width + dx, MIN_SIDE, bounds.width - box.left)
  else width = box.width
  let height: number
  if (north) height = bottom - top
  else if (south) height = clamp(box.height + dy, MIN_SIDE, bounds.height - box.top)
  else height = box.height
  const free = { left, top, width, height }
  if (ratio === 'original') return clampPanel(free, bounds)
  const [ratioWidth, ratioHeight] = image2RatioShape(ratio)
  const sized = west || east
    ? { width: free.width, height: Math.max(MIN_SIDE, Math.round(free.width * (ratioHeight / ratioWidth))) }
    : { width: Math.max(MIN_SIDE, Math.round(free.height * (ratioWidth / ratioHeight))), height: free.height }
  let anchoredLeft: number
  if (east) anchoredLeft = free.left
  else if (west) anchoredLeft = right - sized.width
  else anchoredLeft = Math.round(box.left + (box.width - sized.width) / 2)
  let anchoredTop: number
  if (south) anchoredTop = free.top
  else if (north) anchoredTop = bottom - sized.height
  else anchoredTop = Math.round(box.top + (box.height - sized.height) / 2)
  const anchored = {
    ...sized,
    left: anchoredLeft,
    top: anchoredTop,
  }
  // A drag that ran into the picture's edge is held there, which costs the
  // ratio; refitting inside what is left keeps the shape the reader chose.
  return fitPanelRatio(clampPanel(anchored, bounds), ratioWidth, ratioHeight)
}
