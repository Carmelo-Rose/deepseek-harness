// @vitest-environment jsdom
/** The forward dialog keeps each channel's checks and sends only the open channel. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComplianceForwardOptions, ComplianceReportRequest, ComplianceSharePersonResult } from '@deepseek-ai/dsh-product-compliance/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ComplianceForwardError } from '../src/client/api.ts'
import css from '../src/client/compliance.module.css'
import { ForwardDialog } from '../src/client/ForwardDialog.tsx'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Read the request URL from the stubbed fetch arguments. */
function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (input instanceof URL) return input.href
  return typeof input === 'string' ? input : input.url
}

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
    expect(within(view).queryByText('测试模式：不会发送到企业微信')).toBeNull()
    expect(within(view).queryByRole('checkbox')).toBeNull()
    expect(within(view).queryByText(/环境变量|UserID|Secret|企业ID|AgentId/)).toBeNull()
    const blockedSend = within(view).getByRole<HTMLButtonElement>('button', { name: '发送' })
    expect(blockedSend.disabled).toBe(true)
    fireEvent.click(blockedSend)
    expect(api.forwardWecom).not.toHaveBeenCalled()
    expect(within(view).getByRole('textbox', { name: '搜索接收人' })).toBeTruthy()
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(within(view).queryByText('测试模式：不会发送到企业微信')).toBeNull()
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
    expect(within(view).queryByText('测试模式：不会发送到企业微信')).toBeNull()
    expect(within(view).queryByText('何盈快')).toBeNull()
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

  it('keeps the configured workbench list when the Host is not a gateway', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    dialog()
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(within(view).getByRole('checkbox', { name: '林四' })).toBeTruthy()
    fireEvent.change(within(view).getByRole('textbox', { name: '搜索接收人' }), { target: { value: 'acct-4' } })
    expect(within(view).getByText('没有找到匹配的接收人')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads the gateway directory, drops the current login, and sends one report', async () => {
    const token = 'share-token-value'
    let release: (response: Response) => void = () => {}
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      expect(requestUrl(input)).toBe('__gw/directory')
      return new Promise<Response>((resolve) => { release = resolve })
    })
    const shareReport = vi.fn(async () => ({
      shared: true as const,
      results: [{ name: 'bob', ok: true }, { name: 'cara', ok: false }],
    }))
    const options: ComplianceForwardOptions = {
      wecomReady: false, wecom: [], gateway: true as const, gatewayUser: 'alice',
      share: [{ accountId: 'acct-1', label: '配置账号', shared: false }],
    }
    const api = makeApi({ forwardOptions: vi.fn(async () => options), shareReport })
    dialog(api)
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(await within(view).findByText('正在读取')).toBeTruthy()
    expect(within(view).getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
    release(Response.json({ users: [
      { name: 'alice', displayName: '自己' },
      { name: 'bob', displayName: '鲍勃' },
      { name: 'cara', displayName: '' },
      { name: 'erin' },
      { name: 'dana', displayName: '达娜', email: 'd@example.com' },
    ] }))
    expect(await within(view).findByRole('checkbox', { name: '鲍勃' })).toBeTruthy()
    expect(within(view).queryByRole('checkbox', { name: '自己' })).toBeNull()
    expect(within(view).queryByRole('checkbox', { name: '配置账号' })).toBeNull()
    expect(within(view).queryByText('d@example.com')).toBeNull()
    expect(within(view).getByRole<HTMLInputElement>('checkbox', { name: '鲍勃' }).checked).toBe(false)
    expect(within(view).getByRole('checkbox', { name: 'cara' })).toBeTruthy()
    expect(within(view).getByRole('list').className).toContain(css.forwardPeople)
    expect(view.innerHTML).not.toContain(token)
    expect(JSON.stringify(options)).not.toContain(token)
    fireEvent.change(within(view).getByRole('textbox', { name: '搜索接收人' }), { target: { value: 'bob' } })
    expect(within(view).getAllByRole('checkbox')).toHaveLength(1)
    fireEvent.click(within(view).getByRole('checkbox', { name: '鲍勃' }))
    fireEvent.click(within(view).getByRole('button', { name: '清除搜索' }))
    fireEvent.click(within(view).getByRole('checkbox', { name: 'cara' }))
    fireEvent.click(within(view).getByRole('button', { name: '发送（2）' }))
    expect(await within(view).findByText('bob 已收到这份报告')).toBeTruthy()
    expect(within(view).getByText('cara 没有收到这份报告')).toBeTruthy()
    expect(within(view).queryByText('已分享')).toBeNull()
    expect(shareReport).toHaveBeenCalledTimes(1)
    expect(shareReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT, recipients: ['bob', 'cara'] })
    expect(JSON.stringify(shareReport.mock.calls)).not.toContain(token)
    expect(within(view).getByRole('checkbox', { name: 'erin' })).toBeTruthy()
  })

  it('shows each successful gateway delivery and a refusal when the send does not return results', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ users: [{ name: 'bob', displayName: '鲍勃' }] }))
    const sent = makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
      shareReport: vi.fn(async () => ({ shared: true as const, results: [{ name: 'bob', ok: true }] })),
    })
    dialog(sent)
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    fireEvent.click(await within(view).findByRole('checkbox', { name: '鲍勃' }))
    fireEvent.click(within(view).getByRole('button', { name: '发送（1）' }))
    expect(await within(view).findByText('bob 已收到这份报告')).toBeTruthy()
    expect(within(view).getByText('已分享')).toBeTruthy()
    cleanup()
    const missing = makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
      shareReport: vi.fn(async () => ({ shared: true as const })),
    })
    dialog(missing)
    const refused = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(refused).getByRole('tab', { name: '工作台内转发' }))
    fireEvent.click(await within(refused).findByRole('checkbox', { name: '鲍勃' }))
    fireEvent.click(within(refused).getByRole('button', { name: '发送（1）' }))
    expect(await within(refused).findByText('工作台转发没有送出，请稍后再试')).toBeTruthy()
    cleanup()
    const failed = makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
      shareReport: vi.fn(async () => { throw new ComplianceForwardError('工作台转发没有送出，请稍后再试', 'gateway-rejected') }),
    })
    dialog(failed)
    const broken = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(broken).getByRole('tab', { name: '工作台内转发' }))
    fireEvent.click(await within(broken).findByRole('checkbox', { name: '鲍勃' }))
    fireEvent.click(within(broken).getByRole('button', { name: '发送（1）' }))
    expect(await within(broken).findByText('工作台转发没有送出，请稍后再试')).toBeTruthy()
    cleanup()
    const offline = makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
      shareReport: vi.fn(async () => { throw new Error('offline') }),
    })
    dialog(offline)
    const dropped = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(dropped).getByRole('tab', { name: '工作台内转发' }))
    fireEvent.click(await within(dropped).findByRole('checkbox', { name: '鲍勃' }))
    fireEvent.click(within(dropped).getByRole('button', { name: '发送（1）' }))
    expect(await within(dropped).findByText('操作没有完成，请稍后重试')).toBeTruthy()
    cleanup()
    const mixed = makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
      shareReport: vi.fn(async () => ({
        shared: true as const,
        results: [
          { name: 'bob', ok: true },
          { name: 'cara', ok: false, reason: 'too_large' as const },
          { name: 'erin', ok: false, reason: 'unknown_user' as const },
          { name: 'dana', ok: false, reason: 'self' as const },
          { name: 'frank', ok: false, reason: 'recipient_unavailable' as const },
          { name: 'gina', ok: false, reason: 'incomplete' as const },
          { name: 'hugh', ok: false, reason: 'rejected' as const },
        ],
      })),
    })
    dialog(mixed)
    const partial = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(partial).getByRole('tab', { name: '工作台内转发' }))
    fireEvent.click(await within(partial).findByRole('checkbox', { name: '鲍勃' }))
    fireEvent.click(within(partial).getByRole('button', { name: '发送（1）' }))
    expect(await within(partial).findByText('bob 已收到这份报告')).toBeTruthy()
    expect(within(partial).getByText('报告或附件过大，未发送')).toBeTruthy()
    expect(within(partial).getByText('erin 不是工作台账号，未发送')).toBeTruthy()
    expect(within(partial).getByText('不能把这份报告转发给自己')).toBeTruthy()
    expect(within(partial).getByText('frank 暂时无法接收，未发送')).toBeTruthy()
    expect(within(partial).getByText('gina 没有收全这份报告，未发送')).toBeTruthy()
    expect(within(partial).getByText('hugh 没有收到这份报告')).toBeTruthy()
    expect(within(partial).queryByText('已分享')).toBeNull()
    cleanup()
    const oversized = makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
      shareReport: vi.fn(async () => { throw new ComplianceForwardError('payload too large SECRET', 'gateway-too-large') }),
    })
    dialog(oversized)
    const blocked = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(blocked).getByRole('tab', { name: '工作台内转发' }))
    fireEvent.click(await within(blocked).findByRole('checkbox', { name: '鲍勃' }))
    fireEvent.click(within(blocked).getByRole('button', { name: '发送（1）' }))
    expect(await within(blocked).findByText('报告或附件过大，未发送')).toBeTruthy()
    expect(blocked.innerHTML).not.toContain('SECRET')
    expect(blocked.innerHTML).not.toContain('payload too large')
  })

  it('disables send when the gateway directory cannot be read', async () => {
    const shareReport = vi.fn()
    const cases: Array<() => Promise<Response>> = [
      async () => {
        const response = new Response('{"users":[]}', { status: 200 })
        response.headers.delete('content-type')
        return response
      },
      async () => new Response('no', { status: 503, headers: { 'content-type': 'application/json' } }),
      async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      async () => new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } }),
      async () => Response.json({ users: 'nope' }),
      async () => Response.json(null),
      async () => Response.json({ users: [null] }),
      async () => Response.json({ users: [{ displayName: '鲍勃' }] }),
      async () => Response.json({ users: [{ name: 'bad name', displayName: '鲍勃' }] }),
      async () => Response.json({ users: [{ name: 'bob', displayName: 1 }] }),
    ]
    for (const respond of cases) {
      vi.stubGlobal('fetch', respond)
      const api = makeApi({
        forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
        shareReport,
      })
      dialog(api)
      const view = await screen.findByRole('dialog', { name: '转发报告' })
      fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
      expect(await within(view).findByText('成员名单暂时无法读取，暂时不能发送')).toBeTruthy()
      expect(within(view).queryByRole('checkbox')).toBeNull()
      expect(within(view).getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
      cleanup()
    }
    vi.stubGlobal('fetch', async () => Response.json({ users: [{ name: 'alice', displayName: '自己' }] }))
    dialog(makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
      shareReport,
    }))
    const onlySelf = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(onlySelf).getByRole('tab', { name: '工作台内转发' }))
    expect(await within(onlySelf).findByText('暂无可选接收人')).toBeTruthy()
    dialog(makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const })),
      shareReport,
    }))
    const missingLogin = (await screen.findAllByRole('dialog', { name: '转发报告' })).at(-1)
    if (missingLogin === undefined) throw new Error('expected a dialog')
    fireEvent.click(within(missingLogin).getByRole('tab', { name: '工作台内转发' }))
    expect(await within(missingLogin).findByText('成员名单暂时无法读取，暂时不能发送')).toBeTruthy()
    expect(shareReport).not.toHaveBeenCalled()
  })

  it('ignores a directory that resolves after the dialog closes', async () => {
    let resolveFetch: (response: Response) => void = () => {}
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => { resolveFetch = resolve }))
    dialog(makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
    }))
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(await within(view).findByText('正在读取')).toBeTruthy()
    cleanup()
    resolveFetch(Response.json({ users: [{ name: 'bob', displayName: '鲍勃' }] }))
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0) }) })
  })

  it('shows the WeCom test line only on the WeCom channel and still delivers the workbench share', async () => {
    const shareReport = vi.fn(async () => ({ shared: true as const }))
    const forwardWecom = vi.fn(async () => ({ sent: true as const, userId: 'demo-member-a', demo: true as const }))
    dialog(makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true, wecomDemo: true,
        wecom: [{ label: '演示成员甲', userId: 'demo-member-a', ready: true }],
        share: [{ accountId: 'acct-4', label: '李四', shared: false }],
      })),
      shareReport, forwardWecom,
    }))
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    expect(within(view).getByText('测试模式：不会发送到企业微信')).toBeTruthy()
    expect(within(view).getByRole('checkbox', { name: '演示成员甲' })).toBeTruthy()
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(within(view).queryByText('测试模式：不会发送到企业微信')).toBeNull()
    expect(within(view).queryByText('测试模式：已模拟发送，未请求企业微信')).toBeNull()
    expect(within(view).getByText('李四').textContent).toBe('李四')
    fireEvent.click(within(view).getByRole('checkbox', { name: '李四' }))
    fireEvent.click(within(view).getByRole('button', { name: '发送（1）' }))
    expect(await within(view).findByText('已分享')).toBeTruthy()
    expect(within(view).queryByText('测试模式：已模拟发送，未请求企业微信')).toBeNull()
    expect(shareReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT, accountId: 'acct-4' })
    expect(forwardWecom).not.toHaveBeenCalled()
    fireEvent.click(within(view).getByRole('tab', { name: '企业微信' }))
    expect(within(view).getByText('测试模式：不会发送到企业微信')).toBeTruthy()
  })

  it('keeps UTF-8 directory names while WeCom test mode is on and does not turn the workbench send into a demo receipt', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      expect(requestUrl(input)).toBe('__gw/directory')
      return Response.json({ users: [
        { name: 'alice', displayName: '自己' },
        { name: 'zhangsan', displayName: '张三' },
        { name: 'user01', displayName: '用户？01' },
      ] })
    })
    const results: readonly ComplianceSharePersonResult[] = [
      { name: 'zhangsan', ok: true },
      { name: 'user01', ok: false, reason: 'unknown_user' },
    ]
    const shareReport = vi.fn(async () => ({ shared: true as const, results }))
    dialog(makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true, wecomDemo: true, gateway: true as const, gatewayUser: 'alice',
        wecom: [{ label: '演示成员甲', userId: 'demo-member-a', ready: true }],
        share: [{ accountId: 'configured', label: '配置账号', shared: false }],
      })),
      shareReport,
    }))
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(within(view).queryByText('测试模式：不会发送到企业微信')).toBeNull()
    const zhang = await within(view).findByRole('checkbox', { name: '张三' })
    expect(within(view).getByText('张三').textContent).toBe('张三')
    expect(within(view).getByText('用户？01').textContent).toBe('用户？01')
    expect(within(view).getByText('张三').textContent?.codePointAt(0)).toBe('张'.codePointAt(0))
    expect(within(view).queryByRole('checkbox', { name: '配置账号' })).toBeNull()
    expect(within(view).queryByRole('checkbox', { name: '自己' })).toBeNull()
    fireEvent.click(zhang)
    fireEvent.click(within(view).getByRole('checkbox', { name: '用户？01' }))
    fireEvent.click(within(view).getByRole('button', { name: '发送（2）' }))
    expect(await within(view).findByText('zhangsan 已收到这份报告')).toBeTruthy()
    expect(within(view).getByText('user01 不是工作台账号，未发送')).toBeTruthy()
    expect(within(view).queryByText('测试模式：已模拟发送，未请求企业微信')).toBeNull()
    expect(shareReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT, recipients: ['zhangsan', 'user01'] })
  })

  it('disables send when the gateway directory fails and does not show a sample person', async () => {
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 503, headers: { 'content-type': 'text/plain' } }))
    const shareReport = vi.fn(async () => ({ shared: true as const }))
    dialog(makeApi({
      forwardOptions: vi.fn(async () => ({
        wecomReady: true, wecomDemo: true, gateway: true as const, gatewayUser: 'alice',
        wecom: [{ label: '演示成员甲', userId: 'demo-member-a', ready: true }],
        share: [{ accountId: 'configured', label: '配置账号', shared: false }],
      })),
      shareReport,
    }))
    const view = await screen.findByRole('dialog', { name: '转发报告' })
    fireEvent.click(within(view).getByRole('tab', { name: '工作台内转发' }))
    expect(await within(view).findByText('成员名单暂时无法读取，暂时不能发送')).toBeTruthy()
    expect(within(view).queryByRole('checkbox')).toBeNull()
    expect(within(view).queryByText('配置账号')).toBeNull()
    expect(within(view).queryByText('测试模式：不会发送到企业微信')).toBeNull()
    expect(within(view).getByRole<HTMLButtonElement>('button', { name: '发送' }).disabled).toBe(true)
    fireEvent.click(within(view).getByRole('button', { name: '发送' }))
    expect(shareReport).not.toHaveBeenCalled()
  })

  it('ignores a directory response that arrives after the dialog closes', async () => {
    let rejectFetch: (error: Error) => void = () => {}
    vi.stubGlobal('fetch', (_input: RequestInfo | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      rejectFetch = reject
      init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) })
    }))
    dialog(makeApi({
      forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [], gateway: true as const, gatewayUser: 'alice' })),
    }))
    await screen.findByRole('dialog', { name: '转发报告' })
    cleanup()
    rejectFetch(new Error('late'))
  })
})
