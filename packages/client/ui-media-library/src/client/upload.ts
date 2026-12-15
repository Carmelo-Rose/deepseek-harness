/**
 * Bounded-concurrency streaming upload helper for `/api/media-library/upload`.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/upload
 */

import type { MediaAssetRecord, MediaAssetRole, MediaCollectionId, SaveAssetResult } from '@deepseek-ai/dsh-media-library/types'

/** Result for one uploaded file in a batch. */
export interface UploadFileOutcome {
  readonly file: File
  readonly ok: boolean
  readonly item?: MediaAssetRecord
  readonly deduplicated?: boolean
  readonly error?: string
}

/**
 * Upload one or more files to `/api/media-library/upload` with concurrency <= 3.
 * @param files - browser File list.
 * @param options - optional role, collectionId, pinnedSubject, and base URL.
 * @returns per-file outcomes in input order.
 */
export async function uploadMediaFiles(
  files: readonly File[],
  options: {
    readonly baseUrl?: string
    readonly role?: MediaAssetRole
    readonly collectionId?: MediaCollectionId
    readonly favorite?: boolean
    readonly pinnedSubject?: boolean
  } = {},
): Promise<readonly UploadFileOutcome[]> {
  const base = options.baseUrl ?? ''
  const results = new Array<UploadFileOutcome>(files.length)
  let nextIndex = 0

  async function worker(): Promise<void> {
    while (true) {
      const idx = nextIndex++
      if (idx >= files.length) return
      const file = files[idx]
      if (file === undefined) continue
      try {
        const params = new URLSearchParams({
          name: file.name || 'upload',
          ...file.type ? { mediaType: file.type } : {},
          ...options.role ? { role: options.role } : {},
          ...options.collectionId ? { collectionId: options.collectionId } : {},
          ...options.favorite ? { favorite: '1' } : {},
          ...options.pinnedSubject ? { pinnedSubject: '1' } : {},
        })
        const res = await fetch(`${base}/api/media-library/upload?${params.toString()}`, {
          method: 'POST',
          body: file,
        })
        if (!res.ok) {
          results[idx] = { file, ok: false, error: await res.text() }
          continue
        }
        const json = await res.json() as SaveAssetResult
        results[idx] = { file, ok: true, item: json.item, deduplicated: json.deduplicated }
      } catch (err) {
        results[idx] = { file, ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  }

  const concurrency = Math.min(3, Math.max(1, files.length))
  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return results
}

/**
 * Build a content URL for one media asset (thumbnail, display, or original).
 * @param asset - media asset record.
 * @param variant - requested variant.
 * @param download - whether to force attachment download.
 * @returns relative URL path.
 */
export function mediaAssetContentUrl(
  asset: MediaAssetRecord,
  variant: 'thumb' | 'display' | 'original' = 'original',
  download = false,
): string {
  if (asset.storage.kind === 'video-remake-gateway') {
    return `/api/video-remake/jobs/${encodeURIComponent(asset.storage.jobId)}/preview`
  }
  const params = new URLSearchParams({
    source: asset.sourceId,
    id: asset.id,
    variant,
    v: asset.version,
    ...variant === 'thumb' && 'posterScope' in asset && typeof asset.posterScope === 'string'
      ? { posterScope: asset.posterScope }
      : {},
    ...download ? { download: '1' } : {},
  })
  return `/api/media-library/content?${params.toString()}`
}
