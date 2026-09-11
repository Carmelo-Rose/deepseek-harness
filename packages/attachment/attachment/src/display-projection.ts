/**
 * Pure display-variant policy derivation shared by the Session image read path
 * and its tests. @module @deepseek-ai/dsh-attachment/display-projection
 */

import type { ImageRequestPolicy } from './types.ts'

/**
 * Deployment-owned budget for the derived version a browser displays in tiles,
 * thumbnails, and gallery cells.
 *
 * The target is expressed on the shorter edge rather than as a total-pixel
 * budget: a long strip image is displayed at tile width down its whole length,
 * so a total-pixel budget would make it narrower the longer it is, and its text
 * unreadable. `maxPixels` then bounds the cases the short edge cannot bound —
 * panoramas whose short edge is already below the target.
 */
export interface ImageDisplayPolicy {
  /** Target pixels on the shorter intrinsic edge; smaller images are never enlarged. */
  shortEdge: number
  /** Total-pixel ceiling applied after the short-edge target. */
  maxPixels: number
  /** Encoded-byte target; the smallest quality-ladder output is kept when no quality fits. */
  maxBytes: number
}

/**
 * Derive the request policy that produces one image's display version.
 * @param source - intrinsic dimensions of the stored normalized image.
 * @param policy - deployment-owned display budget.
 * @returns the pixel and byte policy naming this attachment's display version.
 */
export function displayImagePolicy(
  source: { readonly width: number; readonly height: number },
  policy: ImageDisplayPolicy,
): ImageRequestPolicy {
  const scale = Math.min(1, policy.shortEdge / Math.min(source.width, source.height))
  const width = Math.max(1, Math.round(source.width * scale))
  const height = Math.max(1, Math.round(source.height * scale))
  return {
    maxPixels: Math.max(1, Math.min(width * height, policy.maxPixels)),
    maxBytes: policy.maxBytes,
  }
}
