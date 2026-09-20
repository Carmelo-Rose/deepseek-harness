/**
 * Helpers shared by more than one product-pipeline diagnostic script.
 *
 * These bodies used to be copied into each script; they live here once so the
 * duplication gate stays clean.
 * @module packages/media/product-pipeline/scripts/shared.ts
 */
import { createHash } from 'node:crypto'
import type { NormalizedBox } from '../src/calibrated-shadow.ts'

/**
 * Hex SHA-256 of a buffer, used to key the recorded gold regressions.
 * @param bytes - bytes to hash.
 * @returns lowercase hex digest.
 */
export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/**
 * Content type for an image extension the vision endpoints accept.
 * @param ext - extension including the leading dot; case-insensitive.
 * @returns the MIME type, defaulting to `image/jpeg` for anything else.
 */
export function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png': return 'image/png'
    case '.webp': return 'image/webp'
    default: return 'image/jpeg'
  }
}

/**
 * Bounding box of the opaque region of a square single-channel mask.
 *
 * Callers that treat an empty mask as an error check `width <= 0`; returning the
 * degenerate box instead of throwing lets both call styles share this helper.
 * @param data - raw mask bytes.
 * @param side - mask edge length in pixels.
 * @param channels - bytes per pixel in `data`.
 * @returns the normalized box, degenerate when no pixel passes the threshold.
 */
export function boxFromMask(data: Buffer, side: number, channels: number): NormalizedBox {
  let left = side
  let top = side
  let right = -1
  let bottom = -1
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      if (data[(y * side + x) * channels] < 128) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  return {
    left: left / side,
    top: top / side,
    width: (right - left + 1) / side,
    height: (bottom - top + 1) / side,
  }
}
