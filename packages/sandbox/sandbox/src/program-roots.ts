/**
 * Directories that hold this process's dsh program files. `workspace-write`
 * never grants writes inside them, including when the session cwd is one of
 * them or a parent of one. `danger-full-access` is unchanged.
 *
 * A source checkout is the nearest ancestor whose `package.json` name is
 * `@deepseek-ai/dsh-root`, and the walk stops at `node_modules` so a checkout
 * that merely contains this install is not treated as the program. An
 * installed copy is every `node_modules/@deepseek-ai` scope on the given
 * spelling and, when it differs, on the canonical path, plus the real path of
 * each `dsh` and `dsh-*` child (pnpm's store path is not always under the
 * hoisted scope). A `.pnpm` segment also records the sibling hoisted scope
 * when that directory exists. When neither marker matches, the nearest
 * package directory containing the module is used.
 *
 * @module dsh-sandbox/program-roots
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonicalPath } from './canonical.ts'

const HARNESS_ROOT_PACKAGE = '@deepseek-ai/dsh-root'
const SCOPE_NAME = '@deepseek-ai'

let cached: readonly string[] | undefined

/**
 * Canonical program directories for this process.
 * @returns the cached discovery result for this module.
 */
export function programRoots(): readonly string[] {
  cached ??= discoverProgramRoots(fileURLToPath(import.meta.url))
  return cached
}

/**
 * Resolve the program directories that contain `moduleFile`.
 * @param moduleFile - a file inside the running program, spelled as a filesystem path.
 * @returns at least one canonical directory. An installed scope wins over a
 *   surrounding source checkout.
 */
export function discoverProgramRoots(moduleFile: string): readonly string[] {
  const lexical = dirname(moduleFile)
  const start = canonicalPath(lexical)
  const installed = new Set<string>()
  collectInstalledScopes(lexical, installed)
  // `import.meta.url` may already be canonical. A caller that still spells a
  // symlink keeps the `node_modules` walk on that spelling, because realpath
  // can land in a store directory that no longer contains `node_modules`.
  if (start !== lexical) collectInstalledScopes(start, installed)
  if (installed.size > 0) return [...installed]
  return [sourceRepositoryRoot(start) ?? nearestPackageDirectory(start) ?? start]
}

/**
 * Whether `path` is a program directory or lies inside one.
 * @param path - a filesystem path, canonicalized before comparison.
 * @param roots - program directories; defaults to {@link programRoots}.
 * @returns true when `path` is one of the roots or a descendant.
 */
export function isPathInsideProgram(path: string, roots: readonly string[] = programRoots()): boolean {
  const target = canonicalPath(path)
  return roots.some(root => isLexicallyInside(target, root))
}

/**
 * Whether a workspace and the program directories share any files.
 * @param workspaceRoot - the workspace-write root.
 * @param roots - program directories; defaults to {@link programRoots}.
 * @returns true when either path is inside the other, including equality.
 */
export function workspaceOverlapsProgram(workspaceRoot: string, roots: readonly string[] = programRoots()): boolean {
  const workspace = canonicalPath(workspaceRoot)
  return roots.some(root => isLexicallyInside(workspace, root) || isLexicallyInside(root, workspace))
}

/**
 * Program directories strictly inside `root` (the root itself is excluded).
 * @param root - candidate writable root.
 * @param roots - program directories; defaults to {@link programRoots}.
 * @returns the canonical program directories that a grant of `root` would cover.
 */
export function programRootsStrictlyInside(root: string, roots: readonly string[] = programRoots()): readonly string[] {
  const canonicalRoot = canonicalPath(root)
  return roots.filter(program => isLexicallyInside(program, canonicalRoot) && !sameLexicalPath(program, canonicalRoot))
}

/**
 * Whether `path` is a program directory or a descendant, compared as text.
 * Does not resolve symlinks or stat the filesystem.
 * @param path - a canonical path, compared as given.
 * @param roots - canonical program directories.
 * @returns true when `path` equals a root or uses it as a directory prefix.
 */
export function isLexicallyInsideProgram(path: string, roots: readonly string[]): boolean {
  return roots.some(root => isLexicallyInside(path, root))
}

/**
 * Collapse program directories for a containment check. A directory under a
 * `.pnpm` store is replaced by that store, and a directory lexically inside
 * another collapsed root is dropped. Every original root stays covered.
 * @param roots - canonical program directories.
 * @returns the collapsed directories, without resolving them.
 */
