/** Read a logo-removal status body into the conversation card snapshot. */
import type { LogoRemovalPublication } from '@deepseek-ai/dsh-product-pipeline/types'
import { readLogoRemovalPublication } from '@deepseek-ai/dsh-product-pipeline/logo-removal-publication'
import { LOGO_REMOVAL_PATH } from './logo-api.ts'

export { readLogoRemovalPublication as readLogoRemovalStatus } from '@deepseek-ai/dsh-product-pipeline/logo-removal-publication'

/**
 * Poll one batch. A non-OK response leaves the card on its last snapshot.
 * @param fetchImpl - `fetch` bound to its receiver.
 * @param batchId - batch shown on the card.
 * @param signal - cancelled when the card unmounts.
 * @returns the latest snapshot, or undefined when the host did not return one.
 */
export async function fetchLogoRemovalStatus(
  fetchImpl: typeof fetch, batchId: string, signal: AbortSignal,
): Promise<LogoRemovalPublication | undefined> {
  try {
    const response = await fetchImpl(`${LOGO_REMOVAL_PATH}?op=status&batch=${encodeURIComponent(batchId)}`, { signal })
    if (!response.ok) return undefined
    return readLogoRemovalPublication(await response.json())
  } catch (error: unknown) {
    // A closed card or a failed status read keeps the last snapshot.
    void error
    return undefined
  }
}
