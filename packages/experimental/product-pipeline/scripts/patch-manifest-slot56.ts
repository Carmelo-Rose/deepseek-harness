/**
 * Merge slot 5/6 gold standards, presets, and regression rows into manifest.json.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { calibratedShadowManifestSha256 } from '../src/calibrated-shadow.ts'

const log = readFileSync('/tmp/slot56-export.log', 'utf8')
const jsonStart = log.indexOf('{\n  "goldReport"')
if (jsonStart < 0) throw new Error('slot56 export JSON not found in log')
const exportData = JSON.parse(log.slice(jsonStart)) as {
  goldReport: Array<{ id: string; productBox: Record<string, number> }>
  regressionHashes: Array<{ id: string; kind: string; file: string; sha256: string }>
}

const manifestPath = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5/manifest.json', import.meta.url))
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
  goldStandards: unknown[]
  presets: Array<{ id: string; whiteSamplePolicy: unknown }>
  regressionAssets: unknown[]
}

const slot5Golds = exportData.goldReport
  .filter(gold => gold.id.endsWith('-slot5'))
  .map(gold => ({
    id: gold.id,
    psdPath: 'gold-psd/329a8208.psd',
    sourcePsdPath: `${gold.id}/whitefield-v1/birefnet-product-box`,
    psdSha256: 'bdbc457ab13b94e591d9df676fe30f34cb7af59502cb4b06ab7d3dcff3c67b2c',
    layerNames: { product: '商品', shadow: '商品阴影', background: '白色背景' },
    productBox: gold.productBox,
  }))
const slot6Golds = exportData.goldReport
  .filter(gold => gold.id.endsWith('-slot6'))
  .map(gold => ({
    id: gold.id,
    psdPath: 'gold-psd/329a8209.psd',
    sourcePsdPath: `${gold.id}/whitefield-v1/birefnet-product-box`,
    psdSha256: 'a946dab8591b8eda8c6d81f75465aa068acdd88d77c73c0109a9b798fc7a50f1',
    layerNames: { product: '帽子', shadow: '帽子阴影', background: '图层 3' },
    productBox: gold.productBox,
  }))
manifest.goldStandards.push(...slot5Golds, ...slot6Golds)

const whiteSamplePolicy = manifest.presets.find(preset => preset.id === 'hat-angle-slot-1')?.whiteSamplePolicy
if (whiteSamplePolicy === undefined) throw new Error('hat-angle-slot-1 whiteSamplePolicy missing')

manifest.presets.push(
  {
    id: 'hat-angle-slot-5',
    angleSlot: 5,
    humanAngleLabel: '右侧主图斜视角',
    approved: true,
    roi: { x: 0, y: 480, width: 800, height: 320 },
    goldStandardIds: slot5Golds.map(gold => gold.id),
    releaseState: 'approved',
    publicationAllowed: true,
    whiteSamplePolicy,
  },
  {
    id: 'hat-angle-slot-6',
    angleSlot: 6,
    humanAngleLabel: '右斜视角',
    approved: true,
    roi: { x: 0, y: 277, width: 800, height: 569 },
    goldStandardIds: slot6Golds.map(gold => gold.id),
    releaseState: 'approved',
    publicationAllowed: true,
    whiteSamplePolicy,
  },
)

manifest.regressionAssets.push(...exportData.regressionHashes)
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
const bytes = readFileSync(manifestPath)
console.log(calibratedShadowManifestSha256(bytes))
