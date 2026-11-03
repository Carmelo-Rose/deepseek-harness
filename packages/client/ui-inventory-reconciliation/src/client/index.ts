/** Browser entry for the local inventory reconciliation composer chip. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Config, INVENTORY_CONFIG_GLOBAL } from '../config.ts'
import { InventoryActivityCard, type InventoryActivityInjected } from './ActivityCard.tsx'
import { InventoryChip } from './Chip.tsx'
import { createInventoryActivities } from './activity.ts'
import { en, zh } from './locales.ts'
import { runInventory } from './run.ts'

const NS = 'inventoryReconciliation'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale']

/**
 * Register the localized chip and page-local conversation activities.
 * @param ctx - browser context with slots and locale.
 */
export function apply(ctx: Context): void {
  const global = globalThis as { [INVENTORY_CONFIG_GLOBAL]?: unknown }
  const config = Config(global[INVENTORY_CONFIG_GLOBAL] ?? {})
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'ui-inventory-reconciliation: dictionaries')
  const t = ctx.locale.bind(NS)
  const activities = createInventoryActivities((file, signal) => runInventory(file, config, signal))
  ctx.effect(() => activities.dispose, 'ui-inventory-reconciliation: local activities')
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'inventory-reconciliation',
    order: 48,
    locale: NS,
    label: () => t('title'),
    inject: sessionId => ({ start: activities.forSession(sessionId).start }),
  }, InventoryChip))
  ctx.slots.inject('conversation.localActivity', () => ctx.slots.register({
    name: 'conversation.localActivity',
    id: 'inventory-reconciliation',
    locale: NS,
    inject: (sessionId): InventoryActivityInjected => {
      const { source, start, cancel, dismiss, retry, download } = activities.forSession(sessionId)
      return { hooks: { inventoryActivity: source }, start, cancel, dismiss, retry, download }
    },
  }, InventoryActivityCard))
}
