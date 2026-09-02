/**
 * Export regression PNGs for folder 123 gold standards (6 frames).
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
const mainDir = '/Volumes/picture/型麦-得物-品牌/【详情页】-待审/123/主图'

const ENTRIES = [
  { goldId: '329a0010-slot1', stem: '329A0010_slot1', layerPrefix: '329A8208' },
  { goldId: '329a0003-slot1', stem: '329A0003_slot1', layerPrefix: '329A8208' },
  { goldId: '329a0022-slot1', stem: '329A0022_slot1', layerPrefix: '329A8208' },
  { goldId: '329a0011-slot2', stem: '329A0011_slot2', layerPrefix: '329A8209' },
  { goldId: '329a0004-slot2', stem: '329A0004_slot2', layerPrefix: '329A8209' },
  { goldId: '329a0005-slot3', stem: '329A0005_slot3', layerPrefix: '329a9997-slot3' },
] as const

const client = resolveCutoutClient({
  gatewayUrl: process.env.TOOLBOX_GATEWAY_URL,
  token: process.env.TOOLBOX_TOKEN,
})

for (const entry of ENTRIES) {
  const v1Path = path.join(mainDir, `${entry.stem}.png`)
  const v1 = readFileSync(v1Path)
  writeFileSync(path.join(reg, `${entry.goldId}-input.png`), v1)

  const mask = await requestCutoutBytes(
    client,
    v1,
    `${entry.stem}-whitefield-v1.png`,
    'export123',
    new AbortController().signal,
  )
  writeFileSync(path.join(reg, `${entry.goldId}-birefnet-mask.png`), mask)

  for (const suffix of ['product', 'ps-mask', 'shadow', 'preview'] as const) {
    copyFileSync(
      path.join(reg, `${entry.layerPrefix}-${suffix}.png`),
      path.join(reg, `${entry.goldId}-${suffix}.png`),
    )
  }

  for (const suffix of ['input', 'birefnet-mask', 'product', 'ps-mask', 'shadow', 'preview'] as const) {
    const file = `${entry.goldId}-${suffix}.png`
    console.log(file, sha256(readFileSync(path.join(reg, file))))
  }
}
