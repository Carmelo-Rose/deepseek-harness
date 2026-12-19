/**
 * One-shot diagnostic for 测试222 main stems: cutout + compose gates.
 * Usage from repo root (server needs .env with TOOLBOX_*):
 *   node --import tsx packages/media/product-pipeline/scripts/diagnose-test222-mains.ts
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  loadCalibratedShadowBundle,
  selectAdaptiveWhiteSample,
} from '../src/calibrated-shadow.ts'
import { requestCutoutBytes, resolveCutoutClient } from '../src/cutout.ts'
import { loadEnv } from './env.ts'
import { compareGoldStandardBoxes, diagnoseMainCompose, readMainGateInputs } from './shared.ts'

loadEnv('D:/hyk_sort/apps/deepseek-harness/.env')
loadEnv(new URL('../../../../.env', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1'))

const client = resolveCutoutClient({
  gatewayUrl: process.env.TOOLBOX_GATEWAY_URL,
  token: process.env.TOOLBOX_TOKEN,
})
const base = 'D:/hyk_sort/workspace/workbench-prod/gateway/data/files/'
const bundle = await loadCalibratedShadowBundle(fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url)))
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
  const { side, rgb, rgbChannels, maskRaw, maskChannels, productBox, roi } = await readMainGateInputs(v1, mask, preset)
  let adaptiveSample: unknown
  try {
    adaptiveSample = selectAdaptiveWhiteSample(
      rgb, rgbChannels, maskRaw, maskChannels, side, roi, 'whiteSamplePolicy' in preset ? preset.whiteSamplePolicy : undefined,
    )
  } catch (error: unknown) {
    adaptiveSample = { error: error instanceof Error ? error.message : String(error) }
  }
  const goldBoxComparison = compareGoldStandardBoxes(productBox, preset, bundle)
  const compose = await diagnoseMainCompose(v1, mask, bundle, preset)
  console.log(JSON.stringify({
    stem,
    presetId,
    productBox,
    adaptiveSample,
    goldBoxComparison,
    compose,
  }))
}
