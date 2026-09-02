/**
 * Run Ark angle vision for every `原图` frame in one product folder (no Comfy/cutout/compose).
 * Usage from repo root:
 *   node --import tsx/esm packages/experimental/product-pipeline/scripts/run-angle-vision-only.ts 123
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseAngleFromFilename, resolveProductAngleAsync } from '../src/angle-resolve.ts'
import {
  readAnglePrototypePluginConfigFromEnv,
  resolveAnglePrototypeConfig,
} from '../src/angle-reference.ts'
import { buildAnglePrototypeBank } from '../src/angle-prototype.ts'
import {
  DEFAULT_ANGLE_VISION_BASE_URL,
  DEFAULT_ANGLE_VISION_MODEL,
  DEFAULT_ANGLE_VISION_TIMEOUT_MS,
  readAngleVisionPluginConfigFromEnv,
  resolveAngleVisionApiKey,
} from '../src/vision-angle.ts'

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp'])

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

function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png': return 'image/png'
    case '.webp': return 'image/webp'
    default: return 'image/jpeg'
  }
}

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

const relativePath = process.argv[2]
if (relativePath === undefined || relativePath.length === 0) {
  console.error('usage: run-angle-vision-only.ts <relativePath>')
  process.exit(2)
}

const sourceRoot = process.env.PRODUCT_SOURCE_ROOT
if (sourceRoot === undefined) {
  console.error('missing PRODUCT_SOURCE_ROOT')
  process.exit(2)
}

const yuanTuDir = path.join(sourceRoot, relativePath, '原图')
if (!existsSync(yuanTuDir)) {
  console.error(`missing 原图 directory: ${yuanTuDir}`)
  process.exit(2)
}

const envConfig = readAngleVisionPluginConfigFromEnv()
const prototypeConfig = resolveAnglePrototypeConfig(readAnglePrototypePluginConfigFromEnv())
const vision = {
  enabled: envConfig.angleVisionEnabled,
  baseUrl: envConfig.angleVisionBaseUrl ?? DEFAULT_ANGLE_VISION_BASE_URL,
  model: envConfig.angleVisionModel ?? DEFAULT_ANGLE_VISION_MODEL,
  apiKeyEnv: envConfig.angleVisionApiKeyEnv,
  minConfidence: 0.7,
  timeoutMs: envConfig.angleVisionTimeoutMs ?? DEFAULT_ANGLE_VISION_TIMEOUT_MS,
}

const apiKey = resolveAngleVisionApiKey(vision)
if (!prototypeConfig.enabled && (!vision.enabled || apiKey === undefined)) {
  console.error('angle classifiers disabled: set PRODUCT_ANGLE_REFERENCE_ROOT and/or ARK_API_KEY')
  process.exit(2)
}

const prototypeBank = prototypeConfig.enabled && prototypeConfig.referenceRoot !== undefined
  ? await buildAnglePrototypeBank(prototypeConfig.referenceRoot)
  : undefined

const files = readdirSync(yuanTuDir)
  .filter(name => IMAGE_EXT.has(path.extname(name).toLowerCase()))
  .sort((a, b) => a.localeCompare(b, 'zh-CN'))

const results: unknown[] = []
const started = Date.now()

for (const name of files) {
  const stem = path.basename(name, path.extname(name))
  const filePath = path.join(yuanTuDir, name)
  const fromFilename = parseAngleFromFilename(stem, name)
  const frameStarted = Date.now()

  if (fromFilename !== undefined) {
    results.push({
      file: name,
      skipped: true,
      reason: 'filename-annotation',
      angleSlot: fromFilename.slot,
      label: fromFilename.label,
      wallMs: Date.now() - frameStarted,
    })
    continue
  }

  const imageBytes = readFileSync(filePath)
  const resolved = await resolveProductAngleAsync(
    { masterPath: filePath, stem, originalName: name },
    {
      ...(prototypeBank !== undefined
        ? { prototype: { config: prototypeConfig, bank: prototypeBank } }
        : {}),
      ...(vision.enabled && apiKey !== undefined ? { vision } : {}),
      imageBytes,
      mimeType: mimeForExt(path.extname(name)),
    },
  )
  results.push({
    file: name,
    skipped: false,
    wallMs: Date.now() - frameStarted,
    ...resolved,
  })
}

console.log(JSON.stringify({
  kind: 'product-pipeline.angle-classification-only',
  relativePath,
  prototype: prototypeConfig.enabled
    ? { referenceRoot: prototypeConfig.referenceRoot, referenceCount: prototypeBank?.referenceCount }
    : { enabled: false },
  ark: vision.enabled ? { model: vision.model, baseUrl: vision.baseUrl } : { enabled: false },
  fileCount: files.length,
  classifiedCount: results.filter(row => (row as { skipped?: boolean }).skipped !== true).length,
  wallMs: Date.now() - started,
  results,
}, null, 2))
