// @vitest-environment jsdom
/** The forward dialog keeps each channel's checks and sends only the open channel. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComplianceForwardOptions, ComplianceReportRequest } from '@deepseek-ai/dsh-product-compliance/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ComplianceForwardError } from '../src/client/api.ts'
import css from '../src/client/compliance.module.css'
import { ForwardDialog } from '../src/client/ForwardDialog.tsx'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'

afterEach(() => { cleanup() })

const ready: ComplianceForwardOptions = {
  wecomReady: true,
  wecom: [
    { label: '何盈快', userId: 'member-hyk', ready: true },
    { label: '未登记', userId: '', ready: false },
    { label: '林一', userId: 'lin-1', ready: true },
    { label: '林二', userId: 'lin-2', ready: true },
    { label: '林三', userId: 'lin-3', ready: true },
  ],
  share: [
    { accountId: 'acct-1', label: '林一', shared: false },
    { accountId: 'acct-2', label: '林二', shared: true },
    { accountId: 'acct-3', label: '林三', shared: false },
    { accountId: 'acct-4', label: '林四', shared: false },
  ],
}

function dialog(api = makeApi({ forwardOptions: vi.fn(async () => ready) }), reportName = '秋季渔夫帽') {
  return render(<ForwardDialog sessionId={SESSION} reportId={REPORT} reportName={reportName} api={api} onClose={vi.fn()} t={t} />)
}

describe('forward dialog', () => {
  it('starts unchecked, remembers each channel, and sends only the open one', async () => {
    const api = makeApi({
      forwardOptions: vi.fn(async () => ready),
      forwardWecom: vi.fn(async () => ({ sent: true as const, userId: 'lin-1' })),
      shareReport: vi.fn(async () => ({ shared: true as const })),
    })
    dialog(api)
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    expect(within(view).getByText('秋季渔夫帽')).toBeTruthy()
    expect(within(view).getByRole<HTMLInputElement>('checkbox', { name: '何盈快' }).checked).toBe(false)
    expect(within(view).getByText('未配置')).toBeTruthy()
    expect(within(view).queryByRole('checkbox', { name: '未登记' })).toBeNull()
    fireEvent.change(within(view).getByRole('textbox', { name: '搜索接收人' }), { target: { value: '林三' } })
    expect(within(view).getAllByRole('checkbox')).toHaveLength(1)
    fireEvent.click(within(view).getByRole('button', { name: '清除搜索' }))
    fireEvent.click(within(view).getByRole('checkbox', { name: '林一' }))
    fireEvent.click(within(view).getByRole('checkbox', { name: '林二' }))
    fireEvent.click(within(view).getByRole('checkbox', { name: '林一' }))
    expect(within(view).getByRole('button', { name: '发送（1）' })).toBeTruthy()
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    const search = within(view).getByRole('textbox', { name: '搜索接收人' })
    expect(within(view).getByRole<HTMLInputElement>('checkbox', { name: '林二' }).checked).toBe(false)
    expect(within(view).getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
    fireEvent.click(within(view).getByRole('checkbox', { name: '林四' }))
    fireEvent.click(within(view).getByRole('checkbox', { name: '林二' }))
    expect(within(view).getByRole('button', { name: '发送（2）' })).toBeTruthy()
    fireEvent.change(search, { target: { value: '并不存在' } })
    expect(within(view).getByText('没有找到匹配的接收人')).toBeTruthy()
    expect(within(view).queryByRole('checkbox')).toBeNull()
    expect(within(view).getByRole<HTMLButtonElement>('button', { name: '发送（2）' }).disabled).toBe(false)
    fireEvent.click(within(view).getByRole('button', { name: '清除搜索' }))
    expect(within(view).getAllByRole('checkbox')).toHaveLength(4)
    fireEvent.change(within(view).getByRole('textbox', { name: '搜索接收人' }), { target: { value: '林四' } })
    expect(within(view).getAllByRole('checkbox')).toHaveLength(1)
    fireEvent.click(within(view).getByRole('tab', { name: '企业微信' }))
    expect(within(view).getByRole<HTMLInputElement>('checkbox', { name: '林二' }).checked).toBe(true)
    expect(within(view).getByRole<HTMLInputElement>('checkbox', { name: '林一' }).checked).toBe(false)
    expect(within(view).getByRole<HTMLInputElement>('checkbox', { name: '何盈快' }).checked).toBe(false)
    fireEvent.click(within(view).getByRole('button', { name: '发送（1）' }))
    expect(await within(view).findByText('已通过企业微信发送')).toBeTruthy()
    expect(api.forwardWecom).toHaveBeenCalledTimes(1)
    expect(api.forwardWecom).toHaveBeenCalledWith(SESSION, { reportId: REPORT, userId: 'lin-2' })
    expect(api.shareReport).not.toHaveBeenCalled()
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(within(view).getByRole<HTMLInputElement>('textbox', { name: '搜索接收人' }).value).toBe('林四')
    fireEvent.click(within(view).getByRole('button', { name: '清除搜索' }))
    fireEvent.click(within(view).getByRole('button', { name: '发送（2）' }))
    expect(await within(view).findByText('已分享')).toBeTruthy()
    expect(api.shareReport).toHaveBeenCalledTimes(2)
    expect(api.shareReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT, accountId: 'acct-4' })
    expect(api.shareReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT, accountId: 'acct-2' })
    expect(api.forwardWecom).toHaveBeenCalledTimes(1)
  })

  it('shows one line when WeCom is off, the workbench list is empty, or nobody matches', async () => {
    const api = makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [] })),
    })
    dialog(api, 'P1')
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    expect(await within(view).findByText('企业微信转发暂未开通')).toBeTruthy()
    expect(within(view).queryByRole('checkbox')).toBeNull()
    expect(within(view).queryByText(/环境变量|UserID|Secret|企业ID|AgentId/)).toBeNull()
    const blockedSend = within(view).getByRole<HTMLButtonElement>('button', { name: '发送' })
    expect(blockedSend.disabled).toBe(true)
    fireEvent.click(blockedSend)
    expect(api.forwardWecom).not.toHaveBeenCalled()
    expect(within(view).getByRole('textbox', { name: '搜索接收人' })).toBeTruthy()
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(within(view).getByText('暂无可选接收人')).toBeTruthy()
    expect(within(view).getByRole('textbox', { name: '搜索接收人' })).toBeTruthy()
  })

  it.each([
    ['forbidden', '当前应用无权读取该部门成员，暂时不能发送'],
    ['untrusted-ip', '企业微信拒绝了这台服务器的访问。请让管理员把服务器的公网出口加入企业可信 IP 后再试'],
    ['network', '企业微信成员暂时无法读取，请稍后再试'],
    ['unavailable', '企业微信成员暂时无法读取，请让管理员核对应用配置后再试'],
  ] as const)('disables send when the department read is %s', async (block, line) => {
    const api = makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], wecomBlock: block, share: [] })),
    })
    dialog(api)
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    expect(await within(view).findByText(line)).toBeTruthy()
    expect(within(view).queryByRole('checkbox')).toBeNull()
    expect(within(view).getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
    expect(view.textContent ?? '').not.toMatch(/Secret|企业ID|token|UserID|AgentId|环境变量|60020/)
    expect(within(view).getByRole('textbox', { name: '搜索接收人' })).toBeTruthy()
    fireEvent.click(within(view).getByRole('button', { name: '发送' }))
    expect(api.forwardWecom).not.toHaveBeenCalled()
  })

  it('uses the report title when every saved product name is blank', async () => {
    const unnamed = { ...report, products: report.products.map(product => ({ ...product, name: '  ' })) }
    function unnamedResource<P extends ResourceProtocol>(_address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function unnamedResource(): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      return { status: 'live', value: unnamed, failure: undefined }
    }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: true, wecom: [], share: [] })),
    })} prefill={vi.fn(() => 'filled' as const)} useResource={unnamedResource} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '转发' }))
    const view = screen.getByRole('dialog', { name: '转发报告' })
    expect(within(view).getByText('商品检测报告')).toBeTruthy()
    expect(await within(view).findByText('暂无可选接收人')).toBeTruthy()
  })

  it('ignores an aborted recipient load and keeps the send control disabled while a send is open', async () => {
    const pending = makeApi({
      forwardOptions: vi.fn((_session: SessionId, _request: ComplianceReportRequest, signal?: AbortSignal) =>
        new Promise<ComplianceForwardOptions>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        })),
    })
    const first = dialog(pending)
    expect(await screen.findByText('正在读取')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(pending.forwardWecom).not.toHaveBeenCalled()
    first.unmount()

    let finish: ((value: { sent: true; userId: string }) => void) | undefined
    const api = makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true,
        wecom: [{ label: '林一', userId: 'lin-1', ready: true }],
        share: [],
      })),
      forwardWecom: vi.fn(() => new Promise<{ sent: true; userId: string }>((resolve) => { finish = resolve })),
    })
    dialog(api, '两件商品、另一件')
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(await within(view).findByRole('checkbox', { name: '林一' }))
    expect(within(view).getByRole('textbox', { name: '搜索接收人' })).toBeTruthy()
    fireEvent.click(within(view).getByRole('button', { name: '发送（1）' }))
    expect(within(view).getByRole<HTMLButtonElement>('button', { name: '发送（1）' }).disabled).toBe(true)
    expect(within(view).getByRole<HTMLButtonElement>('tab', { name: '工作台内转发' }).disabled).toBe(true)
    finish?.({ sent: true, userId: 'lin-1' })
    expect(await within(view).findByText('已通过企业微信发送')).toBeTruthy()
  })

  it('shows a localized WeCom refusal and does not report the send as done', async () => {
    const api = makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true,
        wecom: [{ label: '林一', userId: 'lin-1', ready: true }],
        share: [],
      })),
      forwardWecom: vi.fn(async () => { throw new ComplianceForwardError(t('forward.unknownRecipient'), 'unknown-recipient') }),
    })
    dialog(api)
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(await within(view).findByRole('checkbox', { name: '林一' }))
    fireEvent.click(within(view).getByRole('button', { name: '发送（1）' }))
    expect(await within(view).findByRole('alert')).toHaveProperty('textContent', t('forward.unknownRecipient'))
    expect(within(view).queryByText('已通过企业微信发送')).toBeNull()
    expect(within(view).queryByText('测试模式：不会发送到企业微信')).toBeNull()
  })

  it('keeps a long list in a scroller and sends checked people hidden by the current search', async () => {
    const share = Array.from({ length: 30 }, (_, index) => ({
      accountId: `acct-${index + 1}`, label: `候选${String(index + 1).padStart(2, '0')}`, shared: false,
    }))
    const api = makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true,
        wecom: Array.from({ length: 30 }, (_, index) => ({
          label: `成员${String(index + 1).padStart(2, '0')}`, userId: `member-${index + 1}`, ready: true,
        })),
        share,
      })),
      shareReport: vi.fn(async () => ({ shared: true as const })),
    })
    dialog(api)
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    const wecomSearch = within(view).getByRole('textbox', { name: '搜索接收人' })
    expect(wecomSearch.compareDocumentPosition(within(view).getByRole('list')) & Node.DOCUMENT_POSITION_CONTAINED_BY).toBe(0)
    expect(within(view).getByRole('list').className).toContain(css.forwardPeople)
    fireEvent.change(wecomSearch, { target: { value: '成员12' } })
    fireEvent.click(within(view).getByRole('checkbox', { name: '成员12' }))
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    const shareSearch = within(view).getByRole('textbox', { name: '搜索接收人' })
    expect(shareSearch.compareDocumentPosition(within(view).getByRole('list')) & Node.DOCUMENT_POSITION_CONTAINED_BY).toBe(0)
    fireEvent.change(shareSearch, { target: { value: '候选07' } })
    fireEvent.click(within(view).getByRole('checkbox', { name: '候选07' }))
    fireEvent.change(shareSearch, { target: { value: '没有这个人' } })
    expect(within(view).getByText('没有找到匹配的接收人')).toBeTruthy()
    fireEvent.click(within(view).getByRole('button', { name: '发送（1）' }))
    expect(await within(view).findByText('已分享')).toBeTruthy()
    expect(api.shareReport).toHaveBeenCalledTimes(1)
    expect(api.shareReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT, accountId: 'acct-7' })
    expect(api.forwardWecom).not.toHaveBeenCalled()
  })

  it('labels a demo WeCom send and does not describe it as delivered', async () => {
    const api = makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true, wecomDemo: true,
        wecom: [{ label: '演示成员甲', userId: 'demo-member-a', ready: true }],
        share: [],
      })),
      forwardWecom: vi.fn(async () => ({ sent: true as const, userId: 'demo-member-a', demo: true as const })),
    })
    dialog(api)
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    expect(within(view).getByText('测试模式：不会发送到企业微信')).toBeTruthy()
    expect(within(view).getByRole<HTMLInputElement>('checkbox', { name: '演示成员甲' }).checked).toBe(false)
    fireEvent.click(within(view).getByRole('checkbox', { name: '演示成员甲' }))
    fireEvent.click(within(view).getByRole('button', { name: '发送（1）' }))
    expect(await within(view).findByText('测试模式：已模拟发送，未请求企业微信')).toBeTruthy()
    expect(within(view).queryByText('已通过企业微信发送')).toBeNull()
    expect(api.forwardWecom).toHaveBeenCalledWith(SESSION, { reportId: REPORT, userId: 'demo-member-a' })
  })
})
