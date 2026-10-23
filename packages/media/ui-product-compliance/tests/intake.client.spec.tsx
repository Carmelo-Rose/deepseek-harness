// @vitest-environment jsdom
/** Intake admits only a signed-in Taobao browser and starts the pasted links batch. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ComplianceAccount } from '@deepseek-ai/dsh-product-compliance/types'
import { ComplianceActionError, type ComplianceApi } from '../src/client/api.ts'
import { IntakePanel, driveSource } from '../src/client/IntakePanel.tsx'
import { mergeFiles, selectedFiles } from '../src/client/files.ts'
import { SESSION, REPORT, capabilities, makeApi, t } from './fixtures.client.ts'

const ACCOUNT: ComplianceAccount = { state: 'logged-in', nick: '公司账号' }
const LINK = 'https://item.taobao.com/item.htm?id=123'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function renderIntake(api: ComplianceApi, overrides: {
  open?: boolean
  close?: () => void
  openReport?: (id: typeof REPORT) => void
} = {}) {
  const close = overrides.close ?? vi.fn()
  const openReport = overrides.openReport ?? vi.fn()
  const notify = vi.fn()
  const view = render(<IntakePanel sessionId={SESSION} open={overrides.open ?? true} api={api}
    onClose={close} openReport={openReport} notify={notify} t={t} />)
  return { ...view, close, openReport, notify }
}

describe('link intake', () => {
  it('keeps same-named files in distinct product folders', () => {
    const first = new File(['first'], 'a.png')
    const second = new File(['second'], 'a.png')
    Object.defineProperty(first, 'webkitRelativePath', { value: 'P1/主图/a.png' })
    Object.defineProperty(second, 'webkitRelativePath', { value: 'P2/主图/a.png' })
    const files = selectedFiles([first, second])
    expect(mergeFiles(files, [files[0]!]).map(item => item.relativePath)).toEqual(['P1/主图/a.png', 'P2/主图/a.png'])
  })

  it('requires a selected drive root and folder before constructing a source', () => {
    expect(() => driveSource('', { relativePath: '', entries: [] }, 'single')).toThrow('root-required')
    expect(() => driveSource('p', null, 'single')).toThrow('root-required')
    expect(driveSource('p', { relativePath: 'P1', entries: [] }, 'subfolders')).toEqual({ kind: 'drive', rootId: 'p', relativePath: 'P1', grouping: 'subfolders' })
  })

  it('starts the pasted links batch after the shared account is ready', async () => {
    const api = makeApi()
    const { openReport, close } = renderIntake(api)
    await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
    fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: ` ${LINK} \n\n${LINK.replace('123', '456')} ` } })
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(openReport).toHaveBeenCalledWith(REPORT) })
    expect(api.start).toHaveBeenCalledWith(SESSION, {
      source: { kind: 'links', urls: [LINK, LINK.replace('123', '456')] }, partOverrides: [],
    }, expect.any(AbortSignal))
    expect(close).toHaveBeenCalledOnce()
    expect(api.upload).not.toHaveBeenCalled()
    expect(api.prepare).not.toHaveBeenCalled()
  })

  it('keeps starting disabled until the account probe answers', async () => {
    let finish: ((value: ComplianceAccount) => void) | undefined
    const api = makeApi({ account: vi.fn(async () => await new Promise<ComplianceAccount>((resolve) => { finish = resolve })) })
    renderIntake(api)
    expect(screen.getByRole('status').textContent).toContain('正在检查淘宝登录状态')
    fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: LINK } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(true)
    await act(async () => { finish?.(ACCOUNT) })
    await waitFor(() => { expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(false) })
  })

  it.each([
    [{ state: 'logged-out' } as const, '淘宝未登录或登录已失效，先扫码登录再检测', '扫码登录'],
    [{ state: 'busy' } as const, '淘宝浏览器正在被其他人使用（登录或检测中），稍后点刷新', '刷新'],
    [{ state: 'unavailable', reason: 'not-configured' } as const, '检测服务还没配置淘宝浏览器，请联系管理员', '刷新'],
    [{ state: 'unavailable', reason: 'not-running' } as const, '连不上服务机上的淘宝浏览器，请联系管理员启动它', '刷新'],
  ])('explains %j and offers its one next action', async (account, message, action) => {
    const probe = vi.fn<(session: typeof SESSION, signal?: AbortSignal) => Promise<ComplianceAccount>>()
      .mockResolvedValueOnce(account).mockResolvedValue(ACCOUNT)
    const api = makeApi({ account: probe })
    renderIntake(api)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(message)
    fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: LINK } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: action }))
    if (action === '刷新') {
      await waitFor(() => { expect(probe).toHaveBeenCalledTimes(2) })
      await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
      expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(false)
    } else {
      await screen.findByRole('dialog', { name: '登录淘宝（公司共用账号）' })
    }
  })

  it('opens the login window and enables the batch after a successful sign-in', async () => {
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:login') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    try {
      const api = makeApi({
        account: vi.fn().mockResolvedValueOnce({ state: 'logged-out' }).mockResolvedValue(ACCOUNT),
        loginOpen: vi.fn(async () => ({ controlId: 'control' as import('@deepseek-ai/dsh-product-compliance/types').ComplianceControlId })),
        loginFrame: vi.fn(async () => ({ data: new Uint8Array([1]), width: 100, height: 100, hostname: 'login.taobao.com' })),
        loginClose: vi.fn(async () => ACCOUNT),
      })
      renderIntake(api)
      fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: LINK } })
      await screen.findByRole('alert')
      fireEvent.click(screen.getByRole('button', { name: '扫码登录' }))
      await screen.findByRole('img', { name: '淘宝登录页面' })
      fireEvent.click(screen.getByRole('button', { name: '我已登录' }))
      await waitFor(() => { expect(screen.queryByRole('dialog', { name: '登录淘宝（公司共用账号）' })).toBeNull() })
      await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
      expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(false)
      expect(api.loginClose).toHaveBeenCalledOnce()
    } finally {
      if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
      if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    }
  })

  it('reprobes the account when the login window closes without one', async () => {
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:login') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    try {
      const probe = vi.fn<(session: typeof SESSION, signal?: AbortSignal) => Promise<ComplianceAccount>>()
        .mockResolvedValueOnce({ state: 'logged-out' }).mockResolvedValue(ACCOUNT)
      const api = makeApi({
        account: probe,
        loginOpen: vi.fn(async () => ({ controlId: 'control' as import('@deepseek-ai/dsh-product-compliance/types').ComplianceControlId })),
        loginFrame: vi.fn(async () => ({ data: new Uint8Array([1]), width: 100, height: 100, hostname: 'login.taobao.com' })),
        loginClose: vi.fn().mockRejectedValue(new Error('private-release')),
      })
      renderIntake(api)
      await screen.findByRole('alert')
      fireEvent.click(screen.getByRole('button', { name: '扫码登录' }))
      await screen.findByRole('img', { name: '淘宝登录页面' })
      fireEvent.click(screen.getByRole('button', { name: '我已登录' }))
      await waitFor(() => { expect(screen.queryByRole('dialog', { name: '登录淘宝（公司共用账号）' })).toBeNull() })
      await waitFor(() => { expect(probe).toHaveBeenCalledTimes(2) })
      await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
      expect(document.body.textContent).not.toContain('private-release')
    } finally {
      if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
      if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    }
  })

  it('keeps intake closed until opened and retries a failed source probe', async () => {
    const api = makeApi({ capabilities: vi.fn().mockRejectedValueOnce(new Error('private')).mockResolvedValue(capabilities) })
    const props = { sessionId: SESSION, api, onClose: vi.fn(), openReport: vi.fn(), notify: vi.fn(), t }
    const view = render(<IntakePanel {...props} open={false} />)
    expect(api.capabilities).not.toHaveBeenCalled()
    expect(api.account).not.toHaveBeenCalled()
    view.rerender(<IntakePanel {...props} open />)
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(api.capabilities).toHaveBeenCalledTimes(2) })
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(props.onClose).toHaveBeenCalled()
  })

  it('lists this chat history and opens the selected saved result', async () => {
    const api = makeApi({ list: vi.fn(async () => [{ reportId: REPORT, products: 1, findings: 2, state: 'completed' as const }]) })
    const { openReport, close } = renderIntake(api)
    await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
    fireEvent.click(screen.getByText('本次对话的检测报告'))
    fireEvent.click(await screen.findByRole('button', { name: '查看结果' }))
    expect(openReport).toHaveBeenCalledWith(REPORT)
    expect(close).toHaveBeenCalledOnce()
    expect(api.start).not.toHaveBeenCalled()
  })

  it('reports localized start failures without discarding the links', async () => {
    const api = makeApi({ start: vi.fn().mockRejectedValueOnce(new ComplianceActionError('本地提示')).mockRejectedValueOnce(new Error('private')) })
    const { notify } = renderIntake(api)
    await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
    fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: LINK } })
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(notify).toHaveBeenLastCalledWith('本地提示') })
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(notify).toHaveBeenLastCalledWith('操作没有完成，请稍后重试') })
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '商品链接，每行一条' }).value).toBe(LINK)
    expect(notify.mock.calls.flat().join(' ')).not.toContain('private')
  })

  it('admits one start and discards a canceled result that settles late', async () => {
    let finish: ((value: Awaited<ReturnType<ComplianceApi['start']>>) => void) | undefined
    const api = makeApi({ start: vi.fn<ComplianceApi['start']>(async () => await new Promise((resolve) => { finish = resolve })) })
    const { openReport, close } = renderIntake(api)
    await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
    fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: LINK } })
    const button = screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' })
    await act(async () => { button.click(); button.click(); await Promise.resolve() })
    expect(api.start).toHaveBeenCalledOnce()
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await act(async () => { finish?.({ reportId: REPORT, jobId: 'late' }) })
    expect(openReport).not.toHaveBeenCalled()
  })

  it('contains an account probe rejection and offers a refresh', async () => {
    const probe = vi.fn<(session: typeof SESSION, signal?: AbortSignal) => Promise<ComplianceAccount>>()
      .mockRejectedValueOnce(new Error('private')).mockResolvedValue(ACCOUNT)
    const api = makeApi({ account: probe })
    renderIntake(api)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('连不上服务机上的淘宝浏览器，请联系管理员启动它')
    expect(document.body.textContent).not.toContain('private')
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
  })

  it('keeps the start disabled while the link field is empty', async () => {
    renderIntake(makeApi())
    await screen.findByText('淘宝已登录：公司账号（公司共用账号），可以检测')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: '   ' } })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '开始检测' }).disabled).toBe(true)
  })
})
