/** Run in the release tools directory. Only the fresh candidate clone is rewritten. */
import { deepStrictEqual, ok } from 'node:assert/strict'
import { copyFileSync, constants, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readBundledNotes } from './check-release-notes.mjs'
import { checkBytes, compatibility, connect, files, hash } from './publication.mjs'

const receipt = 'release-media.json'
const notes = 'packages/client/ui-release-notes/src/notes/'
const client = 'node_modules/@deepseek-ai/dsh-client-ui-release-notes/lib/client.js'
const host = 'node_modules/@deepseek-ai/dsh-web-app/lib/index.js'
const text = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(text(path))
const latest = versions => versions.filter(v => v.confirmed).map(v => v.id).sort().at(-1)
const payload = record => encodeURIComponent(JSON.stringify({
  dshDemosV1:record.demos, receipt:digest(record),
})).replaceAll("'", '%27')
const prefix = encodeURIComponent('{"dshDemosV1":')
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag:'wx' })
const digest = data => hash(JSON.stringify(data))
const datePattern = /^\d{4}-\d\d-\d\d$/

function readPage(root, date, page) {
  ok(isAbsolute(root) && datePattern.test(date))
  for (const name of files(page)) {
    const file = join(root, date, page.id, name)
    ok(lstatSync(file).isFile() && realpathSync(file) === join(realpathSync(root), date, page.id, name))
    checkBytes(name, readFileSync(file))
  }
}

function history(live) {
  const old = join(live, receipt)
  if (!existsSync(old)) {
    ok(!text(join(live, client)).includes(prefix), 'Missing live release-media.json')
    return { demos:[], root:null }
  }
  return verifyInstalled(live)
}

function base(live) {
  return { runtime:resolve(live), bundle:hash(readFileSync(join(live, client))),
    receipt:existsSync(join(live, receipt)) ? hash(readFileSync(join(live, receipt))) : null }
}

function stage(root, date, page, contents) {
  const parent = join(root, date)
  mkdirSync(parent, { recursive:true })
  const temporary = mkdtempSync(join(parent, '.upload-'))
  try {
    for (const [name, bytes] of contents) {
      writeFileSync(join(temporary, name), bytes, { flag:'wx' })
      checkBytes(name, readFileSync(join(temporary, name)))
    }
    renameSync(temporary, join(parent, page.id))
  } finally {
    // Only this invocation's uncommitted staging directory can be removed.
    if (existsSync(temporary)) rmSync(temporary, { recursive:true })
  }
}

function newRoot(store, previous) {
  mkdirSync(store, { recursive:true })
  const root = mkdtempSync(join(realpathSync(store), 'snapshot-'))
  for (const { date, pages } of previous.demos) {
    for (const page of pages) {
      mkdirSync(join(root, date, page.id), { recursive:true })
      for (const name of files(page)) {
        const path = join(date, page.id, name)
        try {
          linkSync(join(previous.root, path), join(root, path))
        } catch (error) {
          if (!['EXDEV','ENOTSUP','EMLINK'].includes(error.code)) throw error
          copyFileSync(join(previous.root, path), join(root, path), constants.COPYFILE_EXCL)
        }
      }
    }
  }
  return root
}

