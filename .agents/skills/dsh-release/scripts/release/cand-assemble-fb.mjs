// cand-assemble.mjs - turn a directory of packed tarballs into an npm-installable runtime project.
//   1. re-issue baoluo-deployment-bundle with its exact business-package pins moved to the packed versions
//      (the live bundle pins 0.2.0-rc.1, which no tarball in this release carries);
//   2. write package.json listing every tarball as a file: dependency, like the live runtime does;
//   3. seed package-lock.json from the live runtime's lock minus every @deepseek-ai/* and bundle entry, so the
//      THIRD-PARTY dependency versions stay where production has been running them for days.
// usage: node cand-assemble.mjs <release dir> <live bundle tgz> <live package-lock.json>
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const [releaseArg, liveBundleArg, liveLockArg] = process.argv.slice(2)
if (!releaseArg || !liveBundleArg || !liveLockArg) throw new Error('usage: cand-assemble.mjs <release dir> <live bundle tgz> <live package-lock.json>')
const release = resolve(releaseArg)
const tarballs = join(release, 'tarballs')
const packed = JSON.parse(readFileSync(join(tarballs, 'pack-manifest.json'), 'utf8'))
const versionOf = new Map(packed.map(entry => [entry.name, entry.version]))

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited with ${result.status}\n${result.stdout}\n${result.stderr}`)
}

// 1. the deployment bundle
const BUNDLE_VERSION = '1.0.2'
const scratch = mkdtempSync(join(tmpdir(), 'cand-bundle-'))
try {
  cpSync(resolve(liveBundleArg), join(scratch, 'live.tgz'))
  run('tar', ['-xzf', 'live.tgz'], scratch)
  const manifestPath = join(scratch, 'package', 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    const next = versionOf.get(name)
    if (next === undefined) throw new Error(`bundle depends on ${name}, which this checkout does not pack`)
    manifest.dependencies[name] = next
  }
  const fbName = '@deepseek-ai/dsh-experimental-feedback-ledger'; if (!versionOf.has(fbName)) throw new Error('feedback-ledger not packed'); manifest.dependencies[fbName] = versionOf.get(fbName)
  manifest.version = BUNDLE_VERSION
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  const file = `baoluo-deployment-bundle-${BUNDLE_VERSION}.tgz`
  run('tar', ['-czf', join(tarballs, file), '-C', scratch, 'package'])
  packed.push({ name: 'baoluo-deployment-bundle', version: BUNDLE_VERSION, family: 'baoluo', file, sha256: '', bytes: 0 })
  console.log(`bundle: ${file} (pins -> ${[...new Set(Object.values(manifest.dependencies))].join(', ')})`)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}

// 2. package.json
const dependencies = {}
for (const entry of [...packed].sort((a, b) => a.name.localeCompare(b.name))) dependencies[entry.name] = `file:tarballs/${entry.file}`
const runtime = { name: 'baoluo-dsh-runtime', version: '1.0.0', private: true, type: 'module', dependencies }
writeFileSync(join(release, 'package.json'), `${JSON.stringify(runtime, null, 2)}\n`)
console.log(`package.json: ${String(Object.keys(dependencies).length)} file: dependencies`)

// 3. seed lock: third-party entries only
const live = JSON.parse(readFileSync(resolve(liveLockArg), 'utf8'))
const kept = {}
let dropped = 0
for (const [key, value] of Object.entries(live.packages ?? {})) {
  if (key === '') continue
  if (/(^|\/)node_modules\/(@deepseek-ai\/|baoluo-deployment-bundle)/.test(key)) { dropped += 1; continue }
  kept[key] = value
}
const seeded = {
  name: runtime.name,
  version: runtime.version,
  lockfileVersion: live.lockfileVersion ?? 3,
  requires: true,
  packages: { '': { name: runtime.name, version: runtime.version, dependencies }, ...kept },
}
writeFileSync(join(release, 'package-lock.json'), `${JSON.stringify(seeded, null, 2)}\n`)
console.log(`package-lock.json seeded: ${String(Object.keys(kept).length)} third-party entries kept, ${String(dropped)} @deepseek-ai/bundle entries dropped`)
