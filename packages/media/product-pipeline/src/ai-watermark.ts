/**
 * Bottom-right 「AI 生成」mark on a published product-set image.
 *
 * The mark is drawn onto a copy. Callers publish that copy and leave staging
 * bytes unchanged, so a later restore publishes one mark. JPEG output uses
 * quality 100 and 4:4:4 sampling, at least the detail-page quality 95 and the
 * compose master quality 100. PNG stays lossless. A missing packaged face
 * rejects with `ProductFontError`.
 * @module @deepseek-ai/dsh-product-pipeline/ai-watermark
 */

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { PRODUCT_FONT_STACK, ProductFontError, renderProductSvg } from './product-font.ts'

/** Visible mark. One line, Medium weight. */
const WATERMARK_TEXT = 'AI 生成'

/** JPEG re-encode quality. Not below any published product-set JPEG. */
const JPEG_QUALITY = 100

/** Short-side fraction used for the em size, clamped to 14–64 px. */
const FONT_FRACTION = 0.03

/** Short-side fraction used for the right and bottom gaps, at least 8 px. */
const MARGIN_FRACTION = 0.02

const FONT_MIN = 14
const FONT_MAX = 64
const MARGIN_MIN = 8

/**
 * One image whose mark could not be drawn. The unpublished file is named so
 * the branch can report that image and still publish the others.
 */
export class AiWatermarkFailure extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param fileNames - deliverable file names that were not marked.
   * @param cause - renderer or encoder failure.
   */
  constructor(readonly fileNames: readonly string[], cause?: unknown) {
    let detail = 'watermark failed'
    if (cause instanceof Error) detail = cause.message
    else if (typeof cause === 'string') detail = cause
    super(`product-pipeline: AI watermark failed for ${fileNames.join(', ')}: ${detail}`, cause === undefined ? undefined : { cause })
    this.name = 'AiWatermarkFailure'
  }
}

/**
 * Em size and corner gap for an image whose short side is `shortSide`.
 * @param shortSide - smaller pixel edge.
 * @returns the mark's em size and the right and bottom gaps.
 */
export function aiWatermarkMetrics(shortSide: number): { readonly fontSize: number; readonly margin: number } {
  return {
    fontSize: Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(shortSide * FONT_FRACTION))),
    margin: Math.max(MARGIN_MIN, Math.round(shortSide * MARGIN_FRACTION)),
  }
}

/**
 * Draw the mark onto JPEG or PNG bytes and return the same format and pixel size.
 * @param input - encoded image bytes, or a filesystem path to read and leave unchanged.
 * @returns the marked image. JPEG stays JPEG and PNG stays PNG.
 * @throws {ProductFontError} when a packaged face is missing.
 * @throws {AiWatermarkFailure} when the bytes are not a JPEG or PNG, or drawing fails.
 */
export async function applyAiWatermark(input: Buffer | string): Promise<Buffer> {
  const label = typeof input === 'string' ? path.basename(input) : 'image'
  let bytes: Buffer
  try {
    bytes = typeof input === 'string' ? await readFile(input) : input
  } catch (error: unknown) {
    throw new AiWatermarkFailure([label], error)
  }
  try {
    return await draw(bytes)
  } catch (error: unknown) {
    if (error instanceof ProductFontError) throw error
    throw new AiWatermarkFailure([label], error)
  }
}

