/**
 * Browser-safe shared types, RPC contracts, and Cordis event declarations for
 * the unified media library.
 * @module @deepseek-ai/dsh-media-library/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Branded unique identifier for one media library asset record. */
export type MediaAssetId = Branded<'MediaAssetId'>
/** Branded unique identifier for one user-created media collection. */
export type MediaCollectionId = Branded<'MediaCollectionId'>
/** Branded unique identifier for one registered media library source. */
export type MediaSourceId = Branded<'MediaSourceId'>

/** Ownership and mutability scope of a media library source. */
export type MediaSourceScope = 'tenant' | 'shared-readonly' | 'team'

/** Coarse media category used for filtering and presentation. */
export type MediaAssetKind = 'image' | 'video' | 'audio' | 'file'

/** Semantic business role of a media asset for cross-tool slot routing. */
export type MediaAssetRole = 'general' | 'product' | 'model' | 'logo' | 'footage' | 'reference' | 'output'

/** How the asset entered the library: manual upload, shared import, chat upload, a tool output, or a readonly external source. */
export type MediaAssetOrigin =
  | 'manual-upload'
  | 'shared-import'
  | 'chat-upload'
  | 'image2-output'
  | 'image2-split'
  | 'tool-image-output'
  | 'video-output'
  | 'video-input'
  | 'tool-video-output'
  | 'video-remake-delivery'
  | 'external-readonly'

/** Underlying byte storage locator for one media asset. */
export type MediaAssetStorage =
  | { readonly kind: 'image-attachment'; readonly ref: ImageAttachmentRef }
  | { readonly kind: 'file-attachment'; readonly ref: FileAttachmentRef; readonly mediaType: string }
  | {
    readonly kind: 'video-remake-gateway'
    readonly jobId: string
    readonly filename: string
    readonly directory: string
    readonly mode: 'product' | 'person' | 'both'
  }
  | {
    readonly kind: 'readonly-path'
    readonly rootId: MediaSourceId
    readonly relativePath: string
    readonly version: string
  }

/** Fields naming the Session, job, prompt, and model that produced an asset, shown in the detail drawer. */
export interface MediaAssetOriginMeta {
  readonly sessionId?: SessionId
  readonly jobId?: string
  readonly prompt?: string
  readonly model?: string
  readonly aspectRatio?: string
  readonly resolution?: string
  readonly durationSeconds?: number
  readonly importedFrom?: { readonly sourceId: MediaSourceId; readonly relativePath: string }
}

/** One indexed or browsed media asset record. */
export interface MediaAssetRecord {
  readonly id: MediaAssetId
  readonly sourceId: MediaSourceId
  readonly scope: MediaSourceScope
  readonly kind: MediaAssetKind
  readonly role: MediaAssetRole
  readonly origin: MediaAssetOrigin
  readonly name: string
  readonly mediaType: string
  readonly bytes: number
  readonly width?: number
  readonly height?: number
  readonly durationSeconds?: number
  /** Deduplication identity, e.g. `img:sha256:...`, `file:sha256:...`, `remake:<jobId>`. */
  readonly contentKey: string
  readonly version: string
  readonly storage: MediaAssetStorage
  readonly favorite: boolean
  /** When true, surfaces directly in Image2 `@subject` autocomplete across sessions. */
  readonly pinnedSubject: boolean
  readonly tags: readonly string[]
  readonly collectionIds: readonly MediaCollectionId[]
  readonly note?: string
  readonly originMeta?: MediaAssetOriginMeta
  readonly createdAt: number
  readonly updatedAt: number
}

/** One user-created collection in the personal media library. */
export interface MediaCollectionRecord {
  readonly id: MediaCollectionId
  readonly name: string
  readonly createdAt: number
  readonly updatedAt: number
}

/** Capabilities exposed by a registered media library source. */
export interface MediaSourceCapabilities {
  readonly write: boolean
  readonly update: boolean
  readonly remove: boolean
  readonly organize: boolean
  readonly favorite: boolean
  readonly browseFolders: boolean
}

/** Public descriptor for one registered media library source. */
export interface MediaSourceInfo {
  readonly id: MediaSourceId
  readonly label: string
  readonly scope: MediaSourceScope
  readonly defaultRole: MediaAssetRole
  readonly capabilities: MediaSourceCapabilities
  readonly available: boolean
}

/** Navigation view presets for the personal media library. */
export type MediaLibraryView = 'all' | 'favorites' | 'subjects' | 'uploads' | 'outputs'

/** Sort orders supported by `list`. */
export type MediaListSort = 'newest' | 'oldest' | 'name-asc' | 'size-desc'

/** Query parameters for listing personal or indexed media assets. */
export interface MediaListQuery {
  readonly sourceId?: MediaSourceId
  readonly view?: MediaLibraryView
  readonly kinds?: readonly MediaAssetKind[]
  readonly roles?: readonly MediaAssetRole[]
  readonly origins?: readonly MediaAssetOrigin[]
  readonly collectionId?: MediaCollectionId
  readonly tag?: string
  readonly query?: string
  readonly sort?: MediaListSort
  readonly cursor?: string
  readonly limit?: number
}

