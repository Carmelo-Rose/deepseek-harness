/**
 * The gateway account launcher at the sidebar foot, in the Settings seat: an
 * initial avatar and the signed-in name, opening one menu that holds Settings,
 * the admin console (administrators only) and sign out. Occupying
 * `settings.launcher` replaces the plain Settings row, so the foot shows a
 * single entry. A backend reached without the gateway has no `/__gw/whoami`;
 * until the gateway answers (or when it never does) the plain Settings button
 * is rendered in its place.
 */
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import {
  IconChevronsUpDownOutlineRegular, IconSettingsOutlineMedium, IconShieldOutlineRegular, Menu, MenuItemButton,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { LogoutIcon } from './LogoutIcon.tsx'
import css from './AccountAction.module.css'

/** What `GET /__gw/whoami` answers for the signed-in user. */
export interface GatewayAccount {
  /** Login name. */
  name: string
  /** Human name; '' when the admin never set one. */
  displayName: string
  /** Whether this user may open the admin console. */
  console: boolean
}

/** Composed props: the launcher seat (column state, settings opener) and the locale seat. */
export type AccountActionProps = PropsRuntime<'settings.launcher'> & PropsLocale<'gatewayAccount'>

const WHOAMI_PATH = '/__gw/whoami'
const CONSOLE_PATH = '/__gw/admin'
const LOGOUT_PATH = '/__gw/logout'

/** Avatar fills; a login name always maps to the same one. */
const AVATAR_HUES = [212, 262, 330, 20, 150, 190, 40, 290]

/**
 * Read the signed-in account from the gateway.
 * @returns the account, or undefined when this page is not behind the gateway.
 */
async function readAccount(): Promise<GatewayAccount | undefined> {
  // Relative to the served document, so the bundle is not bound to the mount the gateway serves it under.
  const response = await fetch(WHOAMI_PATH.slice(1), { credentials: 'same-origin', cache: 'no-store' })
  if (!response.ok || !(response.headers.get('content-type') ?? '').includes('application/json')) return undefined
  return await response.json() as GatewayAccount
}

/** Sign out through the gateway's POST-only route, as a top-level navigation. */
function signOut(): void {
  const form = document.createElement('form')
  form.method = 'post'
  form.action = LOGOUT_PATH
  document.body.append(form)
  form.submit()
}

/**
 * Round initial badge with a stable per-person color.
 * @param props.label - shown name; its first character is the initial.
 * @param props.seed - login name choosing the color.
 * @returns the avatar.
 */
function Avatar({ label, seed }: { label: string; seed: string }) {
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const hue = AVATAR_HUES[hash % AVATAR_HUES.length] ?? AVATAR_HUES[0]
  return (
    <span className={css.avatar} style={{ background: `hsl(${String(hue)} 55% 50%)` }} aria-hidden>
      {Array.from(label)[0]?.toUpperCase()}
    </span>
  )
}

/**
 * Render the account launcher and its menu.
 * @param props - composed slot props.
 * @returns the launcher; the plain Settings button until the gateway answers.
 */
export function AccountAction({ wide, openSettings, t }: AccountActionProps) {
  const [account, setAccount] = useState<GatewayAccount | undefined>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    readAccount().then((value) => { if (live) setAccount(value) }, () => {})
    return () => { live = false }
  }, [])

  if (account === undefined) {
    return (
      <button type="button" className={clsx(css.trigger, !wide && css.rail)} aria-haspopup="dialog" onClick={openSettings}>
        <IconSettingsOutlineMedium size={wide ? 16 : 18} />
        {wide && <span className={css.label}>{t('settings')}</span>}
      </button>
    )
  }

  const hasName = account.displayName !== ''
  const label = hasName ? account.displayName : account.name
  const close = (): void => { setOpen(false) }
  return (
    <Menu
      open={open}
      onClose={close}
      side="top"
      portal
      className={css.anchor}
      listClassName={css.card}
      anchor={(
        <button
          type="button"
          className={clsx(css.trigger, !wide && css.rail)}
          aria-label={`${t('account')}: ${label}`}
          aria-haspopup="menu"
          aria-expanded={open}
          title={wide ? undefined : label}
          onClick={() => { setOpen(value => !value) }}
        >
          <Avatar label={label} seed={account.name} />
          {wide && (
            <span className={css.label}>
              {label}
              {account.console && <span className={css.role}> · {t('admin')}</span>}
            </span>
          )}
          {wide && <IconChevronsUpDownOutlineRegular className={css.chevron} />}
        </button>
      )}
      header={<div className={css.identity}>{hasName ? `${label} · ${account.name}` : label}</div>}
    >
      <MenuItemButton icon={<IconSettingsOutlineMedium size={16} />} onSelect={() => { close(); openSettings() }}>
        {t('settings')}
      </MenuItemButton>
      {account.console && (
        <MenuItemButton icon={<IconShieldOutlineRegular />} onSelect={() => { window.location.assign(CONSOLE_PATH) }}>
          {t('console')}
        </MenuItemButton>
      )}
      <MenuItemButton icon={<LogoutIcon />} separatorBefore onSelect={signOut}>
        {t('signOut')}
      </MenuItemButton>
    </Menu>
  )
}
