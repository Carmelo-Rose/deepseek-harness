/** Browser entry for the local inventory reconciliation composer chip. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Config, INVENTORY_CONFIG_GLOBAL } from '../config.ts'
import { InventoryChip, type InventoryChipInjected } from './Chip.tsx'
import { en, zh } from './locales.ts'
import { runInventory } from './run.ts'

const NS = 'inventoryReconciliation'

/** Services required by the browser plugin. */
export const inject = ['slots', 'locale']

/**
 * Register the localized chip and its file processing callback.
 * @param ctx - browser context with slots and locale.
 */
export function apply(ctx: Context): void {
  const global = globalThis as { [INVENTORY_CONFIG_GLOBAL]?: unknown }
  const config = Config(global[INVENTORY_CONFIG_GLOBAL] ?? {})
  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'ui-inventory-reconciliation: dictionaries')
  const t = ctx.locale.bind(NS)
  const run: InventoryChipInjected['run'] = (file, signal) => runInventory(file, config, signal)
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'inventory-reconciliation',
    order: 48,
    locale: NS,
    label: () => t('title'),
    inject: () => ({ run }),
  }, InventoryChip))
}
