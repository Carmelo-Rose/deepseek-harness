/**
 * Export WhiteField V1 + BiRefNet mask PNGs for 测试222 slot3/slot4 gold expansion.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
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

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))
loadEnv('D:/hyk_sort/apps/deepseek-harness/.env')

const client = resolveCutoutClient({
  gatewayUrl: process.env.TOOLBOX_GATEWAY_URL,
  token: process.env.TOOLBOX_TOKEN,
})
const gatewayBase = process.env.PRODUCT_GATEWAY_FILES
  ?? 'D:/hyk_sort/workspace/workbench-prod/gateway/data/files/'
const bundleRoot = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5/regression', import.meta.url))
mkdirSync(bundleRoot, { recursive: true })

const exports = [
  {
    id: '329a4391-slot3',
    v1Rel: '1dbfcdc49b55/329A4391_slot3-whitefield-v1.png',
    stem: '329A4391_slot3',
  },
  {
    id: '329a4493-slot4',
    v1Rel: '3a462f3b1ec1/329A4493_slot4-whitefield-v1.png',
    stem: '329A4493_slot4',
  },
] as const

for (const item of exports) {
  const v1 = readFileSync(path.join(gatewayBase, item.v1Rel))
  const inputName = `${item.id}-input.png`
  const maskName = `${item.id}-birefnet-mask.png`
  writeFileSync(path.join(bundleRoot, inputName), v1)
  const mask = await requestCutoutBytes(
    client,
    v1,
    `${item.stem}-whitefield-v1.png`,
    'diag222',
    new AbortController().signal,
  )
  writeFileSync(path.join(bundleRoot, maskName), mask)
  console.log(`wrote ${inputName} (${v1.length}) ${maskName} (${mask.length})`)
}
