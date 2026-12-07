import { describe, expect, it } from 'vitest'
import { findBareV8IgnoreViolations } from './verify-v8-ignore.ts'

describe('v8 ignore reasons', () => {
  it('rejects the bare ignore in Image2History that left its reason on the previous comment', () => {
    const source = [
      '  // `split` always yields a first element, so the fallback is unreachable; it',
      '  // exists because the index read is typed as possibly absent.',
      '  /* v8 ignore next */',
      '  const title = item.prompt.split(\'\\n\')[0] ?? item.prompt',
    ].join('\n')
    expect(findBareV8IgnoreViolations('packages/client/ui-image2/src/client/Image2History.tsx', source))
      .toEqual([{ file: 'packages/client/ui-image2/src/client/Image2History.tsx', line: 3 }])
  })

  it('rejects a counted ignore, an empty reason, a line comment, and a start block', () => {
    const source = [
      '/* v8 ignore next 8 */',
      'const counted = 1',
      '/* v8 ignore next -- */',
      'const empty = 1',
      '// v8 ignore next',
      'const line = 1',
      '/* v8 ignore start */',
      'const block = 1',
      '/* v8 ignore stop */',
    ].join('\n')
    expect(findBareV8IgnoreViolations('a.ts', source)).toEqual([
      { file: 'a.ts', line: 1 },
      { file: 'a.ts', line: 3 },
      { file: 'a.ts', line: 5 },
      { file: 'a.ts', line: 7 },
    ])
  })

  it('accepts a reason on the directive and a stop that closes it', () => {
    const source = [
      '/* v8 ignore next -- String.split always yields a first element under noUncheckedIndexedAccess. */',
      'const title = item.prompt.split(\'\\n\')[0] ?? item.prompt',
      '/* v8 ignore start -- Windows rejects this open. */',
      'const windows = 1',
      '/* v8 ignore stop */',
      '// v8 ignore if -- the branch is the type\'s exhaustiveness check',
      'const exhausted = 1',
    ].join('\n')
    expect(findBareV8IgnoreViolations('a.ts', source)).toEqual([])
  })

  it('ignores the words inside a string and inside a comment that is not a directive', () => {
    const source = [
      'const sample = "/* v8 ignore next */"',
      'const templated = `/* v8 ignore next */`',
      '// oxlint block-disable so both `v8 ignore next` and the rule stay',
      'const value = 1',
    ].join('\n')
    expect(findBareV8IgnoreViolations('a.ts', source)).toEqual([])
  })

  it('rejects a bare ignore between JSX attributes', () => {
    const source = [
      'const view = <Dropdown',
      '  // The menu offers only BILLINGS entries, so the fallback never applies.',
      '  /* v8 ignore next */',
      '  onSelect={(mode) => mode ?? fallback} />',
    ].join('\n')
    expect(findBareV8IgnoreViolations('card.tsx', source))
      .toEqual([{ file: 'card.tsx', line: 3 }])
  })
})
