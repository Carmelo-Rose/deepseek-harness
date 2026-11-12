import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findLeakedEmit, sourceCandidates } from './verify-no-leaked-emit.ts'

const SOURCE = 'packages/group/pkg/src/entry.ts'

let root = ''

function write(file: string): void {
  const path = join(root, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '')
}

describe('leaked build emit detection', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'dsh-leaked-emit-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('reports each compiled suffix that shadows a source module', () => {
    write(SOURCE)
    for (const artifact of ['entry.js', 'entry.js.map', 'entry.d.ts', 'entry.d.ts.map']) {
      write(`packages/group/pkg/src/${artifact}`)
    }
    expect(findLeakedEmit(root)).toEqual({
      checked: 4,
      violations: ['entry.d.ts', 'entry.d.ts.map', 'entry.js', 'entry.js.map']
        .map(artifact => ({ file: `packages/group/pkg/src/${artifact}`, source: SOURCE })),
    })
  })

  it('pairs a TSX source with its emitted sibling', () => {
    write('packages/group/pkg/src/View.tsx')
    write('packages/group/pkg/src/View.js')
    expect(findLeakedEmit(root).violations).toEqual([
      { file: 'packages/group/pkg/src/View.js', source: 'packages/group/pkg/src/View.tsx' },
    ])
  })

  it('accepts an ambient declaration that names no source module', () => {
    write('packages/group/pkg/src/assets.d.ts')
    expect(findLeakedEmit(root)).toEqual({ checked: 1, violations: [] })
  })

  it('scans only source trees, so lib output stays out of the corpus', () => {
    write(SOURCE)
    write('packages/group/pkg/lib/entry.js')
    write('packages/group/pkg/lib/entry.d.ts')
    expect(findLeakedEmit(root)).toEqual({ checked: 0, violations: [] })
  })

  it('maps each artifact name to the sources it could have been emitted from', () => {
    expect(sourceCandidates('packages/group/pkg/src/entry.d.ts.map')).toEqual([
      'packages/group/pkg/src/entry.ts',
      'packages/group/pkg/src/entry.tsx',
    ])
    expect(sourceCandidates('packages/group/pkg/src/entry.mjs')).toEqual([])
  })
})
