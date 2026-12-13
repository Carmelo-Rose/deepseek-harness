import { describe, expect, it } from 'vitest'
import { findEmptyCatchViolations } from './verify-empty-catch.ts'

describe('empty catch policy', () => {
  it('rejects an empty catch without a comment', () => {
    expect(findEmptyCatchViolations('a.ts', 'try { run() } catch {}'))
      .toEqual([{ file: 'a.ts', line: 1 }])
  })

  it('accepts an empty catch that names the error', () => {
    expect(findEmptyCatchViolations('a.ts', 'try { run() } catch { /* optional probe */ }'))
      .toEqual([])
  })

  it('accepts a non-empty catch', () => {
    expect(findEmptyCatchViolations('a.ts', 'try { run() } catch (error) { report(error) }'))
      .toEqual([])
  })

  it('finds a multiline empty catch', () => {
    expect(findEmptyCatchViolations('a.ts', 'try { run() }\ncatch {\n}'))
      .toEqual([{ file: 'a.ts', line: 2 }])
  })
})
