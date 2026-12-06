import { describe, expect, it } from 'vitest'
import { findBareMarkerViolations } from './verify-todo-markers.ts'

describe('urgency marker policy', () => {
  it('rejects a bare line marker', () => {
    expect(findBareMarkerViolations('a.ts', '// TODO\nconst value = 1\n'))
      .toEqual([{ file: 'a.ts', line: 1 }])
  })

  it('accepts a marker with a description', () => {
    expect(findBareMarkerViolations('a.ts', '// TODO: remove the fallback\nconst value = 1\n'))
      .toEqual([])
  })

  it('accepts FIXME and XXX with text', () => {
    expect(findBareMarkerViolations('a.ts', '// FIXME(issue 12) blocked release\n// XXX someday\n'))
      .toEqual([])
  })

  it('rejects a bare block marker', () => {
    expect(findBareMarkerViolations('a.ts', '/* FIXME */\nconst value = 1\n'))
      .toEqual([{ file: 'a.ts', line: 1 }])
  })

  it('ignores markers inside strings', () => {
    expect(findBareMarkerViolations('a.ts', 'const text = "TODO"\n'))
      .toEqual([])
  })
})
