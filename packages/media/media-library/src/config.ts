/**
 * Configuration schema and explicit resolution for `@deepseek-ai/dsh-media-library`.
 * @module @deepseek-ai/dsh-media-library/src/config
 */

import path from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import type { MediaAssetRole, MediaSourceId } from './types.ts'

/** One configured readonly shared directory root. */
export interface SharedRootConfig {
  /** Stable source identifier matching `^[a-z0-9][a-z0-9_-]{0,47}$`; `personal` is reserved. */
  readonly id: string
  /** Display name shown in the UI; blank values fall back to the id. */
  readonly label: string
  /** Absolute filesystem path of the shared directory. */
  readonly path: string
  /** Asset role assigned to discovered items; defaults to `general`. */
  readonly defaultRole?: MediaAssetRole
}

/** Validated, deployment-configurable options for the media library Host service. */
export interface MediaLibraryConfig {
  /** Readonly shared directory roots exposed as additional library sources; defaults to none. */
  readonly sharedRoots?: SharedRootConfig[] | undefined
  /** Maximum upload size in bytes; defaults to 512 MiB and requires at least 1 KiB. */
  readonly maxUploadBytes?: number | undefined
  /** Maximum total bytes retained by the tenant thumbnail cache; defaults to 512 MiB. */
  readonly thumbCacheMaxBytes?: number | undefined
  /** Maximum edge in pixels for generated thumbnails; defaults to 360 within 64–2048. */
  readonly thumbMaxEdge?: number | undefined
  /** Maximum concurrent video cover extractions; defaults to 2 within 1–8. */
  readonly videoThumbConcurrency?: number | undefined
  /** Timeout in milliseconds for one video cover extraction; defaults to 30000 within 1000–300000. */
  readonly videoThumbTimeoutMs?: number | undefined
  /** Executable name or path of ffmpeg used for video covers; defaults to `ffmpeg`. */
  readonly ffmpegPath?: string | undefined
  /** Maximum edge in pixels for display-size preview derivatives; defaults to 1600 within 256–4096. */
  readonly displayMaxEdge?: number | undefined
  /** Page length used when a query omits `limit`; defaults to 60 and clamps to `maxPageSize`. */
  readonly defaultPageSize?: number | undefined
  /** Upper bound on page length accepted from queries; defaults to 200 within 1–500. */
  readonly maxPageSize?: number | undefined
  /** Maximum number of tags retained on one asset; defaults to 20 within 1–100. */
  readonly maxTagsPerAsset?: number | undefined
  /** Maximum characters retained per tag, truncating longer input; defaults to 40 within 1–120. */
  readonly maxTagLength?: number | undefined
  /** Maximum characters retained in an asset note, truncating longer input; defaults to 1000 within 1–10000. */
  readonly maxNoteLength?: number | undefined
  /** Maximum number of items included in one zip download; defaults to 100 within 1–500. */
  readonly maxZipItems?: number | undefined
  /** Maximum total bytes included in one zip download; defaults to 512 MiB and requires at least 1 KiB. */
  readonly maxZipBytes?: number | undefined
  /** Whether startup scans recent sessions and indexes media automatically; defaults to true. */
  readonly backfillOnStart?: boolean | undefined
  /** Maximum number of most recent sessions scanned by a backfill pass; defaults to 200 within 0–5000. */
  readonly backfillMaxSessions?: number | undefined
  /** Whether chat file attachments outside image, video, and audio kinds are also indexed automatically; defaults to false. */
  readonly autoIndexChatDocuments?: boolean | undefined
}

/** Resolved readonly shared directory root with validated branded ID and absolute path. */
export interface ResolvedSharedRoot {
  readonly id: MediaSourceId
  readonly label: string
  readonly path: string
  readonly defaultRole: MediaAssetRole
}

/** Fully resolved runtime configuration with no implicit defaults downstream. */
export interface ResolvedMediaLibraryConfig {
  readonly sharedRoots: readonly ResolvedSharedRoot[]
  readonly maxUploadBytes: number
  readonly thumbCacheMaxBytes: number
  readonly thumbMaxEdge: number
  readonly videoThumbConcurrency: number
  readonly videoThumbTimeoutMs: number
  readonly ffmpegPath: string
  readonly displayMaxEdge: number
  readonly defaultPageSize: number
  readonly maxPageSize: number
  readonly maxTagsPerAsset: number
  readonly maxTagLength: number
  readonly maxNoteLength: number
  readonly maxZipItems: number
  readonly maxZipBytes: number
  readonly backfillOnStart: boolean
  readonly backfillMaxSessions: number
  readonly autoIndexChatDocuments: boolean
}

