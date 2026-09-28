/** Browser plugin placing the LAN gateway account entry at the sidebar foot. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { AccountAction } from './AccountAction.tsx'
import { en, zh, type GatewayAccountKey } from './locales.ts'

export type { AccountActionProps, GatewayAccount } from './AccountAction.tsx'
export type { GatewayAccountKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { gatewayAccount: GatewayAccountKey }
}

export const inject = ['slots', 'locale']

/** Register the localized account row into the sidebar footer actions, first in line above Settings. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('gatewayAccount', { zh, en }), 'ui-gateway-account: dictionaries')
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'gateway-account',
    // Last among footer actions, so it sits directly above Settings.
    order: 10_000,
    locale: 'gatewayAccount',
  }, AccountAction))
}
