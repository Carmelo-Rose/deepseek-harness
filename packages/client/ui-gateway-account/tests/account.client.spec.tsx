// @vitest-environment jsdom
/** Launcher states behind the gateway: the Settings fallback, the signed-in row, and each menu action. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { AccountAction, type AccountActionProps, type GatewayAccount } from '../src/client/AccountAction.tsx'
import type {} from '../src/client/index.ts'
import { en, zh, type GatewayAccountKey } from '../src/client/locales.ts'

/** A `/__gw/whoami` answer shaped like the fetch response the launcher reads. */
type StubResponse = { ok: boolean; headers: Headers; json: () => Promise<GatewayAccount> }

const answer = (overrides?: Partial<GatewayAccount>): StubResponse => ({
  ok: true,
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => ({ name: 'ada', displayName: 'Ada Lovelace', console: false, ...overrides }),
})

afterEach(() => { cleanup(); document.querySelectorAll('form').forEach((form) => { form.remove() }); vi.unstubAllGlobals() })

function launcherProps(copy: Record<GatewayAccountKey, string>, wide = true): AccountActionProps {
  // The launcher consumes no global hooks; the render machinery supplies that share in the application.
  return {
    ...({} as GlobalStandardProps),
    wide,
    openSettings: vi.fn(),
    openOnboarding: vi.fn(),
    settingsOpen: false,
    t: key => copy[key as GatewayAccountKey],
  }
}

function avatar(): HTMLElement {
  const node = document.querySelector('[class*="avatar"]')
  if (node === null) throw new Error('the launcher rendered no avatar')
  return node as HTMLElement
}

async function signedIn(props: AccountActionProps, name = 'Ada Lovelace'): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: `${props.t('account')}: ${name}` }))
  await screen.findByRole('menu')
}

it('keeps the plain Settings button until the gateway answers', async () => {
  const fetchGateway = vi.fn(() => Promise.withResolvers<StubResponse>().promise)
  vi.stubGlobal('fetch', fetchGateway)
  const props = launcherProps(en)
  render(<AccountAction {...props} />)
  // Document-relative so a mount prefix in front of the gateway still reaches /__gw/whoami.
  expect(fetchGateway).toHaveBeenCalledWith('__gw/whoami', { credentials: 'same-origin', cache: 'no-store' })
  const button = screen.getByRole('button', { name: en.settings })
  expect(button.getAttribute('aria-haspopup')).toBe('dialog')
  fireEvent.click(button)
  expect(props.openSettings).toHaveBeenCalledOnce()
})

it.each([en, zh])('shows the initial, the name, and the admin marker for a signed-in administrator (%s)', async (copy) => {
  vi.stubGlobal('fetch', vi.fn(async () => answer({ console: true })))
  const props = launcherProps(copy)
  render(<AccountAction {...props} />)
  await signedIn(props)
  expect(avatar().textContent).toBe('A')
  expect(avatar().style.getPropertyValue('--account-avatar-hue')).not.toBe('')
  expect(document.querySelector('[class*="role"]')?.textContent).toBe(` · ${copy.admin}`)
  const menu = screen.getByRole('menu')
  expect(menu.textContent).toContain('Ada Lovelace · ada')
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([copy.settings, copy.console, copy.signOut])
  await expect(`${menu.textContent}\n`).toMatchFileSnapshot(`./expected/menu-admin-${copy === en ? 'en' : 'zh'}.txt`)
})

it.each([en, zh])('marks no administrator and lists no console row for an ordinary member (%s)', async (copy) => {
  vi.stubGlobal('fetch', vi.fn(async () => answer({ name: 'grace', displayName: '' })))
  render(<AccountAction {...launcherProps(copy)} />)
  await signedIn(launcherProps(copy), 'grace')
  expect(document.querySelector('[class*="role"]')).toBeNull()
  const menu = screen.getByRole('menu')
  expect(menu.textContent).toContain('grace')
  expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([copy.settings, copy.signOut])
  expect(avatar().textContent).toBe('G')
  await expect(`${menu.textContent}\n`).toMatchFileSnapshot(`./expected/menu-member-${copy === en ? 'en' : 'zh'}.txt`)
})

