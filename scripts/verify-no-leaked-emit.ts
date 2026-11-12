/**
 * Verify that no package source tree carries a compiled twin of one of its modules.
 *
 * `tsc` run without the repository's `outDir` writes `foo.js`, `foo.js.map`, `foo.d.ts`, and
 * `foo.d.ts.map` next to `foo.ts`. Those files match `.gitignore`, so `git status`, `git pull`,
 * and `pnpm run build` never surface or remove them, and an artifact plane can then resolve the
 * stale sibling instead of the source it shadows. A recorded lane that loads built artifacts
 * reads the old `lib`-adjacent emit and fails with the message the source no longer contains, so
 * the failure looks like a product defect while the tree's tracked content is correct.
 *
 * The check keys on the shadowing pair, not on the artifact's presence: a declaration file with
 * no same-named source module is hand-written ambient declaration, which packages keep on purpose.
 * This gate only reports paths and never deletes, so removing emit stays an explicit choice.
 *
 * @module verify-no-leaked-emit
 */

import { existsSync, globSync } from 'node:fs'
import { join, resolve } from 'node:path'

const GATE = 'verify-no-leaked-emit'
const root = resolve(import.meta.dirname, '..')

/** Corpus glob for every build artifact that can sit inside a package source tree. */
export const EMIT_GLOB = 'packages/*/*/src/**/*.{js,js.map,d.ts,d.ts.map}'

/** Suffixes `tsc` appends to a source module's basename when it emits beside it, longest first. */
const EMIT_SUFFIXES = ['.js.map', '.d.ts.map', '.js', '.d.ts'] as const

/** Source suffixes whose compiled sibling would shadow the module that owns it. */
const SOURCE_SUFFIXES = ['.ts', '.tsx'] as const

/** One compiled artifact found next to the source module it was emitted from. */
export interface LeakedEmit {
  /** Repository-relative artifact path with `/` separators. */
  readonly file: string
  /** Repository-relative source module the artifact was emitted from. */
  readonly source: string
}

/** Outcome of one scan. */
export interface LeakedEmitScan {
  /** Artifacts examined. */
  readonly checked: number
  /** Artifacts that shadow a source module in the same directory. */
  readonly violations: readonly LeakedEmit[]
}

/**
 * Find the source module one compiled artifact was emitted from.
 * @param file - repository-relative artifact path with `/` separators.
 * @returns the candidate source paths, longest suffix stripped first, or none when the name carries
 *   no known `tsc` suffix.
 */
export function sourceCandidates(file: string): readonly string[] {
  const suffix = EMIT_SUFFIXES.find(candidate => file.endsWith(candidate))
  if (suffix === undefined) return []
  return SOURCE_SUFFIXES.map(source => `${file.slice(0, -suffix.length)}${source}`)
}

/**
 * Scan one repository root for compiled twins of package source modules.
 * @param repositoryRoot - absolute repository root to scan.
 * @returns the examined artifact count and the artifacts that shadow a source module on disk.
 */
export function findLeakedEmit(repositoryRoot: string): LeakedEmitScan {
  const files = globSync(EMIT_GLOB, { cwd: repositoryRoot }).map(file => file.replaceAll('\\', '/')).sort()
  const violations: LeakedEmit[] = []
  for (const file of files) {
    const source = sourceCandidates(file).find(candidate => existsSync(join(repositoryRoot, candidate)))
    if (source !== undefined) violations.push({ file, source })
  }
  return { checked: files.length, violations }
}

function main(): void {
  const { checked, violations } = findLeakedEmit(root)
  if (violations.length === 0) {
    console.log(`${GATE}: ${String(checked)} artifact(s) under package source trees; none shadows a source module.`)
    return
  }
  console.error(`${GATE}: ${String(violations.length)} compiled twin(s) of package source modules:\n`)
  for (const violation of violations) console.error(`  ${violation.file} <- ${violation.source}`)
  console.error('\nBuild output belongs in `lib/`; a sibling of a source module can resolve instead of that source.')
  console.error('Remove the listed artifacts, or rebuild with the package tsconfig that declares outDir.')
  process.exitCode = 1
}

if (import.meta.filename === resolve(process.argv[1] ?? '')) main()
