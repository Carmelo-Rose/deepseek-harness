import { describe, expect, it } from 'vitest'
import type { ComplianceAssetId } from '../src/types.ts'
import type { MasterWorkbookRow } from '../src/master-workbook.ts'
import { matchMasterProduct, normalizeMasterCode, type MasterValue } from '../src/master-match.ts'

const one: MasterWorkbookRow = {
  row: 2, code: '12345678', name: '商品甲', composition: '100%聚酯纤维', size: '180cm*50cm', approval: 'checked',
}
const two: MasterWorkbookRow = {
  row: 3, code: '87654321', name: '商品乙', composition: '45%腈纶29%聚酯纤维26%锦纶', size: '55cm-60cm', approval: 'unchecked',
}
const value = (text: string, source = 'detail/1.png'): MasterValue => ({
  value: text, quote: `原文:${text}`, assetId: source as ComplianceAssetId, location: source,
})
const input = (codes: string[] = ['MINISO-12345678'], composition: string[] = ['100%聚酯纤维'], size: string[] = ['180cm*50cm']) => ({
  codes: codes.map(text => value(text)), composition: composition.map(text => value(text)), size: size.map(text => value(text)),
  sizeDefaultUnit: 'cm' as const,
})

describe('master workbook product matching', () => {
  it('only removes the MINISO prefix and surrounding whitespace', () => {
    expect(normalizeMasterCode(' MINISO-12345678 ')).toBe('12345678')
    expect(normalizeMasterCode('1234-5678')).toBe('1234-5678')
    expect(normalizeMasterCode('00123456')).toBe('00123456')
    expect(normalizeMasterCode('OTHER-12345678')).toBe('OTHER-12345678')
  })

  it('uses a unique explicit code and retains row and source evidence', () => {
    const result = matchMasterProduct([one, two], input())
    expect(result.status).toBe('matched')
    if (result.status !== 'matched') return
    expect(result.row).toEqual(one)
    expect(result.code).toMatchObject({ status: 'match', expected: one.code, evidence: [value('MINISO-12345678')] })
    expect(result.composition.status).toBe('match')
    expect(result.size.status).toBe('match')
    expect(result.approval).toBe('checked')
  })

  it('never chooses a row when code is absent, unmatched, ambiguous, duplicated, or identity conflicts', () => {
    expect(matchMasterProduct([one, two], input([])).status).toBe('missing-code')
    expect(matchMasterProduct([one, two], input(['12345678', 'MINISO-'])).status).toBe('missing-code')
    expect(matchMasterProduct([one, two], input(['00000000'])).status).toBe('not-found')
    expect(matchMasterProduct([one, two], input(['12345678', '87654321'])).status).toBe('ambiguous-code')
    expect(matchMasterProduct([one, { ...one, row: 4 }], input()).status).toBe('ambiguous-row')
    expect(matchMasterProduct([one, two], { ...input(), identityConflict: true }).status).toBe('identity-conflict')
  })

  it('retains each conflicting code source for manual identification', () => {
    const codes = [value('12345678', 'title'), value('87654321', 'detail')]
    const result = matchMasterProduct([one, two], { ...input(), codes })
    expect(result.status).toBe('ambiguous-code')
    if (result.status === 'matched') return
    expect(result.evidence).toEqual(codes)
  })

  it('checks the page code against the explicitly selected row and keeps mismatch evidence', () => {
    const result = matchMasterProduct([one, two], { ...input(['MINISO-12345678']), selectedRow: 3 })
    expect(result.status).toBe('matched')
    if (result.status !== 'matched') return
    expect(result.row).toEqual(two)
    expect(result.code).toMatchObject({ status: 'mismatch', expected: '87654321', evidence: [value('MINISO-12345678')] })
    expect(result.approval).toBe('unchecked')
    expect(matchMasterProduct([one, two], { ...input(), selectedRow: 42 }).status).toBe('invalid-selection')
  })

  it('does not hide multiple different page codes after a manual choice', () => {
    const result = matchMasterProduct([one, two], { ...input(['12345678', '87654321']), selectedRow: 2 })
    expect(result.status).toBe('matched')
    if (result.status !== 'matched') return
    expect(result.code.status).toBe('uncertain')
    expect(result.code.evidence).toEqual([value('12345678'), value('87654321')])
  })

  it('distinguishes clearly different same-fibre percentages and equivalent notation', () => {
    let result = matchMasterProduct([one], input(['12345678'], ['99%聚酯纤维1%棉']))
    expect(result.status).toBe('matched')
    if (result.status !== 'matched') return
    expect(result.composition.status).toBe('mismatch')
    result = matchMasterProduct([one], input(['12345678'], ['100% 聚酯纤维']))
    expect(result.status).toBe('matched')
    if (result.status !== 'matched') return
    expect(result.composition.status).toBe('match')
  })

  it('treats label names of the same fibre as one fibre without hiding a different percentage', () => {
    for (const [record, page, status] of [
      ['100%绵羊毛', '100%羊毛', 'match'],
      ['31.4%聚酯纤维29.5%腈纶27.3%锦纶11.8%莱赛尔', '31.4%聚酯纤维29.5%腈纶27.3%锦纶11.8%莱赛尔纤维', 'match'],
      ['60%粘纤40%聚酯纤维', '60%粘胶纤维40%聚酯纤维', 'match'],
      ['100%绵羊毛', '90%羊毛10%锦纶', 'mismatch'],
    ] as const) {
      const result = matchMasterProduct([{ ...one, composition: record }], input(['12345678'], [page]))
      expect(result.status).toBe('matched')
      if (result.status !== 'matched') continue
      expect(result.composition.status).toBe(status)
    }
  })

  it('does not infer unsupported composition equivalence or incomplete data', () => {
    for (const [record, page] of [['/', '100%棉'], ['', '100%棉'], ['55cm-60cm，100%棉', '100%棉'], ['100%涤纶', '100%聚酯纤维'], ['100%棉', '棉']] as const) {
      const result = matchMasterProduct([{ ...one, composition: record }], input(['12345678'], [page]))
      expect(result.status).toBe('matched')
      if (result.status !== 'matched') continue
      expect(result.composition.status).toBe('uncertain')
    }
  })

  it('compares sizes with explicit units and preserves genuine differences', () => {
    let result = matchMasterProduct([one], input(['12345678'], ['100%聚酯纤维'], ['50×180 cm']))
    expect(result.status).toBe('matched')
    if (result.status !== 'matched') return
    expect(result.size.status).toBe('match')
    result = matchMasterProduct([one], input(['12345678'], ['100%聚酯纤维'], ['1700mm×500mm']))
    expect(result.status).toBe('matched')
    if (result.status !== 'matched') return
    expect(result.size.status).toBe('mismatch')
    expect(result.size.expected).toBe('180cm*50cm')
    expect(result.size.evidence[0]?.quote).toContain('1700mm')
  })

  it.each([
    ['180cm*50cm', '含须180cm*50cm', 'match'],
    ['180cm*50cm（不含须）', '500mm×1800mm（含须）', 'match'],
    ['180cm*50cm（不含须）', '含须170cm*50cm', 'mismatch'],
  ])('compares dimension values in %s and %s as %s', (expected, page, status) => {
    const result = matchMasterProduct([{ ...one, size: expected }], input(['12345678'], [one.composition], [page]))
    expect(result.status).toBe('matched')
    if (result.status === 'matched') expect(result.size).toMatchObject({ status, expected, evidence: [value(page)] })
  })

  it('requires human review for missing units, unsupported dimensions, and conflicting variants', () => {
    for (const page of ['180*50', '均码(适合手长160-180mm手宽75-95mm)']) {
      const result = matchMasterProduct([one], input(['12345678'], ['100%聚酯纤维'], [page]))
      expect(result.status).toBe('matched')
      if (result.status !== 'matched') continue
      expect(result.size.status).toBe('uncertain')
    }
    const multiple = matchMasterProduct([one], input(['12345678'], ['100%聚酯纤维'], ['180cm*50cm', '170cm*50cm']))
    expect(multiple.status).toBe('matched')
    if (multiple.status === 'matched') expect(multiple.size.status).toBe('uncertain')
  })

  it('uses explicit matching ranges but never invents units for an unlabelled range', () => {
    const valid = matchMasterProduct([two], input(['87654321'], [two.composition], ['550mm-600mm']))
    expect(valid.status).toBe('matched')
    if (valid.status === 'matched') expect(valid.size.status).toBe('match')
    const noUnit = matchMasterProduct([{ ...two, size: '55-60' }], input(['87654321'], [two.composition], ['55-60']))
    expect(noUnit.status).toBe('matched')
    if (noUnit.status === 'matched') expect(noUnit.size.status).toBe('uncertain')
  })

  it.each([
    ['55-60', 'cm', '550mm-600mm', 'match'],
    ['55-60', 'mm', '55mm-60mm', 'match'],
    ['0.55-0.6', 'm', '55cm-60cm', 'match'],
    ['55cm-60cm', 'mm', '550mm-600mm', 'match'],
    ['55-60', 'cm', '50cm-55cm', 'mismatch'],
    ['55-60', 'cm', '55-60', 'uncertain'],
  ] as const)('compares workbook %s using %s against %s as %s', (expected, unit, page, status) => {
    const result = matchMasterProduct([{ ...two, size: expected }], {
      ...input(['87654321'], [two.composition], [page]), sizeDefaultUnit: unit,
    })
    expect(result.status).toBe('matched')
    if (result.status !== 'matched') return
    expect(result.size.status).toBe(status)
    expect(result.size.expected).toBe(expected)
    expect(result.size.evidence[0]?.value).toBe(page)
  })
})
