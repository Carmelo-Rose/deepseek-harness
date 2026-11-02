// @vitest-environment jsdom
/** The saved report reads as the company inspection sheet and its one next action. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  ComplianceAssetId, ComplianceControlId, ComplianceFinding, ComplianceProduct, ComplianceProductId, CompliancePublished, ComplianceReport,
} from '@deepseek-ai/dsh-product-compliance/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { prefillQuestion } from '../src/client/prefill.ts'
import {
  assetPosition, checklist, coverageLine, filteredFindings, findingCounts, hasUncheckedMaterial,
  isRecordPlaceholder, otherFindings, productUrl, ruleLabel,
  unattributedNotes, uncheckedNotes,
} from '../src/client/report-view.ts'
import { ReportCard, cardHeadline } from '../src/client/ReportCard.tsx'
import { ComplianceActionError, parseReportAddress, reportAddress } from '../src/client/api.ts'
import { ASSET, PRODUCT, REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'
import { imageAddress } from '../src/client/report-resource.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function reportReader(value: ComplianceReport | undefined, status: ResourceSnapshot<ComplianceReport>['status'] = 'live') {
  const reads = vi.fn()
  function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
  function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
    reads(address)
    return { status: address.includes('product-compliance-asset') ? 'failed' : status,
      value: address.includes('product-compliance-asset') ? undefined : value, failure: undefined }
  }
  return { useResource, reads }
}

function productWith(findings: ComplianceProduct['findings'], state: ComplianceProduct['state'] = 'completed'): ComplianceReport {
  const product = report.products[0]
  if (product === undefined) throw new Error('fixture product missing')
  return { ...report, products: [{ ...product, state, findings }] }
}

function queueProduct(id: string, name: string, findings: ComplianceProduct['findings'],
  state: ComplianceProduct['state'] = 'completed', coverage: ComplianceProduct['coverage'] = [
    { part: 'title', status: 'complete' }, { part: 'main', status: 'complete' }, { part: 'sku', status: 'complete' }, { part: 'detail', status: 'complete' },
  ]): ComplianceProduct {
  const assets = report.products[0]!.assets.map(asset => ({ ...asset,
    file: { attachmentId: 'queue-image' as NonNullable<typeof asset.file>['attachmentId'], name: asset.relativePath, bytes: 1 },
  }))
  return { ...report.products[0]!, id: id as ComplianceProductId, name, state, coverage, findings, assets,
    recognition: assets.filter(asset => asset.kind === 'image').map(asset => ({ key: asset.id, assetId: asset.id, text: 'OTHER', observations: [], uncertain: false })) }
}

function queueFinding(id: string, status: ComplianceFinding['status'], summary: string, quote = '', suggestion = ''): ComplianceFinding {
  return { id, ruleId: 'other-brand', status, summary, suggestion, evidence: { quote, location: '商品资料' } }
}

function currentProduct() {
  return within(screen.getByRole('region', { name: '当前商品' }))
}

const SECOND_ASSET = 'asset-two' as ComplianceAssetId

/** One product whose evidence exercises boxed, undimensioned, unlocated, confirm-only and extra observations. */
function richProduct(): ComplianceProduct {
  const product = report.products[0]!
  return {
    ...product,
    assets: [...product.assets, { id: SECOND_ASSET, relativePath: 'P1/主图/b.png', part: 'main', kind: 'image', mediaType: 'image/png' }],
    findings: [
      { id: 'boxed', ruleId: 'other-brand', status: 'issue', summary: '品牌一', suggestion: '', evidence: { assetId: ASSET, quote: '', location: '图中', box: { x: 100, y: 100, width: 200, height: 200 } } },
      { id: 'plain', ruleId: 'other-brand', status: 'issue', summary: '品牌二', suggestion: '改', evidence: { assetId: SECOND_ASSET, quote: '', location: '图片右下' } },
      { id: 'nowhere', ruleId: 'other-brand', status: 'issue', summary: '无图位置', suggestion: '', evidence: { quote: '', location: '商品资料' } },
      { id: 'typo-one', ruleId: 'typo', status: 'suspected', summary: '错别字待确认', suggestion: '', evidence: { assetId: ASSET, quote: '', location: '图中' } },
      { id: 'extra-confirm', ruleId: 'future-rule', status: 'suspected', summary: '其他待确认', suggestion: '', evidence: { quote: '', location: '商品资料' } },
    ],
  }
}

/** Serves the rich report, and a live evidence image for every asset address. */
function richResource(value: ComplianceReport) {
  function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
  function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
    return address.includes('product-compliance-asset')
      ? { status: 'live', value: { src: 'blob:evidence', name: 'P1/主图/a.png' }, failure: undefined }
      : { status: 'live', value, failure: undefined }
  }
  return useResource
}

function failedReport(error = '商品页面加载超时，请重试'): ComplianceReport {
  return { ...productWith([], 'failed'), state: 'failed', products: report.products.map(product => ({ ...product, state: 'failed', error, retryable: true })) }
}

function cardNode(data: CompliancePublished): Parameters<typeof ReportCard>[0]['node'] {
  return { key: 'report-card', id: REPORT, kind: 'product-compliance', target: 'chat', anchorSeq: 9,
    location: { kind: 'session' }, visibility: 'visible', data }
}

const cardActions = { readReport: async () => undefined, subscribeReconnect: () => () => undefined }

