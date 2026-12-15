/**
 * `MediaLibrarySource` provider seam and shared media classification helpers.
 * @module @deepseek-ai/dsh-media-library/src/source
 */

import path from 'node:path'
import type {
  MediaAssetId,
  MediaAssetKind,
  MediaAssetRecord,
  MediaBrowseRequest,
  MediaBrowseResult,
  MediaListQuery,
  MediaListResult,
  MediaSourceInfo,
} from './types.ts'

/** Resolved byte-backed content descriptor returned by a source for HTTP delivery. */
export interface MediaContentStreamTarget {
  readonly mediaType: string
  readonly filename: string
  readonly version: string
  readonly hostPath?: string
  readonly readBytes?: (signal?: AbortSignal) => Promise<Uint8Array>
}

/** Asset metadata and byte target resolved from one source observation. */
export interface MediaAssetWithContent {
  readonly asset: MediaAssetRecord
  readonly content: MediaContentStreamTarget
}

/** Provider interface for any registered media library source (personal, readonly dir, future team/plugin). */
export interface MediaLibrarySource {
  /** Public descriptor and live availability of this source. */
  info(): MediaSourceInfo
  /** Optional indexed listing for flat queryable sources. */
  list?(query: MediaListQuery): Promise<MediaListResult>
  /** Optional hierarchical browsing for directory-backed sources. */
  browse?(request: MediaBrowseRequest): Promise<MediaBrowseResult>
  /** Fetch a single asset record by ID. */
  get(id: MediaAssetId): Promise<MediaAssetRecord | undefined>
  /**
   * Fetch the asset record and content target from one source observation.
   * Filesystem-backed sources use this to keep their version and target aligned.
   * @param id - source asset ID.
   * @returns asset metadata and content target from one observation, or undefined when the source cannot resolve the asset.
   */
  getWithContent?(id: MediaAssetId): Promise<MediaAssetWithContent | undefined>
  /** Resolve a host file path or byte reader for HTTP streaming or import. */
  resolveContent?(id: MediaAssetId): Promise<MediaContentStreamTarget | undefined>
}

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
}

const VIDEO_EXTENSIONS: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
}

const AUDIO_EXTENSIONS: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
}

/** Filename extensions accepted by media-library directory indexes. */
export const MEDIA_LIBRARY_EXTENSIONS: readonly string[] = Object.freeze([
  ...Object.keys(IMAGE_EXTENSIONS),
  ...Object.keys(VIDEO_EXTENSIONS),
  ...Object.keys(AUDIO_EXTENSIONS),
])

/**
 * Infer MIME type and coarse media kind from a filename extension.
 * @param filename - file name or relative path.
 * @returns MIME type and kind when recognized as a supported media extension, or undefined.
 */
export function mediaTypeFromFilename(filename: string): { readonly mediaType: string; readonly kind: MediaAssetKind } | undefined {
  const ext = path.extname(filename).toLowerCase()
  const imageMediaType = IMAGE_EXTENSIONS[ext]
  if (imageMediaType !== undefined) return { mediaType: imageMediaType, kind: 'image' }
  const videoMediaType = VIDEO_EXTENSIONS[ext]
  if (videoMediaType !== undefined) return { mediaType: videoMediaType, kind: 'video' }
  const audioMediaType = AUDIO_EXTENSIONS[ext]
  if (audioMediaType !== undefined) return { mediaType: audioMediaType, kind: 'audio' }
  return undefined
}

/**
 * Classify a MIME type into a coarse `MediaAssetKind`.
 * @param mediaType - MIME type string.
 * @returns coarse kind.
 */
export function kindFromMediaType(mediaType: string): MediaAssetKind {
  const lower = mediaType.toLowerCase()
  if (lower.startsWith('image/')) return 'image'
  if (lower.startsWith('video/')) return 'video'
  if (lower.startsWith('audio/')) return 'audio'
  return 'file'
}
