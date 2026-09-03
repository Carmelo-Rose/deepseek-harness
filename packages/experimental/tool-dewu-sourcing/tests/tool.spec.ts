/**
 * Registration tier: the two sourcing tools reach `ctx.tools` with the
 * model-facing wording the workflow depends on, and both leave the registry
 * when the owning fiber is disposed.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as ToolPlugin from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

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

describe('sourcing tool schemas', () => {
  it('registers both tools', () => {
    const names = ctx.tools.schemas().map(schema => schema.name)
    expect(names).toContain('alibaba_catalog')
    expect(names).toContain('dewu_sourcing_run')
  })

  it('tells the model to ask the user which category to screen', () => {
    const schema = ctx.tools.schemas().find(tool => tool.name === 'alibaba_catalog')
    expect(schema?.description).toContain('问他要筛哪个品类')
    expect(schema?.description).toContain('不要自己猜')
  })

  it('tells the model not to poll the background screening job', () => {
    const schema = ctx.tools.schemas().find(tool => tool.name === 'dewu_sourcing_run')
    expect(schema?.description).toContain('job_output')
    expect(schema?.description).toContain('不要反复 poll')
    expect(schema?.description).toContain('wait:true')
    expect((schema?.parameters as { required?: string[] }).required).toContain('category')
  })
})

describe('sourcing tools are HMR-safe', () => {
  it('unregisters both tools when the owning fiber is disposed', async () => {
    await fiber.dispose()
    const names = ctx.tools.schemas().map(schema => schema.name)
    expect(names).not.toContain('alibaba_catalog')
    expect(names).not.toContain('dewu_sourcing_run')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolPlugin)
  })
})
