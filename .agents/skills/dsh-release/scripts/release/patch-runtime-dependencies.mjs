// Apply or verify the source checkout's pnpm patches in an npm-installed runtime.
// Usage: node patch-runtime-dependencies.mjs <apply|check> <runtime> <built source>
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

function within(root, target) {
  const path = relative(root, target)
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
}

function runGit(cwd, args) {
  const result = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', ...args], { cwd, encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}

/**
 * Apply or verify the built source checkout's patches on installed npm packages.
 * @param {string} runtimeArg - Candidate runtime with an installed node_modules tree.
 * @param {string} sourceArg - Built source checkout declaring patchedDependencies.
 * @param {'apply' | 'check'} mode - Apply to an unsealed candidate or check existing files.
 * @returns {{ spec: string, path: string }[]} Matched packages relative to the runtime.
 */
export function patchRuntimeDependencies(runtimeArg, sourceArg, mode) {
  if (mode !== 'apply' && mode !== 'check') throw new Error('expected apply or check')
  const runtime = realpathSync(resolve(runtimeArg))
  const source = realpathSync(resolve(sourceArg))
  if (mode === 'apply' && existsSync(join(runtime, 'management', 'release.json'))) {
    throw new Error('refusing to modify a sealed runtime')
  }
  const require = createRequire(join(source, 'package.json'))
  const yaml = require('js-yaml')
  const config = yaml.load(readFileSync(join(source, 'pnpm-workspace.yaml'), 'utf8'))
  if (!config || typeof config !== 'object' || !config.patchedDependencies || typeof config.patchedDependencies !== 'object') {
    throw new Error('source pnpm-workspace.yaml has no patchedDependencies map')
  }
  const patches = new Map()
  for (const [spec, value] of Object.entries(config.patchedDependencies)) {
    const split = spec.lastIndexOf('@')
    if (split <= 0 || split === spec.length - 1 || typeof value !== 'string') throw new Error(`unsupported patched dependency: ${spec}`)
    const patch = resolve(source, value)
    if (!within(source, patch) || !existsSync(patch)) throw new Error(`missing source patch: ${spec}`)
    patches.set(spec, patch)
  }
  const targets = []
  const consumers = []
  const visited = new Set()
  const visitedPackages = new Set()
  function walkModules(modules) {
    if (!existsSync(modules)) return
    const realModules = realpathSync(modules)
    if (!within(runtime, realModules)) throw new Error(`node_modules points outside runtime: ${modules}`)
    if (visited.has(realModules)) return
    visited.add(realModules)
    for (const entry of readdirSync(modules, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const path = join(modules, entry.name)
      if (entry.name.startsWith('@')) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
        const scope = realpathSync(path)
        if (!within(runtime, scope)) throw new Error(`scope points outside runtime: ${path}`)
        for (const item of readdirSync(path, { withFileTypes: true })) {
          if (item.isDirectory() || item.isSymbolicLink()) visitPackage(join(path, item.name))
        }
      } else if (entry.isDirectory() || entry.isSymbolicLink()) visitPackage(path)
    }
  }
  function visitPackage(path) {
    const actual = realpathSync(path)
    if (!within(runtime, actual)) throw new Error(`package points outside runtime: ${path}`)
    if (visitedPackages.has(actual)) return
    visitedPackages.add(actual)
    const manifest = join(actual, 'package.json')
    if (existsSync(manifest)) {
      if (!within(runtime, realpathSync(manifest))) throw new Error(`manifest points outside runtime: ${manifest}`)
      const data = JSON.parse(readFileSync(manifest, 'utf8'))
      consumers.push({ path: actual, manifest: data })
      const spec = `${data.name}@${data.version}`
      const patch = patches.get(spec)
      if (patch) targets.push({ spec, patch, path: actual })
    }
    walkModules(join(actual, 'node_modules'))
  }
  const modules = join(runtime, 'node_modules')
  if (!existsSync(modules)) throw new Error('runtime node_modules is missing')
  walkModules(modules)
  const runtimeManifest = join(runtime, 'package.json')
  if (existsSync(runtimeManifest)) consumers.push({ path: runtime, manifest: JSON.parse(readFileSync(runtimeManifest, 'utf8')) })
  function resolveDependency(consumer, name) {
    if (consumer.manifest.name === name && consumer.manifest.exports !== undefined) return consumer
    let current = consumer.path
    for (;;) {
      if (basename(current).toLowerCase() !== 'node_modules') {
        const candidate = join(current, 'node_modules', ...name.split('/'))
        for (const suffix of ['', '.js', '.json', '.node']) {
          const file = candidate + suffix
          if (existsSync(file) && statSync(file).isFile()) throw new Error(`${name} resolves to a file without package.json: ${file}`)
        }
        if (existsSync(candidate)) {
          const path = realpathSync(candidate)
          if (!within(runtime, path)) throw new Error(`dependency points outside runtime: ${candidate}`)
          const manifest = join(candidate, 'package.json')
          if (!existsSync(manifest)) throw new Error(`${name} dependency directory has no package.json: ${candidate}`)
          if (!within(runtime, realpathSync(manifest))) throw new Error(`dependency points outside runtime: ${candidate}`)
          return { path, manifest: JSON.parse(readFileSync(manifest, 'utf8')) }
        }
      }
      if (current === runtime) return undefined
      const parent = dirname(current)
      if (parent === current || !within(runtime, parent)) return undefined
      current = parent
    }
  }
  for (const consumer of consumers) {
    const requested = new Map()
    for (const [name, wanted] of Object.entries(consumer.manifest.dependencies ?? {})) requested.set(name, { wanted, optional: false })
    for (const [name, wanted] of Object.entries(consumer.manifest.optionalDependencies ?? {})) requested.set(name, { wanted, optional: true })
    for (const [name, wanted] of Object.entries(consumer.manifest.peerDependencies ?? {})) {
      if (!requested.has(name)) requested.set(name, { wanted, optional: consumer.manifest.peerDependenciesMeta?.[name]?.optional === true })
    }
    for (const [name, request] of requested) {
      const spec = `${name}@${request.wanted}`
      if (!patches.has(spec)) continue
      const actual = resolveDependency(consumer, name)
      if (actual === undefined) {
        if (request.optional) continue
        throw new Error(`${name} required by ${consumer.manifest.name ?? consumer.path} is not installed at ${consumer.path}`)
      }
      if (actual.manifest.name !== name || actual.manifest.version !== request.wanted) {
        throw new Error(`${name} version ${actual.manifest.version} does not match ${request.wanted} for ${consumer.manifest.name ?? consumer.path} at ${consumer.path}`)
      }
      if (!targets.some(target => target.path === actual.path && target.spec === spec)) {
        throw new Error(`installed ${name} was not examined for workspace patches at ${actual.path}`)
      }
    }
  }
  const apply = []
  for (const target of targets) {
    const reverse = runGit(target.path, ['--check', '--reverse', target.patch])
    if (reverse.status === 0) continue
    if (mode === 'check') throw new Error(`workspace patch missing or modified: ${target.spec} at ${target.path}\n${reverse.stderr}`)
    const forward = runGit(target.path, ['--check', target.patch])
    if (forward.status !== 0) throw new Error(`cannot apply workspace patch: ${target.spec} at ${target.path}\n${forward.stderr}`)
    apply.push(target)
  }
  for (const target of apply) {
    const result = runGit(target.path, [target.patch])
    if (result.status !== 0) throw new Error(`workspace patch failed: ${target.spec} at ${target.path}\n${result.stderr}`)
    const verified = runGit(target.path, ['--check', '--reverse', target.patch])
    if (verified.status !== 0) throw new Error(`workspace patch did not verify: ${target.spec} at ${target.path}\n${verified.stderr}`)
  }
  return targets.map(({ spec, path }) => ({ spec, path: relative(runtime, path) }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , mode, runtime, source] = process.argv
  if (!mode || !runtime || !source) throw new Error('usage: patch-runtime-dependencies.mjs <apply|check> <runtime> <built source>')
  const targets = patchRuntimeDependencies(runtime, source, mode)
  console.log(`workspace patches ${mode}: ${targets.length} installed package(s)`)
  for (const target of targets) console.log(`  ${target.spec}: ${target.path}`)
}
