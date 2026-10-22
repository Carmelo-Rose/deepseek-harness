// @vitest-environment jsdom
/** Remote login input stays ordered, transient, and tied to the acquired lease. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComplianceControlId } from '@deepseek-ai/dsh-product-compliance/types'
import { BrowserLogin, browserPoint } from '../src/client/BrowserLogin.tsx'
import { REPORT, SESSION, makeApi, t } from './fixtures.client.ts'

const CONTROL = 'control-one' as ComplianceControlId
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
    takeControl: vi.fn(async () => ({ controlId: CONTROL })),
    browserFrame: vi.fn(async () => ({ data: new Uint8Array([1]), width: 1280, height: 800, hostname: 'login.taobao.com' })),
    browserInput: vi.fn(async () => ({ ok: true as const })),
    releaseControl: vi.fn(async () => ({ ok: true as const })),
  })
}

describe('private browser login', () => {
  it('maps a scaled page point and clamps dragging outside the screenshot', () => {
    const bounds = { left: 10, top: 20, width: 640, height: 400 }
    expect(browserPoint({ x: 330, y: 220 }, bounds, { width: 1280, height: 800 })).toEqual({ x: 640, y: 400 })
    expect(browserPoint({ x: 0, y: 500 }, bounds, { width: 1280, height: 800 })).toEqual({ x: 0, y: 799 })
    expect(browserPoint({ x: 0, y: 0 }, { ...bounds, width: 0 }, { width: 1280, height: 800 })).toBeUndefined()
  })

  it('sends pointer actions in order and releases its lease and frame on close', async () => {
    const api = loginApi()
    const { unmount } = render(<BrowserLogin sessionId={SESSION} reportId={REPORT} api={api}
      onClose={vi.fn()} onContinue={vi.fn()} t={t} />)
    const image = await screen.findByRole('img', { name: '淘宝登录页面' })
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20, width: 640, height: 400, x: 10, y: 20, right: 650, bottom: 420, toJSON: () => ({}) })
    const surface = screen.getByRole('application', { name: '可操作的淘宝登录页面' })
    Object.defineProperties(surface, {
      setPointerCapture: { value: vi.fn() }, hasPointerCapture: { value: () => true }, releasePointerCapture: { value: vi.fn() },
    })
    fireEvent.pointerDown(surface, { clientX: 330, clientY: 220, buttons: 1 })
    fireEvent.pointerMove(surface, { clientX: 340, clientY: 230, buttons: 1 })
    fireEvent.pointerUp(surface, { clientX: 350, clientY: 240, buttons: 0 })
    await waitFor(() => { expect(api.browserInput).toHaveBeenCalledTimes(3) })
    expect(vi.mocked(api.browserInput).mock.calls.map(call => call[1].action)).toEqual([
      { kind: 'down', x: 640, y: 400 }, { kind: 'move', x: 660, y: 420 }, { kind: 'up', x: 680, y: 440 },
    ])
    unmount()
    expect(api.releaseControl).toHaveBeenCalledWith(SESSION, { reportId: REPORT, controlId: CONTROL })
    expect(revokeFrame).toHaveBeenCalledWith('blob:private-frame')
    expect(api.upload).not.toHaveBeenCalled()
  })

  it('clears private text immediately and does not echo a failed input value', async () => {
    const sentinel = 'private-password-sentinel'
    const api = loginApi()
    vi.mocked(api.browserInput).mockRejectedValue(new Error(sentinel))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<BrowserLogin sessionId={SESSION} reportId={REPORT} api={api} onClose={vi.fn()} onContinue={vi.fn()} t={t} />)
    await screen.findByRole('img', { name: '淘宝登录页面' })
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: '向远程页面输入文字' })
    fireEvent.change(field, { target: { value: sentinel } })
    fireEvent.click(screen.getByRole('button', { name: '输入到页面' }))
    expect(field.value).toBe('')
    await screen.findByRole('alert')
    expect(document.body.textContent).not.toContain(sentinel)
    expect(log.mock.calls.flat().join(' ')).not.toContain(sentinel)
    expect(api.upload).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
  })

  it('waits for control release before allowing the report to continue', async () => {
    const api = loginApi()
    let finishRelease: (() => void) | undefined
    vi.mocked(api.releaseControl).mockImplementation(async () => {
      await new Promise<void>((resolve) => { finishRelease = resolve })
      return { ok: true }
    })
    const onContinue = vi.fn(() => { void api.resume(SESSION, { reportId: REPORT }) })
    render(<BrowserLogin sessionId={SESSION} reportId={REPORT} api={api} onClose={vi.fn()} onContinue={onContinue} t={t} />)
    await screen.findByRole('img', { name: '淘宝登录页面' })
    fireEvent.click(screen.getByRole('button', { name: '已完成验证，继续检测' }))
    await waitFor(() => { expect(api.releaseControl).toHaveBeenCalledOnce() })
    expect(onContinue).not.toHaveBeenCalled()
    expect(api.resume).not.toHaveBeenCalled()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '已完成验证，继续检测' }).disabled).toBe(true)
    if (finishRelease === undefined) throw new Error('release did not start')
    finishRelease()
    await waitFor(() => { expect(onContinue).toHaveBeenCalledOnce() })
    expect(api.resume).toHaveBeenCalledWith(SESSION, { reportId: REPORT })
  })

  it('settles the current input and drops queued dragging before releasing for collection', async () => {
    const api = loginApi()
    let finishInput: (() => void) | undefined
    vi.mocked(api.browserInput).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finishInput = resolve })
      return { ok: true }
    })
    const onContinue = vi.fn()
    render(<BrowserLogin sessionId={SESSION} reportId={REPORT} api={api} onClose={vi.fn()} onContinue={onContinue} t={t} />)
    const image = await screen.findByRole('img', { name: '淘宝登录页面' })
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 1280, height: 800, x: 0, y: 0, right: 1280, bottom: 800, toJSON: () => ({}) })
    const surface = screen.getByRole('application', { name: '可操作的淘宝登录页面' })
    Object.defineProperty(surface, 'setPointerCapture', { value: vi.fn() })
    fireEvent.pointerDown(surface, { clientX: 10, clientY: 20, buttons: 1 })
    fireEvent.pointerMove(surface, { clientX: 20, clientY: 30, buttons: 1 })
    fireEvent.pointerMove(surface, { clientX: 30, clientY: 40, buttons: 1 })
    fireEvent.click(screen.getByRole('button', { name: '已完成验证，继续检测' }))
    expect(api.browserInput).toHaveBeenCalledOnce()
    expect(api.releaseControl).not.toHaveBeenCalled()
    expect(onContinue).not.toHaveBeenCalled()
    fireEvent.keyDown(surface, { key: 'a' })
    if (finishInput === undefined) throw new Error('input did not begin')
    finishInput()
    await waitFor(() => { expect(onContinue).toHaveBeenCalledOnce() })
    expect(api.browserInput).toHaveBeenCalledOnce()
    expect(api.releaseControl).toHaveBeenCalledOnce()
  })

  it('keeps collection paused when release fails, then permits an explicit retry', async () => {
    const api = loginApi()
    vi.mocked(api.releaseControl).mockRejectedValueOnce(new Error('private-release-details'))
    const onContinue = vi.fn()
    render(<BrowserLogin sessionId={SESSION} reportId={REPORT} api={api} onClose={vi.fn()} onContinue={onContinue} t={t} />)
    await screen.findByRole('img', { name: '淘宝登录页面' })
    fireEvent.click(screen.getByRole('button', { name: '已完成验证，继续检测' }))
    await screen.findByRole('alert')
    expect(onContinue).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toContain('private-release-details')
    fireEvent.click(screen.getByRole('button', { name: '已完成验证，继续检测' }))
    await waitFor(() => { expect(onContinue).toHaveBeenCalledOnce() })
    expect(api.releaseControl).toHaveBeenCalledTimes(2)
  })

  it('routes keyboard navigation and Chinese clipboard text without intercepting native paste', async () => {
    const api = loginApi()
    render(<BrowserLogin sessionId={SESSION} reportId={REPORT} api={api} onClose={vi.fn()} onContinue={vi.fn()} t={t} />)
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
    await waitFor(() => { expect(api.browserInput).toHaveBeenCalledTimes(5) })
    expect(vi.mocked(api.browserInput).mock.calls.map(call => call[1].action)).toEqual([
      { kind: 'key', key: 'Shift+Tab' }, { kind: 'key', key: 'Control+a' },
      { kind: 'text', text: '名创优品' }, { kind: 'text', text: '1' }, { kind: 'wheel', deltaX: 0, deltaY: 60 },
    ])
    expect(api.upload).not.toHaveBeenCalled()
  })

  it('does not fetch private frames while the browser tab is hidden', async () => {
    const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const api = loginApi()
    render(<BrowserLogin sessionId={SESSION} reportId={REPORT} api={api} onClose={vi.fn()} onContinue={vi.fn()} t={t} />)
    await act(async () => { await Promise.resolve() })
    expect(api.browserFrame).not.toHaveBeenCalled()
    visibility.mockReturnValue(false)
    fireEvent(document, new Event('visibilitychange'))
    await screen.findByRole('img', { name: '淘宝登录页面' })
    expect(api.browserFrame).toHaveBeenCalledOnce()
  })

  it('releases a late acquisition after the login window has already closed', async () => {
    const api = loginApi()
    let acquired: ((value: { controlId: ComplianceControlId }) => void) | undefined
    vi.mocked(api.takeControl).mockImplementation(async () => await new Promise<{ controlId: ComplianceControlId }>((resolve) => {
      acquired = resolve
    }))
    const { unmount } = render(<BrowserLogin sessionId={SESSION} reportId={REPORT} api={api}
      onClose={vi.fn()} onContinue={vi.fn()} t={t} />)
    unmount()
    if (acquired === undefined) throw new Error('acquisition did not start')
    acquired({ controlId: CONTROL })
    await waitFor(() => { expect(api.releaseControl).toHaveBeenCalledWith(SESSION, { reportId: REPORT, controlId: CONTROL }) })
    expect(api.browserFrame).not.toHaveBeenCalled()
  })
})
