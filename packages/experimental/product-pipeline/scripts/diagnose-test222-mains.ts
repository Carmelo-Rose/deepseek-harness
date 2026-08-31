/**
 * One-shot diagnostic for 测试222 main stems: cutout + compose gates.
 * Usage from repo root (server needs .env with TOOLBOX_*):
 *   node --import tsx packages/experimental/product-pipeline/scripts/diagnose-test222-mains.ts
 */
import { existsSync, readFileSync } from 'node:fs'
import sharp from 'sharp'
import {
  composeCalibratedShadowMain,
  loadCalibratedShadowBundle,
  scaleAndClipReferenceRect,
  selectAdaptiveWhiteSample,
  type NormalizedBox,
} from '../src/calibrated-shadow.ts'
import { requestCutoutBytes, resolveCutoutClient } from '../src/cutout.ts'

function loadEnv(path: string): void {
  if (!existsSync(path)) return
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/u)) {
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

loadEnv('D:/hyk_sort/apps/deepseek-harness/.env')
loadEnv(new URL('../../../../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1'))

const client = resolveCutoutClient({
  gatewayUrl: process.env.TOOLBOX_GATEWAY_URL,
  token: process.env.TOOLBOX_TOKEN,
})
const base = 'D:/hyk_sort/workspace/workbench-prod/gateway/data/files/'
const bundle = await loadCalibratedShadowBundle(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))
const cases = [
  ['329A4391_slot3', '1dbfcdc49b55/329A4391_slot3-whitefield-v1.png', 'hat-angle-slot-3'],
  ['329A4392_slot2', '38ceb2466437/329A4392_slot2-whitefield-v1.png', 'hat-angle-slot-2'],
  ['329A4493_slot4', '3a462f3b1ec1/329A4493_slot4-whitefield-v1.png', 'hat-angle-slot-4'],
] as const

for (const [stem, v1Rel, presetId] of cases) {
  const preset = bundle.presets.find(candidate => candidate.id === presetId)
  if (preset === undefined) throw new Error(`missing preset ${presetId}`)
  const v1 = readFileSync(`${base}${v1Rel}`)
  const mask = await requestCutoutBytes(client, v1, `${stem}-whitefield-v1.png`, 'diag222', new AbortController().signal)
  const side = 800
  const [{ data: rgb, info: rgbInfo }, { data: maskRaw, info: maskInfo }] = await Promise.all([
    sharp(v1).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(mask).toColorspace('b-w').raw().toBuffer({ resolveWithObject: true }),
  ])
  const productBox = boxFromMask(maskRaw, side, maskInfo.channels)
  const roi = scaleAndClipReferenceRect(preset.roi, side)
  let adaptiveSample: unknown
  try {
    adaptiveSample = selectAdaptiveWhiteSample(
      rgb, rgbInfo.channels, maskRaw, maskInfo.channels, side, roi, preset.whiteSamplePolicy,
    )
  } catch (error: unknown) {
    adaptiveSample = { error: error instanceof Error ? error.message : String(error) }
  }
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
  let compose: { status: string; reason?: string }
  try {
    await composeCalibratedShadowMain(v1, mask, bundle, preset)
    compose = { status: 'ok', reason: 'calibrated-shadow-v2' }
  } catch (error: unknown) {
    compose = { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
  console.log(JSON.stringify({
    stem,
    presetId,
    productBox,
    adaptiveSample,
    goldBoxComparison,
    compose,
  }))
}
