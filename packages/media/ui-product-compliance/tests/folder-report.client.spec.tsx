// @vitest-environment jsdom
/** Submitted folder sections determine the report's inspection scope. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComplianceFinding, ComplianceProduct } from '@deepseek-ai/dsh-product-compliance/types'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { checklist, coverageNotes, hasUncheckedMaterial } from '../src/client/report-view.ts'
import { REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'

afterEach(cleanup)

function folderProduct(): ComplianceProduct {
  const { sourceUrl, ...base } = report.products[0]!
  void sourceUrl
  const assets = base.assets.map(asset => ({ ...asset, part: 'sku' as const,
    file: { attachmentId: 'folder-image' as NonNullable<typeof asset.file>['attachmentId'], name: 'sku1.jpg', bytes: 1 } }))
  return { ...base, name: 'MINISO-62609132', state: 'completed', findings: [], assets,
    coverage: [{ part: 'sku', status: 'complete' }],
    recognition: assets.filter(asset => asset.kind === 'image').map(asset => ({
      key: asset.id, assetId: asset.id, text: 'MINISO', observations: [], uncertain: false,
    })) }
}

function incompleteRule(ruleId: string, product = folderProduct()): ComplianceFinding {
  const asset = product.assets[0]!
  return { id: `incomplete-${ruleId}`, ruleId, status: 'unchecked', summary: '局部证据无法确认，请补查', suggestion: '补查',
    evidence: { assetId: asset.id, quote: '', location: asset.relativePath } }
}

function renderProduct(product: ComplianceProduct): void {
  const value = { ...report, products: [product] }
  function useResource<P extends ResourceProtocol>(_address: string): ResourceSnapshot<ResourceProtocolMap[P]>
  function useResource(_address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
    return { status: 'live', value, failure: undefined }
  }
  render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
    prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
}

it('checks the submitted SKU without inventing absent title, main or detail sections', () => {
  const product = folderProduct()
  expect(hasUncheckedMaterial(product)).toBe(false)
  expect(coverageNotes(product, t)).toEqual([])
  const rows = checklist(product)
  expect(rows.find(row => row.row.key === 'row.logoPosition')?.status).toBe('not-applicable')
  expect(rows.find(row => row.row.key === 'row.logoConsistency')?.status).toBe('ok')
  expect(rows.filter(row => row.status === 'unchecked')).toEqual([])
  expect(hasUncheckedMaterial({ ...product, sourceUrl: 'https://item.taobao.com/item.htm?id=12345' })).toBe(true)
  expect(hasUncheckedMaterial({ ...product, recognition: [] })).toBe(true)
  expect(hasUncheckedMaterial({ ...product, coverage: [...product.coverage, { part: 'title', status: 'missing' }] })).toBe(true)
})

it('shows completed checks and the workbook without a product-information wrapper or raw recognition details', () => {
  const product = folderProduct()
  renderProduct({ ...product, recognition: product.recognition?.map(result => ({ ...result, observations: [
    { kind: 'text', scope: 'product', description: 'MINISO' },
    { kind: 'text', scope: 'uncertain', description: '按钮碎片' },
  ] })) })
  const checked = screen.getByText('已检内容中，其余 13 项未发现问题')
  expect(checked.parentElement?.parentElement?.closest('details')).toBeNull()
  expect(screen.getByText('不适用：本次未提交主图').closest('details')).toBeNull()
  expect(screen.getByText(t('masterEvidence')).closest('details')?.parentElement?.closest('details')).toBeNull()
  expect(screen.queryByText('商品信息')).toBeNull()
  expect(screen.queryByText(/^已读取素材：/)).toBeNull()
  expect(screen.queryByText(/^归属不明的零碎片段/)).toBeNull()
  expect(screen.queryByText('按钮碎片')).toBeNull()
  expect(screen.getByRole('button', { name: '选择表格商品' })).toBeTruthy()
  expect(screen.queryByText('没检查到的内容')).toBeNull()
})

it.each(['logo-consistency', 'typo'])('limits an incomplete %s review to its checklist row', (ruleId) => {
  const product = { ...folderProduct(), findings: [incompleteRule(ruleId)] }
  const rows = checklist(product)
  expect(rows.filter(row => row.status === 'unchecked').map(row => row.row.rules)).toEqual([[ruleId]])
  expect(rows.filter(row => row.status === 'ok')).toHaveLength(12)
  expect(hasUncheckedMaterial(product)).toBe(true)
  expect(coverageNotes(product, t)).toEqual([
    `${ruleId === 'typo' ? '错别字' : 'Logo 版本与大小'} · ${product.assets[0]!.relativePath}：局部证据无法确认，请补查`,
  ])
})

it.each(['source-coverage', 'historical-unclassified-rule'])('retains conservative scope for an incomplete %s finding', (ruleId) => {
  const product = { ...folderProduct(), findings: [incompleteRule(ruleId), incompleteRule('logo-consistency')] }
  expect(checklist(product).filter(row => row.status === 'unchecked')).toHaveLength(13)
  expect(checklist(product).some(row => row.status === 'ok')).toBe(false)
})

it('limits a missing workbook record to the three workbook checks', () => {
  const product = { ...folderProduct(), masterRecord: undefined }
  const rows = checklist(product)
  expect(rows.filter(row => row.status === 'unchecked').map(row => row.row.key)).toEqual([
    'row.falseClaim', 'row.masterApproval', 'row.parameters',
  ])
  expect(rows.filter(row => row.status === 'ok')).toHaveLength(10)
  expect(hasUncheckedMaterial(product)).toBe(true)
})

it('retains a missing image-recognition reason beside an incomplete local rule', () => {
  const product = { ...folderProduct(), recognition: [], findings: [incompleteRule('logo-consistency')] }
  expect(coverageNotes(product, t)).toContain(`${product.assets[0]!.relativePath}：缺少图片识别记录`)
  expect(checklist(product).some(row => row.status === 'ok')).toBe(false)
})

it('keeps an incomplete rule visible with its filename when the same rule also has an issue', () => {
  const failure = incompleteRule('logo-consistency')
  const product = { ...folderProduct(), findings: [failure, { ...failure, id: 'logo-issue', status: 'issue' as const,
    summary: 'Logo存在可确认的差异' }] }
  renderProduct(product)
  expect(screen.getByText('1 项检查未完成')).toBeTruthy()
  expect(screen.getByText('已检内容中，其余 12 项未发现问题')).toBeTruthy()
  expect(screen.getByText(`Logo 版本与大小 · ${product.assets[0]!.relativePath}：局部证据无法确认，请补查`)).toBeTruthy()
  expect(screen.queryByText('检测范围不完整，不能确认整件商品是否通过')).toBeNull()
  expect(screen.queryByText(/受素材缺失影响的检查项目数/)).toBeNull()
})

it.each(['completed', 'running'] as const)('describes an incomplete local review on a %s product without stale progress copy', (state) => {
  const product = { ...folderProduct(), state, findings: [incompleteRule('logo-consistency')] }
  renderProduct(product)
  if (state === 'completed') {
    expect(screen.getByText('已完成的检查未发现问题，其余项目请补查')).toBeTruthy()
    expect(screen.getByText('查看未完成项的原因并补查')).toBeTruthy()
    expect(screen.queryByText('检查结果将陆续显示，请按上方提示继续')).toBeNull()
    expect(screen.queryByText('无法确认完整检测范围')).toBeNull()
  } else {
    expect(screen.getAllByText('检查结果将陆续显示，请按上方提示继续')).toHaveLength(2)
    expect(screen.queryByText('已完成的检查未发现问题，其余项目请补查')).toBeNull()
    expect(screen.queryByText('查看未完成项的原因并补查')).toBeNull()
  }
})
