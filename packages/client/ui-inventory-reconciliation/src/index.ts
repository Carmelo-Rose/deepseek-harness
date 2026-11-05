/** Host loader entry for inventory configuration and conversation command records. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-session-projection-cache'
import type {} from '@deepseek-ai/dsh-session-title'
import { INVENTORY_COMMAND, readInventoryCommand } from './command.ts'
import { type Config, INVENTORY_CONFIG_GLOBAL } from './config.ts'

export { Config } from './config.ts'

/** Host service required to record command execution in the conversation. */
export const inject = ['commands']

/**
 * Include workbook limits in the boot document and register the inventory command.
 * @param ctx - Host context providing the command registry and index injection event.
 * @param config - Limits validated by the loader.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => ctx.commands.register({
    name: INVENTORY_COMMAND,
    description: 'Record a reconciliation completed by the inventory workbook shortcut.',
    flushOnSuccess: true,
    handler: async ({ agent, rawInput }) => {
      const input = readInventoryCommand(rawInput)
      if (input === undefined) {
        return { kind: 'error', text: 'Choose a workbook using the Inventory reconciliation shortcut.' }
      }
      const titles = ctx.get('sessionTitle')
      if (input.summary !== undefined && titles !== undefined && titles.get(agent.session) === undefined) {
        const date = new Date()
        const month = String(date.getMonth() + 1).padStart(2, '0')
        const day = String(date.getDate()).padStart(2, '0')
        titles.rename(agent.session, `库存核对-${month}${day}`)
      }
      // The cold session list uses the checkpoint to avoid treating the first
      // command as a blank draft after a restart.
      await ctx.get('sessionProjectionCache')?.write(agent.session)
      return { kind: 'success' }
    },
  }), 'inventory-reconciliation: command')
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: INVENTORY_CONFIG_GLOBAL, value: config })
  })
}
