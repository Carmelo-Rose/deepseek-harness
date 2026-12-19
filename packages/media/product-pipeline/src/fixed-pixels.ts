/**
 * Exact decoded-pixel checks for locally composed fixed artwork.
 * @module @deepseek-ai/dsh-product-pipeline/fixed-pixels
 */
import sharp from 'sharp'
import type { ProductParameterLayout } from './types.ts'

/** Pixel rectangle in a page's native dimensions. */
export interface ImageArea {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * Require positive integer rectangles contained by their page.
 * @param areas - editable pixel regions.
 * @param width - page width.
 * @param height - page height.
 * @param label - operation named in a failure.
 */
export function assertImageAreas(areas: readonly ImageArea[], width: number, height: number, label: string): void {
  for (const area of areas) {
    if (![area.left, area.top, area.width, area.height].every(Number.isInteger)
      || area.left < 0 || area.top < 0 || area.width <= 0 || area.height <= 0
      || area.left + area.width > width || area.top + area.height > height) {
      throw /* plain-error: assertImageAreas throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ${label} area exceeds page capacity`)
    }
  }
}

/**
 * Convert all five parameter value rows from the 790-pixel reference to native pixels.
 * @param layout - authored value-column geometry.
 * @param width - page width.
 * @returns the five rectangles used by the text renderer.
 */
export function parameterValueAreas(layout: ProductParameterLayout, width: number): ImageArea[] {
  const scale = width / 790
  return Array.from({ length: 5 }, (_, index) => ({
    left: Math.round(layout.left * scale), top: Math.round((layout.top + index * layout.rowHeight) * scale),
    width: Math.round(layout.width * scale), height: Math.round(layout.rowHeight * scale),
  }))
}

/**
 * Reject any change outside the declared editable rectangles, including alpha.
 * @param source - original page bytes.
 * @param rendered - composed page bytes.
 * @param mutableAreas - only regions allowed to change.
 * @param pageId - page identifier for failures.
 * @returns completion after every fixed pixel matches.
 */
export async function assertFixedPixels(
  source: Buffer, rendered: Buffer, mutableAreas: readonly ImageArea[], pageId: string,
): Promise<void> {
  const original = await sharp(source).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const result = await sharp(rendered).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = original.info
  if (result.info.width !== width || result.info.height !== height) {
    throw /* plain-error: assertFixedPixels throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: artwork size differs from page ${pageId}`)
  }
  assertImageAreas(mutableAreas, width, height, `page ${pageId}`)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mutableAreas.some(area => x >= area.left && x < area.left + area.width
        && y >= area.top && y < area.top + area.height)) continue
      const offset = (y * width + x) * 4
      if (original.data[offset] !== result.data[offset] || original.data[offset + 1] !== result.data[offset + 1]
        || original.data[offset + 2] !== result.data[offset + 2] || original.data[offset + 3] !== result.data[offset + 3]) {
        throw /* plain-error: assertFixedPixels throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: fixed pixels changed on page ${pageId}`)
      }
    }
  }
}

/**
 * Require opaque overlay pixels to retain the original page's RGB values.
 * @param source - original page bytes.
 * @param overlay - page with the editable product hole made transparent.
 * @param pageId - page identifier for failures.
 * @returns completion after every opaque overlay pixel matches.
 */
export async function assertOverlayPixels(source: Buffer, overlay: Buffer, pageId: string): Promise<void> {
  const original = await sharp(source).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const fixed = await sharp(overlay).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  if (original.info.width !== fixed.info.width || original.info.height !== fixed.info.height) {
    throw /* plain-error: assertOverlayPixels throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: overlay size differs from page ${pageId}`)
  }
  for (let offset = 0; offset < original.data.length; offset += 4) {
    if (fixed.data[offset + 3] !== 255) continue
    if (original.data[offset] !== fixed.data[offset] || original.data[offset + 1] !== fixed.data[offset + 1]
      || original.data[offset + 2] !== fixed.data[offset + 2] || original.data[offset + 3] !== 255) {
      throw /* plain-error: assertOverlayPixels throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: fixed pixels changed on page ${pageId}`)
    }
  }
}
