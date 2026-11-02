// @vitest-environment jsdom
/** Submitted folder sections determine the report's inspection scope. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComplianceFinding, ComplianceProduct } from '@deepseek-ai/dsh-product-compliance/types'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { checklist, coverageNotes, hasUncheckedMaterial } from '../src/client/report-view.ts'
import { REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'

afterEach(cleanup)

it('retains checked results when one of nineteen images needs another recognition attempt', async () => {
  const base = folderProduct()
  const asset = base.assets[0]!
  const assets = Array.from({ length: 19 }, (_, index) => ({ ...asset,
    id: `image-${index}` as typeof asset.id, relativePath: `围巾/${index + 1}.jpg`,
  }))
  const product = { ...base, assets, retryable: true,
    recognition: assets.slice(0, 18).map(image => ({ ...base.recognition![0]!, assetId: image.id })),
    findings: [{ ...incompleteRule('source-coverage'), evidence: { assetId: assets[18]!.id, quote: '', location: assets[18]!.relativePath } }],
  }
  const api = makeApi()
  renderProduct(product, api)
  expect(screen.getByText('已识别 18/19 张图片，1 张待补查')).toBeTruthy()
  expect(screen.getAllByText('已检 18/19 张，1 张待补查')).toHaveLength(2)
  expect(screen.getByText('已检内容未发现问题，部分内容暂无法判定')).toBeTruthy()
  expect(screen.queryByText('13 类检查暂无法判定')).toBeNull()
  expect(screen.getByText('已检内容中，其余 13 项未发现问题')).toBeTruthy()
  expect(screen.getByRole('button', { name: '围巾/19.jpg' })).toBeTruthy()
  const retry = screen.getByRole('button', { name: '重试未识别图片' })
  expect(retry.closest('details')).toBeNull()
  await act(async () => { fireEvent.click(retry) })
  expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT, productId: product.id })
  expect(coverageNotes(product, t).join('')).toContain('已完成的识别结果会保留')
  for (const unavailable of [
    { ...product, recognition: [] },
    { ...product, findings: [...product.findings, { ...incompleteRule('source-coverage'), evidence: { quote: '', location: '商品资料' } }] },
    { ...product, coverage: [{ part: 'sku' as const, status: 'missing' as const }] },
  ]) {
    expect(checklist(unavailable).some(row => row.status === 'partial')).toBe(false)
  }
  expect(checklist(product, true).some(row => row.status === 'partial')).toBe(false)
})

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

function renderProduct(product: ComplianceProduct, api = makeApi()): void {
  const value = { ...report, products: [product] }
  function useResource<P extends ResourceProtocol>(_address: string): ResourceSnapshot<ResourceProtocolMap[P]>
  function useResource(_address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
    return { status: 'live', value, failure: undefined }
  }
  render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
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
    `${ruleId === 'typo' ? '错别字' : 'Logo 版本与大小'} · ${product.assets[0]!.relativePath}：局部证据无法确认，请补查；处理建议：补查`,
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
  expect(screen.getByText('1 类检查暂无法判定')).toBeTruthy()
  expect(screen.getByText('已检内容中，其余 12 项未发现问题')).toBeTruthy()
  expect(screen.getByText(`Logo 版本与大小 · ${product.assets[0]!.relativePath}：局部证据无法确认，请补查；处理建议：补查`)).toBeTruthy()
  expect(screen.queryByText('检测范围不完整，不能确认整件商品是否通过')).toBeNull()
  expect(screen.queryByText(/受素材缺失影响的检查项目数/)).toBeNull()
})

it.each(['completed', 'running'] as const)('describes an incomplete local review on a %s product without stale progress copy', (state) => {
  const product = { ...folderProduct(), state, findings: [incompleteRule('logo-consistency')] }
  renderProduct(product)
  if (state === 'completed') {
    expect(screen.getByText('已检内容未发现问题，部分内容暂无法判定')).toBeTruthy()
    expect(screen.getByText('请查看具体来源、原因和处理建议')).toBeTruthy()
    expect(screen.queryByText('检查结果将陆续显示，请按上方提示继续')).toBeNull()
    expect(screen.queryByText('无法确认完整检测范围')).toBeNull()
  } else {
    expect(screen.getAllByText('检查结果将陆续显示，请按上方提示继续')).toHaveLength(2)
    expect(screen.queryByText('已检内容未发现问题，部分内容暂无法判定')).toBeNull()
    expect(screen.queryByText('请查看具体来源、原因和处理建议')).toBeNull()
    expect(screen.queryByText('已检测，部分内容暂无法判定')).toBeNull()
  }
})

it('names two affected check categories without treating three local failures as an unstarted inspection', () => {
  const product = folderProduct()
  const typo = { ...incompleteRule('typo'), summary: '局部文字无法识别', suggestion: '补充清晰的局部图片后重试' }
  const logo = { ...incompleteRule('logo-consistency'), summary: '标识区域无法定位', suggestion: '补充完整图片后重试' }
  renderProduct({ ...product, retryable: true, findings: [typo, { ...typo, id: 'second-typo' }, logo] })
  expect(screen.getByText('2 类检查暂无法判定')).toBeTruthy()
  expect(screen.queryByText('2 项检查未完成')).toBeNull()
  expect(screen.getByText('已检测，部分内容暂无法判定')).toBeTruthy()
  expect(screen.getByText(`错别字 · ${product.assets[0]!.relativePath}：局部文字无法识别；处理建议：补充清晰的局部图片后重试`)).toBeTruthy()
  expect(screen.getByText(`Logo 版本与大小 · ${product.assets[0]!.relativePath}：标识区域无法定位；处理建议：补充完整图片后重试`)).toBeTruthy()
  expect(screen.getByRole('button', { name: '重试此商品的失败检查' })).toBeTruthy()
  expect(screen.getByText('已检内容中，其余 11 项未发现问题')).toBeTruthy()
})

it('retries the current product beside its collapsed unassessed-check summary and blocks repeated requests', async () => {
  let finish: ((result: { reportId: typeof REPORT; jobId: string }) => void) | undefined
  const api = makeApi({ resume: vi.fn(async () => await new Promise<{ reportId: typeof REPORT; jobId: string }>((resolve) => {
    finish = resolve
  })) })
  const product = { ...folderProduct(), retryable: true, findings: [incompleteRule('person-ai-watermark')] }
  renderProduct(product, api)
  const details = screen.getByText('1 类检查暂无法判定').closest('details')!
  const retry = within(details.parentElement!).getByRole('button', { name: t('retryProduct') })
  expect(details.open).toBe(false)
  expect(retry.closest('details')).toBeNull()
  await act(async () => { fireEvent.click(retry); fireEvent.click(retry) })
  expect(api.resume).toHaveBeenCalledTimes(1)
  expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT, productId: product.id })
  expect(retry.hasAttribute('disabled')).toBe(true)
  await act(async () => { finish?.({ reportId: REPORT, jobId: 'retried-checks' }) })
  expect(retry.hasAttribute('disabled')).toBe(false)
  expect(api.refreshReport).toHaveBeenCalledWith(SESSION, REPORT)
})

it('does not offer retry beside unassessed checks that the Host marks unrecoverable', () => {
  renderProduct({ ...folderProduct(), retryable: false, findings: [incompleteRule('person-ai-watermark')] })
  expect(screen.getByText('1 类检查暂无法判定')).toBeTruthy()
  expect(screen.queryByRole('button', { name: t('retryProduct') })).toBeNull()
})
