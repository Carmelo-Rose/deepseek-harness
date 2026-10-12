/**
 * Packaged Source Han Sans CN outlines for sharp SVG rendering without host font caches.
 * @module @deepseek-ai/dsh-product-pipeline/fonts
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { convertSVGTextToPath, GlobalFonts } from '@napi-rs/canvas'
import sharp from 'sharp'
import { z } from 'zod'
import { prepareProductSvg } from './product-svg.ts'

/** Family shared by Chinese, Latin, and numeric product copy. */
export const PRODUCT_FONT_FAMILY = 'Source Han Sans CN'

let ready: Promise<void> | undefined

const manifestSchema = z.object({
  files: z.array(z.object({ file: z.string().regex(/^SourceHanSansCN-(?:Regular|Medium|Bold)\.otf$/u),
    sha256: z.string().regex(/^[a-f\d]{64}$/u),
  })).length(3),
})

const RENDER_FONT_FAMILY = 'DSH Product Source CN'

async function registerFonts(): Promise<void> {
  const manifest = manifestSchema.parse(JSON.parse(await readFile(new URL('../fonts/manifest.json', import.meta.url), 'utf8')))
  for (const face of manifest.files) {
    const bytes = await readFile(new URL(`../fonts/${face.file}`, import.meta.url))
    if (createHash('sha256').update(bytes).digest('hex') !== face.sha256) {
      throw new Error(`product-pipeline: packaged font checksum differs: ${face.file}`)
    }
    if (GlobalFonts.register(bytes, RENDER_FONT_FAMILY) === null) {
      throw new Error(`product-pipeline: cannot register packaged font: ${face.file}`)
    }
  }
}

/**
 * Verify and load the required faces before any paid detail request.
 * @returns completion after registration; rejects missing or changed resources.
 */
export async function prepareProductFonts(): Promise<void> {
  ready ??= registerFonts()
  await ready
}

/**
 * Outline product copy with packaged faces, then rasterize through sharp; no host fonts are used.
 * @param svg - product SVG with Source Han Sans CN text.
 * @returns PNG pixels; rejects missing or changed font resources before rendering.
 */
export async function rasterizeProductSvg(svg: Buffer): Promise<Buffer> {
  const validated = prepareProductSvg(svg)
  await prepareProductFonts()
  const scoped = validated.replace(/font-family=(["'])Source Han Sans CN\1/gu,
    `font-family="${RENDER_FONT_FAMILY}"`)
    // Skia's SVG parser needs rgba() for the templates' eight-digit hex colours.
    .replace(/(fill|stroke|stop-color)="(#[a-f\d]{6})([a-f\d]{2})"/giu,
      (_match, paint: string, rgb: string, alpha: string) => {
        const channels = [1, 3, 5].map(offset => Number.parseInt(rgb.slice(offset, offset + 2), 16))
        return `${paint}="rgba(${channels.join(',')},${Number.parseInt(alpha, 16) / 255})"`
      })
  // Outlines keep librsvg/Pango's pre-registration font matches out of the rendered pixels.
  return sharp(convertSVGTextToPath(scoped)).png().toBuffer()
}
