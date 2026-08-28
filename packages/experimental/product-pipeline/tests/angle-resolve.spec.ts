import { describe, expect, it } from 'vitest'
import {
  isPendingShadowAngleSlot,
  parseAngleFromFilename,
  resolveProductAngle,
} from '../src/angle-resolve.ts'
import { buildCalibratedShadowAssignments } from '../src/calibrated-shadow.ts'

describe('parseAngleFromFilename', () => {
  it('matches manifest Chinese labels and numeric slot tokens', () => {
    expect(parseAngleFromFilename('cap-左斜视角', 'cap-左斜视角.jpg')).toEqual({ slot: 2, label: '左斜视角' })
    expect(parseAngleFromFilename('cap_slot3', 'cap_slot3.png')).toEqual({ slot: 3, label: '正面' })
    expect(parseAngleFromFilename('cap-angle-4', 'cap-angle-4.png')).toEqual({ slot: 4, label: '俯视' })
    expect(parseAngleFromFilename('cap-a1', 'cap-a1.png')).toEqual({ slot: 1, label: '主图斜视角' })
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
    expect(resolveProductAngle(base)).toMatchObject({
      source: 'unknown',
      fallbackReason: expect.stringContaining('vision classifier not configured'),
    })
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
      fallbackReason: expect.stringContaining('unknown'),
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

  it('keeps slot 5/6 on V1 silently without fallbackReason', () => {
    expect(isPendingShadowAngleSlot(5)).toBe(true)
    const assignments = buildCalibratedShadowAssignments([frame('cap_slot5')], [slot2])
    expect(assignments.get('/masters/cap_slot5.jpg')).toEqual({
      angleSlot: 5,
      angleSource: 'filename',
      detectedAngleLabel: 'slot-5',
      angleConfidence: 1,
      silentV1: true,
    })
  })
})
