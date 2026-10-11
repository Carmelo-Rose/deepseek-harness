import { describe, expect, it } from 'vitest'
import { Config } from '../src/index.ts'

describe('feature-request config', () => {
  it('defaults to a hidden entry aimed at this repository', () => {
    const config = Config({})
    expect(config.enabled).toBe(false)
    expect(config.repository).toBe('Carmelo-Rose/deepseek-harness')
    expect(config.tokenEnv.get()).toBe('DSH_FEATURE_REQUEST_GITHUB_TOKEN')
    expect(config.label).toBe('用户需求')
  })

  it('fails loud on a repository, variable name, or label that cannot be used', () => {
    expect(() => Config({ repository: 'not a repo' })).toThrow()
    expect(() => Config({ tokenEnv: '1TOKEN' })).toThrow()
    expect(() => Config({ tokenEnv: '' })).toThrow()
    expect(() => Config({ label: '' })).toThrow()
    expect(() => Config({ label: ' 用户需求' })).toThrow()
    expect(() => Config({ label: `${'签'.repeat(51)}` })).toThrow()
    expect(Config({ label: '用户需求', enabled: true, repository: 'Octo/name' }).enabled).toBe(true)
  })
})
