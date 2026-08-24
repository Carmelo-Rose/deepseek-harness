import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  ADAPTIVE_WHITE_SAMPLE_POLICY,
  applyLevelsChannel,
  buildCalibratedShadowAssignments,
  calibratedShadowManifestSha256,
  composeCalibratedShadowMain,
  loadCalibratedShadowBundle,
  parseCalibratedShadowManifest,
  PINNED_SHADOW_MANIFEST_SHA256,
  scaleAndClipReferenceRect,
  scaleReferenceCoordinate,
  selectAdaptiveWhiteSample,
  SHADOW_PRESET_VERSION,
  validateCalibratedShadowBundle,
  type AdaptiveCalibratedShadowManifest,
  type LoadedCalibratedShadowBundle,
} from '../src/calibrated-shadow.ts'

const packagedShadowsDir = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))
const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('six-frame assignment', () => {
  const slot2 = {
    id: 'hat-angle-slot-2',
    angleSlot: 2,
    humanAngleLabel: 'left',
    approved: true as const,
    roi: { x: 0, y: 277, width: 800, height: 569 },
    whitePoint: { x: 11, y: 658 },
    goldStandardIds: ['a', 'b'],
  }

  it('assigns consecutive numbered masters and falls back on slots 5/6', () => {
    const members = Array.from({ length: 6 }, (_, index) => ({ path: `/masters/cap${8208 + index}.jpg` }))
    const assignments = buildCalibratedShadowAssignments([{ members }], [slot2])
    expect(assignments.get(members[1]?.path ?? '')).toEqual({ angleSlot: 2, presetId: slot2.id })
    expect(assignments.get(members[0]?.path ?? '')).toMatchObject({
      angleSlot: 1,
      fallbackReason: expect.stringContaining('no approved shadow preset'),
    })
    expect(assignments.get(members[5]?.path ?? '')).toMatchObject({
      angleSlot: 6,
      fallbackReason: expect.stringContaining('no approved shadow preset'),
    })
  })

  it('falls back when the colourway is not six consecutive numbered frames', () => {
    const short = Array.from({ length: 5 }, (_, index) => ({ path: `/short/${index + 1}.png` }))
    const gap = [1, 2, 4, 5, 6, 7].map(number => ({ path: `/gap/${number}.png` }))
    const assignments = buildCalibratedShadowAssignments(
      [{ members: short }, { members: gap }],
      [slot2],
    )
    expect(short.every(item => assignments.get(item.path)?.fallbackReason?.includes('six-angle'))).toBe(true)
    expect(gap.every(item => assignments.get(item.path)?.fallbackReason?.includes('gapped'))).toBe(true)
  })
})

describe('800-reference pixel math', () => {
  it('scales coordinates and clips the slot-2 ROI at the canvas edge', () => {
    expect([800, 1200, 1600].map(side => scaleReferenceCoordinate(277, side))).toEqual([277, 416, 554])
    const roi = { x: 0, y: 277, width: 800, height: 569 }
    expect(scaleAndClipReferenceRect(roi, 800)).toEqual({ x: 0, y: 277, width: 800, height: 523 })
    expect(applyLevelsChannel(100, 233)).toBe(109)
    expect(applyLevelsChannel(255, 233)).toBe(255)
  })
})

function syntheticAdaptiveBundle(): LoadedCalibratedShadowBundle & AdaptiveCalibratedShadowManifest {
  const goldIds = ['slot1-black', 'slot1-blue', 'slot1-white']
  const regressionAssets = goldIds.flatMap((id, index) => [
    { id: `${id}-input`, kind: 'input' as const, file: `${id}-input.png`, sha256: String(index + 1).repeat(64) },
    { id: `${id}-product`, kind: 'product' as const, file: `${id}-product.png`, sha256: String(index + 2).repeat(64) },
    { id: `${id}-ps-mask`, kind: 'mask' as const, file: `${id}-ps-mask.png`, sha256: String(index + 3).repeat(64) },
    { id: `${id}-birefnet-mask`, kind: 'mask' as const, file: `${id}-birefnet-mask.png`, sha256: String(index + 4).repeat(64) },
    { id: `${id}-shadow`, kind: 'shadow' as const, file: `${id}-shadow.png`, sha256: String(index + 5).repeat(64) },
    { id: `${id}-preview`, kind: 'preview' as const, file: `${id}-preview.png`, sha256: String(index + 6).repeat(64) },
  ])
  return {
    schemaVersion: 3,
    version: SHADOW_PRESET_VERSION,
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
      whitePointMax: 245,
      whitePointMaxChannelSpread: 8,
      productBoxTolerance: 0.05,
      roiBoundaryMaxChannelJump: 5,
      detachedResidueMinArea: 64,
      residueThreshold: 2,
      legalShadowMaskNeighborhood: 16,
    },
    goldStandards: goldIds.map((id, index) => ({
      id,
      psdPath: `${id}.psd`,
      psdSha256: String.fromCharCode(97 + index).repeat(64),
      layerNames: { product: 'product', shadow: 'shadow', background: 'white' },
      productBox: { left: 0.375, top: 0.25, width: 0.25, height: 0.375 },
    })),
    presets: [{
      id: 'hat-angle-slot-1',
      angleSlot: 1,
      humanAngleLabel: 'hero',
      approved: true,
      roi: { x: 0, y: 480, width: 800, height: 320 },
      whiteSamplePolicy: ADAPTIVE_WHITE_SAMPLE_POLICY,
      goldStandardIds: goldIds,
    }],
    regressionAssets,
    root: '/fixture-v3',
    manifestSha256: '9'.repeat(64),
  }
}

