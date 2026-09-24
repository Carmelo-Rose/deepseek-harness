/** Shared candidate-download failure handling for the browser and page-read paths. */

import { VideoResolveError } from '@deepseek-ai/dsh-video-resolve'

/**
 * Prefer a recorded byte-limit refusal; otherwise report the first candidate failures.
 * @param failures - candidate-scoped errors in attempt order.
 * @param tooLarge - the last byte-limit refusal, if any.
 * @returns never; always throws the final download error.
 */
export function throwDownloadFailure(failures: readonly string[], tooLarge: VideoResolveError | undefined): never {
  if (tooLarge !== undefined) throw tooLarge
  throw new VideoResolveError(
    'DOWNLOAD_FAILED',
    `douyin: no downloadable video source succeeded${failures.length === 0 ? '' : ` (${failures.slice(0, 3).join('; ')})`}`,
  )
}
