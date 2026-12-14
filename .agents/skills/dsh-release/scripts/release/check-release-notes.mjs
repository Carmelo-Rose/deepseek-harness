// check-release-notes.mjs - compare the notes a live client bundle carries with the working tree.
// usage: node check-release-notes.mjs --repo <repo root> --live <live release dir>
//
// Read-only. Exit 1 when a released entry changed or disappeared, or when the working tree adds an
// entry whose id is not newer than the live latest (a retroactive history insertion).
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'

const NOTES_PATH = 'packages/client/ui-release-notes/src/notes/release-notes.json'
const BACKLOG_PATH = '.agents/skills/dsh-release/release-notes-backlog.md'
const BUNDLE_PATH ='node_modules/@deepseek-ai/dsh-client-ui-release-notes/lib/client.js'
// tsdown output is sometimes minified (2026-11-14 bundle: no spaces around '='), so match both spellings.
const BUNDLE_MARKER = /var release_notes_default\s*=\s*/
const GROUPS = ['features', 'improvements', 'fixes']

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index]
    if (name !== '--repo' && name !== '--live' && name !== '--allow-changed') throw new Error(`unknown argument ${name}`)
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`)
    args[name.slice(2)] = value
    index += 1
  }
  if (args.repo === undefined || args.live === undefined) throw new Error('both --repo and --live are required')
  // --allow-changed <id>[,<id>]: one-off, user-approved edit of an already released entry (e.g. deleting a line).
  const allowChanged = new Set((args['allow-changed'] ?? '').split(',').filter(id => id !== ''))
  return { repo: resolve(args.repo), live: resolve(args.live), allowChanged }
}

/** Find the closing brace of the object that starts at `open`, ignoring braces inside strings. */
function objectEnd(source, open) {
  let depth = 0
  let quote = ''
  let escaped = false
  for (let index = open; index < source.length; index += 1) {
    const char = source[index]
    if (quote !== '') {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return index + 1
    }
  }
  throw new Error('the bundled notes object is not terminated')
}

function versionsOf(value, where) {
  if (typeof value !== 'object' || value === null || !Array.isArray(value.versions)) {
    throw new Error(`${where} has no versions array`)
  }
  return value.versions
}

/** Read the notes literal tsdown inlines into the shipped client bundle. */
export function readBundledNotes(liveDir) {
  const bundlePath = join(liveDir, BUNDLE_PATH)
  let source
  try {
    source = readFileSync(bundlePath, 'utf8')
  } catch (error) {
    throw new Error(`cannot read the live client bundle at ${bundlePath}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const found = BUNDLE_MARKER.exec(source)
  if (found === null) throw new Error(`cannot find var release_notes_default = in ${bundlePath}`)
  const open = source.indexOf('{', found.index + found[0].length)
  if (open < 0) throw new Error(`cannot find the bundled notes object in ${bundlePath}`)
  // The literal is generated from the same JSON schema and contains no functional JS.
  const value = Function(`"use strict"; return (${source.slice(open, objectEnd(source, open))})`)()
  return { path: bundlePath, versions: versionsOf(value, bundlePath) }
}

