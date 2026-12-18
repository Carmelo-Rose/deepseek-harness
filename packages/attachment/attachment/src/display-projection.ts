/**
 * Pure display-variant policy derivation shared by the Session image read path
 * and its tests. @module @deepseek-ai/dsh-attachment/display-projection
 */

import { requestImageDimensions } from './request-projection.ts'
import type { ImageRequestTarget } from './types.ts'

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
 * Derive the request target that produces one image's display version.
 * @param source - intrinsic dimensions of the stored normalized image.
 * @param policy - deployment-owned display budget.
 * @returns the pixel and byte target naming this attachment's display version.
 */
export function displayImageTarget(
  source: { readonly width: number; readonly height: number },
  policy: ImageDisplayPolicy,
): ImageRequestTarget {
  const shortest = Math.min(source.width, source.height)
  const scale = shortest > 0 ? Math.min(1, policy.shortEdge / shortest) : 1
  const width = Math.max(1, Math.round(source.width * scale))
  const height = Math.max(1, Math.round(source.height * scale))
  // The short-edge target leaves a panorama's total pixels unbounded, so the
  // ceiling is applied with the same aspect-preserving geometry model routes use.
  const bounded = requestImageDimensions(width, height, policy.maxPixels)
  return { width: bounded.width, height: bounded.height, maxImageBytes: policy.maxBytes, imageTargetBytes: policy.maxBytes }
}