describe('conversation report card', () => {
  const item = { productId: PRODUCT, name: '秋冬帽子', state: 'completed' as const, issues: 1, confirm: 2, unchecked: 0 }
  const published: CompliancePublished = { reportId: REPORT, state: 'completed', products: 1, findings: 3,
    issues: 1, confirm: 2, unchecked: 0, items: [item] }

  it('reads on mount and reconnect, retains the publication on failure, and retries only the read', async () => {
    let reconnect: (() => void) | undefined
    const unsubscribe = vi.fn()
    const subscribeReconnect = (listener: () => void) => { reconnect = listener; return unsubscribe }
    const readReport = vi.fn().mockRejectedValueOnce(new Error('transport')).mockResolvedValue(undefined)
    const view = render(
      <ReportCard node={cardNode(published)} openReport={vi.fn()} readReport={readReport}
        subscribeReconnect={subscribeReconnect} t={t} />,
    )
    await screen.findByRole('alert')
    expect(screen.getByText('秋冬帽子')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('retryRead') }))
    await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
    expect(readReport).toHaveBeenCalledTimes(2)
    act(() => { reconnect?.() })
    await waitFor(() => { expect(readReport).toHaveBeenCalledTimes(3) })
    expect(readReport).toHaveBeenCalledWith(REPORT, expect.any(AbortSignal))
    view.unmount()
    expect(unsubscribe).toHaveBeenCalled()
  })

  it('never styles partial or legacy zero-finding products as clean', () => {
    const legacy = { productId: PRODUCT, name: '旧报告', state: 'completed' as const, issues: 0, confirm: 0 }
    render(<ReportCard {...cardActions} node={cardNode({ ...published, items: [legacy,
      { ...legacy, productId: 'partial' as ComplianceProductId, name: '部分检测', unchecked: 2 }], unchecked: 2 })} openReport={vi.fn()} t={t} />)
    expect(screen.getAllByText(t('verdictUnchecked'))).toHaveLength(2)
    expect(document.querySelector('[data-verdict="ok"]')).toBeNull()
    expect(screen.queryByText(t('rowOk'))).toBeNull()
    expect(screen.getByText(/2 项未检测/)).toBeTruthy()
  })

  it('expands by default, preserves its fold across updates, and opens the chosen product', () => {
    const openReport = vi.fn()
    const view = render(<ReportCard {...cardActions} node={cardNode(published)} openReport={openReport} t={t} />)
    expect(screen.getByText('1 个商品 · 1 处要改 · 2 处需确认')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '秋冬帽子 1 处要改 · 2 处需确认' }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT, PRODUCT)
    const disclosure = screen.getByRole('button', { name: /商品检测报告/ })
    expect(disclosure.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(disclosure)
    expect(screen.queryByText('秋冬帽子')).toBeNull()
    view.rerender(<ReportCard {...cardActions} node={cardNode({ ...published, findings: 4 })} openReport={openReport} t={t} />)
    expect(screen.queryByText('秋冬帽子')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看报告' }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT)
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')
    fireEvent.keyDown(disclosure, { key: 'Enter' })
    expect(screen.getByText('秋冬帽子')).toBeTruthy()
  })

  it('keeps the first five products with problems compact and reveals the rest on request', () => {
    const items = Array.from({ length: 7 }, (_, index) => ({ ...item, productId: `product-${index}` as ComplianceProductId,
      name: `商品 ${index + 1}`, issues: 1, confirm: 0 }))
    render(<ReportCard {...cardActions} node={cardNode({ ...published, products: 7, items })} openReport={vi.fn()} t={t} />)
    expect(screen.getAllByText('1 处要改')).toHaveLength(5)
    expect(screen.queryByText('商品 6')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '还有 2 个' }))
    expect(screen.getByText('商品 7')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '还有 2 个' })).toBeNull()
  })

  it('names up to three problems per product, opens the chosen one, and folds clean products into one line', () => {
    const openReport = vi.fn()
    const named: NonNullable<CompliancePublished['items']> = [
      { ...item, issues: 2, confirm: 2, highlights: [
        { findingId: 'f1', ruleId: 'other-brand', kind: 'fix', summary: '主图出现 NIKE' },
        { findingId: 'f2', ruleId: 'exaggerated-claim', kind: 'fix', summary: '“全网最低”' },
        { findingId: 'f3', ruleId: 'functional-claim', kind: 'confirm', summary: '功能性宣称缺证明资料' },
      ] },
      ...Array.from({ length: 3 }, (_, index) => ({ ...item, productId: `clean-${index}` as ComplianceProductId,
        name: `干净商品 ${index + 1}`, issues: 0, confirm: 0, unchecked: 0, highlights: [] })),
    ]
    render(<ReportCard {...cardActions} node={cardNode({ ...published, products: 4, items: named })} openReport={openReport} t={t} />)
    expect(screen.getByText('主图出现 NIKE')).toBeTruthy()
    expect(screen.getByText('他牌信息')).toBeTruthy()
    expect(screen.getAllByText('要改')).toHaveLength(2)
    expect(screen.getByText('需确认')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /功能性宣称缺证明资料/ }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT, PRODUCT, 'f3')
    fireEvent.click(screen.getByRole('button', { name: '还有 1 条' }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT, PRODUCT)
    expect(screen.queryByText('干净商品 1')).toBeNull()
    expect(screen.getByText('另有 3 个商品未发现问题')).toBeTruthy()
  })

  it('turns the report button into a sign-in action while Taobao waits for login', () => {
    const openReport = vi.fn()
    render(<ReportCard {...cardActions} node={cardNode({ ...published, state: 'awaiting-user', items: [{ ...item, state: 'awaiting-user' }] })}
      openReport={openReport} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '去登录' }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT)
  })

  it('shows real progress and distinguishes failed, waiting, and uncertain products', () => {
    const items: NonNullable<CompliancePublished['items']> = [
      { ...item, issues: 0 },
      { ...item, productId: 'failed' as ComplianceProductId, name: '失败商品', state: 'failed', reason: '页面超时' },
      { ...item, productId: 'waiting' as ComplianceProductId, name: '待登录商品', state: 'awaiting-user' },
      { ...item, productId: 'queued' as ComplianceProductId, name: '排队商品', state: 'queued' },
      { ...item, productId: 'running' as ComplianceProductId, name: '检查商品', state: 'running' },
    ]
    render(<ReportCard {...cardActions} node={cardNode({ ...published, state: 'running', products: 5, items })} openReport={vi.fn()} t={t} />)
    expect(screen.getByText('检测中 2/5')).toBeTruthy()
    expect(screen.getByText('没检测成功 · 页面超时')).toBeTruthy()
    expect(screen.getByText('等待登录淘宝')).toBeTruthy()
    expect(screen.getByText('2 处需确认')).toBeTruthy()
    expect(screen.getByText('等待检测')).toBeTruthy()
  })

  it('renders older publications as a single header with report navigation', () => {
    const openReport = vi.fn()
    render(<ReportCard {...cardActions} node={cardNode({ reportId: REPORT, state: 'completed', products: 2, findings: 3 })}
      openReport={openReport} t={t} />)
    expect(screen.getByText('2 个商品 · 3 条检查结果')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /商品检测报告/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看报告' }))
    expect(openReport).toHaveBeenCalledWith(REPORT)
  })
})

