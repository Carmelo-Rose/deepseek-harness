/**
 * Diagnose prototype scores and per-slot V2.5 compose for specific mains.
 * Usage: node --import tsx/esm packages/experimental/product-pipeline/scripts/diagnose-mains-by-stem.ts 123 329A0033 329A0047
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  composeCalibratedShadowMain,
  loadCalibratedShadowBundle,
  type LoadedCalibratedShadowBundle,
} from '../src/calibrated-shadow.ts'
import { readAnglePrototypePluginConfigFromEnv, resolveAnglePrototypeConfig } from '../src/angle-reference.ts'
import { buildAnglePrototypeBank, extractAnglePrototypeFeatures, scorePrototypeMatch } from '../src/angle-prototype.ts'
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

async function tryCompose(
  bundle: LoadedCalibratedShadowBundle,
  v1: Buffer,
  mask: Buffer,
  angleSlot: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const preset = bundle.presets.find(candidate => candidate.approved && candidate.angleSlot === angleSlot)
  if (preset === undefined) return { ok: false, reason: `missing preset for slot ${angleSlot}` }
  try {
    await composeCalibratedShadowMain(v1, mask, bundle, preset)
    return { ok: true }
  } catch (error: unknown) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

const relativePath = process.argv[2]
const stems = process.argv.slice(3)
if (relativePath === undefined || stems.length === 0) {
  console.error('usage: diagnose-mains-by-stem.ts <relativePath> <stem> [...]')
  process.exit(2)
}

const detailRoot = process.env.PRODUCT_DETAIL_ROOT
if (detailRoot === undefined) {
  console.error('missing PRODUCT_DETAIL_ROOT')
  process.exit(2)
}

const mainDir = path.join(detailRoot, relativePath, '主图')
const shadowsDir = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))
const bundle = await loadCalibratedShadowBundle(shadowsDir)
const prototypeConfig = resolveAnglePrototypeConfig(readAnglePrototypePluginConfigFromEnv())
const prototypeBank = prototypeConfig.referenceRoot === undefined
  ? undefined
  : await buildAnglePrototypeBank(prototypeConfig.referenceRoot)
const cutout = resolveCutoutClient({
  gatewayUrl: process.env.TOOLBOX_GATEWAY_URL,
  token: process.env.TOOLBOX_TOKEN,
})

for (const stem of stems) {
  const v1Path = path.join(mainDir, `${stem}.png`)
  const v1 = readFileSync(v1Path)
  const mask = await requestCutoutBytes(cutout, v1, `${stem}-diag.png`, relativePath, AbortSignal.timeout(120_000))
  const prototype = prototypeBank === undefined
    ? undefined
    : scorePrototypeMatch(await extractAnglePrototypeFeatures(v1), prototypeBank)
  const slots: Record<string, { ok: boolean; reason?: string }> = {}
  for (const slot of [1, 2, 3, 4]) {
    const result = await tryCompose(bundle, v1, mask, slot)
    slots[`slot${slot}`] = result.ok ? { ok: true } : { ok: false, reason: result.reason }
  }
  console.log(JSON.stringify({ stem, prototype, slots }, null, 2))
}
