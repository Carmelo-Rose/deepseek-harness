import { describe, expect, it } from 'vitest'
import { findUnknownPnpmScripts } from './verify-agents-commands.ts'

describe('root command references', () => {
  it('reports a script that package.json does not define', () => {
    const markdown = [
      '```sh',
      'pnpm run test',
      'pnpm missing-script',
      '```',
      'Inline: `pnpm run build`.',
    ].join('\n')
    expect(findUnknownPnpmScripts(markdown, ['test', 'build'])).toEqual(['missing-script'])
  })

  it('ignores pnpm subcommands and option-led filters', () => {
    const markdown = '```sh\npnpm install\npnpm exec vitest\npnpm --filter pkg test\n```'
    expect(findUnknownPnpmScripts(markdown, [])).toEqual([])
  })

  it('accepts a colon-named script', () => {
    expect(findUnknownPnpmScripts('`pnpm run check:all`', ['check:all'])).toEqual([])
  })
})
