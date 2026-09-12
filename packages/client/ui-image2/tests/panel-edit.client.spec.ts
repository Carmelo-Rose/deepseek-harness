/** Hand-editing math behind the split confirmation's draggable boxes. */
import { describe, expect, it } from 'vitest'
import {
  addedPanel, clampPanel, movePanel, panelGrid, resizePanel,
  IMAGE2_SPLIT_MAX_PANELS, PANEL_HANDLES, type PanelBounds,
} from '../src/client/panel-edit.ts'
import type { RatioBox } from '../src/client/panel-ratio.ts'

const bounds: PanelBounds = { width: 200, height: 100 }

describe('panelGrid', () => {
  it('tiles the whole picture, leaving no pixel in two boxes or in none', () => {
    const boxes = panelGrid({ width: 101, height: 51 }, 2, 3)

    expect(boxes).toHaveLength(6)
    expect(boxes.reduce((area, box) => area + box.width * box.height, 0)).toBe(101 * 51)
    // Row one ends exactly where row two begins, on every column.
    expect(boxes[0]?.top).toBe(0)
    expect((boxes[0]?.height ?? 0) + (boxes[3]?.height ?? 0)).toBe(51)
    expect(boxes[3]?.top).toBe(boxes[0]?.height)
  })

  it('reads a one-by-one grid as the whole picture', () => {
    expect(panelGrid(bounds, 1, 1)).toEqual([{ left: 0, top: 0, width: 200, height: 100 }])
  })

  it('stays inside what one split may commit at its largest offered division', () => {
    expect(panelGrid(bounds, 4, 4)).toHaveLength(IMAGE2_SPLIT_MAX_PANELS)
  })
})

describe('clampPanel', () => {
  it('holds a box that ran off the picture back inside it, at its own size', () => {
    expect(clampPanel({ left: -30, top: 80, width: 50, height: 40 }, bounds))
      .toEqual({ left: 0, top: 60, width: 50, height: 40 })
  })

  it('cuts a box larger than the picture down to it', () => {
    expect(clampPanel({ left: 0, top: 0, width: 400, height: 400 }, bounds))
      .toEqual({ left: 0, top: 0, width: 200, height: 100 })
  })

  it('rounds to whole pixels, which is what the Host will take', () => {
    expect(clampPanel({ left: 10.4, top: 3.6, width: 20.5, height: 9.2 }, bounds))
      .toEqual({ left: 10, top: 4, width: 21, height: 9 })
  })
})

describe('movePanel', () => {
  it('moves a box by the drag and keeps its size', () => {
    expect(movePanel({ left: 10, top: 10, width: 40, height: 20 }, 15, -5, bounds))
      .toEqual({ left: 25, top: 5, width: 40, height: 20 })
  })

  it('stops a box at the edge rather than letting it leave the picture', () => {
    expect(movePanel({ left: 150, top: 10, width: 40, height: 20 }, 90, 90, bounds))
      .toEqual({ left: 160, top: 80, width: 40, height: 20 })
  })
})

