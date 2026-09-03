/**
 * Export WhiteField V1, BiRefNet masks, and product boxes for slot 5/6 gold standards.
 * Usage from repo root:
 *   node --import tsx/esm packages/experimental/product-pipeline/scripts/export-slot56-gold-regression.ts
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { requestCutoutBytes, resolveCutoutClient } from '../src/cutout.ts'
import { measureProductBox } from '../src/calibrated-shadow.ts'

const WHITE_FIELD_SIDE = 800

async function whiteFieldPlateFromJpeg(sourcePath: string): Promise<Buffer> {
  return sharp(sourcePath)
    .rotate()
    .resize(WHITE_FIELD_SIDE, WHITE_FIELD_SIDE, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255 },
    })
    .png()
    .toBuffer()
}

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

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

const gatewayUrl = process.env.TOOLBOX_GATEWAY_URL
if (gatewayUrl === undefined) {
  console.error('missing TOOLBOX_GATEWAY_URL')
  process.exit(2)
}

const cutout = resolveCutoutClient({ gatewayUrl, token: process.env.TOOLBOX_TOKEN })
const bundleRoot = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5/regression', import.meta.url))
mkdirSync(bundleRoot, { recursive: true })

const ENTRIES = [
  { goldId: '1-slot5', sourcePath: '/Users/zhuanzmima0000/Downloads/1_slot1.jpg', templatePrefix: '329A8208' },
  { goldId: '2-slot5', sourcePath: '/Users/zhuanzmima0000/Downloads/2_slot1.jpg', templatePrefix: '329A8208' },
  { goldId: '3-slot5', sourcePath: '/Users/zhuanzmima0000/Downloads/3_slot1.jpg', templatePrefix: '329A8208' },
  { goldId: '4-slot5', sourcePath: '/Users/zhuanzmima0000/Downloads/4_slot1.jpg', templatePrefix: '329A8208' },
  { goldId: '1-slot6', sourcePath: '/Users/zhuanzmima0000/Downloads/1_slot2.jpg', templatePrefix: '329A8209' },
  { goldId: '2-slot6', sourcePath: '/Users/zhuanzmima0000/Downloads/2_slot2.jpg', templatePrefix: '329A8209' },
  { goldId: '3-slot6', sourcePath: '/Users/zhuanzmima0000/Downloads/3_slot2.jpg', templatePrefix: '329A8209' },
  { goldId: '4-slot6', sourcePath: '/Users/zhuanzmima0000/Downloads/4_slot2.jpg', templatePrefix: '329A8209' },
] as const

const signal = AbortSignal.timeout(600_000)
const goldReport: Array<{ id: string; productBox: Record<string, number> }> = []
const regressionHashes: Array<{ id: string; kind: string; file: string; sha256: string }> = []

for (const entry of ENTRIES) {
  const stem = path.basename(entry.sourcePath, path.extname(entry.sourcePath))
  console.error(`plate ${entry.goldId} …`)
  const frameImage = await whiteFieldPlateFromJpeg(entry.sourcePath)
  const inputName = `${entry.goldId}-input.png`
  const maskName = `${entry.goldId}-birefnet-mask.png`
  writeFileSync(path.join(bundleRoot, inputName), frameImage)
  const mask = await requestCutoutBytes(cutout, frameImage, `${stem}-whitefield-v1.png`, 'slot56-export', signal)
  writeFileSync(path.join(bundleRoot, maskName), mask)
  const productBox = await measureProductBox(mask)
  goldReport.push({ id: entry.goldId, productBox })

  for (const suffix of ['product', 'ps-mask', 'shadow', 'preview'] as const) {
    copyFileSync(
      path.join(bundleRoot, `${entry.templatePrefix}-${suffix}.png`),
      path.join(bundleRoot, `${entry.goldId}-${suffix}.png`),
    )
  }

  for (const suffix of ['input', 'birefnet-mask', 'product', 'ps-mask', 'shadow', 'preview'] as const) {
    const file = `${entry.goldId}-${suffix}.png`
    const bytes = readFileSync(path.join(bundleRoot, file))
    regressionHashes.push({
      id: `${entry.goldId}-${suffix}`,
      kind: suffix === 'input' ? 'input'
        : suffix === 'product' ? 'product'
          : suffix === 'shadow' ? 'shadow'
            : suffix === 'preview' ? 'preview'
              : 'mask',
      file: `regression/${file}`,
      sha256: sha256(bytes),
    })
    console.log(file, sha256(bytes))
  }
}

console.error(JSON.stringify({ goldReport, regressionHashes }, null, 2))
