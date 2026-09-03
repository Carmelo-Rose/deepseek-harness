import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  autoGoldIdForStem,
  isProductBoxGoldFailure,
  loadAutoGoldOverlay,
  mergeAutoGoldOverlay,
  saveAutoGoldOverlay,
} from '../src/auto-gold.ts'
import type { LoadedCalibratedShadowBundle } from '../src/calibrated-shadow.ts'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

function fixtureBundle(): LoadedCalibratedShadowBundle {
  return {
    schemaVersion: 3,
    version: 'hat-ps-shadow-v2.5',
    candidateOnly: false,
    releaseState: 'approved',
    approved: true,
    publicationAllowed: true,
    canvas: { width: 800, height: 800 },
    algorithm: { id: 'ps-levels-roi-v2-adaptive-white', levels: 'round(value*255/channelMedian)-clamp-255' },
    biRefNet: {
      modelId: 'ZhengPeng7/BiRefNet_HR-matting',
      revision: '5d6b6f8adcb5b417c871b1d84ceaae9871355b7f',
      weightsSha256: 'a5a4de698739ea5e0e8bbab28e1b293dde95092b87a442d566cbc585c53cef55',
    },
    gates: {
      whitePointMin: 220,
      whitePointMax: 255,
      whitePointMaxChannelSpread: 8,
      productBoxTolerance: 0.05,
      roiBoundaryMaxChannelJump: 5,
      detachedResidueMinArea: 64,
      residueThreshold: 2,
      legalShadowMaskNeighborhood: 16,
    },
    goldStandards: [{
      id: 'template-slot1',
      psdPath: 'gold.psd',
      psdSha256: 'a'.repeat(64),
      layerNames: { product: '商品', shadow: '阴影', background: '背景' },
      productBox: { left: 0.05, top: 0.1, width: 0.9, height: 0.8 },
    }],
    presets: [{
      id: 'hat-angle-slot-1',
      angleSlot: 1,
      humanAngleLabel: '主图斜视角',
      approved: true,
      roi: { x: 0, y: 480, width: 800, height: 320 },
      goldStandardIds: ['template-slot1', 'template-slot1-copy'],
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
    }],
    regressionAssets: [],
    root: '/fixture',
    manifestSha256: 'b'.repeat(64),
  }
}

describe('auto-gold overlay', () => {
  it('detects product-box gold failures', () => {
    expect(isProductBoxGoldFailure('商品框超出预设 hat-angle-slot-1 的同角度金标准 ±5% 容差')).toBe(true)
    expect(isProductBoxGoldFailure('自适应白场采样失败')).toBe(false)
  })

  it('builds stable ids from stems', () => {
    expect(autoGoldIdForStem('329A5465', 1)).toBe('329a5465-slot1')
    expect(autoGoldIdForStem('329A9822_1', 2)).toBe('329a9822-1-slot2')
    expect(autoGoldIdForStem('329A9822_1', 6)).toBe('329a9822-1-slot6')
  })

  it('merges overlay gold into the bundle preset scope', () => {
    const merged = mergeAutoGoldOverlay(fixtureBundle(), {
      schemaVersion: 1,
      entries: [{
        id: '329a5465-slot1',
        presetId: 'hat-angle-slot-1',
        templateGoldId: 'template-slot1',
        sourceStem: '329A5465',
        productBox: { left: 0.12, top: 0.15, width: 0.76, height: 0.7 },
        enrolledAt: '2026-09-02T00:00:00.000Z',
      }],
    })
    expect(merged.goldStandards.some(gold => gold.id === '329a5465-slot1')).toBe(true)
    expect(merged.presets[0]?.goldStandardIds).toContain('329a5465-slot1')
  })

  it('round-trips overlay persistence', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'auto-gold-'))
    temporaryRoots.push(root)
    const overlay = {
      schemaVersion: 1 as const,
      entries: [{
        id: '329a5465-slot1',
        presetId: 'hat-angle-slot-1',
        templateGoldId: 'template-slot1',
        sourceStem: '329A5465',
        productBox: { left: 0.12, top: 0.15, width: 0.76, height: 0.7 },
        enrolledAt: '2026-09-02T00:00:00.000Z',
      }],
    }
    await saveAutoGoldOverlay(root, overlay)
    const loaded = await loadAutoGoldOverlay(root)
    expect(loaded.entries).toHaveLength(1)
    const raw = await readFile(path.join(root, 'auto-gold-overlay.json'), 'utf8')
    expect(raw.endsWith('\n')).toBe(true)
  })
})
