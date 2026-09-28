/**
 * The sidebar-foot account row: the signed-in person, and a menu with the
 * admin console (administrators only) and sign out. Rendered only behind the
 * LAN gateway; a backend reached directly has no `/__gw/whoami` and the row
 * stays empty.
 */
import { useEffect, useState } from 'react'
import clsx from 'clsx'
import {
  IconShieldOutlineRegular, IconUserOutlineMedium, Menu, MenuItemButton,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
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

/** Composed props: the sidebar column state and the standard locale seat. */
export type AccountActionProps = PropsRuntime<'sidebar.footer.action'> & PropsLocale<'gatewayAccount'>

const WHOAMI_PATH = '/__gw/whoami'
const CONSOLE_PATH = '/__gw/admin'
const LOGOUT_PATH = '/__gw/logout'

/**
 * Read the signed-in account from the gateway.
 * @returns the account, or undefined when this page is not behind the gateway.
 */
async function readAccount(): Promise<GatewayAccount | undefined> {
  const response = await fetch(WHOAMI_PATH, { credentials: 'same-origin', cache: 'no-store' })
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
 * Render the account row and its menu.
 * @param props - composed slot props.
 * @returns the row, or nothing until the gateway has answered.
 */
export function AccountAction({ wide, t }: AccountActionProps) {
  const [account, setAccount] = useState<GatewayAccount | undefined>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let live = true
    readAccount().then((value) => { if (live) setAccount(value) }, () => {})
    return () => { live = false }
  }, [])
  if (account === undefined) return null
  const label = account.displayName === '' ? account.name : account.displayName
  return (
    <div className={clsx(css.row, !wide && css.railRow)}>
      <Menu
        open={open}
        onClose={() => { setOpen(false) }}
        side="top"
        portal
        className={css.anchor}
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
            <IconUserOutlineMedium size={wide ? 16 : 18} />
            {wide && <span className={css.label}>{label}</span>}
          </button>
        )}
        header={(
          <div className={css.header}>
            <span className={css.caption}>{t('signedInAs')}</span>
            <span className={css.who}>{label}{account.displayName === '' ? '' : ` · ${account.name}`}</span>
          </div>
        )}
      >
        {account.console && (
          <MenuItemButton icon={<IconShieldOutlineRegular />} onSelect={() => { window.location.assign(CONSOLE_PATH) }}>
            {t('console')}
          </MenuItemButton>
        )}
        <MenuItemButton danger separatorBefore={account.console} onSelect={signOut}>
          {t('signOut')}
        </MenuItemButton>
      </Menu>
    </div>
  )
}
