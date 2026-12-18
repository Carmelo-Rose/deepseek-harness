// @vitest-environment jsdom
/** Forwarding shows the overview first and refuses a display name as a WeCom UserID. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ComplianceForwardError } from '../src/client/api.ts'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { forwardFailureText, gatewayPersonText } from '../src/client/forward-text.ts'
import { en, zh } from '../src/client/locales.ts'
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
    expect(forwardFailureText(t, { reason: 'gateway-rejected' })).toBe('工作台转发没有送出，请稍后再试')
    expect(forwardFailureText(t, { reason: 'gateway-too-large' })).toBe('报告或附件过大，未发送')
    expect(gatewayPersonText(t, { name: 'bob', ok: true, reason: 'SECRET' })).toBe('bob 已收到这份报告')
    expect(gatewayPersonText(t, { name: 'cara', ok: false, reason: 'unknown_user' })).toBe('cara 不是工作台账号，未发送')
    expect(gatewayPersonText(t, { name: 'cara', ok: false, reason: 'self' })).toBe('不能把这份报告转发给自己')
    expect(gatewayPersonText(t, { name: 'cara', ok: false, reason: 'recipient_unavailable' })).toBe('cara 暂时无法接收，未发送')
    expect(gatewayPersonText(t, { name: 'cara', ok: false, reason: 'too_large' })).toBe('报告或附件过大，未发送')
    expect(gatewayPersonText(t, { name: 'cara', ok: false, reason: 'incomplete' })).toBe('cara 没有收全这份报告，未发送')
    expect(gatewayPersonText(t, { name: 'cara', ok: false, reason: 'rejected' })).toBe('cara 没有收到这份报告')
    expect(gatewayPersonText(t, { name: 'cara', ok: false, reason: 'internal' })).toBe('cara 没有收到这份报告')
    expect(gatewayPersonText(t, { name: 'cara', ok: false, reason: 'SECRET=abc' })).toBe('cara 没有收到这份报告')
    expect(JSON.stringify(zh['forward.gatewayTooLarge'])).not.toContain('SECRET')
    expect(en['forward.gatewayTooLarge']).toBe('The report or attachment is too large and was not sent')
    expect(en['forward.gatewayUnknownUser']).toBe('{name} is not a workbench account and was not sent')
    expect(en['forward.gatewaySelf']).toBe('This report cannot be forwarded to you')
    expect(en['forward.gatewayUnavailable']).toBe('{name} cannot receive this report right now')
    expect(en['forward.gatewayIncomplete']).toBe('{name} did not receive the complete report')
    expect(forwardFailureText(t, { reason: 'wecom-rejected', wecomCode: 81013, wecomError: 'invaliduser:member-a' })).toContain('可见范围')
    expect(forwardFailureText(t, { reason: 'wecom-rejected', wecomError: 'invaliduser:member-a' })).toContain('可见范围')
    expect(forwardFailureText(t, { reason: 'wecom-rejected', wecomCode: 45009 })).toContain('30')
    expect(forwardFailureText(t, { reason: 'wecom-rejected', wecomCode: 60020, wecomError: 'denied' })).toContain('60020')
    expect(forwardFailureText(t, { reason: 'other' })).toBe(t('operationFailed'))
  })

  it('forwards the named report only to people checked on the current channel', async () => {
    const api = makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true,
        wecom: [
          { label: '何盈快', userId: 'member-hyk', ready: true },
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
      useResource={useResource} t={t} />)
    expect(screen.queryByRole('region', { name: '各商品' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '转发' }))
    const dialog = await screen.findByRole('dialog', { name: '转发报告' })
    expect(within(dialog).getByText('P1')).toBeTruthy()
    expect(within(dialog).queryByText('收到的报告')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: '取消' })).toBeNull()
    expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: '何盈快' }).checked).toBe(false)
    const send = within(dialog).getByRole<HTMLButtonElement>('button', { name: '发送' })
    expect(send.disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '成员' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '发送（1）' }))
    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', t('forward.alreadySent'))
    expect(within(dialog).queryByRole('button', { name: '再次发送' })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: '发送（1）' }))
    expect(await within(dialog).findByText('已通过企业微信发送')).toBeTruthy()
    expect(api.forwardWecom).toHaveBeenLastCalledWith(SESSION, { reportId: REPORT, userId: 'member-a', confirmRepeat: true })
    expect(api.shareReport).not.toHaveBeenCalled()
    expect(api.sharedReports).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('tab', { name: '工作台内转发' }))
    expect(within(dialog).getByRole<HTMLInputElement>('checkbox', { name: '测试账号' }).checked).toBe(false)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '测试账号' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '发送（1）' }))
    expect(await within(dialog).findByText('已分享')).toBeTruthy()
    expect(api.shareReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT, accountId: 'acct-1' })
    expect(api.forwardWecom).toHaveBeenCalledTimes(2)
  })

  it('reports a failed forward without a second channel or received reports', async () => {
    let opens = 0
    const api = makeApi({
      forwardOptions: vi.fn(async () => {
        opens += 1
        if (opens === 1) throw new Error('offline')
        if (opens === 2) return { wecomReady: false, wecom: [{ label: '何盈快', userId: 'member-hyk', ready: true }], share: [] }
        return {
          wecomReady: true,
          wecom: [{ label: '成员', userId: 'member-a', ready: true }],
          share: [
            { accountId: 'acct-1', label: '测试账号', shared: false },
            { accountId: 'acct-2', label: '已分享账号', shared: true },
          ],
        }
      }),
      forwardWecom: vi.fn(async () => { throw new Error('secret backend dump') }),
      shareReport: vi.fn()
        .mockRejectedValueOnce(new Error('nope'))
        .mockRejectedValueOnce(new ComplianceForwardError(t('forward.unknownAccount'), 'unknown-account')),
    })
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={api} prefill={vi.fn(() => 'filled' as const)}
      useResource={useResource} t={t} />)
    const open = (): void => { fireEvent.click(screen.getByRole('button', { name: '转发' })) }
    const close = (): void => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' })) }
    open()
    const failed = await screen.findByRole('dialog', { name: '转发报告' })
    expect(await within(failed).findByRole('alert')).toHaveProperty('textContent', t('operationFailed'))
    expect(within(failed).queryByText('收到的报告')).toBeNull()
    expect(within(failed).getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
    close()
    open()
    const blocked = await screen.findByRole('dialog', { name: '转发报告' })
    expect(await within(blocked).findByText(t('forward.wecomUnavailable'))).toBeTruthy()
    expect(within(blocked).queryByText('何盈快')).toBeNull()
    expect(within(blocked).queryByText(/环境变量|UserID|Secret|企业ID|AgentId/)).toBeNull()
    fireEvent.click(within(blocked).getByRole('tab', { name: '工作台内转发' }))
    expect(within(blocked).getByText(t('forward.noRecipients'))).toBeTruthy()
    expect(within(blocked).getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
    close()
    open()
    const ready = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(await within(ready).findByRole('checkbox', { name: '成员' }))
    fireEvent.click(within(ready).getByRole('button', { name: '发送（1）' }))
    expect(await within(ready).findByRole('alert')).toHaveProperty('textContent', t('operationFailed'))
    expect(within(ready).queryByText('secret backend dump')).toBeNull()
    fireEvent.click(within(ready).getByRole('tab', { name: '工作台内转发' }))
    const account = await within(ready).findByRole('checkbox', { name: '测试账号' })
    fireEvent.click(account)
    const send = within(ready).getByRole<HTMLButtonElement>('button', { name: '发送（1）' })
    fireEvent.click(send)
    await waitFor(() => { expect(send.disabled).toBe(false) })
    fireEvent.click(send)
    expect(await within(ready).findByText(t('forward.unknownAccount'))).toBeTruthy()
    expect(within(ready).queryByRole('button', { name: '打开概览' })).toBeNull()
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
