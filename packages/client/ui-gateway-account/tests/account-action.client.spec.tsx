// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '../src/client/index.ts'
import { AccountAction, type GatewayAccount } from '../src/client/AccountAction.tsx'
import { en, zh, type GatewayAccountKey } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

/**
 * Answer one `GET /__gw/whoami` request. An omitted account answers 503, which
 * is how a backend reached without the gateway behaves.
 * @param account - the signed-in user the gateway reports.
 * @returns the stubbed `fetch`, so a test can pin the key it was asked for.
 */
function serveWhoami(account?: GatewayAccount) {
  const fetcher = vi.fn()
  fetcher.mockResolvedValue(account === undefined
    ? new Response('', { status: 503 })
    : new Response(JSON.stringify(account), { status: 200, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

/**
 * Render the launcher with the launcher-seat props the settings shell passes.
 * @param copy - locale dictionary under test.
 * @param props - column state and the seat's settings opener.
 */
function mount(copy: typeof en | typeof zh, props: { wide: boolean; openSettings: () => void }): void {
  render(<AccountAction {...({} as GlobalStandardProps)} openOnboarding={() => {}} settingsOpen={false} {...props}
    t={key => key in copy ? copy[key as GatewayAccountKey] : key} />)
}

it('keeps the plain Settings button, and opens Settings from it, without a gateway answer', async () => {
  const openSettings = vi.fn()
  const fetcher = serveWhoami()
  mount(en, { wide: true, openSettings })
  const trigger = await screen.findByRole('button', { name: en.settings })
  expect(fetcher.mock.calls[0]?.[0]).toBe('__gw/whoami')
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
  fireEvent.click(trigger)
  expect(openSettings).toHaveBeenCalledOnce()
  expect(screen.queryByRole('menu')).toBeNull()
})

it.each([en, zh])('shows the signed-in person with the admin entry their role earns', async (copy) => {
  const openSettings = vi.fn()
  serveWhoami({ name: 'alice', displayName: 'Alice Zhang', console: true })
  mount(copy, { wide: true, openSettings })
  const trigger = await screen.findByRole('button', { name: `${copy.account}: Alice Zhang` })
  expect(trigger.textContent).toContain(copy.admin)
  expect(screen.getByText('A')).toBeTruthy()
  fireEvent.click(trigger)
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([copy.settings, copy.console, copy.signOut])
  expect(screen.getByRole('menuitem', { name: copy.signOut }).querySelector('svg')).toBeTruthy()
  fireEvent.click(screen.getByRole('menuitem', { name: copy.settings }))
  expect(openSettings).toHaveBeenCalledOnce()
  expect(screen.queryByRole('menu')).toBeNull()
})

it('opens the admin console in a new tab and leaves the workspace page where it is', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  serveWhoami({ name: 'alice', displayName: '', console: true })
  mount(en, { wide: true, openSettings: vi.fn() })
  fireEvent.click(await screen.findByRole('button', { name: `${en.account}: alice` }))
  fireEvent.click(screen.getByRole('menuitem', { name: en.console }))
  // Document-relative, so a mount prefix in front of the gateway still reaches /__gw/admin; noopener keeps the tab unrelated.
  expect(open).toHaveBeenCalledExactlyOnceWith('__gw/admin', '_blank', 'noopener')
  expect(screen.queryByRole('menu')).toBeNull()
})

it('falls back to the login name, keeps it in the rail title, and hides entries a non-admin cannot use', async () => {
  serveWhoami({ name: 'bob', displayName: '', console: false })
  mount(en, { wide: false, openSettings: vi.fn() })
  const trigger = await screen.findByRole('button', { name: `${en.account}: bob` })
  expect(trigger.getAttribute('title')).toBe('bob')
  expect(trigger.textContent).not.toContain('bob')
  fireEvent.click(trigger)
  expect(screen.getByRole('menu').textContent).toContain('bob')
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([en.settings, en.signOut])
})

it('signs out through the gateway POST route as a top-level form', async () => {
  const submit = vi.fn()
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(submit)
  serveWhoami({ name: 'alice', displayName: '', console: false })
  mount(en, { wide: true, openSettings: vi.fn() })
  fireEvent.click(await screen.findByRole('button', { name: `${en.account}: alice` }))
  fireEvent.click(screen.getByRole('menuitem', { name: en.signOut }))
  const form = document.querySelector('form')
  expect(form?.method).toBe('post')
  // Document-relative, so a mount prefix in front of the gateway still reaches /__gw/logout.
  expect(form?.getAttribute('action')).toBe('__gw/logout')
  expect(submit).toHaveBeenCalledOnce()
})
