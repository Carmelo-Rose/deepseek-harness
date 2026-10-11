/** Browser plugin placing the request entry at the bottom of the sidebar. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { FeatureRequestEntry } from './FeatureRequest.tsx'
import { en, zh, type FeatureRequestKey } from './locales.ts'

export type { FeatureRequestProps } from './FeatureRequest.tsx'
export type { FeatureRequestKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { featureRequest: FeatureRequestKey }
}

export const inject = ['slots', 'locale']

/** Register the foot action. The host route decides whether it renders. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('featureRequest', { zh, en }), 'ui-feature-request: dictionaries')
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action',
    id: 'feature-request',
    order: 100,
    locale: 'featureRequest',
  }, FeatureRequestEntry))
}
