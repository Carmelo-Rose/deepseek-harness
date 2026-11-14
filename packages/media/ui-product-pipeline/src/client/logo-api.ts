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