describe('inspection sheet', () => {
  it('judges unclassified uploads by inspected material while retaining real unchecked findings', () => {
    const complete = queueProduct('upload', '上传截图', [])
    const { sourceUrl: _sourceUrl, ...upload } = complete
    const product = { ...upload, coverage: [], assets: complete.assets.map(asset => ({ ...asset, part: 'unclassified' as const })) }
    expect(hasUncheckedMaterial(product)).toBe(false)
    expect(hasUncheckedMaterial({ ...product, findings: [{ id: 'failure', ruleId: 'source-coverage', status: 'unchecked',
      summary: '图片识别失败', suggestion: '补查', evidence: { quote: '', location: '截图' } }] })).toBe(true)
    expect(hasUncheckedMaterial({ ...product, sourceUrl: 'https://item.taobao.com/item.htm?id=1' })).toBe(true)
  })

  it('keeps malformed coverage and unavailable evidence unchecked despite a completed product state', () => {
    const complete = queueProduct('complete', '已检查商品', [])
    const image = complete.assets[0]!
    const { file: _file, ...missingFile } = image
    const { width: _width, ...missingWidth } = image
    const { height: _height, ...missingHeight } = image
    const invalid: readonly ComplianceProduct[] = [
      { ...complete, sourceUrl: 'https://item.taobao.com/item.htm?id=1', coverage: complete.coverage.filter(section => section.part !== 'sku') },
      { ...complete, coverage: [...complete.coverage, { part: 'main', status: 'complete' }] },
      { ...complete, assets: [{ ...image, unavailableReason: '未取得完整内容' }] },
      { ...complete, assets: [missingFile] }, { ...complete, assets: [missingWidth] }, { ...complete, assets: [missingHeight] },
      { ...complete, assets: [{ id: ASSET, relativePath: 'empty.txt', part: 'title', kind: 'text', texts: [] }] },
    ]
    expect(hasUncheckedMaterial(complete)).toBe(false)
    for (const product of invalid) {
      expect(hasUncheckedMaterial(product)).toBe(true)
      expect(checklist(product).some(row => row.status === 'ok')).toBe(false)
    }
  })
  it('shows a restarted running product as interrupted and targets its retry', async () => {
    const product = { ...queueProduct('recovered', '重启前商品', [], 'running'), retryable: true }
    const api = makeApi()
    const { useResource } = reportReader({ ...report, state: 'interrupted', products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(currentProduct().getAllByText(t('state.interrupted')).length).toBeGreaterThan(0)
    expect(screen.queryByText(t('productRunning'))).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('retryProduct') }))
    await waitFor(() => { expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT, productId: product.id }) })
  })
  it('targets only retryable missing checks and offers no retry for unsupported material', async () => {
    const partial = { ...queueProduct('partial', '部分检测商品', []), retryable: true,
      findings: [{ id: 'missing', ruleId: 'source-coverage', status: 'unchecked' as const, summary: '图片识别失败', suggestion: '补查', evidence: { quote: '', location: '主图' } }] }
    const unsupported = { ...queueProduct('unsupported', '不支持的材料', [], 'failed'), retryable: false, error: '格式暂不支持' }
    const api = makeApi()
    const { useResource } = reportReader({ ...report, products: [partial, unsupported] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} selectedProductId={partial.id} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(currentProduct().getByText(t('verdictUnchecked'))).toBeTruthy()
    expect(currentProduct().queryByText(t('rowOk'))).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('retryProduct') }))
    await waitFor(() => { expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT, productId: partial.id }) })
    fireEvent.click(screen.getByRole('option', { name: /不支持的材料/ }))
    expect(screen.queryByRole('button', { name: t('retryProduct') })).toBeNull()
    expect(api.start).not.toHaveBeenCalled()
  })
  it('filters the product queue by overlapping attention states', () => {
    const fix = queueProduct('fix', '商品-需改', [
      queueFinding('fix-issue', 'issue', '要修改'),
      queueFinding('fix-confirm', 'suspected', '也待确认'),
    ])
    const confirm = queueProduct('confirm', '商品-待确认', [queueFinding('confirm-only', 'needs-evidence', '待确认')])
    const unchecked = queueProduct('unchecked', '商品-未检测', [queueFinding('unchecked-only', 'unchecked', '未检测')])
    const missing = queueProduct('missing', '商品-采集缺失', [], 'completed', [{ part: 'sku', status: 'missing' }])
    const running = queueProduct('running', '商品-检测中', [], 'running')
    const clean = queueProduct('clean', '商品-无发现', [])
    const value: ComplianceReport = { ...report, state: 'running', products: [fix, confirm, unchecked, missing, running, clean] }
    const { useResource } = reportReader(value)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)

    const status = screen.getByRole('tablist', { name: '商品状态' })
    const all = within(status).getByRole('tab', { name: '全部' })
    expect(all.getAttribute('aria-selected')).toBe('true')
    expect(within(screen.getByRole('listbox', { name: '商品队列' })).getAllByRole('option')).toHaveLength(6)

    all.focus()
    fireEvent.keyDown(all, { key: 'ArrowRight' })
    expect(within(status).getByRole('tab', { name: '要修改' }).getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(within(status).getByRole('tab', { name: '要修改' }))
    expect(within(screen.getByRole('listbox', { name: '商品队列' })).getAllByRole('option')).toHaveLength(1)
    expect(screen.getByRole('option', { name: /商品-需改/ })).toBeTruthy()

    fireEvent.click(within(status).getByRole('tab', { name: '待确认' }))
    const confirmationQueue = within(screen.getByRole('listbox', { name: '商品队列' }))
    expect(confirmationQueue.getAllByRole('option')).toHaveLength(2)
    expect(confirmationQueue.getByRole('option', { name: /商品-需改/ })).toBeTruthy()
    expect(confirmationQueue.getByRole('option', { name: /商品-待确认/ })).toBeTruthy()

    fireEvent.click(within(status).getByRole('tab', { name: '未检查' }))
    const uncheckedQueue = within(screen.getByRole('listbox', { name: '商品队列' }))
    expect(uncheckedQueue.getAllByRole('option')).toHaveLength(3)
    expect(uncheckedQueue.getByRole('option', { name: /商品-未检测/ })).toBeTruthy()
    expect(uncheckedQueue.getByRole('option', { name: /商品-采集缺失/ })).toBeTruthy()
    expect(uncheckedQueue.getByRole('option', { name: /商品-检测中/ })).toBeTruthy()
  })

  it('shows one selected product and moves through the queue with the keyboard', () => {
    const first = queueProduct('first', '商品一', [queueFinding('first-finding', 'issue', '商品一问题')])
    const second = queueProduct('second', '商品二', [queueFinding('second-finding', 'issue', '商品二问题')])
    const { useResource } = reportReader({ ...report, products: [first, second] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)

    const queue = screen.getByRole('listbox', { name: '商品队列' })
    const firstOption = within(queue).getByRole('option', { name: /商品一/ })
    expect(firstOption.getAttribute('aria-selected')).toBe('true')
    expect(within(screen.getByRole('listbox', { name: '问题列表' })).getByRole('option', { name: /商品一问题/ })).toBeTruthy()
    expect(screen.queryByText('商品二问题')).toBeNull()

    firstOption.focus()
    fireEvent.keyDown(firstOption, { key: 'ArrowDown' })
    const secondOption = within(queue).getByRole('option', { name: /商品二/ })
    expect(secondOption.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(secondOption)
    expect(within(screen.getByRole('listbox', { name: '问题列表' })).getByRole('option', { name: /商品二问题/ })).toBeTruthy()
    expect(screen.queryByText('商品一问题')).toBeNull()
  })

  it('keeps one evidence area while keyboard selection changes the current finding', () => {
    const product = queueProduct('two-findings', '双问题商品', [
      queueFinding('first', 'issue', '第一条问题', 'FIRST', '修改第一条'),
      queueFinding('second', 'suspected', '第二条问题', 'SECOND', '核对第二条'),
    ])
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)

    const findings = screen.getByRole('listbox', { name: '问题列表' })
    const first = within(findings).getByRole('option', { name: /第一条问题/ })
    const detail = document.querySelector<HTMLElement>('[aria-label="问题详情"]')
    expect(first.getAttribute('aria-selected')).toBe('true')
    expect(detail?.textContent).toContain('FIRST')
    expect(detail?.textContent).toContain('修改第一条')

    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    const second = within(findings).getByRole('option', { name: /第二条问题/ })
    expect(second.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(second)
    expect(document.querySelector('[aria-label="问题详情"]')).toBe(detail)
    expect(detail?.textContent).toContain('SECOND')
    expect(detail?.textContent).toContain('核对第二条')
    expect(detail?.textContent).not.toContain('FIRST')
  })

  it('shows the selected finding image in the product pane and keeps text-only evidence distinct', () => {
    const source = richProduct()
    const product = { ...source, findings: source.findings.map(finding => finding.id === 'nowhere'
      ? { ...finding, evidence: { ...finding.evidence, quote: '文字证据' } } : finding) }
    const value: ComplianceReport = { ...report, products: [product] }
    function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      const image = address === imageAddress([SESSION, REPORT], ASSET)
        ? { src: 'blob:first-image', name: 'a.png' }
        : address === imageAddress([SESSION, REPORT], SECOND_ASSET)
          ? { src: 'blob:second-image', name: 'b.png' } : undefined
      return { status: 'live', value: address.includes('product-compliance-asset') ? image : value, failure: undefined }
    }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)

    const preview = () => currentProduct().getByRole('button', { name: '查看原图' })
    expect(preview().querySelector('img')?.getAttribute('src')).toBe('blob:first-image')
    fireEvent.click(within(screen.getByRole('listbox', { name: '问题列表' })).getByRole('option', { name: /品牌二/ }))
    expect(preview().querySelector('img')?.getAttribute('src')).toBe('blob:second-image')
    fireEvent.click(preview())
    expect(screen.getByRole('img', { name: 'b.png' }).getAttribute('src')).toBe('blob:second-image')
    fireEvent.click(screen.getByRole('button', { name: '关闭原图' }))

    fireEvent.click(within(screen.getByRole('listbox', { name: '问题列表' })).getByRole('option', { name: /无图位置/ }))
    expect(currentProduct().queryByRole('button', { name: '查看原图' })).toBeNull()
    const details = within(screen.getByRole('complementary', { name: '问题详情' }))
    expect(details.getByText(t('noImageEvidence'))).toBeTruthy()
    expect(details.getByText(/商品资料/)).toBeTruthy()
    expect(details.getByText('文字证据')).toBeTruthy()
  })

  it('selects the finding named by the conversation card', () => {
    const { useResource } = reportReader(report)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} selectedProductId={PRODUCT}
      selectedFindingId="finding-two" api={makeApi()} prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    const selected = within(screen.getByRole('listbox', { name: '问题列表' })).getByRole('option', { name: /需要授权依据/ })
    expect(selected.getAttribute('aria-selected')).toBe('true')
    expect(document.querySelector('[aria-label="问题详情"]')?.textContent).toContain('补充授权证明')
  })

  it('states the verdict, the fix with its evidence, and every sheet row', () => {
    const { useResource } = reportReader(report)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.getByRole('heading', { name: '商品检测报告' })).toBeTruthy()
    expect(screen.getByText('整批共 1 个商品')).toBeTruthy()
    expect(currentProduct().getByText('1 处要改 · 1 处需确认')).toBeTruthy()
    expect(screen.queryByText(/^已读取素材：/)).toBeNull()
    expect(screen.getByText('发现其他品牌信息')).toBeTruthy()
    expect(currentProduct().getAllByText('主图第 1 张').length).toBeGreaterThan(0)
    expect(screen.getByText('OTHER')).toBeTruthy()
    expect(screen.getByText('改法：核实并移除无关品牌')).toBeTruthy()
    expect(screen.getByRole('button', { name: '查看原图' })).toBeTruthy()
    const findings = within(screen.getByRole('listbox', { name: '问题列表' }))
    expect(findings.getByRole('option', { name: /发现其他品牌信息/ })).toBeTruthy()
    fireEvent.click(findings.getByRole('option', { name: /需要授权依据/ }))
    expect(document.querySelector('[aria-label="问题详情"]')?.textContent).toContain('补充授权证明')
    expect(screen.queryByText('价格（破价）')).toBeNull()
    expect(screen.queryByText('审核状态（未获准上架）')).toBeNull()
    expect(screen.getByText('日文').closest('li')?.textContent).toContain('范围未完整')
    expect(screen.queryByText('售后评价')).toBeNull()
    expect(screen.getByText('没检查到的内容')).toBeTruthy()
  })

  it('explains incomplete checklist results beside the specific missing material', () => {
    const incomplete = queueProduct('pdd-partial', '拼多多商品', [
      { id: 'main', ruleId: 'source-coverage', status: 'unchecked', summary: '独立主图未取得', suggestion: '补充', evidence: { quote: '', location: '主图' } },
      { id: 'sku', ruleId: 'source-coverage', status: 'unchecked', summary: '独立 SKU 未取得', suggestion: '补充', evidence: { quote: '', location: 'SKU' } },
      { id: 'detail', ruleId: 'source-coverage', status: 'unchecked', summary: '停点前部分未检测', suggestion: '补充', evidence: { quote: '', location: '详情' } },
    ], 'completed', [{ part: 'title', status: 'complete' }, { part: 'main', status: 'missing' },
      { part: 'sku', status: 'missing' }, { part: 'detail', status: 'partial' }])
    const { useResource } = reportReader({ ...report, products: [incomplete] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    const panel = currentProduct()
    expect(panel.getByText('检测范围不完整，不能确认整件商品是否通过')).toBeTruthy()
    expect(panel.getByText('这里的数量是受素材缺失影响的检查项目数，不是缺少的图片数')).toBeTruthy()
    const summary = panel.getByText(/^\d+ 项无法确认整件商品是否通过$/)
    expect(panel.getByText('日文').closest('li')?.textContent).toContain('范围未完整')
    for (const note of ['独立主图未取得', '独立 SKU 未取得', '停点前部分未检测']) {
      expect(panel.getByText(note)).toBeTruthy()
      expect(panel.getByText(note).compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('does not claim unreadable or unconfirmed legacy material was checked', () => {
    const legacy = { ...queueProduct('legacy', '旧报告', []), coverage: [], recognition: undefined }
    const { useResource } = reportReader({ ...report, products: [legacy] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    const panel = currentProduct()
    expect(panel.queryByText(/^已检查：/)).toBeNull()
    expect(panel.queryByText(/^已读取素材：/)).toBeNull()
    expect(panel.getByText('主图：缺少完整覆盖记录')).toBeTruthy()
  })

  it.each(['running', 'failed'] as const)('does not claim a %s product has read materials', (state) => {
    const product = { ...queueProduct(state, '尚未完成的商品', [], state), recognition: [
      { key: 'recognized', assetId: ASSET, text: 'OTHER', observations: [], uncertain: false },
    ] }
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(currentProduct().queryByText(/^已读取素材：/)).toBeNull()
    expect(currentProduct().queryByText(/^已检查：/)).toBeNull()
  })

  it('does not mark unclassified uploads or complete image coverage clean without saved recognition', () => {
    const base = { ...queueProduct('legacy-image', '旧图片', []), recognition: undefined }
    const { sourceUrl: _sourceUrl, ...local } = base
    const unclassified = { ...local, coverage: [], assets: base.assets.map(asset => ({ ...asset, part: 'unclassified' as const })) }
    expect(hasUncheckedMaterial(unclassified)).toBe(true)
    expect(hasUncheckedMaterial(base)).toBe(true)
    const recognized = { ...unclassified, recognition: [{ key: 'k', assetId: ASSET, text: 'x', observations: [], uncertain: false }] }
    expect(hasUncheckedMaterial(recognized)).toBe(false)
  })

  it('summarizes read unclassified images and text without counting unreadable images', () => {
    const base = queueProduct('upload', '直接上传', [])
    const image = { ...base.assets[0]!, part: 'unclassified' as const }
    const text = { id: 'upload-text' as ComplianceAssetId, relativePath: '说明.txt', part: 'unclassified' as const,
      kind: 'text' as const, texts: [{ text: '商品介绍', location: 'L1' }] }
    const product = { ...base, assets: [image, text], coverage: [] }
    expect(coverageLine(product, t)).toBe('未分类 1 张 · 未分类文字')
    expect(coverageLine({ ...product, recognition: [] }, t)).toBe('未分类文字')
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(currentProduct().getByText('已读取素材：未分类 1 张 · 未分类文字')).toBeTruthy()
  })

  it('does not show a clean evidence conclusion when no material was read', () => {
    const product = { ...queueProduct('empty', '空报告', []), assets: [], coverage: [] }
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    const details = within(screen.getByRole('complementary', { name: '问题详情' }))
    expect(details.queryByText('已检内容未发现问题')).toBeNull()
    expect(details.getByText('无法确认完整检测范围')).toBeTruthy()
  })

  it('shows a saved unchecked finding alongside other incomplete coverage', () => {
    const product = queueProduct('mixed', '缺口商品', [
      { id: 'missing', ruleId: 'source-coverage', status: 'unchecked', summary: '主图未完整取得：主图没有收集', suggestion: '', evidence: { quote: '', location: '主图' } },
    ], 'completed', [{ part: 'title', status: 'complete' }, { part: 'main', status: 'missing', reason: '主图没有收集' },
      { part: 'sku', status: 'missing', reason: '没有 SKU 图片' }, { part: 'detail', status: 'partial', reason: '详情图不完整' }])
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    const panel = currentProduct()
    expect(panel.getByText('主图未完整取得：主图没有收集')).toBeTruthy()
    expect(panel.queryByText('主图：主图没有收集')).toBeNull()
    expect(panel.getByText('SKU：没有 SKU 图片')).toBeTruthy()
    expect(panel.getByText('详情：详情图不完整')).toBeTruthy()
  })

  it('shows excluded brand introductions separately from read images', () => {
    const base = queueProduct('brand', '商品', [])
    const first = { ...base.assets[0]!, part: 'detail' as const }
    const second = { ...first, id: SECOND_ASSET }
    const product: ComplianceProduct = { ...base, assets: [first, second], recognition: [
      { key: first.id, assetId: first.id, text: '', uncertain: false,
        observations: [{ kind: 'layout', scope: 'shop', description: '品牌介绍图已跳过检测' }] },
      { key: second.id, assetId: second.id, text: '商品', uncertain: false, observations: [] },
    ] }
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(currentProduct().getByText('已读取素材：详情 1 张')).toBeTruthy()
    expect(currentProduct().getByText('已跳过品牌介绍图：详情第 1 张')).toBeTruthy()
    expect(hasUncheckedMaterial(product)).toBe(false)
  })

  it('reports a clean completed product without inventing an issue', () => {
    const { useResource } = reportReader({ ...report, products: [queueProduct('clean', '完整商品', [])] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(currentProduct().getByText(t('verdictClean'), { selector: '[data-verdict="ok"]' })).toBeTruthy()
    expect(screen.queryByText('价格（破价）')).toBeNull()
    expect(screen.queryByText('审核状态（未获准上架）')).toBeNull()
    expect(screen.getByText('商品成分与尺寸（对照表格）').closest('li')?.textContent).toContain(t('rowOk'))
    expect(screen.getByText('侵权').closest('li')?.textContent).toContain(t('rowOk'))
    expect(screen.queryByRole('button', { name: '查看原图' })).toBeNull()
  })

  it('keeps internal-record placeholders out of the confirm count', () => {
    const placeholder = { id: 'record-price', ruleId: 'price-floor', status: 'needs-evidence' as const, summary: '价格破价缺少核验依据', suggestion: '', evidence: { quote: '', location: '商品资料' } }
    const { useResource } = reportReader(productWith([report.products[0]!.findings[0]!, placeholder]))
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(currentProduct().getByText('1 处要改')).toBeTruthy()
    expect(currentProduct().queryByText('1 处需确认')).toBeNull()
    expect(screen.queryByText('价格（破价）')).toBeNull()
    expect(isRecordPlaceholder(placeholder)).toBe(true)
    expect(isRecordPlaceholder({ ...placeholder, evidence: { quote: '¥9.9', location: '商品资料' } })).toBe(false)
  })

  it('lists observations outside the sheet and what could not be checked', () => {
    const extra = { id: 'extra', ruleId: 'future-rule', status: 'issue' as const, summary: '未来规则问题', suggestion: '处理', evidence: { quote: 'X', location: '商品资料' } }
    const unchecked = { id: 'unchecked', ruleId: 'source-coverage', status: 'unchecked' as const, summary: 'SKU未检测', suggestion: '补齐', evidence: { quote: '', location: 'SKU素材' } }
    const { useResource } = reportReader(productWith([...report.products[0]!.findings, extra, unchecked]))
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(within(screen.getByRole('listbox', { name: '问题列表' })).getByRole('option', { name: /未来规则问题/ })).toBeTruthy()
    expect(screen.getByText('没检查到的内容')).toBeTruthy()
    expect(screen.getByText('SKU未检测')).toBeTruthy()
    expect(otherFindings({ ...report.products[0]!, findings: [extra, unchecked] })).toEqual([extra])
    expect(uncheckedNotes({ ...report.products[0]!, findings: [unchecked, unchecked] })).toEqual(['SKU未检测'])
  })

  it('lists unclear fragments only on images whose product content was read', () => {
    const base = report.products[0]!
    const asset = base.assets[0]!
    const recognition = (observations: NonNullable<typeof base.recognition>[number]['observations']) => ({
      key: 'k', assetId: asset.id, text: '', uncertain: false, observations })
    const withProduct = recognition([{ kind: 'text', scope: 'product', description: 'MINISO' },
      { kind: 'text', scope: 'uncertain', description: '参数按钮' }, { kind: 'other', scope: 'uncertain', description: '参数按钮' }])
    expect(unattributedNotes({ ...base, recognition: [withProduct] })).toEqual([`${asset.relativePath}：参数按钮`])
    expect(unattributedNotes({ ...base, recognition: [recognition([{ kind: 'text', scope: 'uncertain', description: '参数按钮' }])] })).toEqual([])
    expect(unattributedNotes({ ...base, recognition: undefined })).toEqual([])
  })

  it('shows run progress and stops the batch', async () => {
    const running = { ...productWith([], 'running'), state: 'running' as const }
    const { useResource } = reportReader(running)
    const api = makeApi({ cancel: vi.fn().mockRejectedValueOnce(new Error('private-server-details')).mockResolvedValueOnce({ cancelled: true }) })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.getByText('已完成 0/1 个商品')).toBeTruthy()
    expect(screen.getAllByText('检测中…').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: '停止检测' }))
    await screen.findByText('操作没有完成，请稍后重试')
    expect(document.body.textContent).not.toContain('private-server-details')
    expect(api.refreshReport).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '停止检测' }))
    await waitFor(() => { expect(api.refreshReport).toHaveBeenCalledWith(SESSION, REPORT) })
    expect(api.cancel).toHaveBeenNthCalledWith(2, SESSION, { reportId: REPORT })
    expect(api.start).not.toHaveBeenCalled()
  })

  it('offers one retry for a failed product and keeps the cause visible', async () => {
    const { useResource } = reportReader(failedReport())
    const api = makeApi()
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(currentProduct().getByText('没检测成功', { selector: '[data-verdict="failed"]' })).toBeTruthy()
    expect(screen.getByText('商品页面加载超时，请重试')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('retryProduct') }))
    await waitFor(() => { expect(api.refreshReport).toHaveBeenCalledWith(SESSION, REPORT) })
    expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT, productId: PRODUCT })
    expect(api.start).not.toHaveBeenCalled()
  })

  it('opens the login window for a waiting batch and resumes after sign-in', async () => {
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:login') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    try {
      const waiting = { ...productWith([], 'awaiting-user'), state: 'awaiting-user' as const }
      const { useResource } = reportReader(waiting)
      const api = makeApi({
        loginOpen: vi.fn(async () => ({ controlId: 'control' as ComplianceControlId })),
        loginFrame: vi.fn(async () => ({ data: new Uint8Array([1]), width: 100, height: 100, hostname: 'login.taobao.com' })),
        loginClose: vi.fn(async () => ({ state: 'logged-in' as const })),
      })
      render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
        prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
      expect(currentProduct().getByText('等待登录淘宝')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '扫码登录' }))
      await screen.findByRole('img', { name: '淘宝登录页面' })
      fireEvent.click(screen.getByRole('button', { name: '我已登录' }))
      await waitFor(() => { expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT }) })
      expect(api.loginClose).toHaveBeenCalledOnce()
    } finally {
      if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
      if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    }
  })

  it('exports the saved report bytes with the server filename and releases the download URL', async () => {
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    const revoke = vi.fn()
    const created = vi.fn(() => 'blob:excel-export')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: created })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
    let clicked: { href: string; name: string } | undefined
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked = { href: this.href, name: this.download }
    })
    try {
      const { useResource } = reportReader(report)
      const api = makeApi({ exportReport: vi.fn(async () => ({ data: new Uint8Array([80, 75]), name: '商品检查.xlsx' })) })
      render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
        prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
      fireEvent.click(screen.getByRole('button', { name: '下载 Excel' }))
      await waitFor(() => { expect(clicked).toEqual({ href: 'blob:excel-export', name: '商品检查.xlsx' }) })
      expect(api.exportReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT })
      expect(created.mock.calls).toHaveLength(1)
      await waitFor(() => { expect(revoke).toHaveBeenCalledWith('blob:excel-export') })
      expect(api.start).not.toHaveBeenCalled()
    } finally {
      if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
      if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    }
  })

  it('prefills a product follow-up and protects an occupied composer', async () => {
    const { useResource } = reportReader(report)
    const api = makeApi()
    const prefill = vi.fn(() => 'occupied' as const)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '追问这个商品' }))
    expect(prefill).toHaveBeenCalledWith(SESSION, expect.stringContaining(`productId=${PRODUCT}`))
    await screen.findByText('主输入框已有内容，请处理后再追问')
    expect(api.start).not.toHaveBeenCalled()
  })

  it('opens original evidence through its owned image resource and returns to the sheet', () => {
    const reads = vi.fn()
    function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      reads(address)
      return { status: 'live', value: address === imageAddress([SESSION, REPORT], ASSET)
        ? { src: 'blob:original-evidence', name: 'P1/主图/a.png' } : report, failure: undefined }
    }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '查看原图' }))
    expect(reads).toHaveBeenCalledWith(imageAddress([SESSION, REPORT], ASSET))
    expect(screen.getByRole('img', { name: 'P1/主图/a.png' }).getAttribute('src')).toBe('blob:original-evidence')
    fireEvent.click(screen.getByRole('button', { name: '关闭原图' }))
    expect(screen.queryByRole('img', { name: 'P1/主图/a.png' })).toBeNull()
    expect(currentProduct().getByText('1 处要改 · 1 处需确认')).toBeTruthy()
  })

  it('keeps a stale report on a failed refresh and reports the unavailable report', async () => {
    const stale = reportReader(report, 'failed')
    const api = makeApi()
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={stale.useResource} t={t} />)
    expect(screen.getByRole('alert').textContent).toContain('读取失败，请刷新后重试')
    expect(currentProduct().getByText('1 处要改 · 1 处需确认')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('retryRead') }))
    expect(api.refreshReport).toHaveBeenCalledWith(SESSION, REPORT)
    expect(currentProduct().getByText('1 处要改 · 1 处需确认')).toBeTruthy()
    const unavailable = reportReader(undefined, 'failed')
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={unavailable.useResource} t={t} />)
    expect(screen.getByRole('alert').textContent).toContain('这份报告不存在或当前账号无权查看')
    fireEvent.click(screen.getByRole('button', { name: t('retryRead') }))
    expect(api.refreshReport).toHaveBeenCalledTimes(2)
  })

  it('shows the loading state and admits one stop before React disables the control', async () => {
    const loading = reportReader(undefined, 'loading')
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={loading.useResource} t={t} />)
    expect(screen.getByRole('status', { name: '正在读取' })).toBeTruthy()
    let finish: ((value: { cancelled: boolean }) => void) | undefined
    const api = makeApi({ cancel: vi.fn(async () => await new Promise<{ cancelled: boolean }>((resolve) => { finish = resolve })) })
    const running = reportReader({ ...productWith([], 'running'), state: 'running' })
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={running.useResource} t={t} />)
    const button = screen.getByRole('button', { name: '停止检测' })
    await act(async () => { button.click(); button.click(); await Promise.resolve() })
    expect(api.cancel).toHaveBeenCalledOnce()
    expect((button as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { finish?.({ cancelled: true }) })
  })

  it('contains a localized control error and lets its notice expire', async () => {
    const running = { ...productWith([], 'running'), state: 'running' as const }
    const reader = reportReader(running)
    const api = makeApi({ cancel: vi.fn().mockRejectedValue(new ComplianceActionError('本地操作提示')) })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={reader.useResource} t={t} />)
    vi.useFakeTimers()
    try {
      fireEvent.click(screen.getByRole('button', { name: '停止检测' }))
      await act(async () => { await Promise.resolve() })
      expect(screen.getByText('本地操作提示')).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(screen.queryByText('本地操作提示')).toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('keeps evidence loading visible until its source becomes available', () => {
    const reads = vi.fn()
    function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      reads(address)
      return { status: address.includes('product-compliance-asset') ? 'loading' : 'live', value: address.includes('product-compliance-asset') ? undefined : report, failure: undefined }
    }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '查看原图' }))
    expect(screen.getByRole('status', { name: '正在读取' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭原图' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the queued product state and its original listing link', () => {
    const product = report.products[0]!
    const queued = { ...report, state: 'running' as const, products: [{ ...product, state: 'queued' as const,
      sourceUrl: 'https://item.taobao.com/item.htm?id=123' }] }
    const { useResource } = reportReader(queued)
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.getAllByText('排队中').length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: '原始商品链接' }).getAttribute('href')).toBe('https://item.taobao.com/item.htm?id=123')
    expect(screen.getByText('已完成 0/1 个商品')).toBeTruthy()

    const cancelled = reportReader({ ...report, state: 'cancelled', products: [{ ...product, state: 'cancelled' }] })
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={cancelled.useResource} t={t} />)
    expect(currentProduct().getByText('已取消', { selector: '[data-verdict="pending"]' })).toBeTruthy()
  })

  it('shows missing AI watermarks as changes rather than model authorization requests', () => {
    const product: ComplianceProduct = { ...report.products[0]!, state: 'completed', findings: [{
      id: 'watermark', ruleId: 'person-ai-watermark', status: 'issue', summary: '人物图右下角缺少AI生成水印',
      suggestion: '在图片右下角标注“AI生成”', evidence: { assetId: ASSET, quote: '原图右下角清晰可见，未标注“AI生成”水印', location: 'person.png' },
    }] }
    const rows = checklist(product)
    expect(rows.find(row => row.row.key === 'row.aiWatermark')).toMatchObject({ status: 'fix', findings: [{ id: 'watermark' }] })
    expect(rows.some(row => row.row.rules.includes('model-approval'))).toBe(false)
    expect(ruleLabel('person-ai-watermark', t)).toBe('人物图 AI 水印')
    expect(ruleLabel('model-approval', t)).toBe('模特审核')
    const historical = { ...product, findings: [{ ...product.findings[0]!, ruleId: 'model-approval', status: 'needs-evidence' as const }] }
    expect(checklist(historical).find(row => row.row.key === 'rule.model')?.status).toBe('confirm')
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(within(screen.getByRole('complementary', { name: '问题详情' })).getByText(/人物图（右下角 AI生成 水印）/)).toBeTruthy()
    expect(screen.queryByText('模特（授权 / AI 证明）')).toBeNull()
    expect(screen.getByText('改法：在图片右下角标注“AI生成”')).toBeTruthy()
  })

  it('omits review checks from the inspection sheet', () => {
    const product = report.products[0]!
    const rows = checklist(product)
    expect(rows.some(row => row.row.rules.includes('store-reviews'))).toBe(false)
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.queryByText('售后评价')).toBeNull()
    expect(screen.queryByText('本版不查')).toBeNull()
  })

  it('answers every sheet row for one product and names its sections', () => {
    const product = report.products[0]!
    const rows = checklist(product)
    expect(rows.find(row => row.row.key === 'row.otherBrand')?.status).toBe('fix')
    expect(rows.find(row => row.row.key === 'row.infringement')?.status).toBe('confirm')
    expect(rows.some(row => row.row.key === 'row.price')).toBe(false)
    expect(rows.find(row => row.row.key === 'row.japanese')?.status).toBe('unchecked')
    expect(rows.find(row => row.row.key === 'row.logoPosition')?.status).toBe('unchecked')
    expect(checklist({ ...product, state: 'running' }).find(row => row.row.key === 'row.japanese')?.status).toBe('unchecked')
    expect(assetPosition(product, ASSET, t)).toBe('主图第 1 张')
    expect(assetPosition(product, 'missing', t)).toBeUndefined()
    const withText: ComplianceProduct = { ...product, assets: [...product.assets, {
      id: 'title' as ComplianceAssetId, relativePath: 'A/标题.txt', part: 'title', kind: 'text',
      texts: [{ text: '名创优品', location: 'L1' }],
    }] }
    expect(assetPosition(withText, 'title', t)).toBe('标题文字')
    expect(coverageLine(product, t)).toBe('')
    expect(coverageLine(withText, t)).toBe('标题')
    const recognized = { ...withText, recognition: [{ key: 'recognized', assetId: ASSET, text: 'OTHER', observations: [], uncertain: false }] }
    expect(coverageLine(recognized, t)).toBe('标题 · 主图 1 张')
    expect(coverageLine({ ...recognized, findings: [...recognized.findings, { id: 'failed-image', ruleId: 'source-coverage',
      status: 'unchecked', summary: '图片识别失败', suggestion: '补查', evidence: { assetId: ASSET, quote: '', location: '主图' } }] }, t)).toBe('标题')
  })

  it('keeps the existing finding filters and URL guards', () => {
    expect(filteredFindings(report, PRODUCT, 'issue', 'other-brand').map(row => row.finding.id)).toEqual(['finding-one'])
    expect(filteredFindings(report, PRODUCT, 'needs-evidence', '').map(row => row.finding.id)).toEqual(['finding-two'])
    expect(filteredFindings(report, 'missing-product', '', '')).toEqual([])
    expect(findingCounts(report.products[0]!.findings)).toEqual({ issue: 1, suspected: 0, 'needs-evidence': 1, unchecked: 0 })
    expect(productUrl('not a URL')).toBeUndefined()
    expect(ruleLabel('future-rule', t)).toBe('其他内容检查')
    expect(ruleLabel('vulgar-promotion', t)).toBe('低俗宣传')
    expect(ruleLabel('vulgar-endorsement', t)).toBe('低俗宣传与代言')
    expect(productUrl('javascript:alert(1)')).toBeUndefined()
    expect(productUrl('https://user:secret@example.com/')).toBeUndefined()
    expect(productUrl('https://item.taobao.com/item.htm?id=123')).toBe('https://item.taobao.com/item.htm?id=123')
  })

  it('states each card headline from its published counts', () => {
    const base = { reportId: REPORT, products: 2, findings: 3, unchecked: 0 }
    expect(cardHeadline({ ...base, state: 'running' }, t)).toEqual({ text: '检测中 0/2', failed: false })
    expect(cardHeadline({ ...base, state: 'awaiting-user' }, t)).toEqual({ text: '淘宝要求登录或验证，打开结果扫码后继续', failed: true })
    expect(cardHeadline({ ...base, state: 'cancelled' }, t)).toEqual({ text: '已取消', failed: false })
    expect(cardHeadline({ ...base, state: 'interrupted' }, t)).toEqual({ text: '检测中断了，打开结果可以继续', failed: true })
    expect(cardHeadline({ ...base, state: 'failed' }, t)).toEqual({ text: '没检测成功：原因未知，请重试', failed: true })
    expect(cardHeadline({ ...base, state: 'failed', reason: '页面加载超时' }, t)).toEqual({ text: '没检测成功：页面加载超时', failed: true })
    expect(cardHeadline({ ...base, state: 'completed', failedProducts: 2, reason: '页面加载超时' }, t))
      .toEqual({ text: '没检测成功：页面加载超时', failed: true })
    expect(cardHeadline({ ...base, state: 'completed' }, t)).toEqual({ text: '2 个商品 · 3 条检查结果', failed: false })
    expect(cardHeadline({ ...base, state: 'completed', issues: 0, confirm: 0, failedProducts: 0 }, t)).toEqual({ text: '2 个商品 · 0 处要改 · 0 处需确认', failed: false })
    expect(cardHeadline({ ...base, state: 'completed', issues: 1, confirm: 2, failedProducts: 0 }, t))
      .toEqual({ text: '2 个商品 · 1 处要改 · 2 处需确认', failed: false })
    expect(cardHeadline({ ...base, state: 'completed', issues: 1, confirm: 0, failedProducts: 1 }, t))
      .toEqual({ text: '2 个商品 · 1 处要改 · 0 处需确认 · 1 个商品没检测成功', failed: false })
    expect(cardHeadline({ ...base, state: 'completed', issues: 1, confirm: 0 }, t)).toEqual({ text: '2 个商品 · 1 处要改 · 0 处需确认', failed: false })
  })

  it('shows every evidence thumbnail, fallback location, and the sheet original link', async () => {
    const rich: ComplianceReport = { ...report, products: [richProduct()] }
    const useResource = richResource(rich)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.getAllByText('商品资料').length).toBeGreaterThan(0)
    expect(screen.getAllByText('主图第 1 张').length).toBeGreaterThan(0)
    expect(screen.getByText('错别字待确认')).toBeTruthy()
    expect(screen.getByText('其他待确认')).toBeTruthy()
    const originals = screen.getAllByRole('button', { name: '查看原图' })
    fireEvent.click(originals[originals.length - 1]!)
    expect(await screen.findByRole('img', { name: 'P1/主图/a.png' })).toBeTruthy()
  })

  it('shows both sides of a parameter conflict and opens the comparison image', () => {
    const product = richProduct()
    const first = product.findings[0]!
    const compared: ComplianceProduct = { ...product, findings: [{ ...first, ruleId: 'master-composition',
      evidence: { ...first.evidence, quote: '主图：100% 羊毛', related: [{ assetId: SECOND_ASSET, quote: '详情：100% 棉', location: '详情参数表' }] } }] }
    const useResource = richResource({ ...report, products: [compared] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.getByText('主图：100% 羊毛')).toBeTruthy()
    expect(screen.getByText('详情：100% 棉')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '主图第 2 张' }))
    expect(screen.getByRole('dialog', { name: t('imageDialog') })).toBeTruthy()
  })

  it('names a product verdict from its fixes alone or its confirmations alone', () => {
    const first = report.products[0]!
    const issueOnly = reportReader({ ...report, products: [{ ...first, findings: [first.findings[0]!] }] })
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={issueOnly.useResource} t={t} />)
    expect(document.querySelector('[data-verdict="fix"]')?.textContent).toContain('1 处要改')
    view.unmount()
    const suspectedOnly = reportReader({ ...report, products: [{ ...first, findings: [{
      id: 'maybe', ruleId: 'typo', status: 'suspected' as const, summary: '待确认', suggestion: '', evidence: { quote: '', location: '图中' },
    }] }] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={suspectedOnly.useResource} t={t} />)
    expect(document.querySelector('[data-verdict="confirm"]')?.textContent).toContain('1 处需确认')
  })

  it('explains a failed original image without leaving the sheet', async () => {
    const { useResource } = reportReader(report)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '查看原图' }))
    expect(await screen.findByText(t('imageFailed'))).toBeTruthy()
  })

  it('does not resume the batch when the login window closes without a signed-in account', async () => {
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:login') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    try {
      const waiting = { ...productWith([], 'awaiting-user'), state: 'awaiting-user' as const }
      const { useResource } = reportReader(waiting)
      const api = makeApi({
        loginOpen: vi.fn(async () => ({ controlId: 'control' as ComplianceControlId })),
        loginFrame: vi.fn(async () => ({ data: new Uint8Array([1]), width: 100, height: 100, hostname: 'login.taobao.com' })),
        loginClose: vi.fn(async () => ({ state: 'logged-out' as const })),
      })
      render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
        prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
      fireEvent.click(screen.getByRole('button', { name: '扫码登录' }))
      await screen.findByRole('img', { name: '淘宝登录页面' })
      fireEvent.click(screen.getByRole('button', { name: '我已登录' }))
      await waitFor(() => { expect(api.loginClose).toHaveBeenCalledOnce() })
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
      expect(api.resume).not.toHaveBeenCalled()
    } finally {
      if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
      if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    }
  })

  it('prefills a product follow-up without a warning when the composer is free', async () => {
    const { useResource } = reportReader(report)
    const prefill = vi.fn(() => 'filled' as const)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={prefill} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '追问这个商品' }))
    expect(prefill).toHaveBeenCalledWith(SESSION, expect.stringContaining(`productId=${PRODUCT}`))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(screen.queryByText('主输入框已有内容，请处理后再追问')).toBeNull()
  })

  it.each([
    { draft: 'existing draft', attachmentIds: [], phase: 'plain' as const, focus: null },
    { draft: '', attachmentIds: ['image' as never], phase: 'plain' as const, focus: null },
    { draft: '', attachmentIds: [], phase: 'plain' as const, focus: 'image2' },
  ])('preserves an occupied composer %#', ({ focus, ...state }) => {
    const input = { setDraft: vi.fn(), focus: vi.fn() }
    expect(prefillQuestion(state, focus, 'report question', input)).toBe('occupied')
    expect(input.setDraft).not.toHaveBeenCalled()
    expect(input.focus).toHaveBeenCalledOnce()
  })

  it('fills an empty composer without sending it', () => {
    const input = { setDraft: vi.fn(), focus: vi.fn() }
    expect(prefillQuestion({ draft: '', attachmentIds: [], phase: 'plain' }, null, 'question', input)).toBe('filled')
    expect(input.setDraft).toHaveBeenCalledWith('question')
  })

  it('fills a follow-up while the compliance chip remains selected after sending', () => {
    const input = { setDraft: vi.fn(), focus: vi.fn() }
    expect(prefillQuestion({ draft: '', attachmentIds: [], phase: 'plain' }, 'product-compliance', 'question', input)).toBe('filled')
    expect(input.setDraft).toHaveBeenCalledWith('question')
    expect(input.focus).toHaveBeenCalledOnce()
  })

  it('replaces only the untouched inspection prefix when prefilling a report follow-up', () => {
    const input = { setDraft: vi.fn(), focus: vi.fn() }
    expect(prefillQuestion({ draft: '请检测以下商品是否违规：', attachmentIds: [], phase: 'plain' },
      'product-compliance', 'report question', input)).toBe('filled')
    expect(input.setDraft).toHaveBeenCalledWith('report question')
    expect(prefillQuestion({ draft: '请检测以下商品是否违规：新商品', attachmentIds: [], phase: 'plain' },
      'product-compliance', 'report question', input)).toBe('occupied')
    expect(input.setDraft).toHaveBeenCalledOnce()
  })

  it('accepts only its owned report address format', () => {
    expect(parseReportAddress(reportAddress(SESSION, REPORT))).toEqual({ sessionId: SESSION, reportId: REPORT })
    expect(parseReportAddress('https://example.com/product-compliance/session/report')).toBeUndefined()
    expect(parseReportAddress('dsh-resource://product-compliance/session/%2fetc%2fpasswd')).toBeUndefined()
    expect(parseReportAddress('dsh-resource://product-compliance/session/%')).toBeUndefined()
  })
})


