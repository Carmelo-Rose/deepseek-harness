/**
 * Probe roiBoundary and white-field metrics for mains on disk.
 * Usage: node --import tsx/esm packages/experimental/product-pipeline/scripts/diagnose-roi-boundary.ts 123 329A5798 ...
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCalibratedShadowBundleWithAutoGold } from '../src/auto-gold.ts'
import { probeCalibratedShadowMain, shadowAssignmentFromResolved } from '../src/calibrated-shadow.ts'
import { resolveProductAngleAsync } from '../src/angle-resolve.ts'
import { readAnglePrototypePluginConfigFromEnv, resolveAnglePrototypeConfig } from '../src/angle-reference.ts'
import { buildAnglePrototypeBank } from '../src/angle-prototype.ts'
import { readAngleVisionPluginConfigFromEnv, resolveAngleVisionApiKey } from '../src/vision-angle.ts'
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

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

const relativePath = process.argv[2]
const stems = process.argv.slice(3)
if (relativePath === undefined || stems.length === 0) {
  console.error('usage: diagnose-roi-boundary.ts <relativePath> <stem> [...]')
  process.exit(2)
}

const detailRoot = process.env.PRODUCT_DETAIL_ROOT
const sourceRoot = process.env.PRODUCT_SOURCE_ROOT
if (detailRoot === undefined || sourceRoot === undefined) {
  console.error('missing PRODUCT_DETAIL_ROOT / PRODUCT_SOURCE_ROOT')
  process.exit(2)
}

const shadowsDir = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))
const bundle = await loadCalibratedShadowBundleWithAutoGold(shadowsDir)
const protoCfg = resolveAnglePrototypeConfig(readAnglePrototypePluginConfigFromEnv())
const bank = protoCfg.referenceRoot === undefined
  ? undefined
  : await buildAnglePrototypeBank(protoCfg.referenceRoot)
const envVision = readAngleVisionPluginConfigFromEnv()
const vision = {
  enabled: envVision.angleVisionEnabled,
  baseUrl: envVision.angleVisionBaseUrl,
  model: envVision.angleVisionModel,
  apiKeyEnv: envVision.angleVisionApiKeyEnv,
  minConfidence: 0.7,
  timeoutMs: envVision.angleVisionTimeoutMs ?? 90_000,
}
const apiKey = resolveAngleVisionApiKey(vision)
const yuanTuDir = path.join(sourceRoot, relativePath, '原图')
const mainDir = path.join(detailRoot, relativePath, '主图')
const cutout = resolveCutoutClient({
  gatewayUrl: process.env.TOOLBOX_GATEWAY_URL,
  token: process.env.TOOLBOX_TOKEN,
})

for (const stem of stems) {
  const v1Path = path.join(mainDir, `${stem}.png`)
  const srcFile = readdirSync(yuanTuDir).find(name => name.toLowerCase().startsWith(stem.toLowerCase() + '.'))
  const v1 = readFileSync(v1Path)
  const mask = await requestCutoutBytes(cutout, v1, `${stem}-roi-probe.png`, relativePath, AbortSignal.timeout(120_000))
  let assignment = shadowAssignmentFromResolved({ source: 'unknown' }, bundle.presets)
  if (srcFile !== undefined) {
    const srcPath = path.join(yuanTuDir, srcFile)
    const bytes = readFileSync(srcPath)
    const resolved = await resolveProductAngleAsync(
      { masterPath: srcPath, stem, originalName: srcFile },
      {
        ...(bank ? { prototype: { config: protoCfg, bank } } : {}),
        ...(vision.enabled && apiKey ? { vision } : {}),
        imageBytes: bytes,
        mimeType: srcFile.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
      },
    )
    assignment = shadowAssignmentFromResolved(resolved, bundle.presets)
  }
  const preset = bundle.presets.find(candidate => candidate.id === assignment.presetId)
  if (preset === undefined) {
    console.log(JSON.stringify({ stem, error: 'no preset', assignment }))
    continue
  }
  try {
    const probed = await probeCalibratedShadowMain(v1, mask, bundle, preset)
    console.log(JSON.stringify({
      stem,
      presetId: preset.id,
      angleSlot: assignment.angleSlot,
      sampledPoint: probed.sampledPoint,
      sampledRgb: probed.sampledRgb,
      levelsRgb: probed.levelsRgb,
      sampledPatchPassRate: probed.sampledPatchPassRate,
      roi: probed.roi,
      productBox: probed.productBox,
      qualityGates: probed.qualityGates,
      failedQualityGates: probed.failedQualityGates,
    }))
  } catch (error: unknown) {
    console.log(JSON.stringify({
      stem,
      presetId: preset.id,
      preGateError: error instanceof Error ? error.message : String(error),
    }))
  }
}
