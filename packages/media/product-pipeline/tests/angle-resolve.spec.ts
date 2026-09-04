import { describe, expect, it } from 'vitest'
import {
  parseAngleFromFilename,
  resolveProductAngle,
} from '../src/angle-resolve.ts'
import { buildCalibratedShadowAssignments, type AdaptiveCalibratedShadowPreset } from '../src/calibrated-shadow.ts'

describe('parseAngleFromFilename', () => {
  it('matches manifest Chinese labels and numeric slot tokens', () => {
    expect(parseAngleFromFilename('cap-左斜视角', 'cap-左斜视角.jpg')).toEqual({ slot: 2, label: '左斜视角' })
    expect(parseAngleFromFilename('cap_slot3', 'cap_slot3.png')).toEqual({ slot: 3, label: '正面' })
    expect(parseAngleFromFilename('cap-angle-4', 'cap-angle-4.png')).toEqual({ slot: 4, label: '俯视' })
    expect(parseAngleFromFilename('cap-a1', 'cap-a1.png')).toEqual({ slot: 1, label: '主图斜视角' })
    expect(parseAngleFromFilename('cap-右侧主图斜视角', 'cap-右侧主图斜视角.jpg')).toEqual({ slot: 5, label: '右侧主图斜视角' })
    expect(parseAngleFromFilename('cap_slot6', 'cap_slot6.png')).toEqual({ slot: 6, label: '右斜视角' })
  })

  it('returns undefined when no angle token is present', () => {
    expect(parseAngleFromFilename('cap1', 'cap1.png')).toBeUndefined()
  })
})

describe('resolveProductAngle', () => {
  const base = { masterPath: '/masters/cap.jpg', stem: 'cap', originalName: 'cap.jpg' }

  it('prefers manual override over filename tokens', () => {
    expect(resolveProductAngle({ ...base, stem: 'cap_slot2', manualAngleSlot: 3 })).toMatchObject({
      angleSlot: 3,
      source: 'manual',
    })
  })

  it('returns unknown when no manual or filename match exists', () => {
    expect(resolveProductAngle(base)).toEqual({ source: 'unknown' })
  })
})

describe('per-frame shadow assignment', () => {
  const slot2 = {
    id: 'hat-angle-slot-2',
    angleSlot: 2,
    humanAngleLabel: 'left',
    approved: true as const,
    roi: { x: 0, y: 277, width: 800, height: 569 },
    whitePoint: { x: 11, y: 658 },
    goldStandardIds: ['a', 'b'],
  }

  const frame = (stem: string) => ({
    masterPath: `/masters/${stem}.jpg`,
    stem,
    originalName: `${stem}.jpg`,
  })

  it('assigns a preset from filename angle without requiring six frames', () => {
    const assignments = buildCalibratedShadowAssignments(
      [frame('cap_slot2'), frame('cap1')],
      [slot2],
    )
    expect(assignments.get('/masters/cap_slot2.jpg')).toMatchObject({
      angleSlot: 2,
      presetId: slot2.id,
      angleSource: 'filename',
    })
    expect(assignments.get('/masters/cap1.jpg')).toMatchObject({
      angleSource: 'unknown',
      fallbackReason: expect.stringContaining('unknown') as string,
    })
  })

  it('allows duplicate angles on multiple frames', () => {
    const assignments = buildCalibratedShadowAssignments(
      [frame('a_slot2'), frame('b_slot2')],
      [slot2],
    )
    expect(assignments.get('/masters/a_slot2.jpg')?.presetId).toBe(slot2.id)
    expect(assignments.get('/masters/b_slot2.jpg')?.presetId).toBe(slot2.id)
  })

  const slot5: AdaptiveCalibratedShadowPreset = {
    id: 'hat-angle-slot-5',
    angleSlot: 5,
    humanAngleLabel: '右侧主图斜视角',
    approved: true,
    roi: { x: 0, y: 480, width: 800, height: 320 },
    whiteSamplePolicy: {
      referencePatchSize: 31,
      minimumPatchPassRate: 0.95,
      minimumMaskDistance: 32,
      minimumEdgeDistance: 16,
      rgbMin: 220,
      rgbMax: 255,
      maxChannelSpread: 8,
      targetMean: 240,
      selectionOrder: ['patch-pass-rate-desc', 'mask-distance-desc', 'mean-distance-to-240-asc', 'y-asc', 'x-asc'],
      median: 'per-channel-median-of-valid-patch-pixels',
    },
    goldStandardIds: ['1-slot5', '2-slot5'],
  }

  it('assigns slot 5/6 presets from filename tokens', () => {
    const assignments = buildCalibratedShadowAssignments(
      [frame('cap_slot5'), frame('cap_slot6')],
      [slot2, slot5],
    )
    expect(assignments.get('/masters/cap_slot5.jpg')).toMatchObject({
      angleSlot: 5,
      presetId: slot5.id,
      angleSource: 'filename',
    })
    expect(assignments.get('/masters/cap_slot6.jpg')).toMatchObject({
      angleSlot: 6,
      fallbackReason: expect.stringContaining('no approved shadow preset') as string,
    })
  })
})
