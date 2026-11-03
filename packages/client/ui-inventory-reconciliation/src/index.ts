/** Host loader entry for the browser-only inventory plugin. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { type Config, INVENTORY_CONFIG_GLOBAL } from './config.ts'
import { InventoryRecords } from './records.ts'

export { Config } from './config.ts'
export { InventoryRecords } from './records.ts'

/**
 * Include the deployment's workbook limits in the Web boot document.
 * @param ctx - Host context that receives the index injection event.
 * @param config - Limits validated by the loader.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.plugin(InventoryRecords)
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: INVENTORY_CONFIG_GLOBAL, value: config })
  })
}
