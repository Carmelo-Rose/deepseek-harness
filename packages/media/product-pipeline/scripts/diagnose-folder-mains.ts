/**
 * Diagnose V2.5 compose gates for mains already published under detailRoot.
 * Uses WhiteField V1 bytes from `主图/` (correct for V1-fallback stems).
 * Usage from repo root:
 *   node --import tsx/esm packages/media/product-pipeline/scripts/diagnose-folder-mains.ts 测试222
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  loadCalibratedShadowBundle,
  scaleReferenceCoordinate,
  selectAdaptiveWhiteSample,
} from '../src/calibrated-shadow.ts'
import { requestCutoutBytes, resolveCutoutClient } from '../src/cutout.ts'
import {
  compareGoldStandardBoxes,
  diagnoseMainCompose,
  loadRepoEnv,
  readMainGateInputs,
} from './shared.ts'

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

loadRepoEnv(import.meta.url)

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
  const { side, rgb, rgbChannels, maskRaw, maskChannels, productBox, roi } = await readMainGateInputs(v1, mask, preset)
  const goldBoxComparison = compareGoldStandardBoxes(productBox, preset, bundle)
  let adaptiveSample: unknown
  let adaptiveGateStats: Record<string, number> | undefined
  if ('whiteSamplePolicy' in preset) {
    adaptiveGateStats = analyzeAdaptiveWhiteGates(
      rgb, rgbChannels, maskRaw, maskChannels, side, roi, preset.whiteSamplePolicy,
    )
    try {
      adaptiveSample = selectAdaptiveWhiteSample(
        rgb, rgbChannels, maskRaw, maskChannels, side, roi, preset.whiteSamplePolicy,
      )
    } catch (error: unknown) {
      adaptiveSample = { error: error instanceof Error ? error.message : String(error) }
    }
  }
  const compose = await diagnoseMainCompose(v1, mask, bundle, preset)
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
