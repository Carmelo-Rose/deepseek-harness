/**
 * White-padding geometry for fixed masters sent to a standard image-generation ratio.
 * @module @deepseek-ai/dsh-product-pipeline/reference-frame
 */
import sharp from 'sharp'
import { ASPECT_RATIOS } from '@deepseek-ai/dsh-image-generation'
import type { AspectRatio } from '@deepseek-ai/dsh-image-generation'
import type { ImageArea } from './fixed-pixels.ts'

/** A standard-ratio canvas and the original page's unscaled rectangle inside it. */
export interface MasterReferenceFrame {
  readonly width: number
  readonly height: number
  readonly aspectRatio: AspectRatio
  readonly page: ImageArea
}

function ratioValue(aspectRatio: AspectRatio): number {
  const parts = aspectRatio.split(':')
  return Number(parts[0]) / Number(parts[1])
}

/**
 * Select the nearest supported ratio without changing the page dimensions.
 * @param width - original pixel width.
 * @param height - original pixel height.
 * @returns the closest supported ratio tag.
 */
export function nearestAspectRatio(width: number, height: number): AspectRatio {
  const target = width / height
  return ASPECT_RATIOS.reduce((best, current) =>
    Math.abs(ratioValue(current) - target) < Math.abs(ratioValue(best) - target) ? current : best)
}

/**
 * Add the least symmetric padding needed for a selected standard ratio, rounded up to whole pixels.
 * @param width - original page width.
 * @param height - original page height.
 * @param aspectRatio - ratio requested from the image vendor.
 * @returns canvas and page dimensions with at most one pixel of ratio rounding; odd padding goes on the right or bottom.
 */
export function masterReferenceFrame(width: number, height: number, aspectRatio: AspectRatio): MasterReferenceFrame {
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw /* plain-error: masterReferenceFrame throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: master page dimensions must be positive integers')
  }
  const ratio = ratioValue(aspectRatio)
  const canvasWidth = Math.max(width, Math.ceil(height * ratio))
  const canvasHeight = Math.max(height, Math.ceil(width / ratio))
  return { width: canvasWidth, height: canvasHeight, aspectRatio,
    page: { left: Math.floor((canvasWidth - width) / 2), top: Math.floor((canvasHeight - height) / 2), width, height } }
}

/**
 * Pad the master with white pixels while preserving its original dimensions and contents.
 * @param master - original master bytes.
 * @param frame - canvas calculated from the original page dimensions.
 * @returns the padded reference as a lossless PNG; rejects a master of a different size.
 */
export async function padMasterReference(master: Buffer, frame: MasterReferenceFrame): Promise<Buffer> {
  const meta = await sharp(master).metadata()
  if (meta.width !== frame.page.width || meta.height !== frame.page.height) {
    throw /* plain-error: padMasterReference throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: master size differs from its reference frame')
  }
  return await sharp(master).extend({
    left: frame.page.left, top: frame.page.top,
    right: frame.width - frame.page.width - frame.page.left,
    bottom: frame.height - frame.page.height - frame.page.top,
    background: '#ffffff',
  }).png().toBuffer()
}

/**
 * Map the returned standard-ratio image to its reference canvas, then remove only the authored padding.
 * @param generated - vendor image bytes.
 * @param frame - the same canvas used to pad the master reference.
 * @returns the original page rectangle as a lossless PNG; only rounding within one pixel is mapped to the exact canvas before cropping.
 */
export async function restoreMasterPage(generated: Buffer, frame: MasterReferenceFrame): Promise<Buffer> {
  const meta = await sharp(generated).metadata()
  const ratio = ratioValue(frame.aspectRatio)
  if (Math.abs(meta.width - meta.height * ratio) > Math.max(1, ratio)) {
    throw /* plain-error: restoreMasterPage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: generated image ratio differs from the padded master canvas')
  }
  return await sharp(generated).resize(frame.width, frame.height, { fit: 'fill' }).extract(frame.page).png().toBuffer()
}
