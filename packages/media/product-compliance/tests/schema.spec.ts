import { describe, expect, it } from 'vitest'
import { complianceAssetSchema, complianceQuerySchema, complianceReportSchema, complianceStartSchema } from '../src/schema.ts'

describe('compliance wire and durable parsing', () => {
  it('keeps folder origins separate from product assignments and accepts loose materials outside folders', () => {
    const source = { kind: 'materials', grouping: 'single', files: [
      { receiptId: 'first', relativePath: '商品/主图/a.png' }, { receiptId: 'loose', relativePath: 'copy.txt' },
    ], groups: [{ name: 'Edited product', paths: ['商品/主图/a.png', 'copy.txt'] }] }
    const folderOrigins = [{ name: '商品', paths: ['商品/主图/a.png'] }]
    expect(complianceStartSchema.parse({ source, folderOrigins })).toEqual({ source, folderOrigins })
    for (const invalidOrigins of [[], [{ name: '', paths: ['商品/主图/a.png'] }], [{ name: '商品', paths: [] }],
      [{ name: '商品', paths: ['missing.png'] }], [{ name: '商品', paths: ['商品/主图/a.png', '商品/主图/a.png'] }],
      [{ name: '商品', paths: ['商品/主图/a.png'] }, { name: '其他', paths: ['商品/主图/a.png'] }]]) {
      expect(complianceStartSchema.safeParse({ source, folderOrigins: invalidOrigins }).success).toBe(false)
    }
    expect(complianceStartSchema.safeParse({ source: { kind: 'links', urls: ['https://example.com'] }, folderOrigins }).success).toBe(false)
  })

  it('accepts an exact report source without accepting material or grouping overrides', () => {
    const source = { kind: 'report', reportId: '07e95adc-6199-4ff8-8548-690058d7515f' }
    expect(complianceStartSchema.parse({ source }).source).toEqual(source)
    for (const invalid of [{ source: { ...source, reportId: 'bad-id' } },
      { source: { ...source, attachmentIds: ['file'] } }, { source: { ...source, grouping: 'single' } },
      { source, partOverrides: [{ relativePath: 'main.png', part: 'detail' }] }]) {
      expect(complianceStartSchema.safeParse(invalid).success).toBe(false)
    }
  })

  it('accepts only nonempty explicit groups with group-owned names and copy', () => {
    const source = { kind: 'materials', grouping: 'single', files: [], groups: [{ name: '棉帽', paths: [], text: '商品文案' }] }
    expect(complianceStartSchema.safeParse({ source }).success).toBe(true)
    for (const change of [{ grouping: 'subfolders' }, { name: 'top-level name' }, { text: 'top-level copy' },
      { groups: [] }, { groups: [{ name: '', paths: ['one.txt'] }] }, { groups: [{ name: '空商品', paths: [] }] }]) {
      expect(complianceStartSchema.safeParse({ source: { ...source, ...change } }).success).toBe(false)
    }
  })

  it('retains uploaded receipt identities and confirmed sections without accepting Host paths', () => {
    expect(complianceStartSchema.parse({ source: { kind: 'materials', grouping: 'subfolders', text: '名创', name: '样品',
      files: [{ receiptId: 'receipt', relativePath: 'A/1.png', part: 'main' }] }, partOverrides: [{ relativePath: 'A/1.png', part: 'detail' }] }))
      .toMatchObject({ source: { files: [{ receiptId: 'receipt', relativePath: 'A/1.png' }] } })
    expect(complianceStartSchema.safeParse({ source: { kind: 'drive', rootId: 'p', relativePath: '', grouping: 'single', path: '/private' } }).success).toBe(false)
    expect(complianceQuerySchema.safeParse({ reportId: 'bad-id', owner: 'other-session' }).success).toBe(false)
    expect(complianceStartSchema.parse({ source: { kind: 'session', attachmentIds: ['image'], grouping: 'single' } }).source.kind).toBe('session')
    expect(complianceQuerySchema.parse({ reportId: '07e95adc-6199-4ff8-8548-690058d7515f', productId: 'product' }).productId).toBe('product')
  })

  it('reads located persisted findings and refuses unknown persisted fields', () => {
    const asset = complianceAssetSchema.parse({ id: 'image', kind: 'image', part: 'main', relativePath: 'A/1.png',
      file: { attachmentId: 'attachment', name: '1.png', bytes: 12 }, width: 1, height: 1 })
    const report = { version: 1, id: '07e95adc-6199-4ff8-8548-690058d7515f', owner: 'session', createdAt: 1, updatedAt: 2,
      rulesVersion: 'test', model: 'fixture', state: 'completed', products: [{ id: 'product', name: 'A', state: 'completed',
        assets: [asset], coverage: [{ part: 'main', status: 'complete' }], findings: [{ id: 'finding', ruleId: 'other-brand',
          status: 'suspected', summary: '待核验', suggestion: '复核', evidence: { assetId: 'image', quote: '其他品牌', location: 'A/1.png',
            box: { x: 0, y: 0, width: 1, height: 1 } } }] }] }
    expect(complianceReportSchema.parse(report).products[0]?.findings[0]?.evidence.assetId).toBe('image')
    const masterRecord = { sheet: '2026秋冬款', row: 2, code: '62609132', name: '针织帽',
      composition: '100%棉', size: '55-60', approval: 'checked' }
    const withReference = (record: object) => ({
      ...report, products: report.products.map(product => ({ ...product, masterRecord: record })),
    })
    expect(complianceReportSchema.parse(withReference(masterRecord)).products[0]?.masterRecord?.sizeDefaultUnit).toBeUndefined()
    expect(complianceReportSchema.parse(withReference({ ...masterRecord, sizeDefaultUnit: 'cm' })).products[0]?.masterRecord)
      .toMatchObject({ size: '55-60', sizeDefaultUnit: 'cm' })
    expect(complianceReportSchema.safeParse(withReference({ ...masterRecord, sizeDefaultUnit: 'inches' })).success).toBe(false)
    expect(complianceReportSchema.safeParse({ ...report, secret: 'not retained' }).success).toBe(false)
  })
})
