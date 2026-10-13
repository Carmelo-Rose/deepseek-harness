import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  mountAgentLoopTestDependencies, mountAgentLoopTestHarness, provideWorkingDirectoryFixture,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { PtcRuntime, type PtcRunRequest, type PtcRunResult, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'
import { bindScopeParent } from '@deepseek-ai/dsh-scope'
import { SessionId, type SessionEventMap, type UserMessage } from '@deepseek-ai/dsh-session'
import { renderPrompt, TOOL_ORDER_REST } from '@deepseek-ai/dsh-system-prompt'
import {
  defineTool, RUN_CODE_NAME, ToolFeatureUnavailableError, type ToolPresentationMode,
} from '@deepseek-ai/dsh-tools'

const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

async function setup(mode: ToolPresentationMode = 'native', toolOrder?: string[]) {
  const ctx = new Context()
  contexts.push(ctx)
  provideWorkingDirectoryFixture(ctx)
  await mountAgentLoopTestDependencies(ctx, {
    tools: { mode }, systemPrompt: { ...toolOrder === undefined ? {} : { toolOrder } },
  })
  const harness = await mountAgentLoopTestHarness(ctx)
  const agent = await harness.create(SessionId('feature-agent'))
  return { ctx, harness, agent }
}

function tool(name: string, reply = name) {
  return defineTool({
    name, description: `Use ${name}.`, parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async () => reply,
  })
}

function user(feature?: string): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text: 'Run the task.' }],
    source: feature === undefined ? { kind: 'user' } : { kind: 'user', toolFeature: feature },
  })
}

async function execute(ctx: Context, agent: Agent, name: string) {
  return ctx.tools.execute({
    agent, name, callId: ToolCallId('feature-call'), arguments: {}, signal: new AbortController().signal,
  })
}

function names(ctx: Context, agent?: Agent) {
  return ctx.tools.schemas(agent).map(schema => schema.name)
}

