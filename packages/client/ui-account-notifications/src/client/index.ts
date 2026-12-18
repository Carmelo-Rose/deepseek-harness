/** Account notifications driven by the existing account UI stream. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { AccountUiState } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { SyncedConfig } from '@deepseek-ai/dsh-client-config/types'
import type { AccountNotificationsConfig } from '../types.ts'
import { AccountNotifications, type AccountNotificationsInjected } from './AccountNotifications.tsx'
import { createNotificationController, type AccountNotice } from './notification-controller.ts'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'
export type { AccountNotificationsInjected, AccountNotificationsProps } from './AccountNotifications.tsx'

/** Initial polling delay while the Host sends none; equals the Host schema default. */
const ABSENT_POLL_INTERVAL_MS = 600_000

/** Services used for notification lifecycle and presentation. */
export const inject = ['slots', 'locale', 'remote', 'remote.account']

/**
 * Notifications mount with the account UI service, which a plain browser in
 * this fork never provides: Web tenants sign in through the gateway account,
 * so `ui-settings-account` keeps the DeepSeek account surface Desktop-only.
 * @param ctx - client plugin context sharing the account owner's existing state stream.
 */
export function apply(ctx: Context): void {
  ctx.inject(['accountUi'], (accountCtx) => {
    const page = globalThis as Partial<Record<typeof NOTIFICATIONS_CONFIG_GLOBAL, unknown>>
    const config = Config(page[NOTIFICATIONS_CONFIG_GLOBAL] ?? {})
    accountCtx.effect(() => accountCtx.locale.register('account.notifications', { en, zh, ja, es, fr, de, ru, pt }), 'notifications: dictionaries')
    let snapshot: readonly AccountNotice[] = []
    const listeners = new Set<() => void>()
    const controller = createNotificationController({
      locale: accountCtx.locale.getSnapshot().active,
      pollIntervalMs: config.notificationPollIntervalMs,
      read: async (locale) => {
        const result = await accountCtx.remote.account.getNotifications(accountCtx.accountUi.clientMetadata(locale))
        if (!result.ok) throw new Error('account notification read failed')
        return result.value
      },
      readContent: async (id, locale) => {
        const result = await accountCtx.remote.account.getNotificationContent(id, accountCtx.accountUi.clientMetadata(locale))
        if (!result.ok) throw new Error('account notification content read failed')
        return result.value
      },
      reportEvent: async (id, event) => {
        const result = await accountCtx.remote.account.reportNotificationEvent(id, event,
          accountCtx.accountUi.clientMetadata(accountCtx.locale.getSnapshot().active))
        if (!result.ok) throw new Error('account notification event report failed')
        return result.value
      },
      publish: (notices) => { snapshot = notices; for (const listener of listeners) listener() },
    })
    const update = (state: AccountUiState, reset: boolean): void => {
      const signedIn = state.view?.status === 'credential-stored' && !state.failed
      if (reset || !signedIn) controller.end()
      if (signedIn && reset) controller.begin()
    }
    accountCtx.effect(() => () => { controller.end() }, 'notifications: account lifetime')
    accountCtx.on('account-ui/change', update)
    accountCtx.on('account-ui/refresh', () => controller.refresh())
    accountCtx.on('locale/change', (state) => { void controller.setLocale(state.active) })
    update(accountCtx.accountUi.getSnapshot(), true)
    const state = {
      getSnapshot: () => snapshot,
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    }
    const injected: AccountNotificationsInjected = {
      hooks: { notices: state },
      shown: (id) => { controller.shown(id) },
      ctaClicked: (id) => { controller.ctaClicked(id) },
      dismiss: (id) => { controller.dismiss(id) },
    }
    accountCtx.slots.inject('settings.launcher.notifications', () => accountCtx.slots.register({
      name: 'settings.launcher.notifications', locale: 'account.notifications',
      inject: () => injected,
    }, AccountNotifications))
  })
}
