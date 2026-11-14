/**
 * Per-tab memory of the session that tab has open.
 * A reload of the same tab reads it back. A new tab has no entry and starts clean.
 * This is not a shareable address: nothing is written to the page URL.
 */

const TAB_SESSION_KEY = 'dsh.tab.session'

/**
 * Whether this page should remember its open session per tab.
 * Desktop `dsh-app:` and non-browser tests keep the previous selection restore.
 * @returns true for an http(s) page that exposes sessionStorage.
 */
export function webTabMemoryActive(): boolean {
  if (typeof sessionStorage === 'undefined' || typeof location === 'undefined') return false
  return location.protocol === 'http:' || location.protocol === 'https:'
}

/**
 * Read the session id this tab last opened.
 * @returns the id, or undefined when tab memory is off or empty.
 */
export function readTabSession(): string | undefined {
  if (!webTabMemoryActive()) return undefined
  try {
    const value = sessionStorage.getItem(TAB_SESSION_KEY)
    return value === null || value === '' ? undefined : value
  } catch (error: unknown) {
    // Private-mode storage leaves the tab without a remembered session.
    void error
    return undefined
  }
}

/**
 * Remember the session this tab has open.
 * @param sessionId - the session now shown in this tab.
 */
export function writeTabSession(sessionId: string): void {
  if (!webTabMemoryActive()) return
  try {
    sessionStorage.setItem(TAB_SESSION_KEY, sessionId)
  } catch (error: unknown) {
    void error
  }
}

/** Forget the session this tab had open. */
export function clearTabSession(): void {
  if (!webTabMemoryActive()) return
  try {
    sessionStorage.removeItem(TAB_SESSION_KEY)
  } catch (error: unknown) {
    void error
  }
}
