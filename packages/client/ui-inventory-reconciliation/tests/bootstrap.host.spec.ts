/** Workbook limits reach Web bootstrap only while the plugin is mounted. */
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type { IndexInjection, WebServer } from '@deepseek-ai/dsh-host-webserver'
import { expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'
import { INVENTORY_CONFIG_GLOBAL } from '../src/config.ts'

it('registers the inventory command with the Chinese workbook description', async () => {
  const ctx = new Context()
  await ctx.plugin(CommandRuntime)
  const commands = ctx.get('commands') as CommandRuntime
  const register = vi.spyOn(commands, 'register')
  const fiber = ctx.plugin(plugin, { maxRowsPerSheet: 64 })
  await fiber.await()
  try {
    expect(register.mock.calls.map(call => call[0].description)).toEqual([
      '上传库存工作簿（.xlsx），在本页算出各项目之间的往来和待核差额，结果可以下载。',
    ])
  } finally {
    await fiber.dispose()
    await ctx.fiber.dispose()
  }
})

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