/** Aggregate counts returned alongside `list` results. */
export interface MediaLibraryCounts {
  readonly all: number
  readonly favorites: number
  readonly subjects: number
  readonly uploads: number
  readonly outputs: number
  readonly byCollection: Readonly<Record<string, number>>
}

/** Paginated response from `mediaLibrary.list`. */
export interface MediaListResult {
  /** Optional transient cache identity for authorized personal video rows. */
  readonly items: readonly (MediaAssetRecord & { readonly posterScope?: string })[]
  readonly nextCursor?: string
  /** The cursor was expired or bound to another query; reload from the first page. */
  readonly cursorExpired?: boolean
  readonly total: number
  readonly counts: MediaLibraryCounts
}

/** Subdirectory entry returned when browsing a readonly shared directory source. */
export interface MediaFolderEntry {
  readonly name: string
  readonly relativePath: string
}

/** Request to browse one directory inside a readonly shared source. */
export interface MediaBrowseRequest {
  readonly sourceId: MediaSourceId
  readonly relativePath?: string
  readonly query?: string
  readonly cursor?: string
  readonly limit?: number
}

/** Response from `mediaLibrary.browse`. */
export interface MediaBrowseResult {
  readonly sourceId: MediaSourceId
  readonly relativePath: string
  readonly available: boolean
  readonly folders: readonly MediaFolderEntry[]
  readonly items: readonly MediaAssetRecord[]
  readonly nextCursor?: string
  /** The cursor was expired or bound to another directory query; reload from the first page. */
  readonly cursorExpired?: boolean
  readonly total: number
}

/** Request to fetch a single asset record. */
export interface MediaGetRequest {
  readonly sourceId: MediaSourceId
  readonly id: MediaAssetId
}

/** Request to save or upsert an existing attachment into the personal library. */
export interface SaveFromAttachmentRequest {
  readonly storage:
    | { readonly kind: 'image-attachment'; readonly ref: ImageAttachmentRef }
    | { readonly kind: 'file-attachment'; readonly ref: FileAttachmentRef; readonly mediaType: string }
  readonly name?: string
  readonly role?: MediaAssetRole
  readonly origin?: MediaAssetOrigin
  readonly favorite?: boolean
  readonly pinnedSubject?: boolean
  readonly tags?: readonly string[]
  readonly collectionIds?: readonly MediaCollectionId[]
  readonly note?: string
  readonly originMeta?: MediaAssetOriginMeta
}

/** Response from `saveFromAttachment` or `importFromSource`. */
export interface SaveAssetResult {
  readonly item: MediaAssetRecord
  readonly deduplicated: boolean
}

/** Request to import one readonly source asset into the personal library. */
export interface ImportFromSourceRequest {
  readonly sourceId: MediaSourceId
  readonly id: MediaAssetId
  readonly role?: MediaAssetRole
  readonly favorite?: boolean
  readonly pinnedSubject?: boolean
  readonly collectionIds?: readonly MediaCollectionId[]
}

/** Request to update mutable metadata on one personal library asset. */
export interface MediaUpdateRequest {
  readonly id: MediaAssetId
  readonly name?: string
  readonly role?: MediaAssetRole
  readonly favorite?: boolean
  readonly pinnedSubject?: boolean
  readonly tags?: readonly string[]
  readonly collectionIds?: readonly MediaCollectionId[]
  readonly note?: string
}

/** Request to batch-update multiple personal library assets. */
export interface MediaBatchUpdateRequest {
  readonly ids: readonly MediaAssetId[]
  readonly role?: MediaAssetRole
  readonly favorite?: boolean
  readonly pinnedSubject?: boolean
  readonly addTags?: readonly string[]
  readonly removeTags?: readonly string[]
  readonly addCollectionIds?: readonly MediaCollectionId[]
  readonly removeCollectionIds?: readonly MediaCollectionId[]
}

/** Request to remove one or more assets from the personal library index (non-destructive). */
export interface MediaRemoveRequest {
  readonly ids: readonly MediaAssetId[]
}

/** Response from `remove`. */
export interface MediaRemoveResult {
  readonly removed: number
}

/** Request to toggle favorite by deduplication content key. */
export interface MediaToggleFavoriteByKeyRequest {
  readonly contentKey: string
  readonly favorite?: boolean
}

/** Response from `toggleFavoriteByKey`. */
export interface MediaToggleFavoriteByKeyResult {
  readonly found: boolean
  readonly item?: MediaAssetRecord
}

/** Response from `syncNow`. */
export interface MediaSyncResult {
  readonly indexed: number
  readonly scannedSessions: number
}

/** Event payload emitted when personal library data or registered sources change. */
export interface MediaLibraryChangedEvent {
  readonly revision: number
  readonly reason: 'upsert' | 'update' | 'remove' | 'collection' | 'backfill' | 'sources'
}

/** Fixed source identifier for the tenant-local personal library. */
export const PERSONAL_SOURCE_ID = 'personal' as MediaSourceId

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Emitted after personal media library records, collections, or registered sources change.
     * @mode emit
     * @param payload - monotonic revision and change reason.
     */
    'media-library/changed'(payload: MediaLibraryChangedEvent): void
  }
}
