// @vitest-environment jsdom
/** Submitted folder sections determine the report's inspection scope. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComplianceFinding, ComplianceProduct } from '@deepseek-ai/dsh-product-compliance/types'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { checklist, coverageEntries, hasUncheckedMaterial } from '../src/client/report-view.ts'
import { REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'

afterEach(cleanup)

it('keeps actionable recovery advice in the first expanded check section', () => {
  const suggestion = '请联系管理员检查商品表格后重试'
  const product = { ...folderProduct(), retryable: true, findings: [{ ...incompleteRule('master-source'),
    summary: '无法打开商品表格', suggestion }] }
  renderProduct(product)
  const entry = coverageEntries(product, t).find(value => value.key.startsWith('finding:'))
  expect(entry?.suggestion).toBe(suggestion)
  const section = screen.getByText('1 类检查暂无法判定').closest('details')!
  fireEvent.click(section.querySelector('summary')!)
  expect(within(section).getAllByText(suggestion).some(node => node.closest('details') === section)).toBe(true)
  expect(section.querySelector('details')?.open).toBe(false)
})

it('folds an unreadable workbook into one sentence and keeps the three-group count', () => {
  const rules = ['master-source', 'master-code', 'master-composition', 'master-size', 'master-approval']
  const product = { ...folderProduct(), masterRecord: undefined, retryable: true, findings: rules.map((ruleId, index) => ({
    ...incompleteRule(ruleId), id: `sheet-${index}`,
    summary: index % 2 === 0 ? '无法打开商品表格' : '商品表格还无法读取，这项暂时不能核对',
    suggestion: '请联系管理员检查商品表格后重试',
  })) }
  renderProduct(product)
  expect(screen.getByText('3 类检查暂无法判定')).toBeTruthy()
  expect(screen.getByText('没有可用的商品表格，商品编码、运营上架确认、成分与尺寸 3 项未核对。需要核对请联系管理员配置商品表格。')).toBeTruthy()
  expect(screen.queryByText('请联系管理员检查商品表格后重试')).toBeNull()
  expect(screen.queryByText('无法打开商品表格')).toBeNull()
  expect(screen.queryByRole('button', { name: '去绑定' })).toBeNull()
  expect(screen.queryByRole('button', { name: '选择表格商品' })).toBeNull()
  expect(screen.getByRole('button', { name: '重新读取表格' })).toBeTruthy()
  fireEvent.click(screen.getByText('10 类检查未发现问题'))
  expect(screen.getByText('查标题、主图、SKU、详情里有没有日文假名')).toBeTruthy()
  expect(screen.getByText('查有没有其他品牌的文字或 Logo（名创、MINISO 不算）')).toBeTruthy()
})

it('keeps checked content visible while naming an unread image only in the collapsed gap details', async () => {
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
  expect(screen.getByText(t('state.completed'))).toBeTruthy()
  expect(screen.getByText(t('noFindings'))).toBeTruthy()
  const scope = screen.getByText(t('coverageDetails')).closest('details')!
  expect(scope.open).toBe(false)
  expect(within(scope).getByText('已读取 18/19 张图片')).toBeTruthy()
  expect(screen.queryByText('13 类检查未发现问题')).toBeNull()
  expect(screen.getByText('13 类检查还有图片未读完')).toBeTruthy()
  const gap = screen.getByText('1 张图片未读完').closest('details')!
  expect(gap.open).toBe(false)
  expect(within(gap).getByText('围巾/19.jpg')).toBeTruthy()
  fireEvent.click(gap.querySelector('summary')!)
  expect(within(gap).getByRole('button', { name: t('original') })).toBeTruthy()
  const retry = screen.getByRole('button', { name: t('retryProduct') })
  expect(retry.closest('details')).toBeNull()
  await act(async () => { fireEvent.click(retry) })
  expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT, productId: product.id })
  for (const unavailable of [
    { ...product, recognition: [] },
    { ...product, findings: [...product.findings, { ...incompleteRule('source-coverage'), evidence: { quote: '', location: '商品资料' } }] },
    { ...product, coverage: [{ part: 'sku' as const, status: 'missing' as const }] },
  ]) expect(checklist(unavailable).some(row => row.status === 'partial')).toBe(false)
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
  expect(coverageEntries(product, t)).toEqual([])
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
  const checked = screen.getByText('13 类检查未发现问题')
  expect(checked.parentElement?.parentElement?.closest('details')).toBeNull()
  expect(screen.getByText('不适用：本次未提交主图').closest('details')?.open).toBe(false)
  expect(screen.getByText(t('masterEvidence')).closest('details')?.parentElement?.closest('details')).toBeNull()
  expect(screen.queryByText('商品信息')).toBeNull()
  expect(screen.queryByText(/^已读取素材：/)).toBeNull()
  expect(screen.queryByText(/^归属不明的零碎片段/)).toBeNull()
  expect(screen.queryByText('按钮碎片')).toBeNull()
  const reference = screen.getByText(t('masterEvidence')).closest('details')!
  fireEvent.click(reference.querySelector('summary')!)
  expect(within(reference).getByRole('button', { name: t('masterChoose') })).toBeTruthy()
  expect(screen.queryByText('没检查到的内容')).toBeNull()
})

it.each(['logo-consistency', 'typo'])('limits an incomplete %s review to its checklist row', (ruleId) => {
  const product = { ...folderProduct(), findings: [incompleteRule(ruleId)] }
  const rows = checklist(product)
  expect(rows.filter(row => row.status === 'unchecked').map(row => row.row.rules)).toEqual([[ruleId]])
  expect(rows.filter(row => row.status === 'ok')).toHaveLength(12)
  expect(hasUncheckedMaterial(product)).toBe(true)
  expect(coverageEntries(product, t)).toEqual([{
    key: `finding:incomplete-${ruleId}`, label: ruleId === 'typo' ? '错别字' : 'Logo 版本与大小',
    summary: '局部证据无法确认，请补查', suggestion: '补查', assetId: product.assets[0]!.id,
    details: [product.assets[0]!.relativePath],
  }])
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
  expect(coverageEntries(product, t)).toContainEqual(expect.objectContaining({
    key: `image:${product.assets[0]!.id}`, assetId: product.assets[0]!.id, details: [product.assets[0]!.relativePath],
  }))
  expect(checklist(product).some(row => row.status === 'ok')).toBe(false)
})

it('keeps an incomplete rule visible with its filename when the same rule also has an issue', () => {
  const failure = incompleteRule('logo-consistency')
  const product = { ...folderProduct(), findings: [failure, { ...failure, id: 'logo-issue', status: 'issue' as const,
    summary: 'Logo存在可确认的差异' }] }
  renderProduct(product)
  expect(screen.getByText('1 类检查暂无法判定')).toBeTruthy()
  expect(screen.getByText('12 类检查未发现问题')).toBeTruthy()
  const incomplete = screen.getByText('1 类检查暂无法判定').closest('details')!
  expect(incomplete.open).toBe(false)
  expect(within(incomplete).getAllByText('局部证据无法确认，请补查').length).toBeGreaterThan(0)
  expect(within(incomplete).getByText(product.assets[0]!.relativePath)).toBeTruthy()
  expect(screen.queryByText('检测范围不完整，不能确认整件商品是否通过')).toBeNull()
  expect(screen.queryByText(/受素材缺失影响的检查项目数/)).toBeNull()
})

it.each(['completed', 'running'] as const)('keeps the execution state separate from a %s product conclusion', (state) => {
  renderProduct({ ...folderProduct(), state, findings: [incompleteRule('logo-consistency')] })
  expect(screen.getByText(t(`state.${state}`))).toBeTruthy()
  if (state === 'completed') {
    expect(screen.getByText(t('noFindings'))).toBeTruthy()
    expect(screen.getByText('1 类检查暂无法判定')).toBeTruthy()
    expect(screen.queryByText(t('pendingResults'))).toBeNull()
  } else {
    expect(screen.getByText(t('progressHint'))).toBeTruthy()
    expect(screen.queryByText(t('noFindings'))).toBeNull()
  }
  expect(screen.queryByText('已检测，部分内容暂无法判定')).toBeNull()
  expect(screen.queryByText('无法判定的原因')).toBeNull()
})

it('counts affected categories rather than repeated failures and collapses their reasons', () => {
  const product = folderProduct()
  const typo = { ...incompleteRule('typo'), summary: '局部文字无法识别', suggestion: '补充清晰的局部图片后重试' }
  const logo = { ...incompleteRule('logo-consistency'), summary: '标识区域无法定位', suggestion: '补充完整图片后重试' }
  renderProduct({ ...product, retryable: true, findings: [typo, { ...typo, id: 'second-typo' }, logo] })
  const gaps = screen.getByText('2 类检查暂无法判定').closest('details')!
  expect(gaps.open).toBe(false)
  expect(within(gaps).getAllByRole('heading', { name: '错别字' })).toHaveLength(2)
  expect(within(gaps).getAllByText('标识区域无法定位').length).toBeGreaterThan(0)
  expect(screen.getByText('11 类检查未发现问题')).toBeTruthy()
  expect(screen.getByRole('button', { name: t('retryProduct') })).toBeTruthy()
  expect(screen.queryByText('已检测，部分内容暂无法判定')).toBeNull()
})

it('does not use a completed job to claim a result when all images remain unread', () => {
  renderProduct({ ...folderProduct(), recognition: [], findings: [] })
  expect(screen.getByText(t('state.completed'))).toBeTruthy()
  expect(screen.getByText(t('noResults'))).toBeTruthy()
  expect(screen.queryByText(t('noFindings'))).toBeNull()
})

it('keeps the screenshot case concise with thirteen completed categories and one uncertain category', () => {
  const base = folderProduct()
  const assets = Array.from({ length: 31 }, (_, index) => ({ ...base.assets[0]!, part: 'main' as const,
    id: `main-${index}` as typeof base.assets[number]['id'], relativePath: `商品/图${index + 1}.jpg` }))
  const product = { ...base, assets, coverage: [{ part: 'main' as const, status: 'complete' as const }], retryable: true,
    recognition: assets.map(asset => ({ ...base.recognition![0]!, assetId: asset.id })),
    findings: [{ ...incompleteRule('person-ai-watermark'), summary: '人物照片右下角水印无法判定，请重试识别',
      evidence: { assetId: assets[5]!.id, quote: '', location: assets[5]!.relativePath } }],
  }
  renderProduct(product)
  expect(screen.queryByRole('listbox', { name: t('productQueue') })).toBeNull()
  expect(screen.queryByRole('tablist', { name: t('productStatus') })).toBeNull()
  expect(screen.queryByRole('region', { name: t('problemDetails') })).toBeNull()
  expect(screen.getByText(t('state.completed'))).toBeTruthy()
  expect(screen.getByText(t('noFindings'))).toBeTruthy()
  expect(screen.getByText('13 类检查未发现问题')).toBeTruthy()
  const gaps = screen.getByText('1 类检查暂无法判定').closest('details')!
  expect(gaps.open).toBe(false)
  expect(within(gaps).getByText(t('watermarkUnconfirmed'))).toBeTruthy()
  expect(screen.getByText('已读取 31/31 张图片').closest('details')?.open).toBe(false)
  expect(screen.getAllByText('1 类检查暂无法判定')).toHaveLength(1)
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

it('keeps retry failures beside the collapsed checks and retains the existing result', async () => {
  const api = makeApi({ resume: vi.fn().mockRejectedValueOnce(new Error('private upstream error')).mockResolvedValueOnce({ reportId: REPORT, jobId: 'retry-ok' }) })
  const product = { ...folderProduct(), retryable: true, findings: [incompleteRule('person-ai-watermark')] }
  renderProduct(product, api)
  const details = screen.getByText('1 类检查暂无法判定').closest('details')!
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('retryProduct') })) })
  expect(details.open).toBe(false)
  expect(screen.getByText(t('noFindings'))).toBeTruthy()
  expect(within(details.parentElement!).getByRole('alert').textContent).toBe(t('operationFailed'))
  expect(document.body.textContent).not.toContain('private upstream error')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('retryProduct') })) })
  expect(within(details.parentElement!).queryByRole('alert')).toBeNull()
  expect(api.refreshReport).toHaveBeenCalledWith(SESSION, REPORT)
})