describe('current inspection scope', () => {
  it('hides excluded historical findings without hiding active findings', () => {
    const removed = ['price-floor', 'approval-status', 'functional-claim', 'page-code', 'false-claim', 'parameter-accuracy', 'parameter-conflict']
      .map((ruleId, index) => ({ ...queueFinding(`removed-${index}`, 'issue', `排除项-${index}`), ruleId }))
    const product = queueProduct('scope', '商品', [...removed, queueFinding('brand', 'issue', '有效他牌问题')])
    const { useResource } = reportReader({ ...report, rulesVersion: 'miniso-content-2026-10-29.12', products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn()} useResource={useResource} t={t} />)
    expect(screen.getByText('有效他牌问题')).toBeTruthy()
    for (let index = 0; index < removed.length; index += 1) expect(screen.queryByText(`排除项-${index}`)).toBeNull()
    expect(screen.getByText('此报告按旧标准生成，需重新检测以核对当前标准及表格')).toBeTruthy()
  })

  it('does not mark a clean historical report as checked against the new workbook', () => {
    const product = queueProduct('legacy', '历史商品', [])
    const { useResource } = reportReader({ ...report, rulesVersion: 'miniso-content-2026-10-29.12', products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn()} useResource={useResource} t={t} />)
    expect(screen.getByText('此报告按旧标准生成，需重新检测以核对当前标准及表格')).toBeTruthy()
    expect(document.querySelector('[data-verdict="ok"]')).toBeNull()
  })
})


