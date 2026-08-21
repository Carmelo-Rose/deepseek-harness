import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolPlugin from '@deepseek-ai/dsh-tool-__PKG__'

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async () => {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  fiber = await ctx.plugin(ToolPlugin)
})

afterEach(async () => {
  await fiber.dispose()
  await ctx.stop()
})

describe('__TOOL__ schema', () => {
  it('registers the __TOOL__ tool', () => {
    const schema = ctx.tools.schemas().find(s => s.name === '__TOOL__')
    expect(schema).toBeDefined()
  })
})

describe('__TOOL__ is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.schemas().map(s => s.name)).toContain('__TOOL__')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('__TOOL__')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolPlugin)
  })
})