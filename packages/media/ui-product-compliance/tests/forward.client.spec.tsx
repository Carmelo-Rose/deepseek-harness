// @vitest-environment jsdom
/** Forwarding shows the overview first and refuses a display name as a WeCom UserID. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ComplianceForwardError } from '../src/client/api.ts'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { forwardFailureText } from '../src/client/forward-text.ts'
import { PRODUCT, REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'

afterEach(() => { cleanup() })

const shown = {
  ...report,
  products: report.products.map(product => ({
    ...product,
    findings: [...product.findings, {
      id: 'finding-three', ruleId: 'source-coverage', status: 'unchecked' as const, summary: '图片未读完', suggestion: '重试',
      evidence: { quote: '', location: '详情' },
    }],
  })),
}

function useResource<P extends ResourceProtocol>(_address: string): ResourceSnapshot<ResourceProtocolMap[P]>
function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
  return { status: 'live', value: address.includes('product-compliance-asset') ? undefined : shown, failure: undefined }
}

describe('report forward', () => {
  it('keeps the owner report on the inspection sheet', () => {
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={vi.fn(() => 'filled' as const)}
      useResource={useResource} t={t} />)
    expect(screen.queryByRole('region', { name: '各商品' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '各商品' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '优先处理' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^优先处理/ })).toBeNull()
    expect(screen.getByRole('heading', { name: '商品检测报告' })).toBeTruthy()
    expect(screen.getByText('整批共 1 个商品')).toBeTruthy()
    expect(screen.getByRole('button', { name: '下载 Excel' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '转发' })).toBeTruthy()
    expect(within(screen.getByRole('region', { name: '问题列表' })).getByText('发现其他品牌信息')).toBeTruthy()
  })

  it('localizes every forward reason', () => {
    expect(forwardFailureText(t, { reason: 'not-configured' })).toContain('尚未配置')
    expect(forwardFailureText(t, { reason: 'missing-userid' })).toContain('UserID')
    expect(forwardFailureText(t, { reason: 'display-name' })).toContain('显示名')
    expect(forwardFailureText(t, { reason: 'unknown-recipient' })).toContain('不在可发送名单')
    expect(forwardFailureText(t, { reason: 'already-sent' })).toContain('已经发给')
    expect(forwardFailureText(t, { reason: 'rate-limited' })).toContain('30')
    expect(forwardFailureText(t, { reason: 'in-progress' })).toContain('正在发送')
    expect(forwardFailureText(t, { reason: 'not-shared' })).toContain('没有打开')
    expect(forwardFailureText(t, { reason: 'sign-in-required' })).toContain('登录')
    expect(forwardFailureText(t, { reason: 'unknown-account' })).toContain('不在可转发名单')
    expect(forwardFailureText(t, { reason: 'wecom-rejected', wecomCode: 81013, wecomError: 'invaliduser:member-a' })).toContain('可见范围')
    expect(forwardFailureText(t, { reason: 'wecom-rejected', wecomError: 'invaliduser:member-a' })).toContain('可见范围')
    expect(forwardFailureText(t, { reason: 'wecom-rejected', wecomCode: 45009 })).toContain('30')
    expect(forwardFailureText(t, { reason: 'wecom-rejected', wecomCode: 60020, wecomError: 'denied' })).toContain('60020')
    expect(forwardFailureText(t, { reason: 'other' })).toBe(t('operationFailed'))
  })

  it('forwards from the owner report and sends only a configured UserID', async () => {
    const openShared = vi.fn()
    const api = makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true,
        wecom: [
          { label: '何盈快', userId: '', ready: false },
          { label: '成员', userId: 'member-a', ready: true },
        ],
        share: [{ accountId: 'acct-1', label: '测试账号', shared: false }],
      })),
      forwardWecom: vi.fn()
        .mockRejectedValueOnce(new ComplianceForwardError(t('forward.alreadySent'), 'already-sent'))
        .mockResolvedValueOnce({ sent: true, userId: 'member-a' }),
      shareReport: vi.fn(async () => ({ shared: true as const })),
      sharedReports: vi.fn(async () => [{ reportId: REPORT, ownerSessionId: SESSION, updatedAt: 2, fix: 1, confirm: 1, unchecked: 2 }]),
    })
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api} prefill={vi.fn(() => 'filled' as const)}
      useResource={useResource} onOpenShared={openShared} t={t} />)
    expect(screen.queryByRole('region', { name: '各商品' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '转发' }))
    expect(await screen.findByText(/还没有成员 UserID/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '发送' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByRole('button', { name: '再次发送' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '再次发送' }))
    expect(await screen.findByText('已通过企业微信发送')).toBeTruthy()
    expect(api.forwardWecom).toHaveBeenLastCalledWith(SESSION, { reportId: REPORT, userId: 'member-a', confirmRepeat: true })
    fireEvent.click(screen.getByRole('button', { name: '分享' }))
    expect((await screen.findByRole('alert')).textContent).toContain('已分享')
    fireEvent.click(screen.getByRole('button', { name: '打开概览' }))
    expect(openShared).toHaveBeenCalledWith(SESSION, REPORT)
  })

  it('reports a failed forward and an empty recipient list', async () => {
    let opens = 0
    const api = makeApi({
      forwardOptions: vi.fn(async () => {
        opens += 1
        if (opens === 1) throw new Error('offline')
        if (opens === 2) return { wecomReady: false, wecom: [], share: [] }
        return {
          wecomReady: true,
          wecom: [{ label: '成员', userId: 'member-a', ready: true }],
          share: [
            { accountId: 'acct-1', label: '测试账号', shared: false },
            { accountId: 'acct-2', label: '已分享账号', shared: true },
          ],
        }
      }),
      sharedReports: vi.fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce([])
        .mockResolvedValue([{ reportId: REPORT, ownerSessionId: SESSION, updatedAt: 1, fix: 1, confirm: 0, unchecked: 2 }]),
      forwardWecom: vi.fn(async () => { throw new Error('nope') }),
      shareReport: vi.fn()
        .mockRejectedValueOnce(new Error('nope'))
        .mockRejectedValueOnce(new ComplianceForwardError(t('forward.unknownAccount'), 'unknown-account')),
    })
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api} prefill={vi.fn(() => 'filled' as const)}
      useResource={useResource} t={t} />)
    const open = (): void => { fireEvent.click(screen.getByRole('button', { name: '转发' })) }
    const close = (): void => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' })) }
    open()
    expect(await screen.findByText(t('operationFailed'))).toBeTruthy()
    expect(await screen.findByText(t('forward.receivedEmpty'))).toBeTruthy()
    close()
    open()
    expect(await screen.findByText(t('forward.notConfigured'))).toBeTruthy()
    expect(screen.getByText(t('forward.noneShare'))).toBeTruthy()
    close()
    open()
    fireEvent.click(await screen.findByRole('button', { name: '发送' }))
    expect(await screen.findByText(t('operationFailed'))).toBeTruthy()
    const share = screen.getByRole('button', { name: '分享' })
    fireEvent.click(share)
    await waitFor(() => { expect((share as HTMLButtonElement).disabled).toBe(false) })
    fireEvent.click(share)
    expect(await screen.findByText(t('forward.unknownAccount'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '打开概览' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    view.unmount()
  })

  it('shows the overview on a shared report and opens the named finding', () => {
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT, shared: true }} api={makeApi()} prefill={vi.fn(() => 'filled' as const)}
      useResource={useResource} t={t} />)
    const overview = screen.getByRole('region', { name: '各商品' })
    expect(within(overview).getAllByText('要改').length).toBeGreaterThan(0)
    expect(within(overview).getAllByText('需确认').length).toBeGreaterThan(0)
    expect(within(overview).getAllByText('暂无法判定').length).toBeGreaterThan(0)
    expect(within(overview).getByRole('heading', { name: '各商品' })).toBeTruthy()
    expect(within(overview).getByRole('heading', { name: '优先处理' })).toBeTruthy()
    expect(within(overview).getByText('1/1/2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '优先处理 1：P1' }))
    expect(screen.getByRole('button', { name: /发现其他品牌信息/ }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('heading', { name: '商品检测报告' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '转发' })).toBeTruthy()
  })

  it('shows an empty overview when a product has no findings', () => {
    const empty = { ...report, products: report.products.map(product => ({ ...product, id: PRODUCT, findings: [], coverage: [] })) }
    function emptyResource<P extends ResourceProtocol>(_address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function emptyResource(): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      return { status: 'live', value: empty, failure: undefined }
    }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT, shared: true }} api={makeApi()} prefill={vi.fn(() => 'filled' as const)}
      useResource={emptyResource} t={t} />)
    expect(screen.getAllByText('未发现问题').length).toBeGreaterThan(0)
  })
})
