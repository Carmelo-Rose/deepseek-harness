import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'
import { ApiSessionAgentController } from '../src/agent.ts'

class RecordingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly entered = Promise.withResolvers<undefined>()
  readonly release = Promise.withResolvers<undefined>()
  constructor(private readonly pauseSecond: boolean) { super() }
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (this.pauseSecond && this.requests.length === 2) {
      this.entered.resolve(undefined)
      await this.release.promise
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it('routes a conversation to the Token Plan provider and restores the default when the route is cleared', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'session-managed-plan-'))
  const policy = join(directory, 'policy.json')
  const previous = process.env.DSH_MODEL_ROUTING_FILE
  process.env.DSH_MODEL_ROUTING_FILE = policy
  const write = (route: { provider: string; model: string } | null): void => {
    writeFileSync(policy, JSON.stringify({ version: 1, routes: { conversation: route } }))
  }
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    const adapter = new RecordingAdapter(false)
    ctx.llm.registerAdapter(['old', 'baoluo-qianwen', 'baoluo-qianwen-plan'], adapter)
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'old', model: 'old-model' }),
      saveSelection: () => Promise.resolve(),
    } as never)
    const composition = await new ApiSessionAgentController(ctx, () => false).composeAgent(undefined)
    const { agent } = await ctx.agents.create({ sessionId: SessionId('plan-session'),
      agentOptions: { provider: 'old', model: 'old-model' }, setup: composition.setup })
    agent.model.select({ provider: 'old', model: 'old-model' })
    const turn = async (text: string): Promise<void> => {
      agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      await agent.whenIdle()
    }
    write({ provider: 'qianwen-plan', model: 'qwen3.8-flash' })
    await turn('plan turn')
    write({ provider: 'qianwen', model: 'qwen3.8-max' })
    await turn('platform turn')
    write({ provider: 'qianwen-plan', model: 'glm-5.3' })
    await turn('plan again')
    write(null)
    await turn('restore')
    expect(adapter.requests.map(request => [request.provider, request.model])).toEqual([
      ['baoluo-qianwen-plan', 'qwen3.8-flash'],
      ['baoluo-qianwen', 'qwen3.8-max'],
      ['baoluo-qianwen-plan', 'glm-5.3'],
      ['old', 'old-model'],
    ])
  } finally {
    await ctx.fiber.dispose()
    if (previous === undefined) delete process.env.DSH_MODEL_ROUTING_FILE
    else process.env.DSH_MODEL_ROUTING_FILE = previous
    rmSync(directory, { recursive: true, force: true })
  }
})

it('applies shared policy at turn boundaries to two existing tenant sessions and records switches', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'session-managed-model-'))
  const policy = join(directory, 'policy.json')
  const previous = process.env.DSH_MODEL_ROUTING_FILE
  process.env.DSH_MODEL_ROUTING_FILE = policy
  const setRoute = (model: string | null): void => {
    writeFileSync(policy, JSON.stringify({ version: 1, routes: {
      conversation: model === null ? null : { provider: 'qianwen', model },
    } }))
  }
  const contexts: Context[] = []
  async function tenant(id: string, pauseSecond: boolean) {
    const ctx = new Context()
    contexts.push(ctx)
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    const adapter = new RecordingAdapter(pauseSecond)
    ctx.llm.registerAdapter(['old', 'baoluo-qianwen'], adapter)
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'old', model: 'old-model' }),
      saveSelection: () => Promise.resolve(),
    } as never)
    const controller = new ApiSessionAgentController(ctx, () => false)
    const composition = await controller.composeAgent(undefined)
    const { agent } = await ctx.agents.create({ sessionId: SessionId(id),
      agentOptions: { provider: 'old', model: 'old-model' }, setup: composition.setup })
    agent.model.select({ provider: 'old', model: 'old-model' })
    return { agent, adapter }
  }
  function send(agent: Awaited<ReturnType<typeof tenant>>['agent'], text: string): void {
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  }
  let first: Awaited<ReturnType<typeof tenant>> | undefined
  try {
    setRoute(null)
    first = await tenant('tenant-one-old-session', true)
    const second = await tenant('tenant-two-old-session', false)
    send(first.agent, 'initial one')
    send(second.agent, 'initial two')
    await Promise.all([first.agent.whenIdle(), second.agent.whenIdle()])
    expect(first.adapter.requests[0]).toMatchObject({ provider: 'old', model: 'old-model' })
    expect(second.adapter.requests[0]).toMatchObject({ provider: 'old', model: 'old-model' })
    setRoute('qwen3.8-flash')
    send(first.agent, 'in flight')
    await first.adapter.entered.promise
    setRoute('qwen3.8-max')
    send(second.agent, 'after change')
    first.adapter.release.resolve(undefined)
    await Promise.all([first.agent.whenIdle(), second.agent.whenIdle()])
    expect(first.adapter.requests[1]).toMatchObject({ provider: 'baoluo-qianwen', model: 'qwen3.8-flash' })
    expect(second.adapter.requests[1]).toMatchObject({ provider: 'baoluo-qianwen', model: 'qwen3.8-max' })
    send(first.agent, 'next turn')
    await first.agent.whenIdle()
    expect(first.adapter.requests[2]).toMatchObject({ provider: 'baoluo-qianwen', model: 'qwen3.8-max' })
    setRoute(null)
    send(first.agent, 'restore one')
    send(second.agent, 'restore two')
    await Promise.all([first.agent.whenIdle(), second.agent.whenIdle()])
    expect(first.adapter.requests[3]).toMatchObject({ provider: 'old', model: 'old-model' })
    expect(second.adapter.requests[2]).toMatchObject({ provider: 'old', model: 'old-model' })
    const choices = first.agent.session.snapshotEvents().filter(event => event.type === 'model/selection').map(event => event.data)
    expect(choices).toEqual([
      { provider: 'old', model: 'old-model' },
      { provider: 'baoluo-qianwen', model: 'qwen3.8-flash' },
      { provider: 'baoluo-qianwen', model: 'qwen3.8-max' },
      { provider: 'old', model: 'old-model' },
    ])
    expect(second.agent.session.snapshotEvents().filter(event => event.type === 'model/selection').map(event => event.data)).toEqual([
      { provider: 'old', model: 'old-model' },
      { provider: 'baoluo-qianwen', model: 'qwen3.8-max' },
      { provider: 'old', model: 'old-model' },
    ])
    expect(first.agent.session.snapshotEvents().filter(event => event.type === 'request/header').map(event => event.data.header.config.model))
      .toEqual(['old-model', 'qwen3.8-flash', 'qwen3.8-max', 'old-model'])
  } finally {
    first?.adapter.release.resolve(undefined)
    await Promise.all(contexts.map(ctx => ctx.fiber.dispose()))
    if (previous === undefined) delete process.env.DSH_MODEL_ROUTING_FILE
    else process.env.DSH_MODEL_ROUTING_FILE = previous
    rmSync(directory, { recursive: true, force: true })
  }
})
