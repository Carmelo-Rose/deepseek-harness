import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as ToolPlugin from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async () => {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
  fiber = await ctx.plugin(ToolPlugin)
})

afterEach(async () => {
  await fiber.dispose()
})

describe('dewu_image_search schema', () => {
  it('registers the dewu_image_search tool', () => {
    const schema = ctx.tools.schemas().find(s => s.name === 'dewu_image_search')
    expect(schema).toBeDefined()
  })
})

describe('dewu_image_search is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.schemas().map(s => s.name)).toContain('dewu_image_search')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('dewu_image_search')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolPlugin)
  })
})
