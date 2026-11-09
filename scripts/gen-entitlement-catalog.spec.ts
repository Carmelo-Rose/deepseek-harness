import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildEntitlementCatalog, describeCatalogKeyDrift, type EntitlementCatalogEntry,
  findCatalogKeyDrift, renderEntitlementCatalog,
} from './gen-entitlement-catalog.ts'
import { collectDeclaredEntitlementKeys } from './verify-entitlement-keys.ts'

const root = resolve(import.meta.dirname, '..')

const META = {
  group: 'media',
  groupName: 'Media',
  groupNameZh: '媒体',
  module: 'image2',
  moduleName: 'Image workbench',
  moduleNameZh: '图片工作台',
  axisName: 'Models',
  axisNameZh: '可用模型',
}

describe('key drift between the catalog and the declarations', () => {
  it('reports a key a consumer declares but the catalog does not document', () => {
    const drift = findCatalogKeyDrift(new Set(['image2.model', 'image2.effort']), ['image2.model'])
    expect(drift).toEqual({ undocumented: ['image2.effort'], stale: [] })
  })

  it('reports a key the catalog documents but nothing declares any more', () => {
    const drift = findCatalogKeyDrift(new Set(['image2.model']), ['image2.model', 'image2.legacy'])
    expect(drift).toEqual({ undocumented: [], stale: ['image2.legacy'] })
  })

  it('reports nothing when the two agree', () => {
    expect(findCatalogKeyDrift(new Set(['a', 'b']), ['b', 'a']))
      .toEqual({ undocumented: [], stale: [] })
  })

  it('tells the author which file to edit, not merely that something is wrong', () => {
    const [message] = describeCatalogKeyDrift({ undocumented: ['image2.effort'], stale: [] })
    expect(message).toMatch(/scripts\/gen-entitlement-catalog\.ts/u)
    expect(message).toMatch(/no operator surface can offer it/u)
  })

  it('says to remove a stale entry rather than to add one', () => {
    const [message] = describeCatalogKeyDrift({ undocumented: [], stale: ['image2.legacy'] })
    expect(message).toMatch(/Remove it from/u)
  })

  it('produces no messages when there is no drift', () => {
    expect(describeCatalogKeyDrift({ undocumented: [], stale: [] })).toEqual([])
  })
})

describe('building rows', () => {
  it('sorts by key and derives the value kind from the vocabulary', () => {
    const rows = buildEntitlementCatalog(
      { 'z.count': { ...META }, 'a.model': { ...META } },
      { 'z.count': [1, 2], 'a.model': ['x'] },
    )
    expect(rows.map(row => row.key)).toEqual(['a.model', 'z.count'])
    expect(rows.map(row => row.valueKind)).toEqual(['string', 'number'])
  })

  it('refuses an empty vocabulary, which would render an unconfigurable axis', () => {
    expect(() => buildEntitlementCatalog({ 'a.model': { ...META } }, { 'a.model': [] }))
      .toThrow(/declares an empty vocabulary/u)
  })

  it('refuses a mixed vocabulary rather than guessing a control', () => {
    expect(() => buildEntitlementCatalog({ 'a.model': { ...META } }, { 'a.model': ['x', 2] }))
      .toThrow(/mixes value types/u)
  })

  it('refuses a documented key with no vocabulary', () => {
    expect(() => buildEntitlementCatalog({ 'a.model': { ...META } }, {}))
      .toThrow(/has metadata but no vocabulary/u)
  })
})

describe('rendering', () => {
  const rows: EntitlementCatalogEntry[] = [
    { key: 'a.count', ...META, valueKind: 'number', values: [1, 2] },
  ]

  it('emits two-space JSON with a trailing newline', () => {
    const output = renderEntitlementCatalog(rows)
    expect(output.endsWith('}\n')).toBe(true)
    expect(output).toContain('\n  "keys": [')
  })

  it('keeps numeric values numeric, so a checkbox round-trips the declared type', () => {
    const parsed = JSON.parse(renderEntitlementCatalog(rows)) as { keys: EntitlementCatalogEntry[] }
    expect(parsed.keys[0]?.values).toEqual([1, 2])
  })

  it('marks the artifact as generated, so nobody hand-edits it', () => {
    expect(renderEntitlementCatalog(rows)).toMatch(/gen-entitlement-catalog/u)
  })
})

describe('the committed artifact', () => {
  it('documents exactly the keys consumers declare', () => {
    const declared = collectDeclaredEntitlementKeys(root)
    const documented = buildEntitlementCatalog().map(row => row.key)
    expect(findCatalogKeyDrift(declared, documented)).toEqual({ undocumented: [], stale: [] })
  })

  it('is up to date, the way `--check` verifies it in the gates', () => {
    const committed = readFileSync(resolve(root, 'docs/entitlement-catalog.json'), 'utf8')
    expect(committed).toBe(renderEntitlementCatalog(buildEntitlementCatalog()))
  })

  it('publishes the image2 model list the consumer declares', () => {
    const models = buildEntitlementCatalog().find(row => row.key === 'image2.model')
    expect(models?.values).toContain('gpt-image-2.5')
    expect(models?.values).toContain('gpt-image-2.5-sunburst')
    expect(models?.values).toContain('gpt-image-2.6')
    expect(models?.values).toContain('gpt-image-2.6-flare')
    expect(models?.values).toContain('gpt-image-2.6-sunburst')
    const sizes = buildEntitlementCatalog().find(row => row.key === 'image2.hdSize')
    expect(sizes?.values).toEqual(['1K', '2K', '4K'])
    expect(models?.values).not.toContain('doubao-seedream-5.0-lite')
    expect(models?.valueKind).toBe('string')
  })
})
