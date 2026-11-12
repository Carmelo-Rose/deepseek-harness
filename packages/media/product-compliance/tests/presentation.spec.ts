import { describe, expect, it } from 'vitest'
import { COMPLIANCE_CHECK_GROUPS, complianceCheckResults, complianceInspectionScope, describeComplianceFinding, isCurrentComplianceFinding,
  isLegacyComplianceReport, isScopedComplianceRule } from '../src/presentation.ts'
import { complianceFindingCopy, complianceProductConclusion } from '../src/presentation-zh.ts'
import { COMPLIANCE_RULES, RULES_VERSION } from '../src/rules.ts'
import type { ComplianceAsset, ComplianceAssetId, ComplianceFinding, ComplianceProduct, ComplianceProductId } from '../src/types.ts'

function finding(overrides: Partial<ComplianceFinding>): ComplianceFinding {
  return { id: 'finding', ruleId: 'other-brand', status: 'suspected', summary: '请核对图中的品牌', suggestion: '查看授权资料',
    evidence: { quote: 'ACME', location: '详情图' }, ...overrides }
}

describe('inspection finding presentation', () => {
  it('keeps completed content visible beside an unresolved check and refuses a clean conclusion without useful results', () => {
    const product: ComplianceProduct = { id: 'product' as ComplianceProductId, name: '围巾', state: 'completed', coverage: [],
      assets: [{ id: 'copy' as ComplianceAssetId, relativePath: 'copy.txt', kind: 'text', part: 'unclassified', texts: [{ text: '棉围巾', location: 'L1' }] }],
      findings: [finding({ ruleId: 'person-ai-watermark', status: 'unchecked' })],
      masterRecord: { sheet: '商品', row: 1, code: '1', name: '围巾', composition: '棉', size: '均码', approval: 'checked' },
    }
    expect(complianceProductConclusion(product, RULES_VERSION)).toBe('已检查的内容未发现问题；另有内容暂无法判定')
    expect(complianceProductConclusion({ ...product, findings: [] }, RULES_VERSION)).toBe('已检查的内容未发现问题')
    expect(complianceProductConclusion({ ...product, assets: [] }, RULES_VERSION)).toBe('暂时没有检测结果')
    expect(complianceProductConclusion({ ...product, findings: [finding({ ruleId: 'unknown-check', status: 'unchecked' })] }, RULES_VERSION))
      .toBe('暂时没有检测结果')
    const failedChecks = COMPLIANCE_RULES.map(rule => finding({ ruleId: rule.id, status: 'unchecked' }))
    expect(complianceProductConclusion({ ...product, findings: failedChecks }, RULES_VERSION))
      .toBe('已检查的内容未发现问题；另有内容暂无法判定')
    const failedWorkbook = ['master-source', 'master-approval', 'master-size'].map(ruleId => finding({ ruleId, status: 'unchecked' }))
    const allUnavailable = { ...product, findings: [...failedChecks, ...failedWorkbook] }
    expect(complianceCheckResults(allUnavailable).every(check => check.status === 'unchecked')).toBe(true)
    expect(complianceProductConclusion(allUnavailable, RULES_VERSION)).toBe('暂时没有检测结果')
    const { masterRecord: _master, ...withoutMaster } = product
    expect(complianceProductConclusion({ ...withoutMaster, findings: failedChecks }, RULES_VERSION)).toBe('暂时没有检测结果')
    expect(complianceProductConclusion({ ...product, state: 'failed', findings: [finding({ status: 'issue' })] }, RULES_VERSION)).toBe('1 处需修改')
    expect(complianceProductConclusion({ ...product, state: 'running', findings: [] }, RULES_VERSION)).toBe('检测尚未完成')
  })

  it('keeps missing workbook records incomplete across workbook-era revisions and rejects a collection gap without findings', () => {
    const product: ComplianceProduct = { id: 'product' as ComplianceProductId, name: '围巾', state: 'completed', coverage: [], findings: [],
      assets: [{ id: 'copy' as ComplianceAssetId, relativePath: 'copy.txt', kind: 'text', part: 'unclassified', texts: [{ text: 'MINISO 围巾', location: 'L1' }] }],
    }
    for (const version of ['miniso-content-2026-10-29.13', 'miniso-content-2026-11-02.5', RULES_VERSION]) {
      expect(isLegacyComplianceReport(version)).toBe(false)
      expect(complianceProductConclusion(product, version)).toBe('已检查的内容未发现问题；另有内容暂无法判定')
      const checks = complianceCheckResults(product, isLegacyComplianceReport(version))
      expect(checks.filter(check => check.status === 'ok')).toHaveLength(11)
      expect(checks.filter(check => check.status === 'unchecked')).toHaveLength(3)
    }
    for (const version of ['miniso-content-2026-10-28.99', 'miniso-content-2026-10-29.12', 'unknown']) {
      expect(isLegacyComplianceReport(version)).toBe(true)
    }
    const gap: ComplianceProduct = { ...product,
      masterRecord: { sheet: '商品', row: 1, code: '1', name: '围巾', composition: '棉', size: '均码', approval: 'checked' },
      coverage: [{ part: 'main', status: 'partial', reason: '一张图未读到' }],
    }
    expect(complianceInspectionScope(gap)).toEqual({ incomplete: true, partial: false })
    expect(complianceProductConclusion(gap, RULES_VERSION)).toBe('暂时没有检测结果')
    expect(complianceProductConclusion({ ...gap, findings: [finding({ status: 'issue' })] }, RULES_VERSION)).toBe('1 处需修改')
    expect(isScopedComplianceRule('model-approval')).toBe(true)
    expect(isScopedComplianceRule('functional-claim')).toBe(false)
  })

  it('keeps main-image applicability, overlapping gaps and historical model review in the shared checklist', () => {
    const product: ComplianceProduct = { id: 'checks' as ComplianceProductId, name: '围巾', state: 'completed',
      assets: [{ id: 'copy' as ComplianceAssetId, relativePath: '详情.txt', kind: 'text', part: 'detail', texts: [{ text: 'MINISO', location: 'L1' }] }],
      coverage: [{ part: 'detail', status: 'complete' }], findings: [
        finding({ ruleId: 'typo', status: 'issue' }), finding({ ruleId: 'typo', status: 'unchecked' }),
        finding({ ruleId: 'model-approval', status: 'needs-evidence' }),
      ],
    }
    const checks = complianceCheckResults(product)
    expect(checks).toHaveLength(COMPLIANCE_CHECK_GROUPS.length + 1)
    expect(checks.find(check => check.group.id === 'logoPosition')?.status).toBe('not-applicable')
    expect(checks.find(check => check.group.id === 'typo')).toMatchObject({ status: 'fix', findings: [{ status: 'issue' }, { status: 'unchecked' }] })
    expect(checks.find(check => check.group.id === 'model')?.status).toBe('confirm')
  })

  it('retains partial image results only when the unavailable material is exactly the unread images', () => {
    const image = (id: string): ComplianceAsset => ({ id: id as ComplianceAssetId, relativePath: `${id}.png`, kind: 'image', part: 'unclassified',
      width: 1, height: 1, file: { attachmentId: id as NonNullable<ComplianceAsset['file']>['attachmentId'], name: `${id}.png`, bytes: 1 } })
    const product: ComplianceProduct = { id: 'partial' as ComplianceProductId, name: '围巾', state: 'completed', coverage: [], findings: [],
      assets: [image('read'), image('unread')],
      recognition: [{ key: 'read', assetId: 'read' as ComplianceAssetId, text: 'MINISO', observations: [], uncertain: false }],
    }
    expect(complianceInspectionScope(product)).toEqual({ incomplete: true, partial: true })
    expect(complianceProductConclusion(product, 'miniso-content-2026-11-02.5')).toBe('已检查的内容未发现问题；另有内容暂无法判定')
    expect(complianceInspectionScope(product, true)).toEqual({ incomplete: true, partial: false })
    expect(complianceInspectionScope({ ...product, recognition: [] })).toEqual({ incomplete: true, partial: false })
    expect(complianceInspectionScope({ ...product, assets: [...product.assets,
      { id: 'unsupported' as ComplianceAssetId, relativePath: 'file.pdf', kind: 'unsupported', part: 'unclassified' }] }))
      .toEqual({ incomplete: true, partial: false })
    for (const [ruleId, assetId, partial] of [['source-coverage', 'unread', true], ['source-coverage', 'read', false],
      ['unknown-check', 'unread', false], ['model-approval', 'unread', true]] as const) {
      const updated = { ...product, findings: [finding({ ruleId, status: 'unchecked',
        evidence: { assetId: assetId as ComplianceAssetId, quote: '', location: `${assetId}.png` } })] }
      expect(complianceInspectionScope(updated)).toEqual({ incomplete: true, partial })
      expect(complianceProductConclusion(updated, RULES_VERSION)).toBe(partial
        ? '已检查的内容未发现问题；另有内容暂无法判定' : '暂时没有检测结果')
    }
  })

  it('keeps the saved judgment and evidence while explaining known historical findings', () => {
    const originals = [
      finding({ ruleId: 'source-coverage', status: 'needs-evidence', summary: '商品内容归属未确认，已按图中文字和观察检查，请人工复核' }),
      finding({ ruleId: 'typo', status: 'issue', summary: '图片文字疑似错别字', suggestion: '核对并改为“柔软”', evidence: { quote: '柔欶', location: 'detail.png' } }),
      finding({ ruleId: 'person-ai-watermark', status: 'unchecked', summary: '人物照片右下角水印无法判定，请重试识别', suggestion: '补充清晰完整的素材或修复模型配置后补查' }),
      finding({ ruleId: 'logo-consistency', status: 'unchecked', summary: 'Logo 检查尚未完成', suggestion: '补充清晰完整的素材或修复模型配置后补查' }),
    ]
    const before = structuredClone(originals)
    expect(originals.map(complianceFindingCopy)).toEqual([
      { summary: '请确认这张图是否属于这个商品', suggestion: '确认后再决定是否补充图片或重新检查' },
      { summary: '图片中的“柔欶”拼错了，应改为“柔软”', suggestion: '请修改图片中的文字' },
      { summary: '还不能确定这张图有没有 AI 水印', suggestion: '请重试，或查看原图确认' },
      { summary: 'Logo 检查尚未完成', suggestion: '请重试' },
    ])
    expect(originals).toEqual(before)
  })

  it('preserves unfamiliar historical descriptions and missing corrections', () => {
    for (const original of [finding({}),
      finding({ ruleId: 'typo', status: 'issue', summary: '图片文字疑似错别字', suggestion: '请核对正确写法' }),
      finding({ ruleId: 'typo', status: 'issue', summary: '图片文字疑似错别字', suggestion: '核对并改为“柔软”', evidence: { quote: '', location: '图' } }),
      finding({ ruleId: 'person-ai-watermark', status: 'issue', summary: '人物照片缺少水印' }),
    ]) {
      expect(describeComplianceFinding(original)).toEqual({ kind: 'original', summary: original.summary, suggestion: original.suggestion })
      expect(complianceFindingCopy(original)).toEqual({ summary: original.summary, suggestion: original.suggestion })
    }
  })

  it('explains a historical suggested typo correction without changing it into a confirmed issue', () => {
    const original = finding({ ruleId: 'typo', status: 'suspected', summary: '图片文字疑似错别字',
      suggestion: '核对并改为“柔软”', evidence: { quote: '柔欶', location: 'detail.png' } })
    expect(describeComplianceFinding(original)).toEqual({ kind: 'typo', text: '柔欶', correction: '柔软' })
    expect(complianceFindingCopy(original)).toEqual({ summary: '图片中的“柔欶”可能应改为“柔软”，请确认', suggestion: '请对照原图确认文字' })
    expect(original.status).toBe('suspected')
    expect(original.summary).toBe('图片文字疑似错别字')
  })

  it('presents old and current attribution wording with the same action', () => {
    expect(describeComplianceFinding(finding({ ruleId: 'source-coverage', summary: '不确定图片内容是否属于这个商品，请看一下' })))
      .toEqual({ kind: 'attribution' })
  })

  it('excludes retired rules without changing the saved findings', () => {
    const findings = ['price-floor', 'approval-status', 'functional-claim', 'page-code', 'false-claim', 'parameter-accuracy', 'parameter-conflict',
      'person-ai-watermark', 'master-source', 'source-coverage', 'unknown-rule'].map(ruleId => finding({ ruleId }))
    expect(findings.filter(isCurrentComplianceFinding).map(item => item.ruleId))
      .toEqual(['person-ai-watermark', 'master-source', 'source-coverage', 'unknown-rule'])
    expect(findings).toHaveLength(11)
  })
})
