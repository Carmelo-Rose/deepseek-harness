/**
 * Export regression PNGs for 329a9997-slot3 gold standard.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { requestCutoutBytes, resolveCutoutClient } from '../src/cutout.ts'

function loadEnv(envPath: string): void {
  try {
    for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/u)) {
      const trimmed = line.trim()
      if (trimmed === '' || trimmed.startsWith('#')) continue
      const index = trimmed.indexOf('=')
      if (index < 0) continue
      const key = trimmed.slice(0, index).trim()
      if (process.env[key] === undefined) process.env[key] = trimmed.slice(index + 1).trim()
    }
  } catch { /* optional .env */ }
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

const reg = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5/regression', import.meta.url))
mkdirSync(reg, { recursive: true })
const v1Path = '/Volumes/picture/型麦-得物-品牌/【详情页】-待审/测试222/主图/329A9997_slot3.png'
const v1 = readFileSync(v1Path)
writeFileSync(path.join(reg, '329a9997-slot3-input.png'), v1)

const client = resolveCutoutClient({
  gatewayUrl: process.env.TOOLBOX_GATEWAY_URL,
  token: process.env.TOOLBOX_TOKEN,
})
const mask = await requestCutoutBytes(
  client,
  v1,
  '329A9997_slot3-whitefield-v1.png',
  'export9997',
  new AbortController().signal,
)
writeFileSync(path.join(reg, '329a9997-slot3-birefnet-mask.png'), mask)

for (const [src, dst] of [
  ['329a4391-slot3-product.png', '329a9997-slot3-product.png'],
  ['329a4391-slot3-ps-mask.png', '329a9997-slot3-ps-mask.png'],
  ['329a4391-slot3-shadow.png', '329a9997-slot3-shadow.png'],
  ['329a4391-slot3-preview.png', '329a9997-slot3-preview.png'],
] as const) {
  copyFileSync(path.join(reg, src), path.join(reg, dst))
}

for (const file of [
  '329a9997-slot3-input.png',
  '329a9997-slot3-birefnet-mask.png',
  '329a9997-slot3-product.png',
  '329a9997-slot3-ps-mask.png',
  '329a9997-slot3-shadow.png',
  '329a9997-slot3-preview.png',
] as const) {
  console.log(file, sha256(readFileSync(path.join(reg, file))))
}
