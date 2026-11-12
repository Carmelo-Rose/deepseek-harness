/** localStorage record of the release note a browser and account has closed. */
import type { ReleaseNoteScope } from '../types.ts'
import { isReleaseDate } from './notes.ts'

/** Seen key for a page with no gateway account. */
export const RELEASE_NOTES_BROWSER_SEEN_KEY = 'dsh.release-notes.seen.v1'

/**
 * Storage key for one browser, or one browser and gateway login.
 * @param scope - browser-only or signed-in account.
 * @returns the localStorage key.
 */
export function seenStorageKey(scope: ReleaseNoteScope): string {
  if (scope.kind === 'browser') return RELEASE_NOTES_BROWSER_SEEN_KEY
  return `${RELEASE_NOTES_BROWSER_SEEN_KEY}:${encodeURIComponent(scope.name)}`
}

/**
 * Read the version id this scope has closed.
 * @param storage - page storage.
 * @param scope - browser-only or signed-in account.
 * @returns the stored id, or undefined when it is missing or storage is blocked.
 */
export function readSeen(storage: Storage, scope: ReleaseNoteScope): string | undefined {
  try {
    const value = storage.getItem(seenStorageKey(scope))
    return value === null || value === '' ? undefined : value
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return undefined
  }
}

/**
 * Record the version id this scope has closed without replacing a newer valid date.
 * @param storage - page storage.
 * @param scope - browser-only or signed-in account.
 * @param id - version id to record.
 * @returns false when storage is blocked.
 */
export function writeSeen(storage: Storage, scope: ReleaseNoteScope, id: string): boolean {
  try {
    const previous = readSeen(storage, scope)
    if (previous !== undefined && isReleaseDate(previous) && isReleaseDate(id) && previous > id) return true
    storage.setItem(seenStorageKey(scope), id)
    return true
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return false
  }
}
