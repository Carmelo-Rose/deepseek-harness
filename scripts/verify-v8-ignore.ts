/**
 * Reject a coverage ignore whose comment does not say why that code stays
 * untested. A `v8 ignore stop` comment closes a block and keeps the reason
 * written on its `start`. A reason is text after `--` on that same comment.
 */

import ts from 'typescript'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { reportSourceViolations, type SourceViolation } from './verify-source-surface.ts'

const root = resolve(import.meta.dirname, '..')

const DIRECTIVE = /^v8 ignore\b/u
const STOP = /^v8 ignore stop\b/u

/**
 * Find `v8 ignore` comments that hide a line without saying why.
 * @param file - repository-relative path used in the report.
 * @param source - TypeScript or TSX source text.
 * @returns violations in source order. Strings and non-directive comments that
 * mention the words do not match. `stop` comments match only as block closers.
 */
export function findBareV8IgnoreViolations(file: string, source: string): SourceViolation[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, kind)
  const text = sourceFile.getFullText()
  const seen = new Set<number>()
  const violations: SourceViolation[] = []
  const take = (range: ts.CommentRange): void => {
    if (seen.has(range.pos)) return
    seen.add(range.pos)
    const raw = text.slice(range.pos, range.end)
    const inner = raw.startsWith('//') ? raw.slice(2) : raw.slice(2, -2)
    const body = inner.trim()
    if (!DIRECTIVE.test(body) || STOP.test(body) || reasonOf(body) !== '') return
    violations.push({
      file,
      line: sourceFile.getLineAndCharacterOfPosition(range.pos).line + 1,
    })
  }
  const visit = (node: ts.Node): void => {
    for (const range of ts.getLeadingCommentRanges(text, node.pos) ?? []) take(range)
    for (const range of ts.getTrailingCommentRanges(text, node.end) ?? []) take(range)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  violations.sort((left, right) => left.line - right.line)
  return violations
}

function reasonOf(body: string): string {
  const marker = body.indexOf('--')
  if (marker < 0) return ''
  return body.slice(marker + 2).trim()
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain) {
  reportSourceViolations({
    root,
    gate: 'verify-v8-ignore',
    find: findBareV8IgnoreViolations,
    pass: checked => `${checked} file(s) checked, every v8 ignore names why that code stays untested.`,
    failure: 'a v8 ignore must say why that code stays untested, on the same comment: /* v8 ignore next -- <reason> */',
  })
}
