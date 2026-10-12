/**
 * Packaged Source Han Sans CN faces for product SVG rendering through sharp/Pango.
 * @module @deepseek-ai/dsh-product-pipeline/fonts
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import manifest from '../fonts/manifest.json' with { type: 'json' }

/** Family shared by Chinese, Latin, and numeric product copy. */
export const PRODUCT_FONT_FAMILY = 'Source Han Sans CN'

let ready: Promise<void> | undefined

async function registerFonts(): Promise<void> {
  // fontfile registers each face with the process-local Fontconfig used by SVG/Pango.
  for (const face of manifest.files) {
    const fontfile = fileURLToPath(new URL(`../fonts/${face.file}`, import.meta.url))
    const bytes = await readFile(fontfile)
    if (createHash('sha256').update(bytes).digest('hex') !== face.sha256) {
      throw new Error(`product-pipeline: packaged font checksum differs: ${face.file}`)
    }
    await sharp({ text: { text: '思源 ABC123', font: `${PRODUCT_FONT_FAMILY} 12`, fontfile, rgba: true } })
      .png().toBuffer()
  }
}

/**
 * Rasterize product copy after registering all packaged faces; no host font install is required.
 * @param svg - product SVG with Source Han Sans CN text.
 * @returns PNG pixels; rejects missing or changed font resources before rendering.
 */
export async function rasterizeProductSvg(svg: Buffer): Promise<Buffer> {
  ready ??= registerFonts()
  await ready
  // A distinct SVG stylesheet prevents reuse of loaders cached before font registration.
  return sharp(svg, { svg: { stylesheet: `text { font-family: "${PRODUCT_FONT_FAMILY}"; }` } }).png().toBuffer()
}
