/**
 * Durable storage-domain declaration for workspace-level Image2 history.
 * @module @deepseek-ai/dsh-image2-mode/src/spec
 */

import { z } from 'zod'
import type { AttachmentId, ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type {
  Image2AspectRatio, Image2HistoryItem, Image2JobId, Image2JobSlot, Image2JobSnapshot,
  Image2VariantCount,
} from './types.ts'

const nonNegativeSafeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

const imageMediaTypeSchema = z.union([
  z.literal('image/png'),
  z.literal('image/jpeg'),
  z.literal('image/webp'),
  z.literal('image/gif'),
]) satisfies z.ZodType<ImageMediaType>

const imageRefSchema = z.object({
  attachmentId: z.string().min(1).transform(value => value as AttachmentId),
  mediaType: imageMediaTypeSchema,
  bytes: nonNegativeSafeInteger,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  name: z.string().min(1).optional(),
}) as unknown as z.ZodType<ImageAttachmentRef>

const slotSchema = z.object({
  index: z.number().int().nonnegative(),
  status: z.union([
    z.literal('generating'),
    z.literal('retrying'),
    z.literal('succeeded'),
    z.literal('failed'),
  ]),
  attempt: z.number().int().nonnegative(),
  image: imageRefSchema.optional(),
  error: z.string().optional(),
}) as unknown as z.ZodType<Image2JobSlot>

const snapshotSchema = z.object({
  slots: z.array(slotSchema),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  stopped: z.boolean(),
  model: z.string().min(1),
}) as unknown as z.ZodType<Image2JobSnapshot>

const aspectRatioSchema = z.union([
  z.literal('1:1'),
  z.literal('3:4'),
  z.literal('9:16'),
  z.literal('4:3'),
  z.literal('16:9'),
]) satisfies z.ZodType<Image2AspectRatio>

const variantsSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(4),
  z.literal(6),
]) satisfies z.ZodType<Image2VariantCount>

/** Runtime schema for one workspace history row. */
export const image2HistoryItemSchema = z.object({
  jobId: z.uuid().transform(value => value as Image2JobId),
  createdAt: nonNegativeSafeInteger,
  prompt: z.string().min(1).max(8000),
  aspectRatio: aspectRatioSchema,
  variants: variantsSchema,
  snapshot: snapshotSchema,
  references: z.array(imageRefSchema),
  favorite: z.boolean(),
}) as unknown as z.ZodType<Image2HistoryItem>

/** Workspace-level history keyed by job id. */
export const image2HistoryDomainSpec = defineDomain({
  name: 'image2_history',
  version: 0,
  tables: {
    jobs: domainTable<Image2JobId, Image2HistoryItem>(image2HistoryItemSchema),
  },
})
