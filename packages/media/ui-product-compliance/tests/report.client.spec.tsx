// @vitest-environment jsdom
/** Report filters and follow-ups never submit a replacement inspection. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { prefillQuestion } from '../src/client/prefill.ts'
import { filteredFindings, productUrl } from '../src/client/report-view.ts'
import { parseReportAddress, reportAddress } from '../src/client/api.ts'
import { ASSET, PRODUCT, REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'
import { imageAddress } from '../src/client/report-resource.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function reportReader(value: ComplianceReport | undefined, status: ResourceSnapshot<ComplianceReport>['status'] = 'live') {
  const reads = vi.fn()
  function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
  function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
    reads(address)
    return { status, value, failure: undefined }
  }
  return { useResource, reads }
}

describe('saved reports', () => {
  it('combines product, status, and rule filters and retains pending evidence separately', () => {
    expect(filteredFindings(report, PRODUCT, 'issue', 'foreign-brand').map(row => row.finding.id)).toEqual(['finding-one'])
    expect(filteredFindings(report, PRODUCT, 'needs-evidence', '').map(row => row.finding.id)).toEqual(['finding-two'])
    expect(filteredFindings(report, 'missing-product', '', '')).toEqual([])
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
    const { useResource } = reportReader(report)
    const api = makeApi()
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api}
      prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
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
})
