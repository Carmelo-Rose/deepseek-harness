/**
 * Diagnose V2.5 compose gates for mains already published under detailRoot.
 * Uses WhiteField V1 bytes from `主图/` (correct for V1-fallback stems).
 * Usage from repo root:
 *   node --import tsx/esm packages/experimental/product-pipeline/scripts/diagnose-folder-mains.ts 测试222
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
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
import { requestCutoutBytes, resolveCutoutClient } from '../src/cutout.ts'

function loadEnv(envPath: string): void {
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const index = trimmed.indexOf('=')
    if (index < 0) continue
    const key = trimmed.slice(0, index).trim()
    if (process.env[key] === undefined) process.env[key] = trimmed.slice(index + 1).trim()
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
  return {
    left: left / side,
    top: top / side,
    width: (right - left + 1) / side,
    height: (bottom - top + 1) / side,
  }
}

function analyzeAdaptiveWhiteGates(
  rgb: Buffer,
  rgbChannels: number,
  mask: Buffer,
  maskChannels: number,
  side: number,
  roi: { x: number; y: number; width: number; height: number },
  policy: {
    rgbMin: number
    rgbMax: number
    maxChannelSpread: number
    minimumMaskDistance: number
    minimumEdgeDistance: number
    referencePatchSize: number
    minimumPatchPassRate: number
  },
): Record<string, number> {
  const minimumMaskDistance = scaleReferenceCoordinate(policy.minimumMaskDistance, side)
  const minimumEdgeDistance = scaleReferenceCoordinate(policy.minimumEdgeDistance, side)
  const patchSize = policy.referencePatchSize % 2 === 0 ? policy.referencePatchSize + 1 : policy.referencePatchSize
  const scaledPatch = Math.max(3, Math.round(patchSize * side / 800))
  const oddPatch = scaledPatch % 2 === 0 ? scaledPatch + 1 : scaledPatch
  const radius = Math.floor(oddPatch / 2)
  const roiRight = roi.x + roi.width
  const roiBottom = roi.y + roi.height
  let roiPixels = 0
  let outsideMask = 0
  let maskDistanceOk = 0
  let edgeDistanceOk = 0
  let rgbOk = 0
  let spreadOk = 0
  let allBaseValid = 0
  let patchPassOk = 0
  for (let y = roi.y; y < roiBottom; y += 1) {
    for (let x = roi.x; x < roiRight; x += 1) {
      roiPixels += 1
      const index = y * side + x
      const offset = index * rgbChannels
      const values = [rgb[offset], rgb[offset + 1], rgb[offset + 2]]
      const onMask = mask[index * maskChannels] >= 128
      if (!onMask) outsideMask += 1
      const edgeDistance = Math.min(x - roi.x, roiRight - 1 - x, y - roi.y, roiBottom - 1 - y, x, side - 1 - x, y, side - 1 - y)
      if (edgeDistance >= minimumEdgeDistance) edgeDistanceOk += 1
      const rgbInRange = values.every(value => value >= policy.rgbMin && value <= policy.rgbMax)
      if (rgbInRange) rgbOk += 1
      const spread = Math.max(...values) - Math.min(...values)
      if (spread <= policy.maxChannelSpread) spreadOk += 1
      if (!onMask && rgbInRange && spread <= policy.maxChannelSpread && edgeDistance >= minimumEdgeDistance) {
        allBaseValid += 1
      }
    }
  }
  return {
    roiPixels,
    outsideMask,
    edgeDistanceOk,
    rgbOk,
    spreadOk,
    allBaseValid,
    minimumMaskDistance,
    minimumEdgeDistance,
    patchSize: oddPatch,
  }
}

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

const relativePath = process.argv[2]
if (relativePath === undefined || relativePath.length === 0) {
  console.error('usage: diagnose-folder-mains.ts <relativePath> [stem ...]')
  process.exit(2)
}
const stemFilter = new Set(process.argv.slice(3))

const detailRoot = process.env.PRODUCT_DETAIL_ROOT
const gatewayUrl = process.env.TOOLBOX_GATEWAY_URL
if (detailRoot === undefined || gatewayUrl === undefined) {
  console.error('missing PRODUCT_DETAIL_ROOT / TOOLBOX_GATEWAY_URL')
  process.exit(2)
}

const client = resolveCutoutClient({
  gatewayUrl,
  token: process.env.TOOLBOX_TOKEN,
})
const bundle = await loadCalibratedShadowBundle(fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url)))
const mainDir = path.join(detailRoot, relativePath, '主图')
const slotPattern = /_slot([1-4])/u
const files = readdirSync(mainDir)
  .filter(name => name.endsWith('.png') && !name.startsWith('.'))
  .map(name => name.replace(/\.png$/u, ''))
  .filter(stem => slotPattern.test(stem))
  .filter(stem => stemFilter.size === 0 || stemFilter.has(stem))
  .sort()

const presetBySlot = new Map(bundle.presets.filter(p => p.approved).map(p => [p.angleSlot, p]))

for (const stem of files) {
  const slotMatch = slotPattern.exec(stem)
  if (slotMatch === null) continue
  const slot = Number(slotMatch[1])
  const preset = presetBySlot.get(slot)
  if (preset === undefined) {
    console.log(JSON.stringify({ stem, error: `no preset for slot ${slot}` }))
    continue
  }
  const v1Path = path.join(mainDir, `${stem}.png`)
  const v1 = readFileSync(v1Path)
  const mask = await requestCutoutBytes(client, v1, `${stem}-whitefield-v1.png`, 'diag-folder', new AbortController().signal)
  const side = 800
  const [{ data: rgb, info: rgbInfo }, { data: maskRaw, info: maskInfo }] = await Promise.all([
    sharp(v1).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(mask).toColorspace('b-w').raw().toBuffer({ resolveWithObject: true }),
  ])
  const productBox = boxFromMask(maskRaw, side, maskInfo.channels)
  const roi = scaleAndClipReferenceRect(preset.roi, side)
  const goldIds = new Set(preset.goldStandardIds)
  const goldBoxComparison = bundle.goldStandards
    .filter(gold => goldIds.has(gold.id))
    .map((gold) => {
      const delta = {
        left: productBox.left - gold.productBox.left,
        top: productBox.top - gold.productBox.top,
        width: productBox.width - gold.productBox.width,
        height: productBox.height - gold.productBox.height,
      }
      const tolerance = bundle.gates.productBoxTolerance
      return {
        goldId: gold.id,
        goldBox: gold.productBox,
        delta,
        withinTolerance: (Object.keys(delta) as (keyof NormalizedBox)[])
          .every(key => Math.abs(delta[key]) <= tolerance),
      }
    })
  let adaptiveSample: unknown
  let adaptiveGateStats: Record<string, number> | undefined
  if ('whiteSamplePolicy' in preset) {
    adaptiveGateStats = analyzeAdaptiveWhiteGates(
      rgb, rgbInfo.channels, maskRaw, maskInfo.channels, side, roi, preset.whiteSamplePolicy,
    )
    try {
      adaptiveSample = selectAdaptiveWhiteSample(
        rgb, rgbInfo.channels, maskRaw, maskInfo.channels, side, roi, preset.whiteSamplePolicy,
      )
    } catch (error: unknown) {
      adaptiveSample = { error: error instanceof Error ? error.message : String(error) }
    }
  }
  let compose: { status: string; reason?: string }
  try {
    await composeCalibratedShadowMain(v1, mask, bundle, preset)
    compose = { status: 'ok', reason: 'calibrated-shadow-v2' }
  } catch (error: unknown) {
    compose = { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
  const actualVersion = compose.status === 'ok' ? 'calibrated-shadow-v2' : 'whitefield-v1'
  const fallbackReason = compose.status === 'ok' ? undefined : compose.reason
  console.log(JSON.stringify({
    stem,
    presetId: preset.id,
    actualVersion,
    ...(fallbackReason === undefined ? {} : { fallbackReason }),
    productBox,
    adaptiveGateStats,
    adaptiveSample,
    goldBoxComparison,
    compose,
  }))
}
