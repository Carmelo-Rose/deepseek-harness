/**
 * Shared file sweep for the authored-source verifier gates. The gates scan the
 * same authored surface and differ only in the violation rule and its report.
 */

import { readFileSync } from 'node:fs'
import { relative } from 'node:path'
import { uniqueRepoFiles } from './repo-files.ts'

/** Authored TypeScript surfaces the source-verifier gates scan. */
const AUTHORED_SOURCE_PATTERNS = [
  'packages/*/*/src/**/*.ts',
  'packages/*/*/src/**/*.tsx',
  'apps/*/src/**/*.ts',
  'apps/*/src/**/*.tsx',
  'scripts/*.ts',
]

/** One reported source location. */
export interface SourceViolation {
  /** Repository-relative slash path. */
  file: string
  /** One-based line of the violation. */
  line: number
}

/**
 * Sweep the authored source surface and report one gate's violations.
 * @param options.root - repository root.
 * @param options.gate - script name used in messages.
 * @param options.find - violation rule applied to each file.
 * @param options.pass - success message; receives the checked-file count.
 * @param options.failure - failure heading printed above the per-line list.
 */
export function reportSourceViolations(options: {
  root: string
  gate: string
  find: (file: string, source: string) => SourceViolation[]
  pass: (checked: number) => string
  failure: string
}): void {
  const files = uniqueRepoFiles(options.root, AUTHORED_SOURCE_PATTERNS)
    .filter(file => !file.abs.endsWith('.spec.ts') && !file.abs.endsWith('.spec.tsx'))
  const violations = files.flatMap((file) => {
    const path = relative(options.root, file.abs).replaceAll('\\', '/')
    return options.find(path, readFileSync(file.abs, 'utf8'))
  })
  if (violations.length === 0) {
    console.log(`${options.gate}: ${options.pass(files.length)}`)
  } else {
    console.error(`${options.gate}: ${options.failure}`)
    for (const violation of violations) console.error(`  ${violation.file}:${String(violation.line)}`)
    process.exitCode = 1
  }
}
