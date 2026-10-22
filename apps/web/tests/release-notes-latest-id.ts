/** Newest confirmed release-note id of the bundled notes file, for web tests that must not see the first-open dialog. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Newest confirmed id in the bundled notes file.
 * @param value - parsed notes JSON.
 * @returns the id web tests record as already seen.
 */
function latestConfirmedId(value: unknown): string {
  if (typeof value !== 'object' || value === null || !('versions' in value)) {
    throw new Error('release notes: web tests need the bundled notes file')
  }
  const rows: unknown = value.versions
  if (!Array.isArray(rows)) throw new Error('release notes: web tests need the bundled notes file')
  const ids = rows.flatMap((version: unknown): string[] => {
    if (typeof version !== 'object' || version === null || !('id' in version) || !('confirmed' in version)) return []
    return version.confirmed === true && typeof version.id === 'string' ? [version.id] : []
  })
  ids.sort((left, right) => left < right ? 1 : -1)
  const id = ids[0]
  if (id === undefined) throw new Error('release notes: web tests need one confirmed id')
  return id
}

// Not `new URL('<relative literal>', import.meta.url)`: a test file that selects jsdom is transformed in
// Vite's web mode, which rewrites that pattern into a site URL (`http://localhost:3000/…`), so
// fileURLToPath throws "The URL must be of scheme file" before any test is collected.
const notes: unknown = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../packages/client/ui-release-notes/src/notes/release-notes.json'), 'utf8'))

/** Newest confirmed id of the bundled notes; it follows the notes file, so adding an entry never leaves a stale copy behind. */
export const BUNDLED_LATEST_CONFIRMED_ID = latestConfirmedId(notes)
