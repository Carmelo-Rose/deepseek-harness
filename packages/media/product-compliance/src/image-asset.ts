/** Shared image-asset construction for collectors that decode downloaded bytes. */
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { ComplianceAsset, ComplianceAssetId, CompliancePart } from './types.ts'

/** Identity and source fields a collector records before downloading an image. */
export interface ImageAssetSource {
  readonly id: ComplianceAssetId
  /** Collector-relative path before the decoded extension is appended. */
  readonly relativePath: string
  readonly part: CompliancePart
  readonly sourceUrl: string
}

/** Sharp metadata fields that decide display dimensions. */
export interface ImageDisplayMetadata {
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly orientation?: number | undefined
}

/**
 * Build one downloaded image asset with orientation-corrected display dimensions.
 * @param source - Identity and source fields recorded before the download.
 * @param relativePath - Stored path including the decoded extension.
 * @param file - Saved attachment for the downloaded bytes.
 * @param mediaType - Accepted media type decoded from the same bytes.
 * @param metadata - Sharp metadata read from the same bytes.
 * @returns The image asset; EXIF orientations 5-8 swap the display width and height.
 */
export function imageAsset(
  source: ImageAssetSource,
  relativePath: string,
  file: FileAttachmentRef,
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp',
  metadata: ImageDisplayMetadata,
): ComplianceAsset {
  const rotated = metadata.orientation !== undefined && [5, 6, 7, 8].includes(metadata.orientation)
  return { ...source, relativePath, kind: 'image', file, mediaType,
    width: rotated ? metadata.height : metadata.width, height: rotated ? metadata.width : metadata.height }
}
