/**
 * Filesystem identity for sandbox path grants. Enforcement compares resolved
 * paths, so a grant spelled before symlink resolution would match nothing.
 * @module dsh-sandbox/canonical
 */

import { realpathSync } from 'node:fs'

/**
 * Resolve a granted root to the path the enforcement layer actually compares.
 * @param path - the root as configured or platform-reported.
 * @returns the canonical path, or the spelling as-is when resolution fails
 *   (a missing root matches nothing until it exists; a fallback path would
 *   grant a directory the caller never named).
 */
export function canonicalPath(path: string): string {
  try {
    // Node's JavaScript realpath implementation lexically collapses `..`
    // before resolving a preceding symlink on some platforms. The native
    // implementation follows the filesystem's component-by-component lookup,
    // matching chdir/spawn and the enforcement layers this identity feeds.
    return realpathSync.native(path)
  } catch {
    // realpathSync.native failed: the path (or a prefix) is missing or unreadable.
    return path
  }
}
