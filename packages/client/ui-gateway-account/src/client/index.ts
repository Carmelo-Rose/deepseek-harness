/** Browser plugin placing the LAN gateway account launcher in the sidebar's Settings seat. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { AccountAction } from './AccountAction.tsx'
import { en, zh, ja, es, fr, de, ru, pt, type GatewayAccountKey } from './locales.ts'

export type { AccountActionProps, GatewayAccount } from './AccountAction.tsx'
export type { GatewayAccountKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { gatewayAccount: GatewayAccountKey }
}

export const inject = ['slots', 'locale']

/**
 * Occupy `settings.launcher`, so the sidebar foot shows one account entry
 * whose menu opens Settings, instead of an account row stacked over Settings.
 * The priority shadows `ui-settings-account`'s priority-less registration,
 * which keeps the seat in every composition this package is not mounted in.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('gatewayAccount', {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-gateway-account: dictionaries')
  ctx.slots.inject('settings.launcher', () => ctx.slots.register({
    name: 'settings.launcher',
    priority: -10,
    locale: 'gatewayAccount',
  }, AccountAction))
}