export async function prepare({ date, candidate, revision, previous, store, session = connect, work }) {
  const fallback = { demos:previous.demos, root:previous.root, outcomes:[] }
  if (!date) return { ...fallback, reason:'no-new-confirmed-note' }
  if (revision === 'text') return { ...fallback, reason:'text-only' }
  ok(/^[1-9]\d*$/.test(revision) && Number.isSafeInteger(Number(revision)), 'Expected BC revision or text')
  let bc, review
  try {
    bc = await session()
    review = bc.origin + '/api/announcements/' + date + '/history/' + revision
    const snapshot = await bc.snapshot(date, revision)
    if (snapshot.date !== date || snapshot.candidate !== candidate || snapshot.revision !== Number(revision)) {
      return { ...fallback, review, reason:'review-mismatch' }
    }
    ok(['card','dialog'].includes(snapshot.mode) && Array.isArray(snapshot.pages))
    const outcomes = structuredClone(snapshot.outcomes)
    const approved = outcomes.filter(item => item.status === 'approved')
    deepStrictEqual(approved.map(item => item.id), snapshot.pages.map(p => p.id))
    ok(new Set(approved.map(item => item.id)).size === approved.length)
    const pages = []
    let root
    for (const [index, page] of snapshot.pages.entries()) {
      const decision = approved[index]
      if (decision.reviewedOn !== undefined) {
        decision.compatibility = compatibility(decision, candidate, work)
        if (['changed','unknown'].includes(decision.compatibility)) {
          decision.status = 'needs-review'
          console.warn('需要复核', page.id, decision.compatibility)
          continue
        }
      }
      let failure = 'invalid-page'
      try {
        ok(/^[a-f0-9]{64}$/.test(decision.digest) && page.title.zh.trim() && page.summary.zh.trim())
        ok(!page.action || ['open','template','example'].includes(page.action.kind))
        const names = files(page)
        const contents = new Map()
        for (const name of names) {
          failure = 'download-failed'
          const bytes = await bc.download(name)
          failure = 'type-or-digest'
          checkBytes(name, bytes)
          contents.set(name, bytes)
        }
        failure = 'upload-failed'
        root ??= newRoot(store, previous)
        stage(root, date, page, contents)
        pages.push(page)
      } catch {
        decision.status = failure
      }
    }
    if (!pages.length) return { ...fallback, review, outcomes, reason:'no-ready-pages' }
    // Refuse to combine versions if the editor changed an item during transfer.
    deepStrictEqual(await bc.snapshot(date, revision), snapshot)
    return { review, outcomes, root, demos:[{ date, mode:snapshot.mode, pages }, ...previous.demos] }
  } catch (error) {
    return { ...fallback, review, reason:error.message === 'BC-HTTP-409' ? 'review-changed' : 'review-unavailable' }
  } finally {
    if (bc) await bc.close().catch(() => console.warn('BC logout failed'))
  }
}

function replaceOnce(file, before, after) {
  const source = text(file)
  ok(source.split(before).length === 2, 'Candidate source changed. Update release integration: ' + file)
  writeFileSync(file, source.replace(before, () => after))
}

export async function freeze(work, live, candidate, store, revision, session) {
  ok(/^[a-f0-9]{40}$/.test(candidate) && isAbsolute(store))
  ok(!existsSync(join(work, receipt)) && !existsSync(join(work, '.dsh-build/client-build-environment.json')))
  for (const dir of [work, live]) {
    const rel = relative(resolve(dir), resolve(store))
    ok(isAbsolute(rel) || rel.startsWith('..' + sep), 'Media store must be outside the runtime and clone')
  }
  const before = base(live)
  const previous = history(live)
  const versions = json(join(work, notes, 'release-notes.json')).versions
  const released = readBundledNotes(live).versions
  const current = latest(versions)
  const date = current && current > (released.map(v => v.id).sort().at(-1) ?? '') ? current : null
  for (const demo of previous.demos) ok(versions.some(v => v.id === demo.date && v.confirmed), 'Missing historical note ' + demo.date)
  const result = await prepare({ date, candidate, revision, previous, store, session, work })
  const record = { schema:1, candidate, revision, date, latest:current ?? null, before,
    frozenAt:new Date().toISOString(), ...result }
  deepStrictEqual(base(live), before)
  const encoded = payload(record)
  replaceOnce(join(work, notes, 'release-demos.ts'), 'releaseDemos([])',
    "releaseDemos((JSON.parse(decodeURIComponent('" + encoded + "')) as { dshDemosV1: Parameters<typeof releaseDemos>[0] }).dshDemosV1)")
  if (record.root) {
    replaceOnce(join(work, 'packages/bundle/web-app/src/index.ts'),
      '...config.releaseMediaDir == null ? {} : { releaseMediaDir: config.releaseMediaDir },',
      'releaseMediaDir: ' + JSON.stringify(record.root.replaceAll('\\', '/')) + ',')
  }
  save(join(work, receipt), record)
  console.log(JSON.stringify({ date, revision, reason:record.reason, review:record.review, outcomes:record.outcomes }))
  return record
}

