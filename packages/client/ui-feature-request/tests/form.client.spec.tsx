// @vitest-environment jsdom
/** Slot-rendered feature request copy, draft recovery, and duplicate-click behavior. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply, inject } from '../src/client/index.ts'
import { en, zh } from '../src/client/locales.ts'

usePinnedBrowserLanguages('zh-CN')
const runtimes: SlotTestRuntime[] = []
afterEach(async () => {
  cleanup()
  for (const runtime of runtimes) await runtime.dispose()
  runtimes.length = 0
  vi.restoreAllMocks()
})

async function bench(enabled = true, language: 'zh' | 'en' = 'zh') {
  const calls: { url: string; body: unknown }[] = []
  let reply: () => Response = () => Response.json({ ok: false, code: 'upstream' }, { status: 502 })
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    if (String(url) === 'api/feature-requests/availability') {
      return Promise.resolve(Response.json({ enabled, titleLimit: 200, descriptionLimit: 10000, timeoutMs: 15000 }))
    }
    if (String(url) !== 'api/feature-requests/submit') return Promise.reject(new Error('denied external fixture request'))
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
    return Promise.resolve(reply())
  })
  const runtime = await SlotTestRuntime.create()
  runtimes.push(runtime)
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale(language)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({
    'sidebar.footer.action': { kind: 'list', scope: 'root' },
    'shell.overlay': { kind: 'list', scope: 'root' },
  })
  await runtime.mount({ inject: [...inject], apply })
  const footer = runtime.renderSlot('sidebar.footer.action', { wide: true })
  runtime.renderSlot('shell.overlay', {})
  await act(async () => { await Promise.resolve() })
  return { runtime, footer, calls, locale, reply: (value: () => Response) => { reply = value } }
}

describe('feature request form', () => {
  it.each(['zh', 'en'] as const)('pins accessible copy in %s and keeps the collapsed entry usable', async (language) => {
    const { footer } = await bench(true, language)
    const copy = language === 'zh' ? zh : en
    await waitFor(() => { expect(screen.getByRole('button', { name: copy.entry })).toBeTruthy() })
    footer.update({ wide: false })
    const trigger = screen.getByRole('button', { name: copy.entry })
    expect(trigger.textContent).toBe('')
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: copy.entry })
    expect(dialog.parentElement).toBe(document.body.lastElementChild)
    expect([screen.getByLabelText(copy.title).getAttribute('maxLength'),
      screen.getByLabelText(copy.description).getAttribute('maxLength')]).toEqual(['200', '10000'])
    expect(screen.getByText(copy.disclosure)).toBeTruthy()
    expect(screen.getByRole('button', { name: copy.submit }).hasAttribute('disabled')).toBe(true)
    expect([zh.entry, zh.title, zh.description, en.entry, en.title, en.description]).toMatchInlineSnapshot(`
      [
        "提需求",
        "需求标题",
        "需求描述",
        "Request a feature",
        "Request title",
        "Request description",
      ]
    `)
  })

  it('hides the entry while unconfigured and removes registrations on disposal', async () => {
    const { runtime, footer } = await bench(false)
    expect(footer.view.queryByRole('button')).toBeNull()
    await runtime.dispose()
    expect(runtime.slots.entries('sidebar.footer.action')).toHaveLength(0)
    expect(runtime.slots.entries('shell.overlay')).toHaveLength(0)
  })

  it('retains editable drafts after failure and closing the modal, then shows the confirmed issue', async () => {
    const b = await bench()
    fireEvent.click(screen.getByRole('button', { name: zh.entry }))
    fireEvent.change(screen.getByLabelText(zh.title), { target: { value: 'request title' } })
    fireEvent.change(screen.getByLabelText(zh.description), { target: { value: 'request description' } })
    fireEvent.click(screen.getByRole('button', { name: zh.submit }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['error.upstream']) })
    expect((screen.getByLabelText(zh.title) as HTMLInputElement).value).toBe('request title')
    fireEvent.click(screen.getByRole('button', { name: zh.close }))
    fireEvent.click(screen.getByRole('button', { name: zh.entry }))
    expect((screen.getByLabelText(zh.description) as HTMLTextAreaElement).value).toBe('request description')
    fireEvent.change(screen.getByLabelText(zh.title), { target: { value: 'edited title' } })
    b.reply(() => Response.json({ ok: true, number: 42, url: 'https://github.com/Carmelo-Rose/deepseek-harness/issues/42' }))
    fireEvent.click(screen.getByRole('button', { name: zh.submit }))
    await waitFor(() => { expect(screen.getByRole('link', { name: zh.view }).getAttribute('href'))
      .toBe('https://github.com/Carmelo-Rose/deepseek-harness/issues/42') })
    expect(b.calls.map(call => Object.keys(call.body as object).sort())).toEqual([
      ['description', 'id', 'title'], ['description', 'id', 'title'],
    ])
  })

  it('suppresses repeated clicks and preserves original input after an uncertain result', async () => {
    const b = await bench()
    b.reply(() => Response.json({ ok: false, code: 'unknown' }, { status: 502 }))
    fireEvent.click(screen.getByRole('button', { name: zh.entry }))
    fireEvent.change(screen.getByLabelText(zh.title), { target: { value: 'request' } })
    fireEvent.change(screen.getByLabelText(zh.description), { target: { value: 'description' } })
    const button = screen.getByRole('button', { name: zh.submit })
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(zh['error.unknown']) })
    expect(b.calls).toHaveLength(1)
    expect(screen.getByRole('button', { name: zh.submit }).hasAttribute('disabled')).toBe(true)
    expect((screen.getByLabelText(zh.title) as HTMLInputElement).readOnly).toBe(true)
  })
})
