import { describe, expect, it } from 'vitest'
import { tileRects } from '../src/layouts.ts'
import { detailPageSources, modelSlotColorRanks, nearestAspectRatio, selectModelSlots } from '../src/images.ts'

describe('layout geometry', () => {
  it('centres a short last row for three tiles', () => {
    const rects = tileRects(3, { left: 0, top: 0, width: 100, height: 100 }, 10, 10, 1)
    expect(rects).toHaveLength(3)
    expect(rects[0]?.left).toBe(0)
    expect(rects[2]?.left).toBeGreaterThan(0)
  })
})

describe('detail slot helpers', () => {
  it('picks the nearest closed aspect ratio', () => {
    expect(nearestAspectRatio(790, 1243)).toBe('9:16')
    expect(nearestAspectRatio(790, 1005)).toBe('3:4')
    expect(nearestAspectRatio(800, 800)).toBe('1:1')
  })

  it('allocates colour ranks over the full seven slots', () => {
    const ranks = modelSlotColorRanks(3)
    expect(ranks.get('01')).toBe(0)
    expect(ranks.get('05')).toBe(1)
    expect(ranks.get('08')).toBe(2)
  })

  it('uses the last of four crops as the hero', () => {
    expect(detailPageSources(['a', 'b', 'c', 'd', 'e'])).toEqual({
      hero: 'd',
      grid: ['a', 'b', 'c', 'd'],
    })
  })

  it('narrows paid slots for a targeted retry', () => {
    expect(selectModelSlots(['04']).map(slot => slot[0])).toEqual(['04'])
    expect(selectModelSlots(undefined).map(slot => slot[0])).toEqual(
      ['01', '03', '04', '05', '06', '07', '08'],
    )
  })
})