describe('workbook product selection', () => {
  it('searches scoped choices and confirms the selected row against the returned version', async () => {
    const finding: ComplianceFinding = { id: 'source', ruleId: 'master-source', status: 'needs-evidence',
      summary: '表格中未匹配商品', suggestion: '选择表格商品', evidence: { quote: '', location: '商品资料' } }
    const product = queueProduct('scope-master', '商品 A', [finding])
    const { useResource } = reportReader({ ...report, products: [product] })
    const api = makeApi({
      masterChoices: vi.fn(async () => ({ version: 'book-version', rows: [
        { row: 5, code: '10000001', name: '毛毯' }, { row: 9, code: '10000002', name: '帽子' },
      ] })), selectMaster: vi.fn(async () => {}) })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn()} useResource={useResource} t={t} />)
    expect(api.masterChoices).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '选择表格商品' }))
    expect(await screen.findByText('10000001 · 毛毯 · 第 5 行')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: '搜索货号或商品名称' }), { target: { value: '帽子' } })
    expect(screen.queryByText('10000001 · 毛毯 · 第 5 行')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: '10000002 · 帽子 · 第 9 行' }))
    fireEvent.change(screen.getByRole('textbox', { name: '搜索货号或商品名称' }), { target: { value: '毛毯' } })
    expect(screen.getByRole('button', { name: '确认商品' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: '搜索货号或商品名称' }), { target: { value: '帽子' } })
    fireEvent.click(screen.getByRole('radio', { name: '10000002 · 帽子 · 第 9 行' }))
    fireEvent.click(screen.getByRole('button', { name: '确认商品' }))
    await waitFor(() => { expect(api.selectMaster).toHaveBeenCalledWith(SESSION,
      { reportId: REPORT, productId: product.id, row: 9, version: 'book-version' }) })
    await waitFor(() => { expect(api.refreshReport).toHaveBeenCalledWith(SESSION, REPORT) })
    expect(screen.queryByRole('dialog', { name: '选择表格商品' })).toBeNull()
  })

  it('keeps selection visible on stale or failed saves and offers re-reading the workbook', async () => {
    const finding: ComplianceFinding = { id: 'code', ruleId: 'master-code', status: 'unchecked',
      summary: '商品编码未确认', suggestion: '核对', evidence: { quote: '', location: '商品资料' } }
    const product = queueProduct('scope-master', '商品 A', [finding])
    const { useResource } = reportReader({ ...report, products: [product] })
    const api = makeApi({ masterChoices: vi.fn(async () => ({ version: 'old', rows: [{ row: 5, code: '10000001', name: '毛毯' }] })),
      selectMaster: vi.fn(async () => { throw new Error('stale') }) })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn()} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '选择表格商品' }))
    fireEvent.click(await screen.findByRole('radio', { name: '10000001 · 毛毯 · 第 5 行' }))
    fireEvent.click(screen.getByRole('button', { name: '确认商品' }))
    expect((await screen.findByRole('alert')).textContent).toContain('未能保存选择，请重新读取表格后再试')
    expect(api.refreshReport).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '重新读取表格' }))
    await waitFor(() => { expect(api.masterChoices).toHaveBeenCalledTimes(2) })
  })

  it('keeps the report and permits a retry when the workbook cannot be read', async () => {
    const product = queueProduct('unavailable', '商品 A', [])
    const { useResource } = reportReader({ ...report, products: [product] })
    const masterChoices = vi.fn().mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce({ version: 'book-version', rows: [{ row: 5, code: '10000001', name: '毛毯' }] })
    const api = makeApi({ masterChoices })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn()} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '选择表格商品' }))
    expect((await screen.findByRole('alert')).textContent).toContain('无法读取商品表，请检查表格后重新读取')
    expect(currentProduct().getByText('商品 A')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重新读取表格' }))
    expect(await screen.findByRole('radio', { name: '10000001 · 毛毯 · 第 5 行' })).toBeTruthy()
  })

  it('allows correcting finished current reports, but not running or historical reports', () => {
    const product = queueProduct('plain', '商品 A', [])
    const { useResource } = reportReader({ ...report, products: [product] })
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn()} useResource={useResource} t={t} />)
    expect(screen.getByRole('button', { name: '选择表格商品' })).toBeTruthy()
    const historical = reportReader({ ...report, rulesVersion: 'miniso-content-2026-10-29.12', products: [product] })
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn()} useResource={historical.useResource} t={t} />)
    expect(screen.queryByRole('button', { name: '选择表格商品' })).toBeNull()
    const finding: ComplianceFinding = { id: 'source', ruleId: 'master-source', status: 'needs-evidence',
      summary: '表格中未匹配商品', suggestion: '选择表格商品', evidence: { quote: '', location: '商品资料' } }
    const running = reportReader({ ...report, state: 'running', products: [{ ...product, state: 'running', findings: [finding] }] })
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn()} useResource={running.useResource} t={t} />)
    expect(screen.queryByRole('button', { name: '选择表格商品' })).toBeNull()
  })
})


