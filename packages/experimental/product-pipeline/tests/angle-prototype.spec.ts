import { describe, expect, it } from 'vitest'
import {
  cosineSimilarity,
  l2Normalize,
  scorePrototypeMatch,
  type AnglePrototypeBank,
} from '../src/angle-prototype.ts'

describe('angle prototype math', () => {
  it('normalizes vectors to unit length', () => {
    const vector = l2Normalize(new Float32Array([3, 4]))
    expect(vector[0]).toBeCloseTo(0.6, 5)
    expect(vector[1]).toBeCloseTo(0.8, 5)
  })

  it('ranks the closest centroid by cosine similarity', () => {
    const slot1 = l2Normalize(new Float32Array([1, 0, 0]))
    const slot2 = l2Normalize(new Float32Array([0, 1, 0]))
    const bank: AnglePrototypeBank = {
      referenceCount: 2,
      prototypes: [
        { slot: 1, label: '主图斜视角', centroid: slot1, sampleCount: 1 },
        { slot: 2, label: '左斜视角', centroid: slot2, sampleCount: 1 },
      ],
    }
    const scored = scorePrototypeMatch(new Float32Array([0.95, 0.05, 0]), bank)
    expect(scored.topSlot).toBe(1)
    expect(scored.secondSlot).toBe(2)
    expect(scored.margin).toBeGreaterThan(0.5)
    expect(cosineSimilarity(slot1, slot2)).toBeCloseTo(0, 5)
  })

  it('accepts a slot 1/2 tie within the relaxed pair margin', async () => {
    const near = l2Normalize(new Float32Array([0.97, 0.16, 0]))
    const slot1 = l2Normalize(new Float32Array([1, 0.1, 0]))
    const slot2 = l2Normalize(new Float32Array([0.98, 0.12, 0]))
    const bank: AnglePrototypeBank = {
      referenceCount: 2,
      prototypes: [
        { slot: 1, label: '主图斜视角', centroid: slot1, sampleCount: 1 },
        { slot: 2, label: '左斜视角', centroid: slot2, sampleCount: 1 },
      ],
    }
    const scored = scorePrototypeMatch(near, bank)
    expect(scored.topSlot).toBe(2)
    expect(scored.secondSlot).toBe(1)
    expect(scored.margin).toBeLessThan(0.02)
    expect(scored.margin).toBeGreaterThan(0.0001)
  })
})