it('keeps the avatar alone in the rail and titles it with the name', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer()))
  render(<AccountAction {...launcherProps(en, false)} />)
  const trigger = await screen.findByRole('button', { name: `${en.account}: Ada Lovelace` })
  expect(trigger.getAttribute('title')).toBe('Ada Lovelace')
  expect(trigger.querySelector('[class*="label"]')).toBeNull()
  expect(trigger.querySelector('svg')).toBeNull()
  expect(avatar().textContent).toBe('A')
})

it('opens Settings from the menu and closes the menu', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer()))
  const props = launcherProps(en)
  render(<AccountAction {...props} />)
  await signedIn(props)
  fireEvent.click(screen.getByRole('menuitem', { name: en.settings }))
  expect(props.openSettings).toHaveBeenCalledOnce()
  expect(screen.queryByRole('menu')).toBeNull()
})

it('routes the console row to a new tab and the sign-out row to a POST form', async () => {
  const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {})
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  vi.stubGlobal('fetch', vi.fn(async () => answer({ console: true })))
  const props = launcherProps(en)
  render(<AccountAction {...props} />)
  await signedIn(props)
  // The console opens beside the workspace, so the row closes the menu; sign-out navigates away, so jsdom keeps its menu open.
  fireEvent.click(screen.getByRole('menuitem', { name: en.console }))
  expect(open).toHaveBeenCalledExactlyOnceWith('__gw/admin', '_blank', 'noopener')
  expect(screen.queryByRole('menu')).toBeNull()
  expect(props.openSettings).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
  await signedIn(props)
  fireEvent.click(screen.getByRole('menuitem', { name: en.signOut }))
  expect(submit).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledOnce()
  const form = document.querySelector('form')
  expect(form?.getAttribute('method')).toBe('post')
  expect(form?.getAttribute('action')).toBe('__gw/logout')
  submit.mockRestore()
  open.mockRestore()
})

it('maps the same login name to one avatar color and a different name to another', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer({ name: 'ada-lovelace', displayName: '' })))
  const first = render(<AccountAction {...launcherProps(en)} />)
  await screen.findByRole('button', { name: `${en.account}: ada-lovelace` })
  const hue = avatar().style.getPropertyValue('--account-avatar-hue')
  first.unmount()
  vi.stubGlobal('fetch', vi.fn(async () => answer({ name: 'grace-hopper', displayName: '' })))
  render(<AccountAction {...launcherProps(en)} />)
  await screen.findByRole('button', { name: `${en.account}: grace-hopper` })
  expect(avatar().style.getPropertyValue('--account-avatar-hue')).not.toBe(hue)
})

it('starts an initial from a non-Latin name and keeps an empty name textless', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer({ displayName: '陈国安' })))
  const view = render(<AccountAction {...launcherProps(en)} />)
  await screen.findByRole('button', { name: `${en.account}: 陈国安` })
  expect(avatar().textContent).toBe('陈')
  view.unmount()
  vi.stubGlobal('fetch', vi.fn(async () => answer({ name: '', displayName: '' })))
  render(<AccountAction {...launcherProps(en)} />)
  await screen.findByRole('button', { name: `${en.account}:` })
  expect(avatar().textContent).toBe('')
})

it.each([
  ['a failed request', () => ({ ...answer(), ok: false })],
  ['an HTML answer', () => ({ ...answer(), headers: new Headers({ 'content-type': 'text/html' }) })],
  ['an answer without a content type', () => ({ ...answer(), headers: new Headers() })],
])('stays on the Settings button after %s', async (_label, build) => {
  vi.stubGlobal('fetch', vi.fn(async () => build()))
  const props = launcherProps(en)
  render(<AccountAction {...props} />)
  await act(async () => { await Promise.resolve() })
  expect(screen.getByRole('button', { name: en.settings })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.settings }))
  expect(props.openSettings).toHaveBeenCalledOnce()
})

it('stays on the Settings button when the fetch rejects', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
  render(<AccountAction {...launcherProps(en)} />)
  await act(async () => { await Promise.resolve() })
  expect(screen.getByRole('button', { name: en.settings })).toBeTruthy()
})

it('drops a late whoami answer after the launcher unmounts', async () => {
  const pending = Promise.withResolvers<StubResponse>()
  vi.stubGlobal('fetch', vi.fn(() => pending.promise))
  const view = render(<AccountAction {...launcherProps(en)} />)
  view.unmount()
  await act(async () => { pending.resolve(answer()) })
  expect(document.querySelector('[class*="avatar"]')).toBeNull()
})
