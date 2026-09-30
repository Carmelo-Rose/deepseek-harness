/**
 * Tests for the entitlement-key gate: it reads the declared registry out of
 * declaration merging, accepts the repository as committed, and rejects a
 * configured key nothing declares.
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectDeclaredEntitlementKeys, collectUnknownEntitlementKeys,
} from './verify-entitlement-keys.ts'

const ROOT = resolve(import.meta.dirname, '..')
const roots: string[] = []

/** Build a throwaway tree with one declaration source and one composition. */
function fixture(declaration: string, composition: string): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-entitlement-gate-'))
  roots.push(root)
  mkdirSync(join(root, 'packages/media/thing/src'), { recursive: true })
  writeFileSync(join(root, 'packages/media/thing/src/types.ts'), declaration)
  mkdirSync(join(root, 'apps/web/config'), { recursive: true })
  writeFileSync(join(root, 'apps/web/config/member.yml'), composition)
  return root
}

const DECLARATION = `declare module '@deepseek-ai/dsh-entitlement-policy/types' {
  interface EntitlementMap {
    'thing.model': ThingModel
    'thing.size': ThingSize
  }
}
`

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('declared registry', () => {
  it('reads every key out of declaration merging', () => {
    const root = fixture(DECLARATION, '')
    expect([...collectDeclaredEntitlementKeys(root)].sort()).toEqual(['thing.model', 'thing.size'])
  })

  it('ignores keys outside the entitlement declare block', () => {
    const root = fixture(`declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    'somethingElse': Value
  }
}
${DECLARATION}`, '')
    expect([...collectDeclaredEntitlementKeys(root)].sort()).toEqual(['thing.model', 'thing.size'])
  })
})

describe('configured keys', () => {
  it('accepts a composition whose keys are all declared', () => {
    const root = fixture(DECLARATION, `- id: entitlement-policy
  config:
    allow:
      thing.model: ['a']
    dailyLimits:
      thing.size:
        '4K': 20
`)
    const declared = collectDeclaredEntitlementKeys(root)
    expect(collectUnknownEntitlementKeys(root, declared)).toEqual([])
  })

  it('rejects a misspelled key that would silently narrow nothing', () => {
    const root = fixture(DECLARATION, `- id: entitlement-policy
  config:
    allow:
      thing.modle: ['a']
`)
    const declared = collectDeclaredEntitlementKeys(root)
    const unknown = collectUnknownEntitlementKeys(root, declared)
    expect(unknown).toHaveLength(1)
    expect(unknown[0]?.key).toBe('thing.modle')
    expect(unknown[0]?.file).toBe('apps/web/config/member.yml')
  })

  it('does not mistake a daily-limit VALUE for a key', () => {
    const root = fixture(DECLARATION, `- id: entitlement-policy
  config:
    dailyLimits:
      thing.model:
        gpt-image-2.5: 50
        gpt-image-2.5-sunburst: 50
`)
    const declared = collectDeclaredEntitlementKeys(root)
    expect(collectUnknownEntitlementKeys(root, declared)).toEqual([])
  })

  it('stops scanning at the end of the entitlement map', () => {
    const root = fixture(DECLARATION, `- id: entitlement-policy
  config:
    allow:
      thing.model: ['a']
    resetTimezone: Asia/Shanghai
`)
    const declared = collectDeclaredEntitlementKeys(root)
    expect(collectUnknownEntitlementKeys(root, declared)).toEqual([])
  })
})

describe('this repository', () => {
  it('configures only keys its own consumers declare', () => {
    const declared = collectDeclaredEntitlementKeys(ROOT)
    expect(declared.size).toBeGreaterThan(0)
    expect(collectUnknownEntitlementKeys(ROOT, declared)).toEqual([])
  })
})
