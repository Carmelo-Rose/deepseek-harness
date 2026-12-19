/**
 * Local sharp composition: white masters, SKU plates, and 800×800 SKU deliverables.
 * @module @deepseek-ai/dsh-product-pipeline/compose
 */

import { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { RelativeBox } from './classify.ts'

const DELIVERABLE_ALPHA_FLOOR = 96
const DELIVERABLE_ALPHA_CEILING = 224
/** Hard silhouette for SKU; soft cutout halo would print as grey dirt on white. */
const SKU_ALPHA_THRESHOLD = 224
const SQUARE_CANVAS_SIZE = 800
const SQUARE_SKU_CROP_PADDING = 0.01
const SQUARE_SKU_FILL_RATIO = 0.94

/**
 * Flatten source pixels onto white using the cutout as alpha. Atomically replaces its JPEG master.
 * @param source - original raster path, or its bytes already read once (preferred on network drives: the
 *   several decodes below must not re-read a flaky share); composition is rejected if the cutout size differs.
 * @param cutout - RGBA cutout or standalone grayscale matte, same pixel size as the source.
 * @param output - JPEG path for the classification-safe master.
 * @returns RGBA foreground (source RGB + cutout alpha) for later SKU/main consumers.
 */
export async function composeWhiteMaster(source: string | Uint8Array, cutout: Buffer, output: string): Promise<Buffer> {
  const [sourceMeta, cutoutMeta] = await Promise.all([sharp(source).metadata(), sharp(cutout).metadata()])
  if (sourceMeta.width < 1 || sourceMeta.height < 1) {
    throw /* plain-error: composeWhiteMaster throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cannot read source image size')
  }
  if (cutoutMeta.width !== sourceMeta.width || cutoutMeta.height !== sourceMeta.height) {
    throw /* plain-error: composeWhiteMaster throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cutout size does not match the source; composition refused')
  }
  const [sourceRgb, alpha] = await Promise.all([
    sharp(source).removeAlpha().toColorspace('srgb').toBuffer(),
    cutoutMeta.hasAlpha
      ? sharp(cutout).extractChannel('alpha').toBuffer()
      : sharp(cutout).toColorspace('b-w').toBuffer(),
  ])
  const foreground = await sharp(sourceRgb).joinChannel(alpha).png().toBuffer()
  const master = await sharp({
    create: { width: sourceMeta.width, height: sourceMeta.height, channels: 3, background: '#ffffff' },
  })
    .composite([{ input: foreground, left: 0, top: 0 }])
    .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
    .toBuffer()
  await writeFileAtomic(output, master, { mode: 0o644 })
  return foreground
}

/**
 * Rebuild an RGBA foreground after changing only its alpha channel.
 * @param foreground - product raster.
 * @param transform - operation applied to the extracted alpha plane.
 * @returns PNG bytes with original RGB values and transformed alpha.
 */
async function transformForegroundAlpha(
  foreground: Buffer,
  transform: (alpha: Buffer) => Promise<Buffer>,
): Promise<Buffer> {
  const metadata = await sharp(foreground).metadata()
  if (!metadata.hasAlpha) return sharp(foreground).ensureAlpha().png().toBuffer()
  const [rgb, originalAlpha] = await Promise.all([
    sharp(foreground).removeAlpha().png().toBuffer(),
    sharp(foreground).extractChannel('alpha').png().toBuffer(),
  ])
  const alpha = await transform(originalAlpha)
  return sharp(rgb).joinChannel(alpha).png().toBuffer()
}

/**
 * Tighten the product matte by stretching alpha between floor and ceiling.
 * @param foreground - RGBA product layer.
 * @returns PNG with remapped alpha; RGB unchanged.
 */
export async function refineProductForeground(foreground: Buffer): Promise<Buffer> {
  return transformForegroundAlpha(foreground, alpha => sharp(alpha)
    .linear(
      255 / (DELIVERABLE_ALPHA_CEILING - DELIVERABLE_ALPHA_FLOOR),
      (-DELIVERABLE_ALPHA_FLOOR * 255) / (DELIVERABLE_ALPHA_CEILING - DELIVERABLE_ALPHA_FLOOR),
    )
    .png()
    .toBuffer())
}

/**
 * Keep only the high-confidence SKU silhouette (threshold 224).
 * @param foreground - RGBA product layer.
 * @returns PNG with binary alpha.
 */
export async function refineSkuForeground(foreground: Buffer): Promise<Buffer> {
  return transformForegroundAlpha(foreground, alpha => sharp(alpha).threshold(SKU_ALPHA_THRESHOLD).png().toBuffer())
}

/**
 * SKU foreground and crop box from a WhiteField-normalised plate plus a fresh matte.
 * The box is measured on this plate, not reused from the un-normalised white master.
 * @param field - whole-frame deshadowed plate.
 * @param cutout - matte of the plate (RGBA or grayscale), same size as `field`.
 * @returns thresholded foreground and relative product box.
 */
export async function composeSkuFromField(
  field: Buffer,
  cutout: Buffer,
): Promise<{ foreground: Buffer; box: RelativeBox }> {
  const [fieldMeta, cutoutMeta] = await Promise.all([sharp(field).metadata(), sharp(cutout).metadata()])
  if (fieldMeta.width < 1 || fieldMeta.height < 1) {
    throw /* plain-error: composeSkuFromField throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cannot read SKU field size')
  }
  if (cutoutMeta.width !== fieldMeta.width || cutoutMeta.height !== fieldMeta.height) {
    throw /* plain-error: composeSkuFromField throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: SKU cutout size does not match the field; composition refused')
  }
  const [rgb, matte] = await Promise.all([
    sharp(field).removeAlpha().toColorspace('srgb').png().toBuffer(),
    cutoutMeta.hasAlpha
      ? sharp(cutout).extractChannel('alpha').png().toBuffer()
      : sharp(cutout).toColorspace('b-w').png().toBuffer(),
  ])
  const alpha = await sharp(matte).threshold(SKU_ALPHA_THRESHOLD).png().toBuffer()
  const { data, info } = await sharp(alpha).raw().toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((data[(y * width + x) * channels] ?? 0) < 128) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  if (right < 0) throw /* plain-error: composeSkuFromField throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: SKU field has no product in the matte')
  return {
    foreground: await sharp(rgb).joinChannel(alpha).png().toBuffer(),
    box: {
      left: left / width,
      top: top / height,
      width: (right - left + 1) / width,
      height: (bottom - top + 1) / height,
    },
  }
}

async function cropBufferToBox(buffer: Buffer, box: RelativeBox, padding: number): Promise<Buffer> {
  const { width, height } = await sharp(buffer).metadata()
  if (width < 1 || height < 1) throw /* plain-error: cropBufferToBox throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cannot read white-master size')
  const left = Math.max(0, Math.round((box.left - padding) * width))
  const top = Math.max(0, Math.round((box.top - padding) * height))
  const right = Math.min(width, Math.round((box.left + box.width + padding) * width))
  const bottom = Math.min(height, Math.round((box.top + box.height + padding) * height))
  return sharp(buffer)
    .extract({ left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) })
    .png()
    .toBuffer()
}

/**
 * Centre the SKU article on an 800×800 white PNG. Main images never use this path.
 * @param source - RGBA foreground from {@link composeSkuFromField}.
 * @param box - relative crop box from the field matte.
 * @param output - destination PNG path.
 */
export async function composeSquareDeliverable(source: Buffer, box: RelativeBox, output: string): Promise<void> {
  const cropped = await cropBufferToBox(source, box, SQUARE_SKU_CROP_PADDING)
  const target = Math.round(SQUARE_CANVAS_SIZE * SQUARE_SKU_FILL_RATIO)
  const { data: resized, info } = await sharp(cropped)
    .resize(target, target, { fit: 'inside' })
    .png()
    .toBuffer({ resolveWithObject: true })
  const left = Math.round((SQUARE_CANVAS_SIZE - info.width) / 2)
  const top = Math.round((SQUARE_CANVAS_SIZE - info.height) / 2)
  await sharp({
    create: { width: SQUARE_CANVAS_SIZE, height: SQUARE_CANVAS_SIZE, channels: 3, background: '#ffffff' },
  })
    .composite([{ input: resized, left, top }])
    .removeAlpha()
    .png()
    .toFile(output)
}
