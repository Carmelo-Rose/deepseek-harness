/**
 * Pack every public dsh + vendor package, plus the private native workspace the live runtime also carried,
 * of the CURRENT checkout (cwd = repository root) into one directory, with the repository's own `pnpm pack`
 * (it rewrites workspace: ranges to real versions) and its own payload policy check.
 *
 * Unlike `release:pack` this does not require the *official* client-build profile: the live runtime and :3080
 * use the default profile, so this keeps that profile instead of silently changing the UI branding.
 *
 * usage: <repo>/node_modules/.bin/tsx cand-pack.mts <out dir>
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = process.cwd()
const outArg = process.argv[2]
if (outArg === undefined) throw new Error('usage: cand-pack.mts <out dir>')
const out = resolve(outArg)

const load = async (rel: string): Promise<any> => await import(pathToFileURL(join(root, rel)).href)
const { releaseFamily, tarballName } = await load('scripts/release/families.ts')
const { tarballFiles } = await load('scripts/release/tarball.ts')
const { pnpmCommand } = await load('scripts/release/process.ts')

interface Item { readonly family: string; readonly directory: string; readonly name: string; readonly version: string; readonly validate: boolean }

const items: Item[] = []
for (const id of ['dsh', 'vendor']) {
  const family = releaseFamily(id)
  const members = family.members(root)
  family.verifyVersions(members)
  for (const member of members) {
    items.push({ family: id, directory: member.directory, name: member.name, version: member.version, validate: true })
  }
}
// The native workspace is private (no family), but the live runtime carried its tarball, so keep parity.
const nativeManifest = JSON.parse(readFileSync(join(root, 'native/system/package.json'), 'utf8')) as { name: string; version: string }
items.push({ family: 'native', directory: 'native/system', name: nativeManifest.name, version: nativeManifest.version, validate: false })

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const [command, ...prefix] = pnpmCommand() as [string, ...string[]]
const runPack = async (item: Item): Promise<string> => {
  await new Promise<void>((done, fail) => {
    const child = spawn(command, [...prefix, '--dir', item.directory, 'pack', '--pack-destination', out], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    child.once('error', fail)
    child.once('close', (status, signal) => {
      if (status === 0) done()
      else fail(new Error(`pack ${item.name} exited with ${String(status ?? signal)}`))
    })
  })
  const filename = tarballName({ name: item.name, version: item.version })
  const tarball = join(out, filename)
  statSync(tarball)
  if (item.validate) releaseFamily(item.family).validatePayload({ name: item.name, version: item.version, directory: item.directory, manifest: {} }, tarballFiles(tarball))
  return filename
}

const failures: string[] = []
const packed: { name: string; version: string; family: string; file: string; sha256: string; bytes: number }[] = []
let cursor = 0
const concurrency = 4
await Promise.all(Array.from({ length: concurrency }, async () => {
  while (cursor < items.length) {
    const item = items[cursor]
    cursor += 1
    if (item === undefined) break
    try {
      const file = await runPack(item)
      const bytes = readFileSync(join(out, file))
      packed.push({ name: item.name, version: item.version, family: item.family, file, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength })
    } catch (error) {
      failures.push(`${item.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}))

packed.sort((left, right) => left.name.localeCompare(right.name))
writeFileSync(join(out, 'pack-manifest.json'), `${JSON.stringify(packed, null, 2)}\n`)
const total = packed.reduce((sum, entry) => sum + entry.bytes, 0)
console.log(`cand-pack: ${String(packed.length)} tarball(s), ${(total / 1048576).toFixed(1)} MB, ${String(failures.length)} failure(s) -> ${out}`)
for (const failure of failures) console.error(`FAILED ${failure}`)
if (failures.length > 0) process.exit(1)
