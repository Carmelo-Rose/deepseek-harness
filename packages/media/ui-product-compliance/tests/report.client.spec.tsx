// @vitest-environment jsdom
/** Report filters and follow-ups never submit a replacement inspection. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceProduct, ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { prefillQuestion } from '../src/client/prefill.ts'
import { filteredFindings, productUrl, ruleLabel } from '../src/client/report-view.ts'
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

function evidenceOnlyReport(state: ComplianceProduct['state'] = 'completed'): ComplianceReport {
  const product = report.products[0]
  if (product === undefined) throw new Error('fixture product missing')
  return { ...report, products: [{ ...product, state, findings: [
    ...['price-floor', 'approval-status', 'parameter-accuracy'].map(ruleId => ({
      id: ruleId, ruleId, status: 'needs-evidence' as const, summary: `${ruleId}待核验`, suggestion: '补充证明',
      evidence: { quote: '', location: '商品资料' },
    })),
    { id: 'missing-sku', ruleId: 'source-coverage', status: 'unchecked', summary: 'SKU未检测', suggestion: '补充SKU素材',
      evidence: { quote: '', location: 'SKU素材' } },
  ] }] }
}

describe('saved reports', () => {
  it('keeps whole-batch judgments distinct and uses business rule names in filters', () => {
    const { useResource } = reportReader(report)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.getByText(`整批共 ${report.products.length} 个商品`)).toBeTruthy()
    const summary = screen.getByLabelText('整批商品检查汇总')
    expect(within(summary).getByText('发现问题').parentElement?.textContent).toBe('发现问题1')
    expect(within(summary).getByText('待核验').parentElement?.textContent).toBe('待核验1')
    expect(within(summary).getByText('未检测').parentElement?.textContent).toBe('未检测0')
    const rules = screen.getByRole('combobox', { name: '筛选规则' })
    expect(within(rules).getByRole('option', { name: '他牌信息' })).toBeTruthy()
    expect(within(rules).getByRole('option', { name: '侵权与授权资料' })).toBeTruthy()
    fireEvent.change(rules, { target: { value: 'infringement' } })
    expect(screen.queryByRole('heading', { name: '发现其他品牌信息' })).toBeNull()
    expect(within(summary).getByText('发现问题').parentElement?.textContent).toBe('发现问题1')
    expect(screen.queryByRole('button', { name: '退出淘宝账号' })).toBeNull()
  })

  it('keeps suggestions visible and expands evidence without duplicating its source path', () => {
    const saved: ComplianceReport = { ...report, products: report.products.map(product => ({ ...product,
      findings: product.findings.map(finding => finding.id === 'finding-one' ? { ...finding,
        evidence: { ...finding.evidence, location: 'P1/主图/a.png · 图中上方' },
      } : finding),
    })) }
    const { useResource } = reportReader(saved)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    const article = screen.getByRole('heading', { name: '发现其他品牌信息' }).closest('article')
    if (article === null) throw new Error('finding missing')
    expect(within(article).getByText('核实并移除无关品牌')).toBeTruthy()
    expect(within(article).getByRole('button', { name: '查看原图' })).toBeTruthy()
    const evidence = article.querySelector('details')
    expect(evidence?.open).toBe(false)
    fireEvent.click(within(article).getByText('查看证据与位置'))
    expect(evidence?.open).toBe(true)
    expect(within(article).getAllByText('P1/主图/a.png', { exact: false })).toHaveLength(1)
    expect(within(article).getByText('规则编号：other-brand')).toBeTruthy()
    const model = screen.getByText(/^检测模型 test-vision/)
    expect(model.closest('details')?.open).toBe(false)
    fireEvent.click(screen.getByText('检测详情'))
    expect(model.closest('details')?.open).toBe(true)
  })

  it('announces background task state and its next action without expanding diagnostics', () => {
    const api = makeApi()
    const prefill = vi.fn(() => 'filled' as const)
    const running = reportReader({ ...report, state: 'running' })
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={running.useResource} t={t} />)
    expect(screen.getByRole('status').textContent).toContain('检测中')
    const failed = reportReader({ ...report, state: 'failed', error: '保存的诊断详情' })
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={failed.useResource} t={t} />)
    expect(screen.getByRole('status').textContent).toContain('检测失败')
    expect(screen.getByRole('status').textContent).not.toContain('保存的诊断详情')
    expect(screen.getByText('保存的诊断详情').closest('details')?.open).toBe(false)
    expect(api.start).not.toHaveBeenCalled()
  })

  it.each(['running', 'awaiting-user'] as const)('explains pending empty results for a %s batch and preserves completed filter-empty copy', (state) => {
    const api = makeApi()
    const prefill = vi.fn(() => 'filled' as const)
    const pending = reportReader({ ...report, state, products: report.products.map(product => ({ ...product, state, findings: [] })) })
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={pending.useResource} t={t} />)
    expect(screen.getByText('检查结果将陆续显示，请按上方提示继续')).toBeTruthy()
    expect(screen.queryByText('没有符合筛选条件的结果')).toBeNull()
    expect(screen.queryByText('已检内容未发现问题')).toBeNull()
    expect(screen.getByText('部分素材尚未取得，请展开“素材与采集范围”核对并补齐')).toBeTruthy()
    const completed = reportReader(report)
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={completed.useResource} t={t} />)
    fireEvent.change(screen.getByRole('combobox', { name: '筛选判断状态' }), { target: { value: 'unchecked' } })
    expect(screen.getByText('没有符合筛选条件的结果')).toBeTruthy()
    expect(screen.queryByText('检查结果将陆续显示，请按上方提示继续')).toBeNull()
    expect(api.start).not.toHaveBeenCalled()
  })

  it('shows a completed checked-content judgment while retaining pending evidence and unchecked counts', () => {
    const { useResource } = reportReader(evidenceOnlyReport())
    const api = makeApi()
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.getByText('已检内容未发现问题')).toBeTruthy()
    expect(screen.getByText('待核验需补证，未检测需补查；不代表整体通过')).toBeTruthy()
    expect(screen.getByText('问题 0 · 疑似 0 · 待核验 3 · 未检测 1')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'price-floor待核验' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'approval-status待核验' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'parameter-accuracy待核验' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'SKU未检测' })).toBeTruthy()
    fireEvent.change(screen.getByRole('combobox', { name: '筛选判断状态' }), { target: { value: 'unchecked' } })
    expect(screen.queryByRole('heading', { name: 'price-floor待核验' })).toBeNull()
    expect(screen.getByText('已检内容未发现问题')).toBeTruthy()
    expect(screen.getByText('待核验需补证，未检测需补查；不代表整体通过')).toBeTruthy()
    expect(screen.getByText('问题 0 · 疑似 0 · 待核验 3 · 未检测 1')).toBeTruthy()
    expect(api.start).not.toHaveBeenCalled()
  })

  it.each(['queued', 'running', 'awaiting-user', 'failed', 'cancelled'] as const)(
    'does not show a clean-content judgment for a %s product', (state) => {
      const { useResource } = reportReader(evidenceOnlyReport(state))
      render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
        prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
      expect(screen.queryByText('已检内容未发现问题')).toBeNull()
    },
  )

  it.each(['issue', 'suspected'] as const)('keeps a %s finding from becoming a clean judgment when filtered out', (status) => {
    const saved = evidenceOnlyReport()
    const product = saved.products[0]
    if (product === undefined) throw new Error('fixture product missing')
    const { useResource } = reportReader({ ...saved, products: [{ ...product, findings: [...product.findings, {
      id: 'content-risk', ruleId: 'other-brand', status, summary: '发现其他品牌', suggestion: '核实品牌',
      evidence: { quote: 'OTHER', location: '主图上方' },
    }] }] })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.queryByText('已检内容未发现问题')).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: '筛选判断状态' }), { target: { value: 'needs-evidence' } })
    expect(screen.queryByRole('heading', { name: '发现其他品牌' })).toBeNull()
    expect(screen.queryByText('已检内容未发现问题')).toBeNull()
  })

  it('combines product, status, and rule filters and retains pending evidence separately', () => {
    expect(filteredFindings(report, PRODUCT, 'issue', 'other-brand').map(row => row.finding.id)).toEqual(['finding-one'])
    expect(filteredFindings(report, PRODUCT, 'needs-evidence', '').map(row => row.finding.id)).toEqual(['finding-two'])
    expect(filteredFindings(report, 'missing-product', '', '')).toEqual([])
    expect(productUrl('not a URL')).toBeUndefined()
    expect(ruleLabel('future-rule', t)).toBe('其他内容检查')
    expect(ruleLabel('vulgar-promotion', t)).toBe('低俗宣传')
    expect(ruleLabel('vulgar-endorsement', t)).toBe('低俗宣传与代言')
    expect(productUrl('javascript:alert(1)')).toBeUndefined()
    expect(productUrl('https://user:secret@example.com/')).toBeUndefined()
    expect(productUrl('https://item.taobao.com/item.htm?id=123')).toBe('https://item.taobao.com/item.htm?id=123')
  })

  it('filters the displayed saved findings and prefills a report-aware follow-up', () => {
    const reads = vi.fn()
    function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      reads(address)
      if (address !== reportAddress(SESSION, REPORT) + '?refresh=0') throw new Error('unexpected resource address')
      return { status: 'live', value: report, failure: undefined }
    }
    const api = makeApi()
    const prefill = vi.fn(() => 'filled' as const)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={useResource} t={t} />)
    fireEvent.change(screen.getByRole('combobox', { name: '筛选判断状态' }), { target: { value: 'needs-evidence' } })
    expect(screen.queryByRole('heading', { name: '发现其他品牌信息' })).toBeNull()
    expect(screen.getByRole('heading', { name: '需要授权依据' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '追问这份报告' }))
    expect(prefill).toHaveBeenCalledWith(SESSION, expect.stringContaining(REPORT))
    expect(api.start).not.toHaveBeenCalled()
    expect(reads).toHaveBeenCalledWith(reportAddress(SESSION, REPORT) + '?refresh=0')
  })

  it('keeps saved findings visible when stopping fails and lets the user retry the control', async () => {
    const { useResource, reads } = reportReader({ ...report, state: 'running' })
    const api = makeApi({ cancel: vi.fn().mockRejectedValueOnce(new Error('private-server-details')).mockResolvedValueOnce({ cancelled: true }) })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '停止检测' }))
    await screen.findByText('操作没有完成，请稍后重试')
    expect(screen.getByRole('heading', { name: '发现其他品牌信息' })).toBeTruthy()
    expect(document.body.textContent).not.toContain('private-server-details')
    expect(reads).not.toHaveBeenCalledWith(reportAddress(SESSION, REPORT) + '?refresh=1')
    fireEvent.click(screen.getByRole('button', { name: '停止检测' }))
    await waitFor(() => { expect(reads).toHaveBeenCalledWith(reportAddress(SESSION, REPORT) + '?refresh=1') })
    expect(api.cancel).toHaveBeenNthCalledWith(2, SESSION, { reportId: REPORT })
    expect(api.start).not.toHaveBeenCalled()
  })

  it('continues an interrupted batch only after an explicit click', async () => {
    const first = report.products[0]
    if (first === undefined) throw new Error('fixture product missing')
    const { useResource, reads } = reportReader({ ...report, state: 'interrupted', products: [{ ...first, state: 'running' }] })
    const api = makeApi()
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(api.resume).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '继续未完成项' }))
    await waitFor(() => { expect(reads).toHaveBeenCalledWith(reportAddress(SESSION, REPORT) + '?refresh=1') })
    expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT })
    expect(api.start).not.toHaveBeenCalled()
  })

  it('keeps a stale saved report on a failed refresh and protects an occupied composer', async () => {
    const { useResource } = reportReader(report, 'failed')
    const api = makeApi()
    const prefill = vi.fn(() => 'occupied' as const)
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={useResource} t={t} />)
    expect(screen.getByRole('alert').textContent).toContain('读取失败，请刷新后重试')
    expect(screen.getByRole('heading', { name: '发现其他品牌信息' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '追问这个商品' }))
    expect(prefill).toHaveBeenCalledWith(SESSION, expect.stringContaining(`productId=${PRODUCT}`))
    await screen.findByText('主输入框已有内容，请处理后再追问')
    expect(api.start).not.toHaveBeenCalled()
    expect(api.report).not.toHaveBeenCalled()
  })

  it('can reopen an unavailable report without erasing the selected tab coordinates', async () => {
    const { useResource, reads } = reportReader(undefined, 'failed')
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    expect(screen.getByRole('alert').textContent).toContain('这份报告不存在或当前账号无权查看')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(reads).toHaveBeenCalledWith(reportAddress(SESSION, REPORT) + '?refresh=1') })
  })

  it('requires a confirmation before signing out of the tenant browser', async () => {
    const { useResource } = reportReader({ ...report, products: report.products.map(product => ({
      ...product, sourceUrl: 'https://item.taobao.com/item.htm?id=123',
    })) })
    const api = makeApi()
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    fireEvent.click(screen.getByText('检测详情'))
    fireEvent.click(screen.getByRole('button', { name: '退出淘宝账号' }))
    expect(api.logout).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: '退出淘宝账号' })
    const buttons = Array.from(dialog.querySelectorAll('button'))
    const confirm = buttons.find(button => button.textContent === '退出淘宝账号')
    if (confirm === undefined) throw new Error('logout confirmation missing')
    fireEvent.click(confirm)
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '退出淘宝账号' })).toBeNull() })
    expect(api.logout).toHaveBeenCalledWith(SESSION)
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

  it('opens original evidence through its owned image resource and returns to the report on close', () => {
    const reads = vi.fn()
    function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      reads(address)
      return { status: 'live', value: address === imageAddress([SESSION, REPORT], ASSET)
        ? { src: 'blob:original-evidence', name: 'P1/主图/a.png' } : report, failure: undefined }
    }
    const api = makeApi()
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    const original = screen.getAllByRole('button', { name: '查看原图' })[0]
    if (original === undefined) throw new Error('original image action missing')
    fireEvent.click(original)
    expect(reads).toHaveBeenCalledWith(imageAddress([SESSION, REPORT], ASSET))
    expect(screen.getByRole('img', { name: 'P1/主图/a.png' }).getAttribute('src')).toBe('blob:original-evidence')
    fireEvent.click(screen.getByRole('button', { name: '关闭原图' }))
    expect(screen.queryByRole('img', { name: 'P1/主图/a.png' })).toBeNull()
    expect(screen.getByRole('heading', { name: '发现其他品牌信息' })).toBeTruthy()
    expect(api.start).not.toHaveBeenCalled()
  })


  it('shows loading, product filtering, and saved source failures without losing image evidence', async () => {
    const first = report.products[0]!
    const second = { ...first, id: 'second-product' as typeof first.id, name: 'P2', findings: [] }
    const saved = { ...report, products: [{ ...first, error: '读取失败详情',
      assets: first.assets.map(asset => ({ ...asset, unavailableReason: '原图未取得' })),
      findings: first.findings.map(finding => ({ ...finding,
        evidence: { ...finding.evidence, box: { x: 1, y: 2, width: 3, height: 4 } },
      })),
    }, second] }
    const api = makeApi(), prefill = vi.fn(() => 'filled' as const)
    const loading = reportReader(undefined, 'loading')
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={loading.useResource} t={t} />)
    expect(screen.getByRole('status', { name: '正在读取' })).toBeTruthy()
    const reader = reportReader(saved)
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={prefill} useResource={reader.useResource} t={t} />)
    fireEvent.change(screen.getByRole('combobox', { name: '筛选商品' }), { target: { value: second.id } })
    expect(screen.queryByText('发现其他品牌信息')).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: '筛选商品' }), { target: { value: first.id } })
    fireEvent.click(screen.getByText('素材与采集范围'))
    expect(screen.getByText('原图未取得')).toBeTruthy()
    fireEvent.click(screen.getByText('查看失败详情'))
    expect(screen.getByText('读取失败详情')).toBeTruthy()
    fireEvent.click(screen.getAllByText('查看证据与位置')[0]!)
    expect(screen.getAllByText('原图位置：x 1，y 2，宽 3，高 4').length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: '查看原图' }).at(-1)!)
    expect(screen.getByRole('alert').textContent).toContain('原图读取失败，请重试')
    fireEvent.click(screen.getByRole('button', { name: '关闭原图' }))
    fireEvent.click(screen.getByText('检测详情'))
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(reader.reads).toHaveBeenCalledWith(reportAddress(SESSION, REPORT) + '?refresh=1')
  })

  it('keeps the evidence loading state visible until its source becomes available', () => {
    const reads = vi.fn()
    function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      reads(address)
      return { status: 'loading', value: address.includes('product-compliance-asset') ? undefined : report, failure: undefined }
    }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
    fireEvent.click(screen.getAllByRole('button', { name: '查看原图' }).at(-1)!)
    expect(screen.getByRole('status', { name: '正在读取' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '关闭原图' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('contains a localized control error and lets its notice expire', async () => {
    const reader = reportReader({ ...report, state: 'running' })
    const api = makeApi({ cancel: vi.fn().mockRejectedValue(new ComplianceActionError('本地操作提示')) })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api} prefill={vi.fn(() => 'filled' as const)} useResource={reader.useResource} t={t} />)
    vi.useFakeTimers()
    try {
      fireEvent.click(screen.getByRole('button', { name: '停止检测' }))
      await act(async () => { await Promise.resolve() })
      expect(screen.getByText('本地操作提示')).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(screen.queryByText('本地操作提示')).toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('cancels sign-out from either dialog control without changing the tenant browser', () => {
    const reader = reportReader({ ...report, products: report.products.map(product => ({ ...product, sourceUrl: 'https://item.taobao.com/item.htm?id=1' })) })
    const api = makeApi()
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api} prefill={vi.fn(() => 'filled' as const)} useResource={reader.useResource} t={t} />)
    fireEvent.click(screen.getByText('检测详情'))
    fireEvent.click(screen.getByRole('button', { name: '退出淘宝账号' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    fireEvent.click(screen.getByRole('button', { name: '退出淘宝账号' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(api.logout).not.toHaveBeenCalled()
  })

  it('closes verification without resuming, and resumes only after a later completed verification', async () => {
    const reader = reportReader({ ...report, state: 'awaiting-user' })
    const api = makeApi({ takeControl: vi.fn(async () => ({ controlId: 'control' as import('@deepseek-ai/dsh-product-compliance/types').ComplianceControlId })),
      browserFrame: vi.fn(async () => ({ data: new Uint8Array([1]), width: 100, height: 100, hostname: 'taobao.com' })),
      releaseControl: vi.fn(async () => ({ ok: true as const })),
    })
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL(): string { return 'blob:verification' }
      static override revokeObjectURL(): void {}
    })
    try {
      render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api} prefill={vi.fn(() => 'filled' as const)} useResource={reader.useResource} t={t} />)
      fireEvent.click(screen.getByRole('button', { name: '完成淘宝登录或验证' }))
      await screen.findByRole('img', { name: '淘宝登录页面' })
      fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
      await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
      expect(api.resume).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: '完成淘宝登录或验证' }))
      await screen.findByRole('img', { name: '淘宝登录页面' })
      fireEvent.click(screen.getByRole('button', { name: '已完成验证，继续检测' }))
      await waitFor(() => { expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT }) })
    } finally { vi.unstubAllGlobals() }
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

  it('accepts only its owned report address format', () => {
    expect(parseReportAddress(reportAddress(SESSION, REPORT))).toEqual({ sessionId: SESSION, reportId: REPORT })
    expect(parseReportAddress('https://example.com/product-compliance/session/report')).toBeUndefined()
    expect(parseReportAddress('dsh-resource://product-compliance/session/%2fetc%2fpasswd')).toBeUndefined()
    expect(parseReportAddress('dsh-resource://product-compliance/session/%')).toBeUndefined()
  })
  it('admits one report mutation before React commits the disabled controls', async () => {
    let finish: ((value: { cancelled: boolean }) => void) | undefined
    const api = makeApi({ cancel: vi.fn(async () => await new Promise<{ cancelled: boolean }>((resolve) => { finish = resolve })) })
    const reader = reportReader({ ...report, state: 'running' })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api} prefill={vi.fn(() => 'filled' as const)} useResource={reader.useResource} t={t} />)
    const button = screen.getByRole('button', { name: '停止检测' })
    await act(async () => { button.click(); button.click(); await Promise.resolve() })
    expect(api.cancel).toHaveBeenCalledOnce()
    expect((button as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { finish?.({ cancelled: true }) })
  })

})
