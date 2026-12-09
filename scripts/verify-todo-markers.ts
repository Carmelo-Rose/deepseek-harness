/**
 * Reject bare urgency markers: `FIXME`, `TODO`, or `XXX` with no description.
 * `docs/development.md` defines the three markers by urgency; an empty marker
 * gives a reader no action. Markers inside strings are not comments and are
 * ignored.
 */

import ts from 'typescript'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { reportSourceViolations } from './verify-source-surface.ts'

const root = resolve(import.meta.dirname, '..')

/** One bare urgency marker without a description. */
export interface BareMarkerViolation {
  /** Repository-relative slash path. */
  file: string
  /** One-based line of the comment. */
  line: number
}

/**
 * Find urgency-marker comments with no text after the marker.
 * @param file - repository-relative path used in the report.
 * @param source - TypeScript or TSX source text.
 * @returns violations in source order.
 */
export function findBareMarkerViolations(file: string, source: string): BareMarkerViolation[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source)
  const violations: BareMarkerViolation[] = []
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token !== ts.SyntaxKind.SingleLineCommentTrivia && token !== ts.SyntaxKind.MultiLineCommentTrivia) {
      continue
    }
    const text = scanner.getTokenText()
    const body = text.startsWith('//') ? text.slice(2) : text.slice(2, -2)
    const match = /\b(?:FIXME|TODO|XXX)\b([\s\S]*)$/.exec(body)
    if (match === null) continue
    const rest = (match[1] ?? '').replace(/[():\-\s.,;]/g, '')
    if (rest !== '') continue
    violations.push({
      file,
      line: sourceFile.getLineAndCharacterOfPosition(scanner.getTokenStart()).line + 1,
    })
  }
  return violations
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain) {
  reportSourceViolations({
    root,
    gate: 'verify-todo-markers',
    find: findBareMarkerViolations,
    pass: checked => `${checked} file(s) checked, every FIXME/TODO/XXX has a description.`,
    failure: 'FIXME/TODO/XXX must name the issue or action:',
  })
}
