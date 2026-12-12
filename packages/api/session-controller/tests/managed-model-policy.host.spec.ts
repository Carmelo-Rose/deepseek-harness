import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { managedConversationKey } from '@deepseek-ai/dsh-util-values/managed-model-routing'
import { expect, it, vi } from 'vitest'
import { ApiSessionAgentController } from '../src/agent.ts'

class RecordingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly requestKeys: (string | undefined)[] = []
  readonly entered = Promise.withResolvers<undefined>()
  readonly release = Promise.withResolvers<undefined>()
  constructor(private readonly pauseSecond: boolean) { super() }
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    this.requestKeys.push(managedConversationKey(options.signal, options.provider === 'baoluo-qianwen-plan' ? 'qianwen-plan' : 'qianwen'))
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

it.each([true, false])('reads each new assignment in an existing conversation (initially assigned: %s)', async (initiallyAssigned) => {
  const directory = mkdtempSync(join(tmpdir(), 'session-managed-deployments-'))
  const deployments = join(directory, 'tenant-deployments.json')
  const policies: Record<string, { file: string; sha256: string; keyFile: string; planKeyFile: string }> = {}
  function publish(revision: string, model: string | null, provider = 'qianwen'): void {
    const file = join(directory, `${revision}.json`)
    const keyFile = join(directory, `${revision}.key`)
    const planKeyFile = join(directory, `${revision}.plan.key`)
    const contents = JSON.stringify({ version: 1, routes: { conversation: model === null ? null : { provider, model } } })
    writeFileSync(file, contents)
    writeFileSync(keyFile, `platform-${revision}`)
    writeFileSync(planKeyFile, `plan-${revision}`)
    policies[revision] = { file, sha256: createHash('sha256').update(contents).digest('hex'), keyFile, planKeyFile }
    const assignments = initiallyAssigned || revision !== 'policy-a' ? { alice: { policyRevision: revision } } : {}
    writeFileSync(deployments, JSON.stringify({ version: 1, tenantRoot: directory, policies, assignments }))
  }
  publish('policy-a', 'qwen3.8-flash')
  vi.stubEnv('DSH_CONVERSATION_DEPLOYMENTS_FILE', deployments)
  vi.stubEnv('DSH_GATEWAY_USER', 'alice')
  vi.stubEnv('DSH_HOME', join(directory, 'alice'))
  vi.stubEnv('DSH_MODEL_ROUTING_FILE', policies['policy-a']?.file)
  vi.stubEnv('DSH_QIANWEN_KEY_FILE', policies['policy-a']?.keyFile)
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
    const { agent } = await ctx.agents.create({ sessionId: SessionId('existing-session'),
      agentOptions: { provider: 'old', model: 'old-model' }, setup: composition.setup })
    async function send(text: string): Promise<void> {
      agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      await agent.whenIdle()
    }
    await send('before publish')
    writeFileSync(policies['policy-a']!.file, '{}')
    await send('bad publication')
    expect(adapter.requests).toHaveLength(1)
    const failure = agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')
    expect(failure?.data.reason).toMatchObject({ kind: 'error', error: { code: 'INVALID_CONFIG' } })
    publish('policy-b', 'qwen3.8-max', 'qianwen-plan')
    await send('after publish')
    publish('policy-clear', null)
    await send('after clear')
    expect(adapter.requests.map(request => request.model)).toEqual(['qwen3.8-flash', 'qwen3.8-max', 'old-model'])
    expect(adapter.requestKeys).toEqual(['platform-policy-a', 'plan-policy-b', undefined])
    expect(agent.session.snapshotEvents().filter(event => event.type === 'model/selection').map(event => event.data.model))
      .toEqual(['qwen3.8-flash', 'qwen3.8-max', 'old-model'])
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('isolates Session choices and replaces a revoked choice on the next turn with a single notice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'session-choices-'))
  const choices = join(dir, 'choices.json')
  const route = join(dir, 'route.json')
  const a = { provider: 'qianwen', model: 'a' }
  const b = { provider: 'qianwen-plan', model: 'b' }
  const update = (global: typeof a[]): void => {
    writeFileSync(choices, JSON.stringify({
      version: 1, global, tenants: { alice: { models: null, defaultModel: null } },
    }))
  }
  const ctx = new Context()
  try {
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    vi.stubEnv('DSH_CONVERSATION_SELECTION_FILE', choices)
    vi.stubEnv('DSH_CONVERSATION_DEPLOYMENTS_FILE', undefined)
    vi.stubEnv('DSH_MODEL_ROUTING_FILE', route)
    vi.stubEnv('DSH_QIANWEN_KEY_FILE', join(dir, 'platform.key'))
    vi.stubEnv('DSH_QIANWEN_PLAN_KEY_FILE', join(dir, 'plan.key'))
    writeFileSync(join(dir, 'platform.key'), 'platform')
    writeFileSync(join(dir, 'plan.key'), 'plan')
    writeFileSync(route, JSON.stringify({ version: 1, routes: { conversation: a } }))
    update([b, a])
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    const adapter = new RecordingAdapter(false)
    ctx.llm.registerAdapter(['baoluo-qianwen', 'baoluo-qianwen-plan'], adapter)
    const controller = new ApiSessionAgentController(ctx, () => false)
    const notice = vi.fn()
    ctx.on('api-session/model-selection-revoked', notice)
    async function create(id: string) {
      const { setup } = await controller.composeAgent(undefined)
      return (await ctx.agents.create({ sessionId: SessionId(id), agentOptions: controller.effectiveSelection(), setup })).agent
    }
    const first = await create('choice-one')
    const second = await create('choice-two')
    async function send(agent: typeof first) {
      agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }))
      await agent.whenIdle()
    }
    first.model.select({ provider: 'baoluo-qianwen-plan', model: 'b' })
    await send(first)
    await send(second)
    await send(await create('choice-three'))
    update([a])
    await send(first)
    await send(first)
    expect(adapter.requests.map(request => request.model)).toEqual(['b', 'a', 'a', 'a', 'a'])
    expect(adapter.requestKeys).toEqual(['plan', 'platform', 'platform', 'platform', 'platform'])
    expect(notice).toHaveBeenCalledTimes(1)
    expect(notice).toHaveBeenCalledWith(first.id, { provider: 'baoluo-qianwen-plan', model: 'b' },
      { provider: 'baoluo-qianwen', model: 'a' })
  } finally {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  }
})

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
    send(first.agent, 'queued before change')
    setRoute('qwen3.8-max')
    send(second.agent, 'after change')
    first.adapter.release.resolve(undefined)
    await Promise.all([first.agent.whenIdle(), second.agent.whenIdle()])
    expect(first.adapter.requests[1]).toMatchObject({ provider: 'baoluo-qianwen', model: 'qwen3.8-flash' })
    expect(second.adapter.requests[1]).toMatchObject({ provider: 'baoluo-qianwen', model: 'qwen3.8-max' })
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
