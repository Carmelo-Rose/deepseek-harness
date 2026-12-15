/** Local fixtures only. No gateway, BC account, model, or live directory. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { prepare, freeze, install, cutover, verifyInstalled } from '../scripts/release/release-media.mjs'
import { hash } from '../scripts/release/publication.mjs'
import { rewrite } from '../scripts/release/switch-runtime.mjs'

const date = '2026-12-14'
const candidate = 'a'.repeat(40)
const video = Buffer.from('0000ftypisomdemo')
const poster = Buffer.from('\xff\xd8\xffposter', 'latin1')
const names = { video:hash(video) + '.mp4', poster:hash(poster) + '.jpg' }
const page = id => ({ id, title:{ zh:"新品 ' " + id }, summary:{ zh:'演示' }, ...names })
const previous = { demos:[], root:null }
function mock(ids, options = {}) {
  const pages = ids.map(page)
  const outcomes = pages.map(p => ({ id:p.id, digest:hash(p.id), status:'approved' }))
  return async () => ({
    origin:'https://bc.invalid',
    snapshot:async () => ({ date, candidate, revision:7, mode:'dialog', pages, outcomes }),
    download:async name => name === names.video ? video : poster,
    close:async () => {},
    ...options,
  })
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-demos-'))
  t.after(() => rmSync(root, { recursive:true, force:true }))
  return { store:join(root, 'store'), root, candidate, date, revision:'7', previous }
}

test('all approved, ordered, byte-identical media, independent history root', async t => {
  const args = fixture(t)
  const result = await prepare({ ...args, session:mock(['two','one']) })
  assert.deepEqual(result.demos[0].pages.map(p => p.id), ['two','one'])
  assert.deepEqual(readFileSync(join(result.root, date, 'one', names.video)), video)
  const next = '2026-12-15'
  const session = await mock(['other'])()
  const snapshot = { ...await session.snapshot(), date:next }
  const updated = await prepare({ ...args, previous:result, date:next, session:mock([], { snapshot:async () => snapshot }) })
  assert.notEqual(updated.root, result.root)
  assert.deepEqual(updated.demos.map(d => d.date), [next, date])
  assert.deepEqual(readFileSync(join(updated.root, date, 'two', names.poster)), poster)
})

test('ordinary releases stay offline and only uncertain clips require review', async t => {
  const args = fixture(t)
  let connections = 0
  const session = async () => { connections++; throw Error('should stay offline') }
  const text = await prepare({ ...args, revision:'text', session })
  assert.equal(text.reason,'text-only')
  assert.equal(connections,0)
  const snapshot = await (await mock(['manual','same'])()).snapshot()
  snapshot.outcomes[0].reviewedOn = 'manual-batch'
  snapshot.outcomes[1].reviewedOn = candidate
  const result = await prepare({ ...args, session:mock([], { snapshot:async () => snapshot }) })
  assert.deepEqual(result.outcomes.map(row=>row.status),['needs-review','approved'])
  assert.deepEqual(result.demos[0].pages,[page('same')])
})

test('missing, rejected and corrupt items never replace good pages', async t => {
  const args = fixture(t)
  const snapshot = await (await mock(['broken','good'])()).snapshot()
  snapshot.outcomes.push({ id:'skip', status:'skip' }, { id:'pending', status:'pending' })
  snapshot.pages[0].video = '0'.repeat(64) + '.mp4'
  const result = await prepare({ ...args, session:mock([], { snapshot:async () => snapshot }) })
  assert.deepEqual(result.demos[0].pages, [page('good')])
  assert.deepEqual(result.outcomes.map(row => row.status), ['type-or-digest','approved','skip','pending'])
})

test('no approval, review drift, upload failure and text hotfix retain history', async t => {
  const args = fixture(t)
  const first = await prepare({ ...args, session:mock(['old']) })
  const keep = { ...args, previous:first }
  const blocked = join(args.root, 'file')
  writeFileSync(blocked, 'not a directory')
  let reads = 0
  const changed = mock([], { snapshot:async () => {
    if (reads++) throw Error('BC-HTTP-409')
    return (await mock(['new'])()).snapshot()
  } })
  for (const [options, reason] of [
    [{ session:mock([]) }, 'no-ready-pages'],
    [{ session:mock(['new']), store:blocked }, 'no-ready-pages'],
    [{ session:changed }, 'review-changed'],
    [{ session:mock(['new']), candidate:'b'.repeat(40) }, 'review-mismatch'],
    [{ session:async () => { throw Error('offline') } }, 'review-unavailable'],
    [{ revision:'text' }, 'text-only'], [{ date:null }, 'no-new-confirmed-note'],
  ]) {
    const result = await prepare({ ...keep, ...options })
    assert.equal(result.reason, reason)
    assert.deepEqual(result.demos, first.demos)
    assert.equal(result.root, first.root)
    if (options.store) assert.equal(result.outcomes[0].status, 'upload-failed')
  }
})

test('frozen clone, installed bundle, changed receipt, damaged media and legacy rollback', async t => {
  const { root, store } = fixture(t)
  const live = join(root, 'old'), work = join(root, 'work'), runtime = join(root, 'next')
  const client = 'node_modules/@deepseek-ai/dsh-client-ui-release-notes/lib/client.js'
  const host = 'node_modules/@deepseek-ai/dsh-web-app/lib/index.js'
  const notes = 'packages/client/ui-release-notes/src/notes/'
  const put = (dir, file, value) => {
    const path = join(dir, file)
    mkdirSync(dirname(path), { recursive:true })
    writeFileSync(path, value)
  }
  const old = { id:'2026-12-10', confirmed:true }
  const versions = [{ id:date, confirmed:true }, old]
  const bundle = list => 'var release_notes_default = ' + JSON.stringify({ versions:list }) + ';\n'
  put(live, client, bundle([old]))
  put(work, notes + 'release-notes.json', JSON.stringify({ versions }))
  put(work, notes + 'release-demos.ts', 'releaseDemos([])')
  put(work, 'packages/bundle/web-app/src/index.ts', '...config.releaseMediaDir == null ? {} : { releaseMediaDir: config.releaseMediaDir },')
  const record = await freeze(work, live, candidate, store, '7', mock(['one']))
  const generated = readFileSync(join(work, notes, 'release-demos.ts'), 'utf8')
  const encoded = generated.match(/decodeURIComponent\('([^']+)'\)/)[1]
  assert.deepEqual(JSON.parse(decodeURIComponent(encoded)).dshDemosV1, record.demos)
  put(runtime, client, bundle(versions) + generated)
  put(runtime, host, readFileSync(join(work, 'packages/bundle/web-app/src/index.ts')))
  install(work, runtime, live)
  cutover(runtime, live, false)
  put(runtime, 'release-media.json', JSON.stringify({ ...record, revision:'8' }))
  assert.throws(() => verifyInstalled(runtime))
  put(runtime, 'release-media.json', JSON.stringify(record, null, 2) + '\n')
  writeFileSync(join(record.root, date, 'one', names.video), 'changed')
  assert.throws(() => cutover(runtime, live, false))
  cutover(live, runtime, true)
  assert.equal(readFileSync(join(live, client), 'utf8'), bundle([old]))
})

test('replace only harness.repoRoot in JSON and reject ambiguous configuration', t => {
  const { root } = fixture(t)
  const from = join(root, 'old'), to = join(root, 'next')
  const before = { harness:{ repoRoot:from }, keep:from }
  const { next } = rewrite(JSON.stringify(before), to, JSON.parse)
  assert.deepEqual(JSON.parse(next), { harness:{ repoRoot:to.replaceAll('\\','/') }, keep:from })
  assert.throws(() => rewrite(JSON.stringify({ ...before, repoRoot:from }), to, JSON.parse))
})