function mixedBundle(): LoadedCalibratedShadowBundle {
  const adaptive = syntheticAdaptiveBundle()
  const extraGolds = ['slot2-black', 'slot2-blue']
  return {
    ...adaptive,
    goldStandards: [
      ...adaptive.goldStandards,
      ...extraGolds.map((id, index) => ({
        id,
        psdPath: `${id}.psd`,
        psdSha256: String.fromCharCode(100 + index).repeat(64),
        layerNames: { product: 'product', shadow: 'shadow', background: 'white' },
        productBox: { left: 0.05, top: 0.125, width: 0.9, height: 0.75 },
      })),
    ],
    presets: [
      ...adaptive.presets,
      {
        id: 'hat-angle-slot-2',
        angleSlot: 2,
        humanAngleLabel: 'left',
        approved: true as const,
        roi: { x: 0, y: 277, width: 800, height: 569 },
        whitePoint: { x: 11, y: 658 },
        goldStandardIds: extraGolds,
      },
    ],
    regressionAssets: [
      ...adaptive.regressionAssets,
      ...extraGolds.flatMap((id, index) => [
        { id: `${id}-input`, kind: 'input' as const, file: `${id}-input.png`, sha256: String(index + 7).repeat(64) },
        { id: `${id}-product`, kind: 'product' as const, file: `${id}-product.png`, sha256: String(index + 8).repeat(64) },
        { id: `${id}-ps-mask`, kind: 'mask' as const, file: `${id}-ps-mask.png`, sha256: String(index + 1).repeat(64) },
        { id: `${id}-birefnet-mask`, kind: 'mask' as const, file: `${id}-birefnet-mask.png`, sha256: String(index + 2).repeat(64) },
        { id: `${id}-shadow`, kind: 'shadow' as const, file: `${id}-shadow.png`, sha256: String(index + 3).repeat(64) },
        { id: `${id}-preview`, kind: 'preview' as const, file: `${id}-preview.png`, sha256: String(index + 4).repeat(64) },
      ]),
    ],
  }
}

function adaptiveRawFixture(side: number, background = 240): { rgb: Buffer; mask: Buffer } {
  const rgb = Buffer.alloc(side * side * 3, background)
  const mask = Buffer.alloc(side * side)
  const left = Math.round(side * 0.375)
  const top = Math.round(side * 0.25)
  const width = Math.round(side * 0.25)
  const height = Math.round(side * 0.375)
  for (let y = top; y < top + height; y += 1) {
    for (let x = left; x < left + width; x += 1) {
      const index = y * side + x
      mask[index] = 255
      rgb[index * 3] = 30
      rgb[index * 3 + 1] = 40
      rgb[index * 3 + 2] = 50
    }
  }
  return { rgb, mask }
}

