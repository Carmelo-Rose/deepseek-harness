/** Keep existing web tests from seeing the first-open release-note dialog. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, type Browser } from 'playwright'

// Mirror the Client key so this Host test does not pull its project into the build graph.
// A stale key lets the release dialog open and fails the web scenarios.
// import { RELEASE_NOTES_BROWSER_SEEN_KEY } from '../../../packages/client/ui-release-notes/src/client/seen.ts'
const RELEASE_NOTES_BROWSER_SEEN_KEY = 'dsh.release-notes.seen.v1'

/**
 * Newest confirmed id in the bundled notes file.
 * @param value - parsed notes JSON.
 * @returns the id web tests record before page scripts run.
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
const seenId = latestConfirmedId(notes)
const script = `(() => { const key = ${JSON.stringify(RELEASE_NOTES_BROWSER_SEEN_KEY)}; const id = ${JSON.stringify(seenId)}; try { if (localStorage.getItem(key) === null) localStorage.setItem(key, id) } catch (error) { void error } })()`

const launch = chromium.launch.bind(chromium)
chromium.launch = async (...args: Parameters<typeof chromium.launch>) => {
  const browser = await launch(...args)
  const open = browser.newContext.bind(browser)
  browser.newContext = async (...contextArgs: Parameters<Browser['newContext']>) => {
    const context = await open(...contextArgs)
    await context.addInitScript(script)
    return context
  }
  return browser
}
