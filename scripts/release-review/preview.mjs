/** Build a private copy of the current checkout's release plugin, never its shared lib directory. */
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'tsdown'
import config from '../../packages/client/ui-release-notes/tsdown.config.ts'
import { withHost } from '../../apps/web/scripts/release-demo/host.ts'
import { options } from '../../apps/web/scripts/release-demo/recipe.ts'

const folder = resolve(process.argv[2])
const cwd = process.cwd()
const outDir = join(folder, 'plugin/lib')
const [entry] = JSON.parse(readFileSync(join(folder, 'release-demos.json'), 'utf8'))
const review = JSON.parse(readFileSync(join(folder, 'review.json'), 'utf8'))
const overlay = readFileSync(new URL('./workspace.js', import.meta.url), 'utf8')
const notes = { id: entry.date, confirmed: true, features: entry.pages.map(page => page.title), improvements: [], fixes: [] }
process.chdir(resolve('packages/client/ui-release-notes'))
mkdirSync(outDir, { recursive: true })
copyFileSync('package.json', join(folder, 'plugin/package.json'))
copyFileSync('lib/index.js', join(outDir, 'index.js'))
const browser = config({}).find(item => item.platform === 'browser')
if (!browser) throw Error('Missing browser configuration')
function replace(source, marker, replacement) {
  if (!source.includes(marker)) throw Error('Preview adapter no longer matches ' + marker)
  return source.replace(marker, () => replacement)
}
await build({ ...browser, config: false, outDir, plugins: [{ name: 'review-local', load(id) {
  const file = id.replaceAll('\\', '/')
  if (file.endsWith('/notes/release-demos.ts')) {
    return "import {releaseDemos} from '../client/demos.ts'\nexport const bundledDemos=releaseDemos([{..."
      + JSON.stringify(entry) + ",mode:window.name==='review-card'?'card':window.name==='review-dialog'?'dialog':"
      + JSON.stringify(entry.mode) + '}])'
  }
  if (file.endsWith('/ui-release-notes/src/client/notes.ts')) {
    return replace(readFileSync(id, 'utf8'), 'bundledReleaseNotes = parseReleaseNotes(raw)',
      'bundledReleaseNotes = [' + JSON.stringify(notes) + ', ...parseReleaseNotes(raw).filter(note => note.id < ' + JSON.stringify(entry.date) + ')]')
  }
  if (file.endsWith('/ui-release-notes/src/client/store.ts')) {
    return replace(readFileSync(id, 'utf8'), 'history: false }),', "history: window.name === 'review-history' }),")
  }
  if (file.endsWith('/ui-release-notes/src/client/index.ts')) {
    let code = replace(readFileSync(id, 'utf8'), 'const store = createReleaseNotesStore()',
      'if (window === window.top && !location.hash.startsWith("#review-")) { showWorkspace('
        + JSON.stringify(entry) + ',' + JSON.stringify(review.manifest) + '); return }\nconst store = createReleaseNotesStore()')
    code = replace(code, 'decideReleasePrompt(fetch, signal, bundledLatestConfirmedId, localStorage)',
      "Promise.resolve({ scope: {kind:'browser'}, prompt: true })")
    code = replace(code, 'await accountDemos(catalog, signal)', 'catalog')
    return replace(code, 'writeSeen(localStorage, scope, id)', 'void id') + '\n' + overlay
  }
}}, ...browser.plugins] })
process.chdir(cwd)
await withHost(folder, options(['--date', entry.date]), async url => {
  if (!process.send) throw Error('Start the preview with demo:review')
  process.send(url)
  await new Promise(done => {
    process.once('disconnect', done)
    process.once('SIGTERM', done)
    process.once('SIGINT', done)
  })
}, true)
