/**
 * Benchmark prototype matching and Ark vision on a labelled reference corpus or product folder.
 * Usage from repo root:
 *   node --import tsx/esm packages/experimental/product-pipeline/scripts/benchmark-angle-classification.ts
 *   node --import tsx/esm packages/experimental/product-pipeline/scripts/benchmark-angle-classification.ts --eval 123
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseAngleFromFilename } from '../src/angle-resolve.ts'
import {
  readAnglePrototypePluginConfigFromEnv,
  resolveAnglePrototypeConfig,
} from '../src/angle-reference.ts'
import {
  buildAnglePrototypeBank,
  extractAnglePrototypeFeatures,
  scorePrototypeMatch,
} from '../src/angle-prototype.ts'
import {
  DEFAULT_ANGLE_VISION_BASE_URL,
  DEFAULT_ANGLE_VISION_MODEL,
  DEFAULT_ANGLE_VISION_TIMEOUT_MS,
  classifyProductAngleVision,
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

interface LabelledImage {
  readonly filePath: string
  readonly fileName: string
  readonly expectedSlot?: number
  readonly expectedLabel?: string
}

function listReferenceCorpus(referenceRoot: string): LabelledImage[] {
  const images: LabelledImage[] = []
  for (const slot of [1, 2, 3, 4]) {
    const dir = path.join(referenceRoot, `slot${slot}`)
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir).sort((a, b) => a.localeCompare(b, 'zh-CN'))) {
      if (!IMAGE_EXT.has(path.extname(name).toLowerCase())) continue
      images.push({
        filePath: path.join(dir, name),
        fileName: name,
        expectedSlot: slot,
      })
    }
  }
  return images
}

function listEvalFolder(sourceRoot: string, relativePath: string): LabelledImage[] {
  const yuanTuDir = path.join(sourceRoot, relativePath, '原图')
  if (!existsSync(yuanTuDir)) {
    throw new Error(`missing 原图 directory: ${yuanTuDir}`)
  }
  return readdirSync(yuanTuDir)
    .filter(name => IMAGE_EXT.has(path.extname(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))
    .map((name) => {
      const stem = path.basename(name, path.extname(name))
      const parsed = parseAngleFromFilename(stem, name)
      return {
        filePath: path.join(yuanTuDir, name),
        fileName: name,
        expectedSlot: parsed?.slot,
        expectedLabel: parsed?.label,
      }
    })
}

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

const evalArgIndex = process.argv.indexOf('--eval')
const evalFolder = evalArgIndex >= 0 ? process.argv[evalArgIndex + 1] : undefined
const prototypeConfig = resolveAnglePrototypeConfig(readAnglePrototypePluginConfigFromEnv())
const referenceRoot = prototypeConfig.referenceRoot
if (referenceRoot === undefined) {
  console.error('missing PRODUCT_ANGLE_REFERENCE_ROOT')
  process.exit(2)
}

const visionEnv = readAngleVisionPluginConfigFromEnv()
const vision = {
  enabled: visionEnv.angleVisionEnabled,
  baseUrl: visionEnv.angleVisionBaseUrl ?? DEFAULT_ANGLE_VISION_BASE_URL,
  model: visionEnv.angleVisionModel ?? DEFAULT_ANGLE_VISION_MODEL,
  apiKeyEnv: visionEnv.angleVisionApiKeyEnv,
  minConfidence: 0.7,
  timeoutMs: visionEnv.angleVisionTimeoutMs ?? DEFAULT_ANGLE_VISION_TIMEOUT_MS,
}
const arkKey = resolveAngleVisionApiKey(vision)
const runArk = process.argv.includes('--ark') && vision.enabled && arkKey !== undefined

const started = Date.now()
const bank = await buildAnglePrototypeBank(referenceRoot)
const corpus = listReferenceCorpus(referenceRoot)
const evalImages = evalFolder !== undefined
  ? listEvalFolder(process.env.PRODUCT_SOURCE_ROOT ?? '', evalFolder)
  : corpus

type Row = {
  file: string
  expectedSlot?: number
  prototypeSlot?: number
  prototypeScore?: number
  prototypeMargin?: number
  arkSlot?: number
  arkConfidence?: number
  prototypeCorrect?: boolean
  arkCorrect?: boolean
}

const rows: Row[] = []
let prototypeScored = 0
let prototypeCorrect = 0
let arkScored = 0
let arkCorrect = 0

for (const image of evalImages) {
  const bytes = await readFile(image.filePath)
  const feature = await extractAnglePrototypeFeatures(bytes)
  const scored = scorePrototypeMatch(feature, bank)
  const prototypeSlot = scored.topSlot
  const prototypeScore = prototypeSlot === undefined ? undefined : scored.scores[prototypeSlot]
  const row: Row = {
    file: image.fileName,
    expectedSlot: image.expectedSlot,
    prototypeSlot,
    prototypeScore,
    prototypeMargin: scored.margin,
  }
  if (image.expectedSlot !== undefined && prototypeSlot !== undefined) {
    prototypeScored += 1
    const correct = prototypeSlot === image.expectedSlot
    if (correct) prototypeCorrect += 1
    row.prototypeCorrect = correct
  }

  if (runArk) {
    const ark = await classifyProductAngleVision(
      vision,
      arkKey,
      bytes,
      mimeForExt(path.extname(image.fileName)),
      AbortSignal.timeout(vision.timeoutMs),
    )
    row.arkSlot = ark.angleSlot
    row.arkConfidence = ark.confidence
    if (image.expectedSlot !== undefined && ark.angleSlot !== undefined) {
      arkScored += 1
      const correct = ark.angleSlot === image.expectedSlot
      if (correct) arkCorrect += 1
      row.arkCorrect = correct
    }
  }

  rows.push(row)
}

console.log(JSON.stringify({
  kind: 'product-pipeline.angle-classification-benchmark',
  referenceRoot,
  referenceCount: bank.referenceCount,
  evalFolder: evalFolder ?? 'reference-corpus',
  evalCount: evalImages.length,
  prototype: {
    minMargin: prototypeConfig.minMargin,
    minSimilarity: prototypeConfig.minSimilarity,
  },
  ark: runArk ? { model: vision.model, baseUrl: vision.baseUrl } : { skipped: true },
  accuracy: {
    prototype: prototypeScored > 0
      ? { scored: prototypeScored, correct: prototypeCorrect, rate: prototypeCorrect / prototypeScored }
      : undefined,
    ark: arkScored > 0
      ? { scored: arkScored, correct: arkCorrect, rate: arkCorrect / arkScored }
      : undefined,
  },
  wallMs: Date.now() - started,
  rows,
}, null, 2))
