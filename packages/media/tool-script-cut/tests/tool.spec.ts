import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolPlugin from '@deepseek-ai/dsh-tool-script-cut'

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeEach(async () => {
  ctx = new Context()
  ctx.provide('scriptCut', {} as never)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  fiber = await ctx.plugin(ToolPlugin)
})

afterEach(async () => {
  await fiber.dispose()
  await ctx.fiber.dispose()
})

describe('script_cut schema', () => {
  it('registers the script_cut tool', () => {
    const schema = ctx.tools.schemas().find(s => s.name === 'script_cut')
    expect(schema).toBeDefined()
  })
})

describe('script_cut is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.schemas().map(s => s.name)).toContain('script_cut')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('script_cut')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolPlugin)
  })
})
