/** Client-safe requests and durable checkpoints for direct video generation. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { FileUploadReceiptId } from '@deepseek-ai/dsh-client-file-upload/types'
import type { FileBlock, ImageBlock } from '@deepseek-ai/dsh-llm'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { VideoOutputSettings } from './generation.ts'
import type { VideoAspectRatio, VideoModelId, VideoResolution } from './models.ts'
export type { VideoModelDescriptor, VideoModelCatalog, VideoModelId, VideoAspectRatio, VideoResolution, VideoInputMode } from './models.ts'

/** Opaque identity of one direct video job. */
export type VideoJobId = Branded<'VideoJobId'>

/** Resolved settings echoed in direct-video checkpoints. */
export interface VideoJobSettings {
  readonly jobId: VideoJobId
  readonly prompt: string
  readonly aspectRatio: 'landscape' | 'portrait'
  readonly resolution: '480p' | '768p' | '1080p'
  readonly duration: number
  readonly remake?: HatRemakeCheckpoint | undefined
}

/** Whole job state retained in the Session log. */
export type VideoJobData = VideoJobSettings & {
  readonly content: readonly (FileBlock | ImageBlock)[]
} & (
  | { readonly status: 'running' }
  | { readonly status: 'succeeded' }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'stopped'; readonly reason: 'user' | 'restart' | 'timeout' | 'dispose' }
)

/** Materials selected for a direct job; frame and video roles are explicit. */
export type DirectVideoInput =
  | { readonly kind: 'references'; readonly images: readonly EncodedImageAttachment[]; readonly audioUrls: readonly string[] }
  | { readonly kind: 'frames'; readonly firstFrame: EncodedImageAttachment; readonly lastFrame: EncodedImageAttachment }
  | { readonly kind: 'video-reference'; readonly images: readonly EncodedImageAttachment[]; readonly videoReceiptId: FileUploadReceiptId; readonly startSeconds: number; readonly requireAudio: boolean }

/** Session-authorized video inputs with model-specific settings. */
export interface DirectVideoRequest {
  readonly sessionId: SessionId
  readonly model: VideoModelId
  readonly prompt: string
  readonly aspectRatio: VideoAspectRatio
  readonly resolution: VideoResolution
  readonly duration: number
  readonly input: DirectVideoInput
  readonly seed?: number
  readonly promptSkill?: boolean
}

/** Durable source roles, distinct from the generated output attachment. */
export type SavedVideoInput =
  | { readonly kind: 'references'; readonly images: readonly ImageAttachmentRef[] }
  | { readonly kind: 'frames'; readonly firstFrame: ImageAttachmentRef; readonly lastFrame: ImageAttachmentRef }
  | { readonly kind: 'video-reference'; readonly images: readonly ImageAttachmentRef[]; readonly video: FileAttachmentRef; readonly startSeconds: number; readonly requireAudio: boolean }

/** Multi-model settings retained by open-job recovery. */
export interface VideoJobSettingsV2 extends VideoOutputSettings {
  readonly jobId: VideoJobId
  readonly input: SavedVideoInput
}

/** Whole multi-model checkpoint with an explicit output on success. */
export type VideoJobDataV2 = VideoJobSettingsV2 & {
  readonly content: readonly (FileBlock | ImageBlock)[]
} & (
  | { readonly status: 'running' }
  | { readonly status: 'succeeded'; readonly output: FileAttachmentRef }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'stopped'; readonly reason: 'user' | 'restart' | 'timeout' | 'dispose' }
)

/** Progress and review status for the ten-second hat reference template. */
export interface HatRemakeCheckpoint {
  readonly templateId: 'hat-reference-v1'
  readonly stage: 'preparing' | 'analyzing' | 'references' | 'generating' | 'audio' | 'review'
  readonly analysis?: string | undefined
  readonly audio: 'original' | 'none'
  readonly lipSync: 'unreviewed'
  readonly sourceStartSeconds: number
  readonly referencePrompt?: string | undefined
  /** Accepted image-provider task; inspect/resume it before submitting another image. */
  readonly referenceTaskId?: string | undefined
}

/** Product-image role and Session-owned uploaded source video; fixed 10s/480p preview. */
export interface DirectHatRemakeRequest {
  readonly productImage: EncodedImageAttachment
  readonly sourceReceiptId: FileUploadReceiptId
  readonly notes: string
  readonly startSeconds: number
}

/** Stop only a job belonging to the supplied Session. */
export interface CancelVideoRequest {
  readonly sessionId: SessionId
  readonly jobId: VideoJobId
}

/** Job admission or cancellation refusal. */
export type DirectVideoFailure = { readonly code: 'session-not-found' | 'job-not-found' }

/** Terminal direct-generation result. */
export type DirectVideoResult = { readonly ok: true; readonly value: VideoJobData | VideoJobDataV2 }
  | { readonly ok: false; readonly error: DirectVideoFailure }

/** Cancellation acknowledgement; the provider task itself cannot be cancelled. */
export type CancelVideoResult = { readonly ok: true; readonly value: { readonly stopped: boolean } }
  | { readonly ok: false; readonly error: DirectVideoFailure }

/** Persisted host state required to close abandoned jobs after restart. */
export interface OpenVideoJobs {
  readonly jobs: readonly (VideoJobSettings | VideoJobSettingsV2)[]
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Records one direct video job's complete running or terminal checkpoint.
     * @param data - job identity, selected settings, attachments, and status.
     */
    'video/generation': VideoJobData
    /**
     * Records multi-model generation settings, source roles and the explicit output.
     * @param data - complete checkpoint of one directly submitted video job.
     */
    'video/generation-v2': VideoJobDataV2
  }
}

