/** Workbook limits reach Web bootstrap only while the plugin is mounted. */
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type { IndexInjection, WebServer } from '@deepseek-ai/dsh-host-webserver'
import { expect, it } from 'vitest'
import * as plugin from '../src/index.ts'
import { INVENTORY_CONFIG_GLOBAL } from '../src/config.ts'

it('publishes configured limits and removes the injection on disposal', async () => {
  const ctx = new Context()
  await ctx.plugin(CommandRuntime)
  const fiber = ctx.plugin(plugin, { maxRowsPerSheet: 64 })
  await fiber.await()
  const peer = { principal: { kind: 'owner' } } as Parameters<WebServer['renderIndex']>[1]
  const read = (): IndexInjection[] => {
    const table: IndexInjection[] = []
    ctx.emit('webserver/index-inject', table, peer)
    return table
  }
  try {
    expect(read()).toEqual([{ kind: 'global', name: INVENTORY_CONFIG_GLOBAL, value: plugin.Config({ maxRowsPerSheet: 64 }) }])
    await fiber.dispose()
    expect(read()).toEqual([])
  } finally {
    await ctx.fiber.dispose()
  }
})
