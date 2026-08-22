import { describe, expect, it } from 'vitest'
import {
  allocateModelSlots,
  catalogueRepresentative,
  classifySources,
  clusterByColor,
  deltaE,
  isFullArticleShot,
  type Lab,
  type MeasuredSource,
} from '../src/classify.ts'

const BLACK: Lab = [22.1, 2.1, -2.8]
const NAVY: Lab = [37.0, 3.8, -12.5]
const CREAM: Lab = [77.9, 0.5, 3.5]

function shot(name: string, lab: Lab, edgeRatio: number, coverage = 0.25): MeasuredSource {
  return {
    path: `/shoot/${name}.jpg`,
    metric: { lab, coverage, edgeRatio, box: { left: 0.2, top: 0.2, width: 0.6, height: 0.6 } },
  }
}

function colourway(prefix: string, lab: Lab): MeasuredSource[] {
  return [0, 1, 2, 3, 4].map(index =>
    shot(`${prefix}${index}`, [lab[0] + index * 0.9, lab[1], lab[2] + index * 0.2], 0.01))
}

describe('colourway clustering', () => {
  it('keeps different colourways apart and merges one colourway drift', () => {
    const items = [...colourway('black', BLACK), ...colourway('navy', NAVY), ...colourway('cream', CREAM)]
    const clusters = clusterByColor(items)
    expect(clusters).toHaveLength(3)
    expect(clusters.map(cluster => cluster.indices.length).sort()).toEqual([5, 5, 5])
  })

  it('uses complete linkage so a gradual run cannot chain two colourways', () => {
    const ladder = [0, 6, 12, 18, 24].map((offset, index) => shot(`step${index}`, [20 + offset, 0, 0], 0.01))
    const clusters = clusterByColor(ladder)
    expect(clusters.length).toBeGreaterThan(1)
    for (const cluster of clusters) {
      for (const left of cluster.indices) {
        for (const right of cluster.indices) {
          const a = ladder[left]
          const b = ladder[right]
          if (a === undefined || b === undefined) continue
          expect(deltaE(a.metric.lab, b.metric.lab)).toBeLessThanOrEqual(12)
        }
      }
    }
  })
})

describe('shoot classification', () => {
  const shoot = [
    ...colourway('black', BLACK),
    ...colourway('navy', NAVY),
    ...colourway('cream', CREAM),
    shot('macro0', NAVY, 0.38, 0.59),
    shot('macro1', NAVY, 0.29, 0.5),
    shot('macro2', NAVY, 0.54, 0.74),
    shot('macro3', NAVY, 0.3, 0.5),
    shot('lining', [6, 0.9, -2.8], 0.44, 0.41),
  ]

  it('separates macro crops from full-article shots', () => {
    const result = classifySources(shoot)
    expect(result.details.map(item => item.path)).toEqual([
      '/shoot/macro2.jpg', '/shoot/macro0.jpg', '/shoot/macro1.jpg', '/shoot/macro3.jpg', '/shoot/lining.jpg',
    ])
    expect(result.colors.flatMap(color => color.members)).toHaveLength(15)
  })

  it('promotes the colourway the macro crops were shot on to hero', () => {
    const result = classifySources(shoot)
    expect(result.colors[0]?.lab[2]).toBeLessThan(-10)
    expect(result.colors.map(color => color.rank)).toEqual([0, 1, 2])
  })

  it('uses the second standard angle for catalogue SKU', () => {
    const members = colourway('black', BLACK)
    expect(catalogueRepresentative(members).path).toBe('/shoot/black1.jpg')
  })

  it('refuses a shoot that is entirely macro crops', () => {
    expect(() => classifySources([shot('macro', NAVY, 0.4, 0.6)])).toThrow('whole-article')
  })

  it('accepts exactly the shots clustering turns into colourway members', () => {
    const withFailedCutout = [...shoot, shot('failed', [100, 0, 0], 0, 0)]
    const clustered = new Set(
      classifySources(withFailedCutout).colors.flatMap(color => color.members).map(item => item.path),
    )
    const predicated = new Set(
      withFailedCutout.filter(item => isFullArticleShot(item.metric)).map(item => item.path),
    )
    expect(predicated).toEqual(clustered)
    expect(predicated.size).toBe(15)
  })
})

describe('model-slot colour allocation', () => {
  it('gives remainder slots to hero colourways', () => {
    expect(allocateModelSlots(3, 7)).toEqual([0, 0, 0, 1, 1, 2, 2])
    expect(allocateModelSlots(1, 7)).toEqual([0, 0, 0, 0, 0, 0, 0])
  })
})
