/**
 * Contract types for the media-upload capability seam. Types only — no runtime
 * code lives here.
 * @module @deepseek-ai/dsh-media-upload
 */

/** One upload request. */
export interface MediaUploadRequest {
  /** The complete file content to store. */
  readonly data: Uint8Array
  /** Media type of {@link data}, e.g. `video/mp4`. */
  readonly mediaType: string
  /**
   * Suggested file name, used only for the stored object's extension and for
   * diagnostics. A provider owns the object key; a caller must never depend on
   * a name surviving.
   */
  readonly fileName?: string
  /**
   * How long the returned URL must stay fetchable, in seconds. A provider may
   * round up but never down: the consumer sized this to outlast the vendor
   * request that will fetch it.
   */
  readonly expiresSeconds?: number
  /** Aborts the upload. */
  readonly signal?: AbortSignal
}

/**
 * A stored object plus the URL a third party can fetch it from.
 *
 * The URL is the whole point of the seam: a consumer holds bytes that an
 * inference vendor must read, and the vendor is not on this network and holds
 * no credential of ours. Whether the URL is public, presigned, or time-boxed
 * is the provider's business — the consumer only needs it to work from
 * somewhere else, for at least as long as it asked.
 */
export interface UploadedMedia {
  /** Fetchable URL for the stored object. */
  readonly url: string
  /** Provider-owned object key, for diagnostics and deletion. */
  readonly key: string
  /** Epoch milliseconds after which {@link url} may stop working; null when it does not expire. */
  readonly expiresAt: number | null
}

/** A storage backend contributed to `ctx.mediaUpload`. */
export interface MediaUploadProvider {
  /** Stable registry id, unique across registered providers. */
  readonly id: string
  /**
   * Store one file and return a URL a third party can fetch.
   * @param request - the bytes, media type, and lifetime.
   * @returns the stored object and its fetchable URL.
   */
  upload(request: MediaUploadRequest): Promise<UploadedMedia>
}

/** Structured failure codes every provider reports through {@link MediaUploadError}. */
export type MediaUploadErrorCode =
  /** No provider is registered, or the configured one is absent. */
  | 'NO_PROVIDER'
  /** The store rejected the credentials. */
  | 'UNAUTHORIZED'
  /** The store refused or dropped the upload. */
  | 'UPLOAD_FAILED'
  /** The payload exceeds what this provider accepts. */
  | 'MEDIA_TOO_LARGE'

/** Failure of one upload attempt, carrying a machine-readable code. */
export class MediaUploadError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** Stable failure classification for consumers and diagnostics. */
  readonly code: MediaUploadErrorCode

  /**
   * @param code - stable failure classification.
   * @param message - human-readable, model-facing explanation.
   * @param options - standard `Error` options; `cause` carries the underlying failure.
   */
  constructor(code: MediaUploadErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'MediaUploadError'
    this.code = code
  }
}
