// @vitest-environment jsdom
/** Remote login input stays ordered, transient, and tied to the acquired lease. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComplianceAccount, ComplianceControlId } from '@deepseek-ai/dsh-product-compliance/types'
import { BrowserLogin, browserPoint } from '../src/client/BrowserLogin.tsx'
import { SESSION, makeApi, t } from './fixtures.client.ts'

const CONTROL = 'control-one' as ComplianceControlId
const ACCOUNT: ComplianceAccount = { state: 'logged-in', nick: '公司账号' }
let createDescriptor: PropertyDescriptor | undefined
let revokeDescriptor: PropertyDescriptor | undefined
let revokeFrame: (url: string) => void

beforeEach(() => {
  createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:private-frame') })
  revokeFrame = vi.fn<(url: string) => void>()
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeFrame })
  vi.stubGlobal('PointerEvent', MouseEvent)
})

afterEach(() => {
  cleanup()
  if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
  else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
  if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
  else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function loginApi() {
  return makeApi({
    account: vi.fn(async () => ACCOUNT),
    loginOpen: vi.fn(async () => ({ controlId: CONTROL })),
    loginFrame: vi.fn(async () => ({ data: new Uint8Array([1]), width: 1280, height: 800, hostname: 'login.taobao.com' })),
    loginInput: vi.fn(async () => ({ ok: true as const })),
    loginClose: vi.fn(async () => ACCOUNT),
  })
}

function renderLogin(api: ReturnType<typeof loginApi>, onDone = vi.fn()) {
  return { onDone, ...render(<BrowserLogin sessionId={SESSION} api={api} onDone={onDone} t={t} />) }
}

describe('shared browser login', () => {
  it('maps a scaled page point and clamps dragging outside the screenshot', () => {
    const bounds = { left: 10, top: 20, width: 640, height: 400 }
    expect(browserPoint({ x: 330, y: 220 }, bounds, { width: 1280, height: 800 })).toEqual({ x: 640, y: 400 })
    expect(browserPoint({ x: 0, y: 500 }, bounds, { width: 1280, height: 800 })).toEqual({ x: 0, y: 799 })
    expect(browserPoint({ x: 0, y: 0 }, { ...bounds, width: 0 }, { width: 1280, height: 800 })).toBeUndefined()
  })

  it('sends pointer actions in order and releases its lease and frame on close', async () => {
    const api = loginApi()
    const { unmount } = renderLogin(api)
    const image = await screen.findByRole('img', { name: '淘宝登录页面' })
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20, width: 640, height: 400, x: 10, y: 20, right: 650, bottom: 420, toJSON: () => ({}) })
    const surface = screen.getByRole('application', { name: '可操作的淘宝登录页面' })
    Object.defineProperties(surface, {
      setPointerCapture: { value: vi.fn() }, hasPointerCapture: { value: () => true }, releasePointerCapture: { value: vi.fn() },
    })
    fireEvent.pointerDown(surface, { clientX: 330, clientY: 220, buttons: 1 })
    fireEvent.pointerMove(surface, { clientX: 340, clientY: 230, buttons: 1 })
    fireEvent.pointerUp(surface, { clientX: 350, clientY: 240, buttons: 0 })
    await waitFor(() => { expect(api.loginInput).toHaveBeenCalledTimes(3) })
    expect(vi.mocked(api.loginInput).mock.calls.map(call => call[2])).toEqual([
      { kind: 'down', x: 640, y: 400 }, { kind: 'move', x: 660, y: 420 }, { kind: 'up', x: 680, y: 440 },
    ])
    unmount()
    expect(api.loginClose).toHaveBeenCalledWith(SESSION, CONTROL)
    expect(revokeFrame).toHaveBeenCalledWith('blob:private-frame')
    expect(api.upload).not.toHaveBeenCalled()
  })

  it('clears private text immediately and does not echo a failed input value', async () => {
    const sentinel = 'private-password-sentinel'
    const api = loginApi()
    vi.mocked(api.loginInput).mockRejectedValue(new Error(sentinel))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    renderLogin(api)
    await screen.findByRole('img', { name: '淘宝登录页面' })
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: '向淘宝页面输入文字' })
    fireEvent.change(field, { target: { value: sentinel } })
    fireEvent.click(screen.getByRole('button', { name: '输入到页面' }))
    expect(field.value).toBe('')
    await screen.findByRole('alert')
    expect(document.body.textContent).not.toContain(sentinel)
    expect(log.mock.calls.flat().join(' ')).not.toContain(sentinel)
    expect(api.upload).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
  })

  it('waits for the login lease to close before reporting the account', async () => {
    const api = loginApi()
    let finishClose: (() => void) | undefined
    vi.mocked(api.loginClose).mockImplementation(async () => {
      await new Promise<void>((resolve) => { finishClose = resolve })
      return ACCOUNT
    })
    const { onDone } = renderLogin(api)
    await screen.findByRole('img', { name: '淘宝登录页面' })
    fireEvent.click(screen.getByRole('button', { name: '我已登录' }))
    await waitFor(() => { expect(api.loginClose).toHaveBeenCalledOnce() })
    expect(onDone).not.toHaveBeenCalled()
    expect(api.resume).not.toHaveBeenCalled()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '我已登录' }).disabled).toBe(true)
    if (finishClose === undefined) throw new Error('close did not start')
    finishClose()
    await waitFor(() => { expect(onDone).toHaveBeenCalledWith(ACCOUNT) })
    expect(api.resume).not.toHaveBeenCalled()
  })

  it('settles the current input and drops queued dragging before closing', async () => {
    const api = loginApi()
    let finishInput: (() => void) | undefined
    vi.mocked(api.loginInput).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finishInput = resolve })
      return { ok: true }
    })
    const { onDone } = renderLogin(api)
    const image = await screen.findByRole('img', { name: '淘宝登录页面' })
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 1280, height: 800, x: 0, y: 0, right: 1280, bottom: 800, toJSON: () => ({}) })
    const surface = screen.getByRole('application', { name: '可操作的淘宝登录页面' })
    Object.defineProperty(surface, 'setPointerCapture', { value: vi.fn() })
    fireEvent.pointerDown(surface, { clientX: 10, clientY: 20, buttons: 1 })
    fireEvent.pointerMove(surface, { clientX: 20, clientY: 30, buttons: 1 })
    fireEvent.pointerMove(surface, { clientX: 30, clientY: 40, buttons: 1 })
    fireEvent.click(screen.getByRole('button', { name: '我已登录' }))
    expect(api.loginInput).toHaveBeenCalledOnce()
    expect(api.loginClose).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
    fireEvent.keyDown(surface, { key: 'a' })
    if (finishInput === undefined) throw new Error('input did not begin')
    finishInput()
    await waitFor(() => { expect(onDone).toHaveBeenCalledWith(ACCOUNT) })
    expect(api.loginInput).toHaveBeenCalledOnce()
    expect(api.loginClose).toHaveBeenCalledOnce()
  })

  it('reports an unknown account when closing the login lease fails without leaking details', async () => {
    const api = loginApi()
    vi.mocked(api.loginClose).mockRejectedValueOnce(new Error('private-release-details'))
    const { onDone } = renderLogin(api)
    await screen.findByRole('img', { name: '淘宝登录页面' })
    fireEvent.click(screen.getByRole('button', { name: '我已登录' }))
    await waitFor(() => { expect(onDone).toHaveBeenCalledWith(undefined) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.body.textContent).not.toContain('private-release-details')
  })

  it('routes keyboard navigation and Chinese clipboard text without intercepting native paste', async () => {
    const api = loginApi()
    renderLogin(api)
    await screen.findByRole('img', { name: '淘宝登录页面' })
    const surface = screen.getByRole('application', { name: '可操作的淘宝登录页面' })
    fireEvent.keyDown(surface, { key: 'Shift', shiftKey: true })
    fireEvent.keyDown(surface, { key: 'Process', isComposing: true })
    fireEvent.keyDown(surface, { key: 'v', ctrlKey: true })
    fireEvent.keyDown(surface, { key: 'Tab', shiftKey: true })
    fireEvent.keyDown(surface, { key: 'a', ctrlKey: true })
    fireEvent.paste(surface, { clipboardData: { getData: () => '名创优品' } })
    fireEvent.keyDown(surface, { key: '1' })
    fireEvent.wheel(surface, { deltaX: 0, deltaY: 60 })
    await waitFor(() => { expect(api.loginInput).toHaveBeenCalledTimes(5) })
    expect(vi.mocked(api.loginInput).mock.calls.map(call => call[2])).toEqual([
      { kind: 'key', key: 'Shift+Tab' }, { kind: 'key', key: 'Control+a' },
      { kind: 'text', text: '名创优品' }, { kind: 'text', text: '1' }, { kind: 'wheel', deltaX: 0, deltaY: 60 },
    ])
    expect(api.upload).not.toHaveBeenCalled()
  })

  it('does not fetch private frames while the browser tab is hidden', async () => {
    const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const api = loginApi()
    renderLogin(api)
    await act(async () => { await Promise.resolve() })
    expect(api.loginFrame).not.toHaveBeenCalled()
    visibility.mockReturnValue(false)
    fireEvent(document, new Event('visibilitychange'))
    await screen.findByRole('img', { name: '淘宝登录页面' })
    expect(api.loginFrame).toHaveBeenCalledOnce()
  })

  it('releases a late acquisition after the login window has already closed', async () => {
    const api = loginApi()
    let acquired: ((value: { controlId: ComplianceControlId }) => void) | undefined
    vi.mocked(api.loginOpen).mockImplementation(async () => await new Promise<{ controlId: ComplianceControlId }>((resolve) => {
      acquired = resolve
    }))
    const { unmount } = renderLogin(api)
    unmount()
    if (acquired === undefined) throw new Error('acquisition did not start')
    acquired({ controlId: CONTROL })
    await waitFor(() => { expect(api.loginClose).toHaveBeenCalledWith(SESSION, CONTROL) })
    expect(api.loginFrame).not.toHaveBeenCalled()
  })

  it('lets the user close a failed acquisition without reporting a signed-in account', async () => {
    const api = loginApi()
    vi.mocked(api.loginOpen).mockRejectedValue(new Error('private'))
    const { onDone } = renderLogin(api)
    await screen.findByRole('alert')
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(onDone).toHaveBeenCalledWith(undefined)
    expect(api.loginClose).not.toHaveBeenCalled()
  })

  it('keeps hidden in-flight frames private and contains subsequent refresh and cleanup failures', async () => {
    const api = loginApi()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    let frame: ((value: Awaited<ReturnType<typeof api.loginFrame>>) => void) | undefined
    vi.mocked(api.loginFrame).mockImplementationOnce(async () => await new Promise((resolve) => { frame = resolve }))
    const view = renderLogin(api)
    await waitFor(() => { expect(frame).toBeTypeOf('function') })
    fireEvent(document, new Event('visibilitychange'))
    expect(api.loginFrame).toHaveBeenCalledOnce()
    hidden.mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
    await act(async () => { frame?.({ data: new Uint8Array([1]), width: 100, height: 100, hostname: 'taobao.com' }) })
    expect(screen.queryByRole('img')).toBeNull()
    hidden.mockReturnValue(false)
    fireEvent(document, new Event('visibilitychange'))
    await screen.findByRole('img')
    vi.mocked(api.loginFrame).mockRejectedValueOnce(new Error('private-frame'))
    fireEvent(document, new Event('visibilitychange'))
    await screen.findByRole('alert')
    vi.mocked(api.loginClose).mockRejectedValueOnce(new Error('private-release'))
    view.unmount()
    await act(async () => { await Promise.resolve() })
  })

  it('supports pointer cancel, empty paste, command modifiers, and direct Chinese input', async () => {
    const api = loginApi()
    const { onDone } = renderLogin(api)
    const image = await screen.findByRole('img')
    const surface = screen.getByRole('application')
    Object.defineProperties(surface, { setPointerCapture: { value: vi.fn() }, hasPointerCapture: { value: () => false } })
    fireEvent.pointerDown(surface, { clientX: 0, clientY: 0 })
    fireEvent.pointerMove(surface, { clientX: 0, clientY: 0, buttons: 0 })
    fireEvent.pointerCancel(surface, { clientX: 0, clientY: 0 })
    fireEvent.pointerUp(surface, { clientX: 0, clientY: 0 })
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, toJSON: () => ({}) })
    fireEvent.pointerCancel(surface, { clientX: 5, clientY: 5 })
    fireEvent.pointerMove(surface, { clientX: 0, clientY: 0, buttons: 0 })
    fireEvent.pointerUp(surface, { clientX: 5, clientY: 5 })
    fireEvent.paste(surface, { clipboardData: { getData: () => '' } })
    fireEvent.keyDown(surface, { key: 'v', metaKey: true })
    fireEvent.keyDown(surface, { key: 'ArrowLeft', metaKey: true, altKey: true })
    const field = screen.getByRole<HTMLInputElement>('textbox')
    fireEvent.click(screen.getByRole('button', { name: '输入到页面' }))
    fireEvent.keyDown(field, { key: 'a' })
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    fireEvent.change(field, { target: { value: '中文' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => { expect(api.loginInput).toHaveBeenCalledTimes(4) })
    expect(vi.mocked(api.loginInput).mock.calls.map(call => call[2])).toEqual([
      { kind: 'up', x: 64, y: 40 }, { kind: 'up', x: 64, y: 40 }, { kind: 'key', key: 'Meta+Alt+ArrowLeft' }, { kind: 'text', text: '中文' },
    ])
    expect(field.value).toBe('')
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[1]!)
    await waitFor(() => { expect(onDone).toHaveBeenCalledWith(ACCOUNT) })
  })

  it('replaces frame URLs on polling and drops input failures after closing', async () => {
    const api = loginApi()
    const { onDone } = renderLogin(api)
    await screen.findByRole('img')
    vi.useFakeTimers()
    try {
      fireEvent(document, new Event('visibilitychange'))
      await act(async () => { await Promise.resolve() })
      await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
      expect(api.loginFrame).toHaveBeenCalledTimes(3)
      expect(revokeFrame).toHaveBeenCalled()
      let rejectInput: ((reason: Error) => void) | undefined
      vi.mocked(api.loginInput).mockImplementationOnce(async () => await new Promise((_resolve, reject) => { rejectInput = reject }))
      fireEvent.keyDown(screen.getByRole('application'), { key: 'a' })
      fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
      fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
      await act(async () => { rejectInput?.(new Error('private-input')) })
      expect(onDone).toHaveBeenCalledOnce()
      expect(screen.queryByRole('alert')).toBeNull()
    } finally { vi.useRealTimers() }
  })

  it.each(['loginOpen', 'loginFrame'] as const)('contains %s rejection after its window is removed', async (operation) => {
    const api = loginApi()
    let reject: ((reason: Error) => void) | undefined
    if (operation === 'loginOpen') vi.mocked(api.loginOpen).mockImplementationOnce(async () => await new Promise((_resolve, failure) => { reject = failure }))
    else vi.mocked(api.loginFrame).mockImplementationOnce(async () => await new Promise((_resolve, failure) => { reject = failure }))
    const view = renderLogin(api)
    await waitFor(() => { expect(reject).toBeTypeOf('function') })
    view.unmount()
    await act(async () => { reject?.(new Error('late-private-error')) })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('closes its lease once and reports the account', async () => {
    const api = loginApi()
    const { onDone } = renderLogin(api)
    await screen.findByRole('img')
    fireEvent.click(screen.getByRole('button', { name: '我已登录' }))
    await waitFor(() => { expect(onDone).toHaveBeenCalledWith(ACCOUNT) })
    expect(api.loginClose).toHaveBeenCalledOnce()
  })
})
