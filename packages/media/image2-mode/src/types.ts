/**
 * Public request, value, failure, and session-event vocabulary for Image2.
 * This module contains types only so generated Remote clients and the Web
 * Conversation Node can consume it without importing Host runtime code.
 * @module @deepseek-ai/dsh-image2-mode/types
 */

import type { EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Opaque identity of one Image2 generation job. */
export type Image2JobId = Branded<'Image2JobId'>

/** Aspect ratios the Image2 UI and Host Remote accept, in display order. */
export const IMAGE2_ASPECT_RATIOS = ['1:1', '3:4', '9:16', '4:3', '16:9'] as const

/** One accepted aspect-ratio tag. */
export type Image2AspectRatio = (typeof IMAGE2_ASPECT_RATIOS)[number]

/** Variant counts the Image2 UI and Host Remote accept. */
export const IMAGE2_VARIANT_COUNTS = [1, 2, 4, 6] as const

/** One accepted parallel-slot count. */
export type Image2VariantCount = (typeof IMAGE2_VARIANT_COUNTS)[number]

/** Live state of one variant slot, identical to the kernel snapshot field. */
export interface Image2JobSlot {
  /** Zero-based slot position. */
  readonly index: number
  /** `generating` while the first attempt runs, `retrying` on later attempts. */
  readonly status: 'generating' | 'retrying' | 'succeeded' | 'failed'
  /** Attempt number the slot is on; 0 before the first attempt starts. */
  readonly attempt: number
  /** Durable reference to the committed result image on success. */
  readonly image?: ImageAttachmentRef
  /** Last failure reason of this slot. */
  readonly error?: string
}

/** Whole-run checkpoint carried on every `image2/job-*` event. */
export interface Image2JobSnapshot {
  /** Every slot, in index order. */
  readonly slots: readonly Image2JobSlot[]
  /** Terminal slot count with a committed image. */
  readonly succeeded: number
  /** Terminal slot count without an image. */
  readonly failed: number
  /** True once soft cancellation was requested. */
  readonly stopped: boolean
  /** Model actually sent to the vendor. */
  readonly model: string
}

/** Shared payload of start, progress, and end events. */
export interface Image2JobEventData {
  /** Stable job identity; every event of one run carries the same value. */
  readonly jobId: Image2JobId
  /** Prompt used for this run. */
  readonly prompt: string
  /** Aspect ratio used for this run. */
  readonly aspectRatio: Image2AspectRatio
  /** Variant count used for this run. */
  readonly variants: Image2VariantCount
  /** Whole snapshot at this event, so a window of only later events can still build a Node. */
  readonly snapshot: Image2JobSnapshot
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Opens one Image2 generation job with its initial all-generating snapshot.
     * @param data - branded job id, request echo, and the first checkpoint.
     */
    'image2/job-start': Image2JobEventData
    /**
     * Records a replayable checkpoint after a slot change.
     * @param data - branded job id, request echo, and the latest checkpoint.
     */
    'image2/job-progress': Image2JobEventData
    /**
     * Closes one Image2 generation job with its terminal snapshot.
     * @param data - branded job id, request echo, and the final checkpoint.
     */
    'image2/job-end': Image2JobEventData
  }
}

/** One reference image: a wire upload or an already-admitted attachment. */
export type Image2GenerateImage = EncodedImageAttachment | ImageAttachmentRef

/** Start one Image2 generation in a live Session. */
export interface Image2GenerateRequest {
  /** Live Session that receives `image2/job-*` events. */
  readonly sessionId: SessionId
  /** Generation prompt, 1..8000 characters, not blank. */
  readonly prompt: string
  /** Target aspect ratio. The UI defaults to `9:16` before calling. */
  readonly aspectRatio: Image2AspectRatio
  /** Parallel result slots. */
  readonly variants: Image2VariantCount
  /** Reference images in order; at most 6 after admission. */
  readonly images?: readonly Image2GenerateImage[]
}

/** Successful generate value: terminal snapshot plus the job id. */
export interface Image2GenerateValue {
  readonly jobId: Image2JobId
  readonly snapshot: Image2JobSnapshot
}