describe('claimed-user tool features', () => {
  it('keeps dormant host tools unadvertised and uncallable while allowing their names in toolOrder', async () => {
    const { ctx, agent } = await setup('native', ['media', TOOL_ORDER_REST])
    ctx.tools.register(tool('ordinary'))
    ctx.tools.register(tool('media'), { feature: 'editing' })
    expect(ctx.tools.hasFeature('editing', agent)).toBe(true)
    expect(ctx.tools.hasFeature('missing', agent)).toBe(false)
    expect(names(ctx, agent)).toEqual(['ordinary'])
    expect(ctx.tools.get('media', agent)).toBeUndefined()
    expect((await ctx.systemPrompt.assemble({ scope: agent })).tools.map(schema => schema.name)).toEqual(['ordinary'])
    expect(await execute(ctx, agent, 'media')).toMatchObject({
      isError: true, error: { info: { code: 'UNKNOWN_TOOL' } },
    })
  })

  it('activates only the exact claiming Agent and preserves scoped shadowing', async () => {
    const { ctx, harness, agent } = await setup()
    const child = await harness.create(SessionId('feature-child'))
    bindScopeParent(child, agent)
    const other = await harness.create(SessionId('feature-other'))
    ctx.tools.register(tool('media', 'host'), { feature: 'editing' })
    agent.ctx.tools.register(tool('local'))
    agent.send(user('editing'), 'next-turn', false)
    harness.claim(agent, 'next-turn', 1)
    expect(names(ctx, agent)).toEqual(['media', 'local'])
    expect(names(ctx, child)).toEqual(['local'])
    expect(names(ctx, other)).toEqual([])
    expect(names(ctx)).toEqual([])
    expect(await execute(ctx, child, 'media')).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
    expect(await execute(ctx, agent, 'media')).toMatchObject({ isError: false, value: 'host' })
    agent.ctx.tools.register(tool('media', 'local-shadow'))
    expect(await execute(ctx, agent, 'media')).toMatchObject({ isError: false, value: 'local-shadow' })
  })

  it('checks inherited masks without activating dormant tools and validates dormant restriction names', async () => {
    const { ctx, harness, agent } = await setup()
    const child = await harness.create(SessionId('filtered-child'))
    bindScopeParent(child, agent)
    ctx.tools.register(tool('ordinary'))
    ctx.tools.register(tool('media'), { feature: 'editing' })
    ctx.tools.register(tool('analyze'), { feature: 'analysis' })
    const lift = agent.ctx.tools.restrict({ allow: ['media'] })
    expect(ctx.tools.hasFeature('editing', agent)).toBe(true)
    expect(ctx.tools.hasFeature('editing', child)).toBe(true)
    expect(ctx.tools.hasFeature('analysis', child)).toBe(false)
    expect(names(ctx, agent)).toEqual([])
    child.ctx.tools.restrict({ deny: ['media'] })
    expect(ctx.tools.hasFeature('editing', child)).toBe(false)
    expect(ctx.tools.hasFeature('editing')).toBe(true)
    agent.send(user('editing'), 'next-turn', false)
    harness.claim(agent, 'next-turn', 1)
    expect(names(ctx, agent)).toEqual(['media'])
    lift()
    expect(names(ctx, agent)).toEqual(['ordinary', 'media'])
  })

  it('uses claim ordering, leaves queued selections parked, retains context continuation, and clears on ordinary steering', async () => {
    const { ctx, harness, agent } = await setup()
    ctx.tools.register(tool('media'), { feature: 'editing' })
    ctx.tools.register(tool('analyze'), { feature: 'analysis' })
    agent.send(user('editing'), 'next-turn', false)
    agent.send(user('analysis'), 'next-step', false)
    expect(names(ctx, agent)).toEqual([])
    harness.claim(agent, 'next-turn', 1)
    expect(names(ctx, agent)).toEqual(['media'])
    agent.send(user('analysis'), 'next-turn', false)
    agent.inject(createUserMessage({ content: [], source: { kind: 'tool-registry' } }))
    harness.claim(agent, 'next-step', 1)
    expect(names(ctx, agent)).toEqual(['media'])
    expect((await ctx.systemPrompt.assemble({ scope: agent })).tools.map(schema => schema.name)).toEqual(['media'])
    agent.send(user(), 'next-step', false)
    harness.claim(agent, 'next-step', 1)
    expect(names(ctx, agent)).toEqual([])
    harness.claim(agent, 'next-turn', 2)
    expect(names(ctx, agent)).toEqual(['analyze'])
  })

  it('notifies committed feature changes once and contains each failing observer', async () => {
    const { ctx, harness, agent } = await setup()
    ctx.tools.register(tool('media'), { feature: 'editing' })
    const failedObserver = ctx.on('tools/change', () => { throw new Error('observer failed') })
    const changes = vi.fn()
    ctx.on('tools/change', changes)
    agent.send(user('editing'), 'next-turn', false)
    expect(() => harness.claim(agent, 'next-turn', 1)).not.toThrow()
    expect(names(ctx, agent)).toEqual(['media'])
    expect(changes).toHaveBeenCalledTimes(1)
    failedObserver()
    agent.send(user('editing'), 'next-step', false)
    harness.claim(agent, 'next-step', 2)
    expect(changes).toHaveBeenCalledTimes(1)
    agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    expect(changes).toHaveBeenCalledTimes(1)
    agent.session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
    expect(changes).toHaveBeenCalledTimes(2)
    agent.send(user(), 'next-step', false)
    harness.claim(agent, 'next-step', 3)
    expect(changes).toHaveBeenCalledTimes(2)
    agent.send(user('editing'), 'next-step', false)
    harness.claim(agent, 'next-step', 3)
    expect(changes).toHaveBeenCalledTimes(3)
    await agent.ctx.fiber.dispose()
    expect(changes).toHaveBeenCalledTimes(4)
  })

  it.each<SessionEventMap['turn/end']['reason']>([
    { kind: 'completed' }, { kind: 'blocked' },
    { kind: 'error', error: { code: 'UNKNOWN', message: 'request failed' } },
    { kind: 'aborted', reason: { kind: 'user' } },
  ])('clears at matching durable turn/end with reason $kind', async (reason) => {
    const { ctx, harness, agent } = await setup()
    ctx.tools.register(tool('media'), { feature: 'editing' })
    agent.send(user('editing'), 'next-turn', false)
    harness.claim(agent, 'next-turn', 2)
    agent.session.append('turn/end', { turn: 1, reason })
    expect(names(ctx, agent)).toEqual(['media'])
    agent.session.append('turn/end', { turn: 2, reason })
    expect(names(ctx, agent)).toEqual([])
  })

  it('fails unavailable selections at assembly without throwing from claimed notification', async () => {
    const { ctx, harness, agent } = await setup()
    ctx.tools.register(tool('media'), { feature: 'editing' })
    agent.ctx.tools.restrict({ deny: ['media'] })
    for (const feature of ['editing', 'missing', '']) {
      agent.send(user(feature), 'next-turn', false)
      expect(() => harness.claim(agent, 'next-turn', 1)).not.toThrow()
      await expect(ctx.systemPrompt.assemble({ scope: agent })).rejects.toMatchObject({
        name: 'ToolFeatureUnavailableError', code: 'TOOL_FEATURE_UNAVAILABLE',
      })
      expect(names(ctx, agent)).toEqual([])
      expect(await execute(ctx, agent, 'media')).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
    }
    expect(new ToolFeatureUnavailableError('editing')).toBeInstanceOf(Error)
  })

  it('removes active feature definitions on plugin unload and refuses stale dispatch', async () => {
    const { ctx, harness, agent } = await setup()
    const fiber = ctx.plugin(Object.assign((inner: Context) => {
      inner.tools.register(tool('media'), { feature: 'editing' })
    }, { inject: ['tools'] }))
    await fiber
    agent.send(user('editing'), 'next-turn', false)
    harness.claim(agent, 'next-turn', 1)
    expect(await execute(ctx, agent, 'media')).toMatchObject({ isError: false })
    await fiber.dispose()
    expect(ctx.tools.hasFeature('editing', agent)).toBe(false)
    expect(names(ctx, agent)).toEqual([])
    expect(await execute(ctx, agent, 'media')).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
    await expect(ctx.systemPrompt.assemble({ scope: agent })).rejects.toBeInstanceOf(ToolFeatureUnavailableError)
  })

  it('releases selection with the Agent scope and rejects invalid feature registrations', async () => {
    const { ctx, harness, agent } = await setup()
    ctx.tools.register(tool('media'), { feature: 'editing' })
    agent.send(user('editing'), 'next-turn', false)
    harness.claim(agent, 'next-turn', 1)
    await agent.ctx.fiber.dispose()
    expect(names(ctx, agent)).toEqual([])
    expect(() => ctx.tools.register(tool('blank'), { feature: '  ' })).toThrow(/feature must be nonempty/)
    expect(() => agent.ctx.tools.register(tool('scoped'), { feature: 'editing' })).toThrow(/unscoped host context/)
    expect(() => ctx.tools.register(tool('media'))).toThrow(/already registered/)
    expect(() => ctx.tools.register(tool('media'), { feature: 'analysis' })).toThrow(/already registered/)
    ctx.tools.register(tool('ordinary'))
    expect(() => ctx.tools.register(tool('ordinary'), { feature: 'editing' })).toThrow(/already registered/)
    expect(() => ctx.tools.register(tool(RUN_CODE_NAME), { feature: 'editing' })).toThrow(/reserved/)
  })
})

