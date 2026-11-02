/** Coverage follows submitted sections while preserving unavailable retained evidence. */
import { describe, expect, it } from 'vitest'
import { coverageParts, uncheckedMaterialCount, uncheckedSectionCount } from '../src/coverage.ts'
import type { ComplianceAsset, ComplianceAssetId, ComplianceProduct } from '../src/types.ts'

const sku: ComplianceAsset = { id: 'sku' as ComplianceAssetId, relativePath: '主图/sku1.png', part: 'sku', kind: 'image' }
const detail: ComplianceAsset = { id: 'detail' as ComplianceAssetId, relativePath: 'images/1.png', part: 'detail', kind: 'image' }
const material: Pick<ComplianceProduct, 'sourceUrl' | 'assets' | 'coverage'> = {
  assets: [sku, detail], coverage: [{ part: 'sku', status: 'complete' }, { part: 'detail', status: 'complete' }],
}

describe('submitted section coverage', () => {
  it('keeps empty material and unavailable recognition visible independently of section coverage', () => {
    const image: ComplianceAsset = { ...sku, width: 1, height: 1,
      file: { attachmentId: 'image' as NonNullable<ComplianceAsset['file']>['attachmentId'], name: 'image.png', bytes: 1 } }
    const recognition = [{ key: 'image', assetId: image.id, text: 'MINISO', observations: [], uncertain: false }]
    const copy: ComplianceAsset = { ...sku, kind: 'text', texts: [{ text: '商品资料', location: 'L1' }] }
    expect(uncheckedMaterialCount({ assets: [] })).toBe(1)
    expect(uncheckedMaterialCount({ assets: [image] })).toBe(1)
    expect(uncheckedMaterialCount({ assets: [image], recognition })).toBe(0)
    expect(uncheckedMaterialCount({ assets: [{ ...image, file: undefined }], recognition })).toBe(1)
    expect(uncheckedMaterialCount({ assets: [{ ...image, width: undefined }], recognition })).toBe(1)
    expect(uncheckedMaterialCount({ assets: [{ ...image, height: undefined }], recognition })).toBe(1)
    expect(uncheckedMaterialCount({ assets: [{ ...image, unavailableReason: '读取失败' }], recognition })).toBe(1)
    expect(uncheckedMaterialCount({ assets: [{ ...image, kind: 'unsupported' }], recognition })).toBe(1)
    expect(uncheckedMaterialCount({ assets: [copy] })).toBe(0)
    expect(uncheckedMaterialCount({ assets: [{ ...copy, texts: [{ text: '  ', location: 'L1' }] }] })).toBe(1)
    expect(uncheckedMaterialCount({ assets: [{ ...copy, texts: undefined }] })).toBe(1)
  })

  it('does not require unsubmitted title or main images for classified materials', () => {
    expect(coverageParts(material)).toEqual(['sku', 'detail'])
    expect(uncheckedSectionCount(material)).toBe(0)
  })

  it('requires every listing section even when the submitted materials are classified', () => {
    expect(uncheckedSectionCount({ ...material, sourceUrl: 'https://item.taobao.com/item.htm?id=1' })).toBe(2)
    expect(uncheckedSectionCount({ sourceUrl: 'https://item.taobao.com/item.htm?id=1', assets: [], coverage: [] })).toBe(4)
  })

  it('retains historical unavailable sections outside the submitted materials', () => {
    const retained = { ...material, coverage: [...material.coverage, { part: 'title', status: 'missing' } as const] }
    expect(coverageParts(retained)).toEqual(['title', 'sku', 'detail'])
    expect(uncheckedSectionCount(retained)).toBe(1)
  })

  it('detects absent and duplicate coverage for an actual submitted section', () => {
    expect(uncheckedSectionCount({ ...material, coverage: material.coverage.filter(section => section.part !== 'sku') })).toBe(1)
    expect(uncheckedSectionCount({ ...material, coverage: [...material.coverage, { part: 'sku', status: 'complete' }] })).toBe(1)
  })

  it('does not let an unclassified upload conceal an unreadable classified section', () => {
    expect(uncheckedSectionCount({
      assets: [{ ...sku, kind: 'unsupported' }, { ...detail, part: 'unclassified' }],
      coverage: [{ part: 'sku', status: 'missing' }],
    })).toBe(1)
    expect(uncheckedSectionCount({ assets: [{ ...sku, kind: 'unsupported' }, { ...detail, part: 'unclassified' }], coverage: [] })).toBe(1)
  })
})
