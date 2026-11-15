/**
 * Browser calls for `/api/product-pipeline/logo-removal`.
 * The path matches `LOGO_REMOVAL_PATH` in the host package. This module does not import it:
 * that file pulls in Node and sharp.
 */

/** Same document path as the host logo-removal route. */
export const LOGO_REMOVAL_PATH = '/api/product-pipeline/logo-removal'

/** Host ceiling. A lower configured limit arrives on the HEAD response. */
export const LOGO_MAX_IMAGES = 500

/**
 * Set on folder drafts owned by this chip.
 * Product compliance checks the same property and does not claim those drafts.
 */
export const LOGO_REMOVAL_DRAFT = 'dshLogoRemovalDraft'

/** Whether the signed-in owner can open logo removal on this host. */
export interface LogoRemovalProbe {
  readonly available: boolean
  readonly maxImages: number
}

/**
 * Mark a browser file as a logo-removal folder draft.
 * @param file - file about to become a manual composer draft.
 */
export function markLogoRemovalDraft(file: File): void {
  Object.defineProperty(file, LOGO_REMOVAL_DRAFT, { value: true })
}

/**
 * Whether a composer file is a logo-removal folder draft owned by this chip.
 * @param file - a composer file.
 * @returns whether this chip created the draft.
 */
export function isLogoRemovalDraft(file: File): boolean {
  return Reflect.get(file, LOGO_REMOVAL_DRAFT) === true
}

function maxImagesFrom(header: string | null): number {
  if (header === null) return LOGO_MAX_IMAGES
  const parsed = Number(header)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > LOGO_MAX_IMAGES) return LOGO_MAX_IMAGES
  return parsed
}

/**
 * URL of one stored image. `result-preview` is the finished image at preview size.
 * @param batchId - batch id.
 * @param itemId - item id.
 * @param kind - which bytes to read.
 * @returns the same-origin file URL.
 */
export function logoFileUrl(
  batchId: string, itemId: string, kind: 'preview' | 'result-preview' | 'original' | 'result',
): string {
  const params = new URLSearchParams({ op: 'file', batch: batchId, item: itemId, kind })
  return `${LOGO_REMOVAL_PATH}?${params.toString()}`
}

/**
 * URL of a ZIP containing this batch's finished images.
 * @param batchId - batch id.
 * @returns the archive URL.
 */
export function logoArchiveUrl(batchId: string): string {
  return `${LOGO_REMOVAL_PATH}?op=archive&batch=${encodeURIComponent(batchId)}`
}

/**
 * URL of the read-only progress page for one batch.
 * @param batchId - batch id.
 * @param sessionId - session to restore when the page returns home. Omitted when empty.
 * @param language - `en` or Chinese.
 * @returns the page URL.
 */
export function logoProgressUrl(batchId: string, sessionId: string, language: string): string {
  const params = new URLSearchParams({ batch: batchId, lang: language.toLowerCase().startsWith('en') ? 'en' : 'zh' })
  if (sessionId.length > 0) params.set('session', sessionId)
  return `${LOGO_REMOVAL_PATH}?${params.toString()}`
}

/**
 * Ask the host to process one failed image again.
 * @param fetchImpl - `fetch` bound to its receiver.
 * @param batchId - batch id.
 * @param itemId - failed item id.
 * @param signal - cancelled when the card unmounts.
 * @returns whether the host accepted the retry, and its error code when it did not.
 */
export async function retryLogoItem(
  fetchImpl: typeof fetch, batchId: string, itemId: string, signal: AbortSignal,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly code?: string }> {
  try {
    const response = await fetchImpl(
      `${LOGO_REMOVAL_PATH}?op=retry&batch=${encodeURIComponent(batchId)}&item=${encodeURIComponent(itemId)}`,
      { method: 'POST', signal },
    )
    if (response.ok) return { ok: true }
    const payload: unknown = await response.json()
    if (typeof payload === 'object' && payload !== null && 'error' in payload) {
      const error = payload.error
      if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
        return { ok: false, code: error.code }
      }
    }
    return { ok: false }
  } catch (error: unknown) {
    // A closed card or a failed retry leaves the row unchanged.
    void error
    return { ok: false }
  }
}

/**
 * HEAD the logo route. 200 means an owner session, the host route, and configured storage.
 * 401, 403, 404, 503, and network failure leave the chip unregistered.
 * @param fetchImpl - `fetch` bound to its receiver.
 * @param signal - cancelled when the plugin unloads.
 * @returns availability and the image ceiling.
 */
export async function probeLogoRemoval(fetchImpl: typeof fetch, signal: AbortSignal): Promise<LogoRemovalProbe> {
  const unavailable = { available: false, maxImages: LOGO_MAX_IMAGES }
  try {
    const response = await fetchImpl(LOGO_REMOVAL_PATH, {
      method: 'HEAD',
      signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    })
    if (response.status !== 200) return unavailable
    return { available: true, maxImages: maxImagesFrom(response.headers.get('x-dsh-logo-max-images')) }
  } catch (error: unknown) {
    // Abort, a missing route, or a network failure keeps the chip hidden.
    void error
    return unavailable
  }
}
