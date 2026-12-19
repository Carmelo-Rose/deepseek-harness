/** Conditional tools are captured for one model step and remain subject to live withdrawal. */
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import * as NativeRoot from '@deepseek-ai/dsh-tool-registry-native'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineTool, ToolActivationError } from '@deepseek-ai/dsh-tools'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { afterEach, expect, it } from 'vitest'

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

async function setup() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(PersistedSessionData)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeRoot)
  const agent = { id: SessionId('activation') } as Agent
  const controller = new AbortController()
  const modelSelection = { provider: 'test', model: 'test' }
  const tool = defineTool({
    name: 'conditional', description: 'A conditional operation.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: () => Promise.resolve('done'),
  })
  const capture = async () => ToolStep.capture(ctx.tools, agent,
    await ctx.tools.resolveActivations({ agent, modelSelection, signal: controller.signal }))
  const execute = (toolStep?: ToolStep) => executeModelToolFixture(ctx, {
    agent, signal: controller.signal, callId: ToolCallId('call'), name: tool.name, arguments: {},
    ...toolStep === undefined ? {} : { toolStep },
  })
  return { ctx, agent, controller, modelSelection, tool, capture, execute }
}

it('admits a conditional tool only for steps that enable it', async () => {
  const h = await setup()
  let enabled = false
  h.ctx.tools.register(h.tool, { when: () => enabled })
  const disabled = await h.capture()
  enabled = true
  const enabledStep = await h.capture()
  expect(disabled.declarations).toEqual([])
  expect(enabledStep.declarations).toEqual([h.tool])
  expect((await h.execute(disabled)).isError).toBe(true)
  expect((await h.execute()).isError).toBe(true)
  expect((await h.execute(enabledStep)).isError).toBe(false)
})

it('withdraws a captured registration when its owner unregisters it', async () => {
  const h = await setup()
  const unregister = h.ctx.tools.register(h.tool, { when: () => true })
  const step = await h.capture()
  unregister()
  h.ctx.tools.register({ ...h.tool }, { when: () => true })
  expect((await h.execute(step)).isError).toBe(true)
  expect((await h.execute(await h.capture())).isError).toBe(false)
})

it('passes the selected model and cancellation signal to asynchronous conditions', async () => {
  const h = await setup()
  const gate = Promise.withResolvers<boolean>()
  h.ctx.tools.register(h.tool, { when: (context) => {
    expect(context).toEqual({ agent: h.agent, modelSelection: h.modelSelection, signal: h.controller.signal })
    return gate.promise
  } })
  const pending = h.capture()
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  h.controller.abort()
  gate.resolve(true)
  await rejected
})

it('reports a rejected condition as an activation failure', async () => {
  const h = await setup()
  const cause = new Error('provider unavailable')
  h.ctx.tools.register(h.tool, { when: () => Promise.reject(cause) })
  await expect(h.capture()).rejects.toMatchObject({ name: 'ToolActivationError', cause })
  expect(new ToolActivationError(h.tool.name, cause)).toBeInstanceOf(Error)
})
