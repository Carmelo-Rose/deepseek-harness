// @vitest-environment jsdom
/** The request entry stays hidden until the host says it is configured, then keeps the form on failure. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { FeatureRequestEntry, type FeatureRequestProps } from '../src/client/FeatureRequest.tsx'
import { en, zh, type FeatureRequestKey } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function props(copy: Record<FeatureRequestKey, string>, wide = true): FeatureRequestProps {
  return { ...({} as GlobalStandardProps), wide, t: key => copy[key as FeatureRequestKey] }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

async function shown(copy = en, wide = true): Promise<void> {
  render(<FeatureRequestEntry {...props(copy, wide)} />)
  expect(await screen.findByRole('button', { name: copy.entry })).toBeTruthy()
}

function openForm(): void {
  fireEvent.click(screen.getByRole('button', { name: en.entry }))
}

function fill(): void {
  fireEvent.change(screen.getByLabelText(en.title), { target: { value: '导出' } })
  fireEvent.change(screen.getByLabelText(en.description), { target: { value: '请加一个导出' } })
}

it('stays hidden when the route is missing, refuses, or is not configured', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
  const { unmount } = render(<FeatureRequestEntry {...props(en)} />)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('button', { name: en.entry })).toBeNull()
  unmount()

  vi.stubGlobal('fetch', vi.fn(async () => json({ available: false }, 500)))
  render(<FeatureRequestEntry {...props(en)} />)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('button', { name: en.entry })).toBeNull()

  vi.stubGlobal('fetch', vi.fn(async () => json({ available: false })))
  render(<FeatureRequestEntry {...props(zh)} />)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('button', { name: zh.entry })).toBeNull()

  vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 200 })))
  render(<FeatureRequestEntry {...props(en)} />)
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByRole('button', { name: en.entry })).toBeNull()
  expect(error).not.toHaveBeenCalled()
})

it('ignores a late status after the entry unmounts', async () => {
  let resolveStatus: (response: Response) => void = () => {}
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolveStatus = resolve })))
  const view = render(<FeatureRequestEntry {...props(en)} />)
  view.unmount()
  await act(async () => { resolveStatus(json({ available: true })) })
  expect(screen.queryByRole('button')).toBeNull()
})

it.each([en, zh])('shows a quiet row in the wide column (%s)', async (copy) => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ available: true })))
  await shown(copy)
  expect(screen.getByRole('button', { name: copy.entry }).textContent).toContain(copy.entry)
})

it('keeps an icon and a tooltip label in the rail', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ available: true })))
  await shown(en, false)
  const trigger = screen.getByRole('button', { name: en.entry })
  expect(trigger.getAttribute('aria-label')).toBe(en.entry)
  expect(trigger.querySelector('[class*="label"]')).toBeNull()
})

it('asks for a title and a description before sending, and rejects a long or unusable image locally', async () => {
  const fetchMock = vi.fn(async () => json({ available: true }))
  vi.stubGlobal('fetch', fetchMock)
  await shown()
  openForm()
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  expect(await screen.findByRole('alert')).toHaveTextContent(en.invalid)
  expect(fetchMock).toHaveBeenCalledTimes(1)

  fireEvent.change(screen.getByLabelText(en.title), { target: { value: 'a'.repeat(121) } })
  fireEvent.change(screen.getByLabelText(en.description), { target: { value: 'body' } })
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  expect(screen.getByRole('alert')).toHaveTextContent(en.tooLong)

  fireEvent.change(screen.getByLabelText(en.title), { target: { value: '导出' } })
  const wrong = new File(['x'], 'notes.txt', { type: 'text/plain' })
  fireEvent.change(screen.getByLabelText(en.screenshot), { target: { files: [wrong] } })
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  expect(screen.getByRole('alert')).toHaveTextContent(en.screenshotRejected)

  const huge = new File([new Uint8Array(2_000_001)], 'big.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText(en.screenshot), { target: { files: [huge] } })
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  expect(screen.getByRole('alert')).toHaveTextContent(en.screenshotRejected)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('shows the exact receipt and no link, then restores an empty form', async () => {
  window.history.pushState({}, '', '/chat')
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '__gw/whoami') return json({ name: 'ada', displayName: 'Ada' })
    if (init?.method === 'POST') return json({ ok: true, html_url: 'https://github.com/o/r/issues/9' })
    return json({ available: true })
  })
  vi.stubGlobal('fetch', fetchMock)
  await shown()
  openForm()
  fill()
  const shot = new File([Uint8Array.from([1, 2, 3])], 'shot.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText(en.screenshot), { target: { files: [shot] } })
  expect(screen.getByText('shot.png')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.removeScreenshot }))
  expect(screen.queryByText('shot.png')).toBeNull()
  fireEvent.change(screen.getByLabelText(en.screenshot), { target: { files: [shot] } })
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  expect(await screen.findByText(en.success)).toBeTruthy()
  expect(screen.queryByRole('link')).toBeNull()
  expect(document.body.textContent).not.toContain('github.com')
  expect(document.body.textContent).not.toContain('#9')
  const post = fetchMock.mock.calls.find(call => call[1]?.method === 'POST')
  const body = JSON.parse(String(post?.[1]?.body)) as { page: string; submitterName: string; screenshot: { data: string } }
  expect(body.page).toBe('/chat')
  expect(body.submitterName).toBe('ada')
  expect(body.screenshot.data).not.toContain('data:')
  fireEvent.click(screen.getAllByRole('button', { name: en.close })[0]!)
  openForm()
  expect(screen.getByLabelText(en.title)).toHaveValue('')
  expect(screen.queryByText(en.success)).toBeNull()
})

it.each([
  ['invalid', en.invalid],
  ['screenshot', en.screenshotFailed],
  ['unreachable', en.unreachable],
  ['unauthorized', en.failed],
  [undefined, en.failed],
] as const)('keeps the draft when the route answers %s', async (code, notice) => {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '__gw/whoami') return json({ name: 'ada', displayName: 'Ada' })
    if (init?.method === 'POST') return json(code === undefined ? { ok: false } : { ok: false, code })
    return json({ available: true })
  }))
  await shown()
  openForm()
  fill()
  const shot = new File(['png'], 'shot.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText(en.screenshot), { target: { files: [shot] } })
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  expect(await screen.findByRole('alert')).toHaveTextContent(notice)
  expect(screen.getByLabelText(en.title)).toHaveValue('导出')
  expect(screen.getByLabelText(en.description)).toHaveValue('请加一个导出')
  expect(screen.getByText('shot.png')).toBeTruthy()
  expect(screen.getByLabelText(en.title)).not.toBeDisabled()
})

it('sends anyway when the gateway name cannot be read', async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '__gw/whoami') throw new Error('no gateway')
    if (init?.method === 'POST') return json({ ok: false, code: 'forbidden' })
    return json({ available: true })
  })
  vi.stubGlobal('fetch', fetchMock)
  await shown()
  openForm()
  fill()
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  expect(await screen.findByRole('alert')).toHaveTextContent(en.failed)
  const post = fetchMock.mock.calls.find(call => call[1]?.method === 'POST')
  const body = JSON.parse(String(post?.[1]?.body)) as { submitterName: string; submitterDisplayName: string }
  expect(body).toMatchObject({ submitterName: '', submitterDisplayName: '' })
})

it('records an empty name when whoami is not a person', async () => {
  for (const whoami of [
    { status: 500, body: {} },
    { status: 200, body: null },
    { status: 200, body: { name: 1, displayName: 'Ada' } },
  ]) {
    cleanup()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '__gw/whoami') return json(whoami.body, whoami.status)
      if (init?.method === 'POST') return json({ ok: true })
      return json({ available: true })
    })
    vi.stubGlobal('fetch', fetchMock)
    await shown()
    openForm()
    fill()
    fireEvent.click(screen.getByRole('button', { name: en.submit }))
    expect(await screen.findByText(en.success)).toBeTruthy()
  }
})

it('shows a network notice when the submit itself fails, and ignores a second submit', async () => {
  let release: (response: Response) => void = () => {}
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url === '__gw/whoami') return new Promise<Response>((resolve) => { release = resolve })
    if (init?.method === 'POST') return Promise.reject(new Error('offline'))
    return Promise.resolve(json({ available: true }))
  })
  vi.stubGlobal('fetch', fetchMock)
  await shown()
  openForm()
  fill()
  const form = document.querySelector('form')
  if (form === null) throw new Error('the dialog rendered no form')
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(fetchMock.mock.calls.filter(call => call[0] === '__gw/whoami')).toHaveLength(1)
  await act(async () => { release(json({ name: 'ada', displayName: 'Ada' })) })
  expect(await screen.findByRole('alert')).toHaveTextContent(en.unreachable)
})

it('drops a response that arrives after the dialog closes', async () => {
  let release: (response: Response) => void = () => {}
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    if (url === '__gw/whoami') return new Promise<Response>((resolve) => { release = resolve })
    return Promise.resolve(json({ available: true }))
  }))
  await shown()
  openForm()
  fill()
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  await act(async () => { release(json({ name: 'ada', displayName: 'Ada' })) })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('reports an unreadable screenshot without clearing the draft', async () => {
  const control: { mode: 'text' | 'number' | 'error' | 'empty-error'; result: string | number; error: Error | null } = {
    mode: 'text', result: 'aaaa', error: null,
  }
  class ControlledReader {
    result: unknown = null
    error: Error | null = null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    readAsDataURL(): void {
      this.result = control.result
      this.error = control.error
      if (control.mode === 'error' || control.mode === 'empty-error') this.onerror?.()
      else this.onload?.()
    }
  }
  vi.stubGlobal('FileReader', ControlledReader)
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '__gw/whoami') return json({ name: '', displayName: '' })
    if (init?.method === 'POST') return json({ ok: true })
    return json({ available: true })
  })
  vi.stubGlobal('fetch', fetchMock)
  await shown()
  openForm()
  fill()
  const shot = new File(['png'], 'shot.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText(en.screenshot), { target: { files: [shot] } })
  fireEvent.click(screen.getByRole('button', { name: en.submit }))
  expect(await screen.findByText(en.success)).toBeTruthy()
  const post = fetchMock.mock.calls.find(call => call[1]?.method === 'POST')
  const filed = JSON.parse(String(post?.[1]?.body)) as { screenshot: { data: string } }
  expect(filed.screenshot.data).toBe('aaaa')

  for (const mode of ['number', 'error', 'empty-error'] as const) {
    cleanup()
    control.mode = mode
    control.result = 1
    control.error = mode === 'error' ? new Error('boom') : null
    vi.stubGlobal('FileReader', ControlledReader)
    vi.stubGlobal('fetch', fetchMock)
    await shown()
    openForm()
    fill()
    fireEvent.change(screen.getByLabelText(en.screenshot), { target: { files: [shot] } })
    fireEvent.click(screen.getByRole('button', { name: en.submit }))
    expect(await screen.findByRole('alert')).toHaveTextContent(en.unreachable)
    expect(screen.getByLabelText(en.title)).toHaveValue('导出')
  }
})