async function draw(bytes: Buffer): Promise<Buffer> {
  const meta = await sharp(bytes, { autoOrient: false, failOn: 'error' }).metadata()
  if (meta.format !== 'jpeg' && meta.format !== 'png') {
    throw /* plain-error: draw throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: AI watermark requires a JPEG or PNG')
  }
  /* v8 ignore start -- sharp metadata for a decoded JPEG or PNG includes both edges */
  if (meta.width < 1 || meta.height < 1) {
    throw /* plain-error: draw throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: AI watermark requires a JPEG or PNG')
  }
  /* v8 ignore stop */
  const width = meta.width
  const height = meta.height
  const { fontSize, margin } = aiWatermarkMetrics(Math.min(width, height))
  const strokeWidth = Math.max(1, Math.round(fontSize * 0.08))
  const overlay = await markOverlay(fontSize, strokeWidth)
  const overlayMeta = await sharp(overlay).metadata()
  /* v8 ignore start -- sharp metadata for a PNG it just encoded includes both edges */
  if (overlayMeta.width < 1 || overlayMeta.height < 1) {
    throw /* plain-error: draw throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: AI watermark overlay has no dimensions')
  }
  /* v8 ignore stop */
  const overlayWidth = overlayMeta.width
  const overlayHeight = overlayMeta.height
  const left = width - margin - overlayWidth
  const top = height - margin - overlayHeight
  if (left < 0 || top < 0) {
    throw /* plain-error: draw throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: AI watermark does not fit ${String(width)}×${String(height)}`)
  }
  const marked = sharp(bytes, { autoOrient: false, failOn: 'error' })
    .composite([{ input: overlay, left, top }])
  if (meta.format === 'jpeg') {
    return await marked.jpeg({ quality: JPEG_QUALITY, chromaSubsampling: '4:4:4', mozjpeg: false }).toBuffer()
  }
  return await marked.png().toBuffer()
}

/** Low-opacity mark with softened edges and a faint shadow toward the corner. */
async function markOverlay(fontSize: number, strokeWidth: number): Promise<Buffer> {
  const pad = strokeWidth + 4
  const svgWidth = fontSize * 6 + pad * 2
  const svgHeight = fontSize * 2 + pad * 2
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(svgWidth)}" height="${String(svgHeight)}">` +
    `<text x="${String(pad)}" y="${String(pad + fontSize)}" font-family="${PRODUCT_FONT_STACK}" font-weight="500" ` +
    `font-size="${String(fontSize)}" fill="#FFFFFF" fill-opacity="0.12" stroke="rgba(0,0,0,0.05)" ` +
    `stroke-width="${String(strokeWidth)}" stroke-linejoin="round" paint-order="stroke fill">${WATERMARK_TEXT}</text></svg>`
  const glyph = await sharp(await renderProductSvg(svg)).trim({ threshold: 1 }).png().toBuffer()
  const glyphMeta = await sharp(glyph).metadata()
  /* v8 ignore start -- sharp metadata for a PNG it just encoded includes both edges */
  if (glyphMeta.width < 1 || glyphMeta.height < 1) {
    throw /* plain-error: markOverlay throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: AI watermark text raster has no dimensions')
  }
  /* v8 ignore stop */
  const glyphWidth = glyphMeta.width
  const glyphHeight = glyphMeta.height
  const shadow = await softShadow(glyph)
  const canvasWidth = Math.max(glyphWidth, shadow.width) + 1
  const canvasHeight = Math.max(glyphHeight, shadow.height) + 1
  return await sharp({
    create: { width: canvasWidth, height: canvasHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([
    { input: shadow.png, left: 1, top: 1 },
    { input: glyph, left: 0, top: 0 },
  ]).blur(0.8).png().toBuffer()
}

/** Black copy of `glyph`'s alpha, softened by a one-pixel blur. */
async function softShadow(glyph: Buffer): Promise<{ readonly png: Buffer; readonly width: number; readonly height: number }> {
  const { data, info } = await sharp(glyph).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const pixels = Buffer.alloc(data.length)
  for (let index = 0; index < data.length; index += 4) {
    pixels[index + 3] = Math.round(data.readUInt8(index + 3) * 0.06)
  }
  const png = await sharp(pixels, { raw: { width: info.width, height: info.height, channels: 4 } }).blur(0.6).png().toBuffer()
  const meta = await sharp(png).metadata()
  /* v8 ignore start -- sharp metadata for a PNG it just encoded includes both edges */
  if (meta.width < 1 || meta.height < 1) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: AI watermark shadow has no dimensions')
  }
  /* v8 ignore stop */
  return { png, width: meta.width, height: meta.height }
}