class FeaturePtcRuntime extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fake'
  behavior: (request: PtcRunRequest) => Promise<PtcRunResult> = async () => ({ logs: [] })

  resolve(request: PtcRunRequest): PtcRunSpec {
    return { ...request, cwd: request.cwd ?? process.cwd(), timeoutMs: request.timeoutMs ?? 120_000 }
  }

  run(request: PtcRunRequest): Promise<PtcRunResult> {
    return this.behavior(request)
  }
}

it('keeps PTC SDK/bindings and nested execution aligned with live feature availability', async () => {
  const { ctx, harness, agent } = await setup('ptc')
  await ctx.plugin(FeaturePtcRuntime)
  const runtime = ctx.ptcRuntime as FeaturePtcRuntime
  const unregister = ctx.tools.register(tool('media'), { feature: 'editing' })
  expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: agent }))).not.toContain('Use media.')
  agent.send(user('editing'), 'next-turn', false)
  harness.claim(agent, 'next-turn', 1)
  const assembly = await ctx.systemPrompt.assemble({ scope: agent })
  expect(assembly.tools.map(schema => schema.name)).toEqual([RUN_CODE_NAME])
  expect(renderPrompt(assembly)).toContain('Use media.')
  expect(await execute(ctx, agent, 'media')).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
  runtime.behavior = async (request) => {
    const binding = request.bindings[0]?.functions.media
    expect(binding).toBeDefined()
    expect(await binding!({})).toBe('media')
    unregister()
    await expect(binding!({})).rejects.toThrow('unknown tool "media"')
    return { logs: [] }
  }
  const result = await ctx.tools.execute({
    agent, name: RUN_CODE_NAME, callId: ToolCallId('feature-program'),
    arguments: { description: 'Use feature tool', code: 'return await tools.media({})' },
    signal: new AbortController().signal,
  })
  expect(result.isError).toBe(false)
  expect(ctx.tools.hasFeature('editing', agent)).toBe(false)
})