export function collapseProgramRoots(roots: readonly string[]): readonly string[] {
  const chosen: string[] = []
  const seen = new Set<string>()
  for (const root of roots) {
    const next = pnpmStoreAncestor(root) ?? root
    const key = pathKey(next)
    if (seen.has(key)) continue
    seen.add(key)
    chosen.push(next)
  }
  return chosen.filter(root => !chosen.some(other => isStrictlyLexicallyInside(root, other)))
}

/**
 * Whether `targetKey` is inside a program directory. The prefix check handles
 * the common path. `sameDirectory` runs only after every prefix misses, and
 * only against {@link collapseProgramRoots}, so an alias of a covered
 * directory is still refused.
 * @param targetKey - canonical target path.
 * @param roots - program directories from {@link programRoots}.
 * @param sameDirectory - identity comparison for one collapsed root.
 * @returns true when a prefix matches or `sameDirectory` matches.
 */
export async function targetInsideProgramRoots(
  targetKey: string,
  roots: readonly string[],
  sameDirectory: (targetKey: string, root: string) => Promise<boolean>,
): Promise<boolean> {
  const collapsed = collapseProgramRoots(roots)
  if (isLexicallyInsideProgram(targetKey, collapsed)) return true
  for (const root of collapsed) {
    if (await sameDirectory(targetKey, root)) return true
  }
  return false
}

function collectInstalledScopes(start: string, roots: Set<string>): void {
  const parts = start.split(sep)
  for (let index = 0; index < parts.length; index += 1) {
    if (parts[index] !== 'node_modules') continue
    if (parts[index + 1] === '.pnpm') addScope(roots, join(absoluteFromParts(parts.slice(0, index + 1)), SCOPE_NAME))
    if (parts[index + 1] !== SCOPE_NAME) continue
    addScope(roots, absoluteFromParts(parts.slice(0, index + 2)))
  }
}

function addScope(roots: Set<string>, scope: string): void {
  if (!existsSync(scope)) return
  roots.add(canonicalPath(scope))
  let names: string[]
  try {
    names = readdirSync(scope)
  } catch {
    // An unreadable scope directory is still protected; its children stay unlisted.
    return
  }
  for (const name of names) {
    if (name !== 'dsh' && !name.startsWith('dsh-')) continue
    roots.add(canonicalPath(join(scope, name)))
  }
}

function sourceRepositoryRoot(start: string): string | undefined {
  let dir = start
  for (;;) {
    if (basename(dir) === 'node_modules') return undefined
    if (readPackageName(dir) === HARNESS_ROOT_PACKAGE) return canonicalPath(dir)
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

function nearestPackageDirectory(start: string): string | undefined {
  let dir = start
  for (;;) {
    if (basename(dir) === 'node_modules') return undefined
    if (readPackageName(dir) !== undefined) return canonicalPath(dir)
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

function readPackageName(dir: string): string | undefined {
  let raw: string
  try {
    raw = readFileSync(join(dir, 'package.json'), 'utf8')
  } catch {
    // A missing or unreadable package.json means this directory is not a package root.
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // Invalid JSON is not a package manifest.
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || !('name' in parsed)) return undefined
  const { name } = parsed
  return typeof name === 'string' ? name : undefined
}

function absoluteFromParts(parts: string[]): string {
  return parts.join(sep)
}

function pnpmStoreAncestor(root: string): string | undefined {
  const parts = root.split(sep)
  const index = parts.findIndex(part => isPnpmSegment(part))
  if (index < 0) return undefined
  return absoluteFromParts(parts.slice(0, index + 1))
}

function isPnpmSegment(part: string): boolean {
  return process.platform === 'win32' ? part.toLowerCase() === '.pnpm' : part === '.pnpm'
}

function pathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

function isStrictlyLexicallyInside(path: string, root: string): boolean {
  return isLexicallyInside(path, root) && !sameLexicalPath(path, root)
}

function isLexicallyInside(path: string, root: string): boolean {
  const caseSensitive = process.platform !== 'win32'
  const target = caseSensitive ? path : path.toLowerCase()
  const base = caseSensitive ? root : root.toLowerCase()
  if (target === base) return true
  const prefix = base.endsWith(sep) ? base : base + sep
  return target.startsWith(prefix)
}

function sameLexicalPath(left: string, right: string): boolean {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}
