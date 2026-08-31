/**
 * Diagnose V2.5 main shadow compose gates for one WhiteField V1 PNG + BiRefNet mask.
 * Usage from repo root:
 *   node --import tsx packages/experimental/product-pipeline/scripts/diagnose-main-shadow.ts \
 *     <v1.png> <mask.png> [preset-id]
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import {
  composeCalibratedShadowMain,
  loadCalibratedShadowBundle,
  scaleAndClipReferenceRect,
  scaleReferenceCoordinate,
  selectAdaptiveWhiteSample,
  type NormalizedBox,
} from '../src/calibrated-shadow.ts'

const packagedShadowsDir = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))

function boxDelta(box: NormalizedBox, gold: NormalizedBox): Record<keyof NormalizedBox, number> {
  return {
    left: box.left - gold.left,
    top: box.top - gold.top,
    width: box.width - gold.width,
    height: box.height - gold.height,
  }
}

function boxFromMask(data: Buffer, side: number, channels: number): NormalizedBox {
  let left = side
  let top = side
  let right = -1
  let bottom = -1
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      if (data[(y * side + x) * channels] < 128) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < 0) throw new Error('mask is empty')
  return {
    left: left / side,
    top: top / side,
    width: (right - left + 1) / side,
    height: (bottom - top + 1) / side,
  }
}

const [v1Path, maskPath, presetId = 'hat-angle-slot-3'] = process.argv.slice(2)
if (v1Path === undefined || maskPath === undefined) {
  console.error('usage: diagnose-main-shadow.ts <v1.png> <mask.png> [preset-id]')
  process.exit(2)
}

const bundle = await loadCalibratedShadowBundle(packagedShadowsDir)
const preset = bundle.presets.find(candidate => candidate.id === presetId)
if (preset === undefined) {
  console.error(`unknown preset: ${presetId}`)
  process.exit(2)
}

const [v1, mask] = await Promise.all([readFile(v1Path), readFile(maskPath)])
const side = (await sharp(v1).metadata()).width
if (side === undefined || side !== (await sharp(mask).metadata()).width) {
  throw new Error('v1 and mask must be the same square size')
}

const [{ data: rgb, info: rgbInfo }, { data: maskRaw, info: maskInfo }] = await Promise.all([
  sharp(v1).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
  sharp(mask).toColorspace('b-w').raw().toBuffer({ resolveWithObject: true }),
])
const productBox = boxFromMask(maskRaw, side, maskInfo.channels)
const roi = scaleAndClipReferenceRect(preset.roi, side)
const goldIds = new Set(preset.goldStandardIds)
const goldStandards = bundle.goldStandards.filter(gold => goldIds.has(gold.id))
const tolerance = bundle.gates.productBoxTolerance

const report: Record<string, unknown> = {
  presetId: preset.id,
  angleSlot: preset.angleSlot,
  humanAngleLabel: preset.humanAngleLabel,
  canvasSide: side,
  productBox,
  goldBoxComparison: goldStandards.map((gold) => {
    const delta = boxDelta(productBox, gold.productBox)
    const within = (Object.keys(delta) as (keyof NormalizedBox)[])
      .every(key => Math.abs(delta[key]) <= tolerance)
    return { goldId: gold.id, goldBox: gold.productBox, delta, withinTolerance: within }
  }),
}

if ('whitePoint' in preset) {
  const x = scaleReferenceCoordinate(preset.whitePoint.x, side)
  const y = scaleReferenceCoordinate(preset.whitePoint.y, side)
  const offset = (y * side + x) * rgbInfo.channels
  report.fixedWhitePoint = {
    reference: preset.whitePoint,
    scaled: { x, y },
    maskAlpha: maskRaw[(y * side + x) * maskInfo.channels],
    rgb: [rgb[offset], rgb[offset + 1], rgb[offset + 2]],
  }
}

if ('whiteSamplePolicy' in preset) {
  try {
    const adaptive = selectAdaptiveWhiteSample(
      rgb,
      rgbInfo.channels,
      maskRaw,
      maskInfo.channels,
      side,
      roi,
      preset.whiteSamplePolicy,
    )
    report.adaptiveWhiteSample = adaptive
  } catch (error: unknown) {
    report.adaptiveWhiteSampleError = error instanceof Error ? error.message : String(error)
  }
}

try {
  const rendered = await composeCalibratedShadowMain(v1, mask, bundle, preset)
  report.compose = {
    status: 'ok',
    sampledPoint: rendered.sampledPoint,
    sampledRgb: rendered.sampledRgb,
    sampledPatchPassRate: rendered.sampledPatchPassRate,
    sampledMaskDistance: rendered.sampledMaskDistance,
    qualityGates: rendered.qualityGates,
  }
} catch (error: unknown) {
  report.compose = {
    status: 'failed',
    reason: error instanceof Error ? error.message : String(error),
  }
}

console.log(JSON.stringify(report, null, 2))
