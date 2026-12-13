/**
 * Reject empty catch blocks whose body names neither the error nor why it is
 * ignored. The comment is the auditable record; a silent empty catch hides the
 * failure. The owning convention is in `AGENTS.md` (Conventions).
 */

import ts from 'typescript'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { reportSourceViolations } from './verify-source-surface.ts'

const root = resolve(import.meta.dirname, '..')

/** One empty catch block without an explanatory comment. */
export interface EmptyCatchViolation {
  /** Repository-relative slash path. */
  file: string
  /** One-based line of the catch clause. */
  line: number
}

/**
 * Find empty catch blocks whose body contains no comment.
 * @param file - repository-relative path used in the report.
 * @param source - TypeScript or TSX source text.
 * @returns violations in source order.
 */
export function findEmptyCatchViolations(file: string, source: string): EmptyCatchViolation[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const violations: EmptyCatchViolation[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCatchClause(node) && node.block.statements.length === 0) {
      const body = source.slice(node.block.getStart(sourceFile), node.block.getEnd())
      if (!body.includes('//') && !body.includes('/*')) {
        violations.push({
          file,
          line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return violations
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain) {
  reportSourceViolations({
    root,
    gate: 'verify-empty-catch',
    find: findEmptyCatchViolations,
    pass: checked => `${checked} file(s) checked, every empty catch names the error.`,
    failure: 'empty catch blocks must name the error and why:',
  })
}
