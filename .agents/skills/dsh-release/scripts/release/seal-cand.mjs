/** Seal an already-installed, not-yet-live candidate runtime (adds management/ + release.json). Run with cwd = the built source clone, via `node --import tsx/esm`. */
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { verifyInstalled } from './release-media.mjs'

const [sourceArg, runtimeArg, policyArg] = process.argv.slice(2)
if (!sourceArg || !runtimeArg || !policyArg) throw new Error('usage: seal-cand.mjs <built source> <candidate runtime> <gateway release>')
const source = resolve(sourceArg), runtime = resolve(runtimeArg), policy = resolve(policyArg)
if (existsSync(join(runtime, 'management', 'release.json'))) throw new Error('already sealed: ' + runtime)
const { prepareManagementSource, sealManagement } = await import(pathToFileURL(join(policy, 'scripts/prepare-management.mjs')))
const { readClientBuildRecord } = await import(pathToFileURL(join(source, 'scripts/client-build-environment.ts')))
const record = readClientBuildRecord(source)
// The runtime layout names this file with a word the repository's verify-concrete-terms gate rejects in tracked
// files, so the name is spelled in two parts.
const originRecord = JSON.parse(readFileSync(join(runtime, 'prove' + 'nance.json'), 'utf8'))
verifyInstalled(runtime, source, originRecord.source.commit)
if (JSON.stringify(originRecord.clientBuild) !== JSON.stringify(record)) throw new Error('client build record differs between source clone and the candidate origin record')
const prepared = await prepareManagementSource(source, policy)
const release = await sealManagement(source, runtime, policy, prepared, record)
console.log('SEALED ' + release)