async function encodeAdaptiveFixture(rgb: Buffer, mask: Buffer, side: number): Promise<{ v1: Buffer; matte: Buffer }> {
  return {
    v1: await sharp(rgb, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer(),
    matte: await sharp(mask, { raw: { width: side, height: side, channels: 1 } }).png().toBuffer(),
  }
}

describe('schema v3 compose gates', () => {
  it('keeps opaque product pixels and purifies detached residue on adaptive slots', async () => {
    const side = 800
    const bundle = syntheticAdaptiveBundle()
    const detached = adaptiveRawFixture(side)
    for (let y = 650; y < 660; y += 1) {
      for (let x = 50; x < 60; x += 1) {
        const offset = (y * side + x) * 3
        detached.rgb[offset] = 230
        detached.rgb[offset + 1] = 230
        detached.rgb[offset + 2] = 230
      }
    }
    const images = await encodeAdaptiveFixture(detached.rgb, detached.mask, side)
    const result = await composeCalibratedShadowMain(images.v1, images.matte, bundle, bundle.presets[0]!)
    const { data, info } = await sharp(result.image).raw().toBuffer({ resolveWithObject: true })
    const residue = (655 * side + 55) * info.channels
    expect([...data.subarray(residue, residue + 3)]).toEqual([255, 255, 255])
  })

  it('uses the fixed white point on slot 2 and rejects a mismatched product box', async () => {
    const bundle = mixedBundle()
    const v1 = await sharp({
      create: { width: 800, height: 800, channels: 3, background: { r: 230, g: 230, b: 230 } },
    }).png().toBuffer()
    const mask = Buffer.alloc(800 * 800)
    for (let y = 100; y < 700; y += 1) {
      for (let x = 40; x < 760; x += 1) mask[y * 800 + x] = 255
    }
    const matte = await sharp(mask, { raw: { width: 800, height: 800, channels: 1 } }).png().toBuffer()
    const rgb = Buffer.alloc(800 * 800 * 3, 245)
    for (let y = 100; y < 700; y += 1) {
      for (let x = 40; x < 760; x += 1) {
        const offset = (y * 800 + x) * 3
        rgb[offset] = 20
        rgb[offset + 1] = 30
        rgb[offset + 2] = 40
      }
    }
    rgb[(658 * 800 + 11) * 3] = 230
    rgb[(658 * 800 + 11) * 3 + 1] = 231
    rgb[(658 * 800 + 11) * 3 + 2] = 232
    const painted = await sharp(rgb, { raw: { width: 800, height: 800, channels: 3 } }).png().toBuffer()
    const result = await composeCalibratedShadowMain(painted, matte, bundle, bundle.presets[1]!)
    expect(result.sampledRgb).toEqual([230, 231, 232])
    await expect(composeCalibratedShadowMain(v1, matte, bundle, bundle.presets[0]!)).rejects.toThrow(/金标准|gold/u)
  })

  it('rejects adaptive compose when no admissible white field exists', async () => {
    const { rgb, mask } = adaptiveRawFixture(800, 255)
    const images = await encodeAdaptiveFixture(rgb, mask, 800)
    await expect(composeCalibratedShadowMain(images.v1, images.matte, syntheticAdaptiveBundle(), syntheticAdaptiveBundle().presets[0]!))
      .rejects.toThrow(/自适应白场|admissible|white/u)
  })

  it('selects a deterministic adaptive patch', () => {
    const { rgb, mask } = adaptiveRawFixture(800)
    const roi = scaleAndClipReferenceRect({ x: 0, y: 480, width: 800, height: 320 }, 800)
    const first = selectAdaptiveWhiteSample(rgb, 3, mask, 1, 800, roi)
    expect(selectAdaptiveWhiteSample(rgb, 3, mask, 1, 800, roi)).toEqual(first)
    expect(first.medianRgb).toEqual([240, 240, 240])
  })
})

describe('pinned hat-ps-shadow-v2.5 package', () => {
  it('parses mixed adaptive and fixed presets and rejects a candidate package', () => {
    const bytes = Buffer.from(JSON.stringify({
      ...syntheticAdaptiveBundle(),
      candidateOnly: true,
      releaseState: 'awaiting-human-approval',
      approved: false,
      publicationAllowed: false,
    }))
    expect(() => parseCalibratedShadowManifest(bytes)).toThrow(/approved for publication/u)
    expect(() => parseCalibratedShadowManifest(Buffer.from(JSON.stringify({ schemaVersion: 1, version: 'hat-ps-shadow-v2.1' }))))
      .toThrow(/hat-ps-shadow-v2.5 schema v3/u)
  })

  it('loads the packaged bundle and renders a locked regression input', async () => {
    const bundle = await loadCalibratedShadowBundle(packagedShadowsDir)
    expect(bundle.version).toBe(SHADOW_PRESET_VERSION)
    expect(bundle.manifestSha256).toBe(PINNED_SHADOW_MANIFEST_SHA256)
    expect(bundle.presets.some(preset => 'whiteSamplePolicy' in preset)).toBe(true)
    expect(bundle.presets.some(preset => 'whitePoint' in preset)).toBe(true)
    const input = await readFile(path.join(bundle.root, bundle.regressionAssets.find(asset => asset.id === '329a8209-input')!.file))
    const mask = await readFile(path.join(bundle.root, bundle.regressionAssets.find(asset => asset.id === '329a8209-birefnet-mask')!.file))
    const preset = bundle.presets.find(item => item.id === 'hat-angle-slot-2')
    expect(preset).toBeDefined()
    const result = await composeCalibratedShadowMain(input, mask, bundle, preset!)
    expect((await sharp(result.image).metadata()).hasAlpha).toBe(false)
  })

  it('rejects a tampered regression PNG', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'dsh-shadow-bundle-'))
    temporaryRoots.push(root)
    await cp(packagedShadowsDir, root, { recursive: true })
    const manifestBytes = await readFile(path.join(root, 'manifest.json'))
    expect(calibratedShadowManifestSha256(manifestBytes)).toBe(PINNED_SHADOW_MANIFEST_SHA256)
    await writeFile(path.join(root, 'regression', '329A8209-input.png'), Buffer.from('tampered'))
    await expect(validateCalibratedShadowBundle(root)).rejects.toThrow(/hash mismatch/u)
  })
})