const VALID_ROLES: readonly MediaAssetRole[] = [
  'general', 'product', 'model', 'logo', 'footage', 'reference', 'output',
]

const SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/u

/** Schemastery declaration for Cordis loader configuration. */
export const Config = Schema.object({
  sharedRoots: Schema.array(Schema.object({
    id: Schema.string().required(),
    label: Schema.string().required(),
    path: Schema.string().required(),
    defaultRole: Schema.union(VALID_ROLES).default('general'),
  })).default([]),
  maxUploadBytes: Schema.natural().min(1024).default(512 * 1024 * 1024),
  thumbCacheMaxBytes: Schema.natural().min(1024 * 1024).default(512 * 1024 * 1024),
  thumbMaxEdge: Schema.natural().min(64).max(2048).default(360),
  videoThumbConcurrency: Schema.natural().min(1).max(8).default(2),
  videoThumbTimeoutMs: Schema.natural().min(1000).max(300_000).default(30_000),
  ffmpegPath: Schema.string().min(1).default('ffmpeg'),
  displayMaxEdge: Schema.natural().min(256).max(4096).default(1600),
  defaultPageSize: Schema.natural().min(1).max(200).default(60),
  maxPageSize: Schema.natural().min(1).max(500).default(200),
  maxTagsPerAsset: Schema.natural().min(1).max(100).default(20),
  maxTagLength: Schema.natural().min(1).max(120).default(40),
  maxNoteLength: Schema.natural().min(1).max(10_000).default(1000),
  maxZipItems: Schema.natural().min(1).max(500).default(100),
  maxZipBytes: Schema.natural().min(1024).default(512 * 1024 * 1024),
  backfillOnStart: Schema.boolean().default(true),
  backfillMaxSessions: Schema.natural().min(0).max(5000).default(200),
  autoIndexChatDocuments: Schema.boolean().default(false),
})

/**
 * Resolve and validate deployment configuration at plugin load time.
 * @param raw - raw config supplied by Cordis or tests.
 * @returns fully resolved configuration.
 * @throws Error when any shared root ID is invalid/duplicate or its path is not absolute.
 */
export function resolveMediaLibraryConfig(raw: MediaLibraryConfig = {}): ResolvedMediaLibraryConfig {
  const seen = new Set<string>()
  const sharedRoots: ResolvedSharedRoot[] = []
  for (const entry of raw.sharedRoots ?? []) {
    if (!SOURCE_ID_PATTERN.test(entry.id) || entry.id === 'personal') {
      throw /* plain-error: resolveMediaLibraryConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`media-library: invalid sharedRoots id "${entry.id}"`)
    }
    if (seen.has(entry.id)) {
      throw /* plain-error: resolveMediaLibraryConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`media-library: duplicate sharedRoots id "${entry.id}"`)
    }
    if (!path.isAbsolute(entry.path)) {
      throw /* plain-error: resolveMediaLibraryConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`media-library: sharedRoots[${entry.id}].path must be an absolute path`)
    }
    seen.add(entry.id)
    sharedRoots.push({
      id: entry.id as MediaSourceId,
      label: entry.label.trim() || entry.id,
      path: path.resolve(entry.path),
      defaultRole: entry.defaultRole ?? 'general',
    })
  }
  const maxPageSize = raw.maxPageSize ?? 200
  const defaultPageSize = Math.min(raw.defaultPageSize ?? 60, maxPageSize)
  return {
    sharedRoots,
    maxUploadBytes: raw.maxUploadBytes ?? 512 * 1024 * 1024,
    thumbCacheMaxBytes: raw.thumbCacheMaxBytes ?? 512 * 1024 * 1024,
    thumbMaxEdge: raw.thumbMaxEdge ?? 360,
    videoThumbConcurrency: raw.videoThumbConcurrency ?? 2,
    videoThumbTimeoutMs: raw.videoThumbTimeoutMs ?? 30_000,
    ffmpegPath: raw.ffmpegPath ?? 'ffmpeg',
    displayMaxEdge: raw.displayMaxEdge ?? 1600,
    defaultPageSize,
    maxPageSize,
    maxTagsPerAsset: raw.maxTagsPerAsset ?? 20,
    maxTagLength: raw.maxTagLength ?? 40,
    maxNoteLength: raw.maxNoteLength ?? 1000,
    maxZipItems: raw.maxZipItems ?? 100,
    maxZipBytes: raw.maxZipBytes ?? 512 * 1024 * 1024,
    backfillOnStart: raw.backfillOnStart ?? true,
    backfillMaxSessions: raw.backfillMaxSessions ?? 200,
    autoIndexChatDocuments: raw.autoIndexChatDocuments ?? false,
  }
}
