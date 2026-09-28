/**
 * Browser-safe `@file` token grammar shared by terminal and web clients.
 *
 * @module @deepseek-ai/dsh-file-reference/grammar
 */

import type { FileReferenceCandidate } from './types.ts'

/** Active `@` token ending at the editor cursor. */
export interface ActiveAtToken {
  /** Complete token replaced when the user accepts a completion. */
  prefix: string
  /** Path query after `@` or `@"`. */
  query: string
  /** Whether the user opened a quoted path. */
  quoted: boolean
}

/** ASCII token characters: an `@` directly after one sits inside an email-like token. */
const ASCII_TOKEN_CHAR = /[A-Za-z0-9_]/u
/** Whitespace test for the URL-path rule. */
const WHITESPACE = /\s/u

/**
 * Whether an `@` opens a completion token. Two predecessors keep it dead: an
 * ASCII token character (an email address or handle, `user@host`) and a `/`
 * that itself follows non-whitespace (a URL path, `https://x.com/@user`).
 * Everything else opens one, so CJK text and its punctuation need no
 * separator before the `@`.
 */
function atBoundary(beforeCursor: string, offset: number): boolean {
  if (offset === 0) return true
  const prev = beforeCursor.charAt(offset - 1)
  if (ASCII_TOKEN_CHAR.test(prev)) return false
  return !(prev === '/' && offset >= 2 && !WHITESPACE.test(beforeCursor.charAt(offset - 2)))
}

/**
 * Extract an `@path` or `@"path with spaces` token at the cursor. An `@`
 * inside another token, such as an email address or a URL path, is not a
 * completion trigger.
 *
 * CJK text carries no whitespace between words, so the run before the cursor
 * may hold several `@`s. The nearest one that opens a token wins; a dead `@`
 * (after an ASCII token char or inside a URL path) falls back to an earlier
 * one, which keeps `@node_modules/@types` a single path query.
 * @param line - current editor line.
 * @param cursorCol - cursor column within that line.
 * @returns the active token, or `undefined` outside an `@` token.
 */
export function activeAtToken(line: string, cursorCol: number): ActiveAtToken | undefined {
  const beforeCursor = line.slice(0, cursorCol)
  const quoted = /(@"([^"]*))$/u.exec(beforeCursor)
  if (quoted?.[1] !== undefined && quoted[2] !== undefined
    && atBoundary(beforeCursor, beforeCursor.length - quoted[1].length)) {
    return { prefix: quoted[1], query: quoted[2], quoted: true }
  }
  const runStart = beforeCursor.search(/\S*$/u)
  for (let offset = beforeCursor.length - 1; offset >= runStart; offset--) {
    if (beforeCursor.charAt(offset) !== '@' || !atBoundary(beforeCursor, offset)) continue
    const prefix = beforeCursor.slice(offset)
    return { prefix, query: prefix.slice(1), quoted: false }
  }
  return undefined
}

/**
 * Format a selected path as prompt text. Whitespace uses the quoted
 * `@"path"` grammar; a quoted directory keeps that quote open after its
 * trailing slash so completion can descend another level.
 * @param candidate - selected file or directory.
 * @param preserveQuote - retain an explicitly opened quote even when unnecessary.
 * @returns the insertion value, or `undefined` for a path the editor grammar cannot represent safely.
 */
export function formatFileMention(
  candidate: FileReferenceCandidate,
  preserveQuote: boolean,
): string | undefined {
  const path = candidate.kind === 'directory' ? `${candidate.path}/` : candidate.path
  if (/[\u0000-\u001f\u007f-\u009f"]/u.test(path)) return undefined
  const quoted = preserveQuote || /\s/u.test(path)
  if (!quoted) return `@${path}`
  if (candidate.kind === 'directory') return `@"${path}`
  return `@"${path}"`
}