/** Re-run one slot of an already-settled Image2 job, in place. */
export interface Image2RetrySlotRequest {
  /** Live Session that receives the follow-up `image2/job-*` events. */
  readonly sessionId: SessionId
  /** Job whose history row and Conversation Node the retry updates. */
  readonly jobId: Image2JobId
  /** Zero-based slot position to re-run. */
  readonly index: number
}

/** Soft-cancel one in-flight Image2 job. */
export interface Image2CancelRequest {
  /** Session that owns the live job. */
  readonly sessionId: SessionId
  /** Job to soft-stop. */
  readonly jobId: Image2JobId
}

/** Acknowledgement that cancel was delivered or the job was already absent. */
export interface Image2CancelValue {
  /** True when a live run accepted the soft stop. */
  readonly cancelled: boolean
}

/** Read workspace-level Image2 history. Empty: history is not Session-scoped. */
export type Image2ListRequest = Record<string, never>

/** One persisted history row. */
export interface Image2HistoryItem {
  readonly jobId: Image2JobId
  /** Host-assigned creation time in Unix epoch milliseconds. */
  readonly createdAt: number
  readonly prompt: string
  readonly aspectRatio: Image2AspectRatio
  readonly variants: Image2VariantCount
  readonly snapshot: Image2JobSnapshot
  /** Reference images admitted for this run, when any were supplied. */
  readonly references: readonly ImageAttachmentRef[]
  readonly favorite: boolean
}

/** History list, newest first. */
export interface Image2ListValue {
  readonly items: readonly Image2HistoryItem[]
}

/** Toggle the favorite flag on one history row. */
export interface Image2SetFavoriteRequest {
  readonly jobId: Image2JobId
  readonly favorite: boolean
}

/** Delete one history row. Absence is successful. */
export interface Image2DeleteRequest {
  readonly jobId: Image2JobId
}

/** Idempotent deletion acknowledgement. */
export interface Image2DeleteValue {
  readonly absent: true
}

/** No live Session exists for the requested id. */
export interface Image2SessionNotFound {
  readonly code: 'session-not-found'
  readonly sessionId: SessionId
}

/** No live or history job matches the requested id. */
export interface Image2JobNotFound {
  readonly code: 'job-not-found'
  readonly jobId: Image2JobId
}

/** The job exists but carries no slot at the requested position. */
export interface Image2SlotNotFound {
  readonly code: 'slot-not-found'
  readonly jobId: Image2JobId
  readonly index: number
}

/** Failures shared by the public Image2 operations. */
export type Image2Failure = Image2SessionNotFound | Image2JobNotFound | Image2SlotNotFound

/** Successful public operation result. */
export interface Image2Success<T> {
  readonly ok: true
  readonly value: T
}

/** Rejected public operation result with a stable business failure. */
export interface Image2Rejected<E extends Image2Failure> {
  readonly ok: false
  readonly error: E
}

/** Result returned by the Image2 `generate` operation. */
export type Image2GenerateResult =
  | Image2Success<Image2GenerateValue>
  | Image2Rejected<Image2SessionNotFound>

/**
 * Result returned by the Image2 `retrySlot` operation: the whole job snapshot
 * after the re-run was merged back into it.
 */
export type Image2RetrySlotResult =
  | Image2Success<Image2GenerateValue>
  | Image2Rejected<Image2SessionNotFound | Image2JobNotFound | Image2SlotNotFound>

/** Result returned by the Image2 `cancel` operation. */
export type Image2CancelResult =
  | Image2Success<Image2CancelValue>
  | Image2Rejected<Image2SessionNotFound>

/** Result returned by the Image2 `list` operation. */
export type Image2ListResult = Image2Success<Image2ListValue>

/** Result returned by the Image2 `setFavorite` operation. */
export type Image2SetFavoriteResult =
  | Image2Success<Image2HistoryItem>
  | Image2Rejected<Image2JobNotFound>

/** Result returned by the Image2 `delete` operation. */
export type Image2DeleteResult = Image2Success<Image2DeleteValue>