function serializedCounts(items) {
  const counts = new Map()
  for (const item of items) {
    const key = JSON.stringify(item)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/** Items in `left` that `right` does not contain with the same multiplicity. */
function extraItems(left, right) {
  const counts = serializedCounts(right)
  let extra = 0
  for (const item of left) {
    const key = JSON.stringify(item)
    const count = counts.get(key) ?? 0
    if (count === 0) extra += 1
    else counts.set(key, count - 1)
  }
  return extra
}

function describeChanges(live, current) {
  if (live.confirmed !== current.confirmed) {
    console.log(`  confirmed: live ${String(live.confirmed)}, current ${String(current.confirmed)}`)
  }
  if (!isDeepStrictEqual(live.headline, current.headline)) console.log('  headline changed')
  for (const group of GROUPS) {
    const liveItems = Array.isArray(live[group]) ? live[group] : []
    const currentItems = Array.isArray(current[group]) ? current[group] : []
    if (isDeepStrictEqual(liveItems, currentItems)) continue
    const added = extraItems(currentItems, liveItems)
    const removed = extraItems(liveItems, currentItems)
    if (added === 0 && removed === 0) {
      console.log(`  ${group}: item order changed`)
      continue
    }
    console.log(`  ${group}: live ${String(liveItems.length)}, current ${String(currentItems.length)}, added ${String(added)}, removed ${String(removed)}`)
  }
}

/** Count backlog table rows whose status cell is exactly "待写". A missing file means nothing is deferred. */
function backlogPending(repo) {
  let text
  try {
    text = readFileSync(join(repo, BACKLOG_PATH), 'utf8')
  } catch {
    return 0
  }
  return text.split(/\r?\n/).filter(line => /^\|.*\|\s*待写\s*\|\s*$/.test(line)).length
}

function main() {
  const { repo, live, allowChanged } = parseArgs(process.argv.slice(2))
  const notesPath = join(repo, NOTES_PATH)
  const { path: bundlePath, versions: liveVersions } = readBundledNotes(live)
  const currentVersions = versionsOf(JSON.parse(readFileSync(notesPath, 'utf8')), notesPath)

  console.log(`live bundle: ${bundlePath}`)
  console.log(`working tree: ${notesPath}`)

  const currentById = new Map(currentVersions.map(version => [version.id, version]))
  const liveIds = new Set(liveVersions.map(version => version.id))
  let failures = 0
  for (const liveVersion of liveVersions) {
    const current = currentById.get(liveVersion.id)
    if (current === undefined) {
      console.log(`MISSING  ${liveVersion.id}  released entry is absent from the working tree`)
      failures += 1
      continue
    }
    if (isDeepStrictEqual(current, liveVersion)) {
      console.log(`OK       ${liveVersion.id}`)
      continue
    }
    const allowed = allowChanged.has(liveVersion.id)
    console.log(`CHANGED  ${liveVersion.id}${allowed ? '  (allowed by --allow-changed, user-approved one-off)' : ''}`)
    describeChanges(liveVersion, current)
    if (!allowed) failures += 1
  }

  const latestLiveId = liveVersions.map(version => version.id).sort().at(-1)
  const pending = currentVersions.filter(version => !liveIds.has(version.id))
  let newerPending = 0
  for (const version of pending) {
    if (latestLiveId !== undefined && version.id <= latestLiveId) {
      console.log(`RETROACTIVE ${version.id}  not newer than the live latest ${latestLiveId}`)
      failures += 1
      continue
    }
    console.log(`PENDING  ${version.id}`)
    newerPending += 1
  }
  if (newerPending > 1) {
    console.log(`WARN     ${String(newerPending)} pending entries; fold all unreleased changes into one entry before release`)
  }

  // Informational only: items parked by a deferred release wait here until the next entry is written.
  const backlog = backlogPending(repo)
  if (backlog > 0) {
    console.log(`BACKLOG  ${String(backlog)} deferred item(s) still marked "待写" in ${BACKLOG_PATH}`)
    if (newerPending > 0) console.log('NOTE     fold the backlog items into the pending entry, then mark them as written')
    else console.log('NOTE     no pending entry: fold them into the next entry you add, or keep deferring')
  }

  console.log(failures === 0 ? 'RESULT: PASS' : `RESULT: FAIL (${String(failures)})`)
  process.exitCode = failures === 0 ? 0 : 1
}

if (import.meta.main ?? (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)) try {
  main()
} catch (error) {
  console.error(`release notes check: ${error instanceof Error ? error.message : String(error)}`)
  console.error('usage: node check-release-notes.mjs --repo <repo root> --live <live release dir>')
  process.exitCode = 2
}
