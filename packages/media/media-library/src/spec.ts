/**
 * Durable storage-domain declaration for the personal media library index
 * (`media_library`, `per-record` JSON layout).
 * @module @deepseek-ai/dsh-media-library/src/spec
 */

import { z } from 'zod'
import type { AttachmentId, FileAttachmentRef, ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type {
  MediaAssetId,
  MediaAssetKind,
  MediaAssetOrigin,
  MediaAssetOriginMeta,
  MediaAssetRecord,
  MediaAssetRole,
  MediaAssetStorage,
  MediaCollectionId,
  MediaCollectionRecord,
  MediaSourceId,
  MediaSourceScope,
} from './types.ts'

/** Current backfill schema version; bumping re-runs idempotent startup backfill once. */
export const CURRENT_BACKFILL_VERSION = 2

const nonNegativeSafeInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

const imageMediaTypeSchema = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']) satisfies z.ZodType<ImageMediaType>
const attachmentIdSchema = z.string().min(1).transform(value => value as AttachmentId)
const positiveDimensionSchema = z.number().int().positive()

const imageRefSchema = z.object({
  attachmentId: attachmentIdSchema,
  mediaType: imageMediaTypeSchema,
  bytes: nonNegativeSafeInt,
  width: positiveDimensionSchema,
  height: positiveDimensionSchema,
  name: z.string().min(1).optional(),
}) as z.ZodType<ImageAttachmentRef>

const fileRefSchema = z.object({
  attachmentId: attachmentIdSchema,
  bytes: nonNegativeSafeInt,
  name: z.string().min(1).optional(),
}) as z.ZodType<FileAttachmentRef>

const scopeSchema = z.union([
  z.literal('tenant'),
  z.literal('shared-readonly'),
  z.literal('team'),
]) satisfies z.ZodType<MediaSourceScope>

const kindSchema = z.union([
  z.literal('image'),
  z.literal('video'),
  z.literal('audio'),
  z.literal('file'),
]) satisfies z.ZodType<MediaAssetKind>

const roleSchema = z.union([
  z.literal('general'),
  z.literal('product'),
  z.literal('model'),
  z.literal('logo'),
  z.literal('footage'),
  z.literal('reference'),
  z.literal('output'),
]) satisfies z.ZodType<MediaAssetRole>

const originSchema = z.union([
  z.literal('manual-upload'),
  z.literal('shared-import'),
  z.literal('chat-upload'),
  z.literal('image2-output'),
  z.literal('image2-split'),
  z.literal('tool-image-output'),
  z.literal('video-output'),
  z.literal('video-input'),
  z.literal('tool-video-output'),
  z.literal('video-remake-delivery'),
  z.literal('external-readonly'),
]) satisfies z.ZodType<MediaAssetOrigin>

const storageSchema = z.union([
  z.object({
    kind: z.literal('image-attachment'),
    ref: imageRefSchema,
  }),
  z.object({
    kind: z.literal('file-attachment'),
    ref: fileRefSchema,
    mediaType: z.string().min(1),
  }),
  z.object({
    kind: z.literal('video-remake-gateway'),
    jobId: z.string().min(1),
    filename: z.string().min(1),
    directory: z.string().min(1),
    mode: z.union([z.literal('product'), z.literal('person'), z.literal('both')]),
  }),
  z.object({
    kind: z.literal('readonly-path'),
    rootId: z.string().min(1).transform(value => value as MediaSourceId),
    relativePath: z.string().min(1),
    version: z.string().min(1),
  }),
]) as z.ZodType<MediaAssetStorage>

const originMetaSchema = z.object({
  sessionId: z.string().min(1).transform(value => value as SessionId).optional(),
  jobId: z.string().min(1).optional(),
  prompt: z.string().optional(),
  model: z.string().optional(),
  aspectRatio: z.string().optional(),
  resolution: z.string().optional(),
  durationSeconds: z.number().nonnegative().optional(),
  importedFrom: z.object({
    sourceId: z.string().min(1).transform(value => value as MediaSourceId),
    relativePath: z.string().min(1),
  }).optional(),
}) as z.ZodType<MediaAssetOriginMeta>

/** Runtime schema for one persisted `MediaAssetRecord`. */
export const mediaAssetRecordSchema = z.object({
  id: z.string().min(1).transform(value => value as MediaAssetId),
  sourceId: z.string().min(1).transform(value => value as MediaSourceId),
  scope: scopeSchema,
  kind: kindSchema,
  role: roleSchema,
  origin: originSchema,
  name: z.string().min(1),
  mediaType: z.string().min(1),
  bytes: nonNegativeSafeInt,
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSeconds: z.number().nonnegative().optional(),
  contentKey: z.string().min(1),
  version: z.string().min(1),
  storage: storageSchema,
  favorite: z.boolean(),
  pinnedSubject: z.boolean(),
  tags: z.array(z.string()),
  collectionIds: z.array(z.string().min(1).transform(value => value as MediaCollectionId)),
  note: z.string().optional(),
  originMeta: originMetaSchema.optional(),
  createdAt: nonNegativeSafeInt,
  updatedAt: nonNegativeSafeInt,
}) as z.ZodType<MediaAssetRecord>

/** Runtime schema for one persisted `MediaCollectionRecord`. */
export const mediaCollectionRecordSchema = z.object({
  id: z.string().min(1).transform(value => value as MediaCollectionId),
  name: z.string().min(1),
  createdAt: nonNegativeSafeInt,
  updatedAt: nonNegativeSafeInt,
}) as z.ZodType<MediaCollectionRecord>

/** Record marking one auto-indexed contentKey as explicitly dismissed by the user. */
export interface DismissedContentKeyRecord {
  readonly contentKey: string
  readonly dismissedAt: number
}

const dismissedRecordSchema = z.object({
  contentKey: z.string().min(1),
  dismissedAt: nonNegativeSafeInt,
}) as z.ZodType<DismissedContentKeyRecord>

/** Global metadata for the `media_library` domain. */
export interface MediaLibraryGlobalState {
  readonly backfillVersion: number
  readonly lastBackfillAt: number | null
}

const globalStateSchema = z.object({
  backfillVersion: nonNegativeSafeInt,
  lastBackfillAt: nonNegativeSafeInt.nullable(),
}) as z.ZodType<MediaLibraryGlobalState>

/** Durable storage domain specification for the personal media library. */
export const mediaLibraryDomainSpec = defineDomain({
  name: 'media_library',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  global: {
    schema: globalStateSchema,
    initial: {
      backfillVersion: 0,
      lastBackfillAt: null,
    },
  },
  tables: {
    assets: domainTable(mediaAssetRecordSchema),
    collections: domainTable(mediaCollectionRecordSchema),
    dismissed: domainTable(dismissedRecordSchema),
  },
})
