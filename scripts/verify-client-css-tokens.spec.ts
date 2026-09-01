import { describe, expect, it } from 'vitest'
import { definedTokens, findCssTokenViolations } from './verify-client-css-tokens.ts'

const THEME = new Set(['--dsw-alias-bg-layer-1', '--dsw-alias-state-error-primary'])

function tokens(source: string): string[] {
  return findCssTokenViolations('packages/client/ui-example/src/client/View.module.css', source, THEME)
    .map(violation => violation.token)
}

describe('Client CSS design-token check', () => {
  it('rejects a reference no theme sheet defines', () => {
    expect(tokens(`
      .panel {
        background: var(--dsw-alias-bg-l1);
        color: var(--dsw-alias-label-error);
      }
    `)).toEqual(['--dsw-alias-bg-l1', '--dsw-alias-label-error'])
  })

  it('reports the first undefined reference at its own line and column', () => {
    expect(findCssTokenViolations('a.module.css', '.a {\n  background: var(--dsw-alias-bg-l1);\n}\n', THEME))
      .toEqual([{ column: 19, file: 'a.module.css', line: 2, token: '--dsw-alias-bg-l1' }])
  })

  it('accepts theme-defined tokens and component-local custom properties', () => {
    expect(tokens(`
      .card {
        --dsw-hovercard-bg: #2C2C2E;
        background: var(--dsw-alias-bg-layer-1);
        border-color: var(--dsw-alias-state-error-primary);
        box-shadow: 0 0 0 1px var(--dsw-hovercard-bg);
      }
    `)).toEqual([])
  })

  it('collects every declared custom property from a theme sheet', () => {
    expect([...definedTokens(':root {\n  --dsw-alias-bg-base: #fff;\n  --dsh-ignored: 1px;\n}\n')])
      .toEqual(['--dsw-alias-bg-base'])
  })
})
