#!/usr/bin/env node
/**
 * Static hang probe for ui-image2 G1/G2/G3 (no vitest, no monorepo suite).
 *
 * Exit 0 while the hang is still present in source (documents the bug).
 * Exit 1 once the product fix removes the hang markers — update this probe
 * in the same change that lands the fix.
 *
 * Acceptance sheet: .agents/qa/ui-image2-generate-pick-continue.zh.md
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '../../src/client')
const row = readFileSync(join(root, 'GenerateImageRow.tsx'), 'utf8')
const gallery = readFileSync(join(root, 'ImageGallery.tsx'), 'utf8')

const failures = []

// G1/G2: tool-card gallery never wires continue / useAsReference.
if (!row.includes('<ImageGallery gallery={gallery} loadImage={loadImage} t={t} />')) {
  failures.push('G1/G2 expected GenerateImageRow to call ImageGallery without continue props')
}
if (!gallery.includes('useGallerySelectionHost(ownerId, localSelected, false, undefined, t)')) {
  failures.push('G1 expected ImageGallery to register canContinue=false')
}
const toolGalleryFn = gallery.slice(
  gallery.indexOf('export function ImageGallery'),
  gallery.indexOf('export function tileSize'),
)
if (toolGalleryFn.includes('onUseAsReference')) {
  failures.push('G2 expected ImageGallery (tool card) not to pass onUseAsReference')
}

// G3: empty JSON args fall through to raw argsRaw as the title.
if (!row.includes('return newline === -1 ? argsRaw : argsRaw.slice(0, newline)')) {
  failures.push('G3 expected promptText to fall back to raw argsRaw (including "{}")')
}

if (failures.length > 0) {
  console.error('ui-image2 hang probe: product fix detected or source moved:')
  for (const line of failures) console.error(`- ${line}`)
  console.error('Update this probe together with the fix / acceptance sheet.')
  process.exit(1)
}

console.log('ui-image2 hang probe: G1/G2/G3 still present in source (hang confirmed).')
process.exit(0)