describe('retained workbook evidence', () => {
  it('shows the matched row and original reference values', () => {
    const product: ComplianceProduct = { ...queueProduct('reference', '商品 A', []),
      masterVersion: 'book-version', masterRecord: { sheet: '2026秋冬款', row: 58, code: '62608275', name: '商品 A',
        composition: '100%棉', size: '55cm-60cm', approval: 'checked' } }
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn()} useResource={useResource} t={t} />)
    const information = screen.getByText(t('productInformation'))
    expect(information.closest('details')?.open).toBe(false)
    fireEvent.click(information)
    expect(information.closest('details')?.open).toBe(true)
    const workbook = screen.getByText(t('masterEvidence'))
    expect(workbook.closest('details')?.open).toBe(false)
    fireEvent.click(workbook)
    expect(workbook.closest('details')?.open).toBe(true)
    expect(screen.getByText('2026秋冬款 · 第 58 行')).toBeTruthy()
    expect(screen.getByText('62608275')).toBeTruthy()
    expect(screen.getByText('100%棉')).toBeTruthy()
    expect(screen.getByText('55cm-60cm')).toBeTruthy()
    expect(screen.getByText('已勾选')).toBeTruthy()
  })

  it('does not call a current report clean when no workbook match was retained', () => {
    const product = { ...queueProduct('unmatched', '商品 A', []), masterRecord: undefined }
    const { useResource } = reportReader({ ...report, products: [product] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn()} useResource={useResource} t={t} />)
    expect(screen.getByText('尚未确认对应的表格商品')).toBeTruthy()
    expect(document.querySelector('[data-verdict="ok"]')).toBeNull()
  })
})
