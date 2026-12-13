import { describe, expect, it } from 'vitest'
import { findMissingLayoutGroups, parseLayoutGroups } from './verify-agents-layout.ts'

describe('root layout entries', () => {
  it('parses group names from the fenced layout block', () => {
    const markdown = [
      '# AGENTS.md',
      '## Repository layout',
      '```',
      'packages/    @deepseek-ai/dsh-<pkg> workspaces',
      '  core/      agent/session API',
      '  fs/        filesystem access',
      '```',
      '## Commands',
    ].join('\n')
    expect(parseLayoutGroups(markdown)).toEqual(['core', 'fs'])
  })

  it('reports a listed group with no package directory', () => {
    expect(findMissingLayoutGroups(['core', 'removed'], ['core', 'fs'])).toEqual(['removed'])
  })

  it('allows a package group absent from the hand-written block', () => {
    expect(findMissingLayoutGroups(['core'], ['core', 'media'])).toEqual([])
  })
})
