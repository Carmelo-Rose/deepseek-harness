/**
 * Contract types for the video-resolution capability seam. Types only — no
 * runtime code lives here.
 * @module @deepseek-ai/dsh-video-resolve
 */

/** One resolution request. */
export interface VideoResolveRequest {
  /** The share-page or platform URL a user supplied. */
  readonly url: string
  /**
   * Inclusive byte cap on the downloaded video. A provider that discovers the
   * source exceeds it fails with `VIDEO_TOO_LARGE` rather than returning a
   * truncated result, so the consumer never inlines a partial file.
   */
  readonly maxBytes: number
  /** Aborts the whole resolution, including the download. */
  readonly signal?: AbortSignal
}

/**
 * A resolved video, returned as bytes rather than a URL.
 *
 * Bytes are the contract because platform CDN links are typically usable only
 * with the platform's own `Referer` and expire quickly: handing such a URL to
 * an inference vendor produces a fetch failure, not a video. A provider that
 * genuinely yields a publicly fetchable link can still report it in
 * {@link sourceVideoUrl} for diagnostics.
 */
export interface ResolvedVideo {
  /** The complete video content, at most `maxBytes` long. */
  readonly data: Uint8Array
  /** Media type of {@link data}, e.g. `video/mp4`. */
  readonly mediaType: string
  /** Platform-native identifier, for diagnostics; empty when the provider has none. */
  readonly sourceId: string
  /** Video title or caption; empty when the page carried none. */
  readonly title: string
  /** Author display name; empty when the page carried none. */
  readonly author: string
  /** CDN URL the bytes came from. Diagnostics only — usually not fetchable without headers. */
  readonly sourceVideoUrl: string
}

/** A platform-specific resolver contributed to `ctx.videoResolve`. */
export interface VideoResolveProvider {
  /** Stable registry id, unique across registered providers. */
  readonly id: string
  /**
   * Whether this provider handles `url`. Checked before {@link resolve}, so a
   * composition may register several platform providers side by side.
   * @param url - candidate share-page or platform URL.
   * @returns true when this provider owns the URL.
   */
  canResolve(url: string): boolean
  /**
   * Resolve one video to bytes.
   * @param request - the URL, byte cap, and cancellation signal.
   * @returns the resolved video content and its metadata.
   */
  resolve(request: VideoResolveRequest): Promise<ResolvedVideo>
}

/** Structured failure codes every provider reports through {@link VideoResolveError}. */
export type VideoResolveErrorCode =
  /** No registered provider claims the URL. */
  | 'NO_PROVIDER'
  /** The URL is not a platform address this provider accepts. */
  | 'UNSUPPORTED_URL'
  /** The page loaded but carried no downloadable video source. */
  | 'SOURCE_NOT_FOUND'
  /** Every candidate source failed to download. */
  | 'DOWNLOAD_FAILED'
  /** The source exceeds the request's `maxBytes`. */
  | 'VIDEO_TOO_LARGE'

/** Failure of one resolution attempt, carrying a machine-readable code. */
export class VideoResolveError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** Stable failure classification for consumers and diagnostics. */
  readonly code: VideoResolveErrorCode

  /**
   * @param code - stable failure classification.
   * @param message - human-readable, model-facing explanation.
   * @param options - standard `Error` options; `cause` carries the underlying failure.
   */
  constructor(code: VideoResolveErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'VideoResolveError'
    this.code = code
  }
}
