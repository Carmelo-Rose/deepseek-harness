/** Server deployment destinations and existing label names are validated without network access. */
import { describe, expect, it } from 'vitest'
import z from '@deepseek-ai/schemastery'
import { Config } from '../src/index.ts'

describe('feature request deployment configuration', () => {
  it('defaults the destination and label while keeping the entry disabled', () => {
    expect(z.resolve({}, Config, {})[0]).toMatchObject({
      enabled: false, repository: 'Carmelo-Rose/deepseek-harness', issueLabel: '用户需求',
    })
    expect(z.resolve({ repository: 'example-org/requests', issueLabel: 'Feature requests' }, Config, {})[0]).toMatchObject({
      repository: 'example-org/requests', issueLabel: 'Feature requests',
    })
  })

  it.each(['https://github.com/org/repo', 'org/repo/issues', '../repo', 'org/..', 'org/.', 'org/repo?query', 'org/'])
  ('rejects a malformed repository: %s', (repository) => {
    expect(() => z.resolve({ repository }, Config, {})).toThrow()
  })

  it.each(['', ' ', ' leading', 'trailing ', 'line\nbreak', 'a'.repeat(51), 'label\u0000'])
  ('rejects an invalid label name: %j', (issueLabel) => {
    expect(() => z.resolve({ issueLabel }, Config, {})).toThrow()
  })
})
