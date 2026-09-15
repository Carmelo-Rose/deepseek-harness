/**
 * Helpers shared by more than one product-pipeline diagnostic script.
 *
 * These bodies used to be copied into each script; they live here once so the
 * duplication gate stays clean.
 * @module packages/media/product-pipeline/scripts/shared.ts
 */
import { createHash } from 'node:crypto'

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