describe('resizePanel', () => {
  const box: RatioBox = { left: 40, top: 20, width: 80, height: 40 }

  it('drags one edge and leaves the other three where they were', () => {
    expect(resizePanel(box, 'e', 20, 0, bounds, 'original'))
      .toEqual({ left: 40, top: 20, width: 100, height: 40 })
    expect(resizePanel(box, 'w', 20, 0, bounds, 'original'))
      .toEqual({ left: 60, top: 20, width: 60, height: 40 })
    expect(resizePanel(box, 'n', -10, -10, bounds, 'original'))
      .toEqual({ left: 40, top: 10, width: 80, height: 50 })
    expect(resizePanel(box, 's', 0, 10, bounds, 'original'))
      .toEqual({ left: 40, top: 20, width: 80, height: 50 })
  })

  it('drags a corner on both axes at once, holding the opposite corner still', () => {
    expect(resizePanel(box, 'se', 20, 10, bounds, 'original'))
      .toEqual({ left: 40, top: 20, width: 100, height: 50 })
    expect(resizePanel(box, 'nw', -20, -10, bounds, 'original'))
      .toEqual({ left: 20, top: 10, width: 100, height: 50 })
  })

  it('never shrinks a box away to nothing, however far the drag overshoots', () => {
    for (const handle of PANEL_HANDLES) {
      const shrunk = resizePanel(box, handle, -400, -400, bounds, 'original')
      expect(shrunk.width).toBeGreaterThan(0)
      expect(shrunk.height).toBeGreaterThan(0)
    }
  })

  it('holds a box inside the picture on every handle, however far the drag runs', () => {
    for (const handle of PANEL_HANDLES) {
      const grown = resizePanel(box, handle, 900, 900, bounds, 'original')
      expect(grown.left).toBeGreaterThanOrEqual(0)
      expect(grown.top).toBeGreaterThanOrEqual(0)
      expect(grown.left + grown.width).toBeLessThanOrEqual(bounds.width)
      expect(grown.top + grown.height).toBeLessThanOrEqual(bounds.height)
    }
  })

  it('keeps a chosen ratio through a resize, driving the axis the drag does not move', () => {
    const square = resizePanel({ left: 0, top: 0, width: 40, height: 40 }, 'se', 20, 0, bounds, '1:1')

    expect(square).toEqual({ left: 0, top: 0, width: 60, height: 60 })
  })

  it('keeps a chosen ratio even where the drag ran the box into the picture edge', () => {
    const box16by9 = { left: 120, top: 0, width: 80, height: 45 }
    const widened = resizePanel(box16by9, 'e', 200, 0, bounds, '16:9')

    expect(widened.left + widened.width).toBeLessThanOrEqual(bounds.width)
    expect(widened.top + widened.height).toBeLessThanOrEqual(bounds.height)
    expect(widened.width / widened.height).toBeCloseTo(16 / 9, 1)
  })

  it('keeps a chosen ratio when the drag comes from the west edge', () => {
    // The edge opposite the one dragged is what holds still, so the square
    // that follows hangs off the box's east edge rather than off the pointer.
    expect(resizePanel(box, 'w', 20, 0, bounds, '1:1'))
      .toEqual({ left: 60, top: 10, width: 60, height: 60 })
  })

  it('keeps a chosen ratio when the drag comes from an edge with no horizontal say', () => {
    // Nothing moved horizontally, so the width is the axis the ratio drives
    // instead: centered on the box the reader had, off the edge held still.
    const north = resizePanel(box, 'n', 0, -10, bounds, '16:9')

    expect(north).toEqual({ left: 36, top: 10, width: 89, height: 50 })
    expect(north.width / north.height).toBeCloseTo(16 / 9, 2)
  })

  it('keeps a chosen ratio when the drag comes from a south edge', () => {
    const south = resizePanel(box, 's', 0, 20, bounds, '1:1')

    expect(south).toEqual({ left: 50, top: 20, width: 60, height: 60 })
  })

  it('moves rather than resizes when the whole box is what was grabbed', () => {
    expect(resizePanel(box, 'move', 10, 10, bounds, '1:1'))
      .toEqual({ left: 50, top: 30, width: 80, height: 40 })
  })
})

describe('addedPanel', () => {
  it('draws the first hand-made box large enough to see and grab', () => {
    expect(addedPanel([], bounds)).toEqual({ left: 50, top: 25, width: 100, height: 50 })
  })

  it('staggers a run of additions instead of stacking them on one spot', () => {
    const one = addedPanel([{ left: 0, top: 0, width: 10, height: 10 }], bounds)
    const two = addedPanel([
      { left: 0, top: 0, width: 10, height: 10 },
      { left: 0, top: 0, width: 10, height: 10 },
    ], bounds)

    expect(one).not.toEqual(two)
    for (const box of [one, two]) {
      expect(box.left).toBeGreaterThanOrEqual(0)
      expect(box.top).toBeGreaterThanOrEqual(0)
      expect(box.left + box.width).toBeLessThanOrEqual(bounds.width)
      expect(box.top + box.height).toBeLessThanOrEqual(bounds.height)
    }
  })
})
