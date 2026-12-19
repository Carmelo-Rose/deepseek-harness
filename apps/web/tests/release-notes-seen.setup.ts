/** Keep existing web tests from seeing the first-open release-note dialog. */
import { chromium, webkit, type Browser } from 'playwright'
import { BUNDLED_LATEST_CONFIRMED_ID } from '../release-notes-latest-id.ts'

// Mirror the Client key so this Host test does not pull its project into the build graph.
// A stale key lets the release dialog open and fails the web scenarios.
// import { RELEASE_NOTES_BROWSER_SEEN_KEY } from '../../../packages/client/ui-release-notes/src/client/seen.ts'
const RELEASE_NOTES_BROWSER_SEEN_KEY = 'dsh.release-notes.seen.v1'

const script = `(() => { const key = ${JSON.stringify(RELEASE_NOTES_BROWSER_SEEN_KEY)}; const id = ${JSON.stringify(BUNDLED_LATEST_CONFIRMED_ID)}; try { if (localStorage.getItem(key) === null) localStorage.setItem(key, id) } catch (error) { void error } })()`

for (const engine of [chromium, webkit]) {
  const launch = engine.launch.bind(engine)
  engine.launch = async (...args: Parameters<typeof engine.launch>) => {
    const browser = await launch(...args)
    const open = browser.newContext.bind(browser)
    browser.newContext = async (...contextArgs: Parameters<Browser['newContext']>) => {
      const context = await open(...contextArgs)
      await context.addInitScript(script)
      return context
    }
    return browser
  }
}