export function verifyInstalled(runtime, work, sha, checkFiles = true) {
  const record = json(join(runtime, receipt))
  ok(record.schema === 1 && (!sha || record.candidate === sha), 'Candidate SHA mismatch')
  if (work) deepStrictEqual(json(join(work, receipt)), record)
  const bundle = text(join(runtime, client))
  ok(bundle.includes(payload(record)), 'Installed client differs from frozen demos. Rebuild the candidate.')
  const versions = readBundledNotes(runtime).versions
  ok((latest(versions) ?? null) === record.latest, 'Installed notes differ from freeze')
  if (work) deepStrictEqual(versions, json(join(work, notes, 'release-notes.json')).versions)
  if (record.demos.length) {
    ok(text(join(runtime, host)).includes(record.root.replaceAll('\\', '/')), 'Wrong Web media directory')
    for (const { date, pages } of record.demos) {
      ok(versions.some(note => note.id === date && note.confirmed))
      if (checkFiles) for (const page of pages) readPage(record.root, date, page)
    }
  }
  const origin = join(runtime, 'prove' + 'nance.json')
  if (existsSync(origin)) {
    const metadata = json(origin)
    ok(metadata.source.commit === record.candidate && metadata.releaseMedia === digest(record), 'Media receipt drift')
  }
  return record
}

export function install(work, runtime, live) {
  const record = json(join(work, receipt))
  deepStrictEqual(base(live), record.before, 'Live changed after freeze')
  ok(!existsSync(join(runtime, 'management/release.json')), 'Already sealed')
  save(join(runtime, receipt), record)
  verifyInstalled(runtime, work)
}

export function cutover(target, live, rollback) {
  if (rollback) {
    // Broken media on the outgoing version must not prevent restoring a healthy target.
    const current = verifyInstalled(live, undefined, undefined, false)
    deepStrictEqual(base(target), current.before, 'Not the recorded rollback runtime')
    history(target)
  } else {
    const candidate = verifyInstalled(target)
    deepStrictEqual(base(live), candidate.before, 'Live changed since candidate build')
    history(live)
  }
}

async function preflight(date, revision, candidate) {
  ok(datePattern.test(date) && /^[1-9]\d*$/.test(revision) && /^[a-f0-9]{40}$/.test(candidate))
  const bc = await connect()
  try {
    const doc = await bc.snapshot(date, revision)
    ok(doc.candidate === candidate && doc.date === date && doc.revision === Number(revision), 'BC release target mismatch')
    for (const row of doc.outcomes) {
      const state = row.status === 'approved' ? compatibility(row, candidate, process.cwd()) : row.status
      console.log(row.id, state, ['unknown','changed'].includes(state) ? '请在本版复核，未确认时仅发文字' : '')
    }
  } finally { await bc.close() }
}

async function markShipped(runtime) {
  const record = verifyInstalled(runtime)
  const digests = Object.fromEntries(record.outcomes.filter(r=>r.status==='approved').map(r=>[r.id,r.digest]))
  if (!record.date || !Object.keys(digests).length) return
  ok(existsSync(join(runtime,'management/release.json')), 'Expected sealed runtime')
  const bc = await connect()
  try {
    ok(record.review === bc.origin + '/api/announcements/' + record.date + '/history/' + record.revision)
    console.log(await bc.shipped(record.date, { revision:Number(record.revision), candidate:record.candidate, digests }))
  } finally { await bc.close() }
}

if (import.meta.main ?? (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'freeze' && args.length === 5) await freeze(...args)
  else if (command === 'preflight' && args.length === 3) await preflight(...args)
  else if (command === 'shipped' && args.length === 1) await markShipped(args[0])
  else if (command === 'install' && args.length === 3) install(...args)
  else if (command === 'verify' && args.length === 1) verifyInstalled(args[0])
  else if (['cutover','rollback'].includes(command) && args.length === 2) cutover(args[0], args[1], command === 'rollback')
  else throw Error('Expected preflight DATE REVISION SHA | freeze WORK LIVE SHA STORE REVISION | install WORK RUNTIME LIVE | verify RUNTIME | cutover TARGET LIVE | rollback TARGET LIVE | shipped RUNTIME')
}
