/**
 * Reject Client CSS Module references to undefined design tokens.
 *
 * `packages/client/ui-theme/src/styles` is the only definition source for the
 * `--dsw-*` custom properties. A `var(--dsw-…)` naming a property no theme
 * sheet declares makes the whole declaration invalid at computed-value time,
 * so the affected surface silently loses its background, color, or border
 * instead of failing loud. A module sheet that declares the property itself
 * (component-local custom properties) satisfies its own references.
 */

import { globSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const THEME_STYLES = 'packages/client/ui-theme/src/styles/**/*.css'
const MODULE_SHEETS = 'packages/*/*/src/**/*.module.css'
const MINIMUM_MODULE_SHEETS = 60
const MINIMUM_DEFINED_TOKENS = 200

/**
 * Normalize one glob result to POSIX separators for stable diagnostics.
 * @param file - Glob result using native separators.
 * @returns The same path with `/` separators.
 */
function posixPath(file: string): string {
  return file.split(sep).join('/')
}

const DEFINITION = /(--dsw-[a-zA-Z0-9-]+)\s*:/g
const REFERENCE = /var\(\s*(--dsw-[a-zA-Z0-9-]+)/g

/** One `var(--dsw-…)` reference with no matching definition. */
export interface CssTokenViolation {
  /** One-based source column of the token name. */
  column: number
  /** Repository-relative sheet path. */
  file: string
  /** One-based source line. */
  line: number
  /** The undefined custom property. */
  token: string
}

/**
 * Collect the `--dsw-*` custom properties one stylesheet declares.
 * @param source - Stylesheet text.
 * @returns Every declared property name, without duplicates.
 */
export function definedTokens(source: string): Set<string> {
  const names = new Set<string>()
  for (const match of source.matchAll(DEFINITION)) names.add(match[1] as string)
  return names
}

/**
 * Find design-token references one CSS Module cannot resolve.
 * @param file - Repository-relative sheet path used in diagnostics.
 * @param source - Stylesheet text.
 * @param defined - Custom properties the theme sheets declare.
 * @returns Violations in source order.
 */
export function findCssTokenViolations(
  file: string,
  source: string,
  defined: ReadonlySet<string>,
): CssTokenViolation[] {
  const local = definedTokens(source)
  const violations: CssTokenViolation[] = []
  // Line starts drive the offset -> line/column conversion for one pass over
  // the sheet; the sheets are small enough that the scan cost is irrelevant.
  const lineStarts = [0]
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '\n') lineStarts.push(i + 1)
  }
  for (const match of source.matchAll(REFERENCE)) {
    const token = match[1] as string
    if (defined.has(token) || local.has(token)) continue
    const offset = match.index + match[0].length - token.length
    let line = lineStarts.length - 1
    while (line > 0 && (lineStarts[line] as number) > offset) line -= 1
    violations.push({ column: offset - (lineStarts[line] as number) + 1, file, line: line + 1, token })
  }
  return violations
}

function main(): void {
  const themeSheets = globSync(THEME_STYLES, { cwd: root }).map(posixPath).sort()
  const defined = new Set<string>()
  for (const sheet of themeSheets) {
    for (const token of definedTokens(readFileSync(resolve(root, sheet), 'utf8'))) defined.add(token)
  }
  if (defined.size < MINIMUM_DEFINED_TOKENS) {
    throw new Error(
      `verify-client-css-tokens: token discovery found ${defined.size} definition(s) in ${themeSheets.length} theme sheet(s); expected at least ${MINIMUM_DEFINED_TOKENS}.`,
    )
  }
  const sheets = globSync(MODULE_SHEETS, { cwd: root }).map(posixPath).sort()
  if (sheets.length < MINIMUM_MODULE_SHEETS) {
    throw new Error(
      `verify-client-css-tokens: discovery narrowed to ${sheets.length} CSS Module sheet(s); expected at least ${MINIMUM_MODULE_SHEETS}.`,
    )
  }
  const violations = sheets.flatMap(sheet =>
    findCssTokenViolations(sheet, readFileSync(resolve(root, sheet), 'utf8'), defined))
  if (violations.length > 0) {
    console.error(`verify-client-css-tokens: ${violations.length} undefined design-token reference(s):`)
    for (const violation of violations) {
      console.error(`  ${violation.file}:${violation.line}:${violation.column} ${violation.token}`)
    }
    process.exitCode = 1
    return
  }
  console.log(
    `verify-client-css-tokens: ${sheets.length} CSS Module sheet(s) reference only the ${defined.size} defined design token(s).`,
  )
}

if (import.meta.filename === resolve(process.argv[1] ?? '')) main()
