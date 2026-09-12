/** Per-panel ratio override math for the split confirmation dialog. */
import { describe, expect, it } from 'vitest'
import { fitPanelRatio, resolvePanelRatio, type RatioBox } from '../src/client/panel-ratio.ts'

describe('fitPanelRatio', () => {
  it('shrinks the height of a square box to fit a wider target ratio, centered', () => {
    const box: RatioBox = { left: 10, top: 20, width: 100, height: 100 }
    expect(fitPanelRatio(box, 16, 9)).toEqual({ left: 10, top: 42, width: 100, height: 56 })
  })

  it('shrinks the width of a square box to fit a taller target ratio, centered', () => {
    const box: RatioBox = { left: 10, top: 20, width: 100, height: 100 }
    expect(fitPanelRatio(box, 9, 16)).toEqual({ left: 32, top: 20, width: 56, height: 100 })
  })

  it('returns an equivalent box when the target ratio already matches its own shape', () => {
    const box: RatioBox = { left: 5, top: 5, width: 160, height: 90 }
    expect(fitPanelRatio(box, 16, 9)).toEqual(box)
  })

  it('never grows past the source box on either axis, even under rounding', () => {
    const box: RatioBox = { left: 0, top: 0, width: 7, height: 13 }
    const fit = fitPanelRatio(box, 16, 9)
    expect(fit.width).toBeLessThanOrEqual(box.width)
    expect(fit.height).toBeLessThanOrEqual(box.height)
    expect(fit.left).toBeGreaterThanOrEqual(box.left)
    expect(fit.top).toBeGreaterThanOrEqual(box.top)
    expect(fit.left + fit.width).toBeLessThanOrEqual(box.left + box.width)
    expect(fit.top + fit.height).toBeLessThanOrEqual(box.top + box.height)
  })

  it('keeps at least one pixel on each axis for an extreme ratio', () => {
    const box: RatioBox = { left: 0, top: 0, width: 4, height: 4 }
    const fit = fitPanelRatio(box, 100, 1)
    expect(fit.width).toBeGreaterThanOrEqual(1)
    expect(fit.height).toBe(1)
  })
})

describe('resolvePanelRatio', () => {
  it('hands the box back untouched for "original"', () => {
    const box: RatioBox = { left: 3, top: 4, width: 50, height: 90 }
    expect(resolvePanelRatio(box, 'original')).toBe(box)
  })

  it('retargets the box to a chosen ratio tag', () => {
    const box: RatioBox = { left: 0, top: 0, width: 100, height: 100 }
    expect(resolvePanelRatio(box, '1:1')).toEqual(box)
    expect(resolvePanelRatio(box, '16:9')).toEqual({ left: 0, top: 22, width: 100, height: 56 })
  })
})
