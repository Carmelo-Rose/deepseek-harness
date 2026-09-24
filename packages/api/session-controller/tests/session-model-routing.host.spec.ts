/**
 * Auto model routing at the prompt boundary: the ModelRouter seam's
 * registration gate, manual-selection priority over the router, fallback to
 * the deployment default model, the once-per-user-turn cadence, and the
 * manual flag in the durable model-selection projection.
 */

import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { agentEvents } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ModelRouteDecision, ModelRouteRequest, ModelRouter } from '@deepseek-ai/dsh-agent-model-router'
import LlmRuntime, { LlmAdapter, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions, LlmCallConfig, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk,
} from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import type { SessionPromptRequest, SessionRequestId } from '../src/types.ts'
import { ApiSessionAgentController } from '../src/agent.ts'
import { createSessionTestRemote } from './test-remote.ts'

let nextRequestId = 1
function promptRequest(payload: Omit<SessionPromptRequest, 'requestId'>): SessionPromptRequest {
  return {
    ...payload,
    requestId: `routing-${String(nextRequestId++)}` as SessionRequestId,
  }
}

class FixtureAdapter extends LlmAdapter {
  constructor(private readonly label: string) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.label }
  }

  override listModels(): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve([])
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  override async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    // Routing tests never enter provider streaming.
  }
}

/** The routed virtual-model decision a healthy LiteLLM-shaped router returns. */
const ROUTED: ModelRouteDecision = {
  provider: 'litellm',
  model: 'smart-router',
  router: 'litellm',
  routeReason: 'virtual-model',
}

/** The deployment default the harness's agentDefaultModel serves. */
const DEFAULT = { provider: 'deepseek-official', model: 'deepseek-chat' } as const

interface RoutingBench {
  ctx: Context
  agent: Agent
  sessionId: SessionId
  followup: ReturnType<typeof vi.fn>
  steer: ReturnType<typeof vi.fn>
  remote: ReturnType<typeof createSessionTestRemote>
}

async function harness(options?: {
  router?: ModelRouter
  loggedManual?: { provider: string; model: string }
}): Promise<RoutingBench> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SystemPrompt, { personaPrefix: '' })
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(AgentRegistry)
  ctx.llm.registerAdapter(['deepseek-official'], new FixtureAdapter('DeepSeek'))
  ctx.llm.registerAdapter(['litellm'], new FixtureAdapter('LiteLLM'))
  if (options?.router !== undefined) ctx.provide('modelRouter', options.router as never)
  const session = ctx.sessions.create()
  if (options?.loggedManual !== undefined) {
    session.append('model/selection', options.loggedManual)
    session.append('request/header', { header: { config: options.loggedManual }, reason: 'initial' })
  }
  // The stub shares the root context (like session-models.host.spec): the
  // scoped-listener machinery is not what these boundary tests observe.
  const agent = {
    id: session.id,
    session,
    status: 'running',
    ctx,
    inbox: { nextTurn: [], nextStep: [] },
  } as unknown as Agent
  await ctx.agents.register(agent)
  const followup = vi.fn()
  const steer = vi.fn()
  Object.assign(agent, { followup, steer })
  const remote = createSessionTestRemote(ctx, {
    defaultModelSelection: () => ({ ...DEFAULT }),
    cwd: '/tmp',
  })
  return { ctx, agent, sessionId: session.id, followup, steer, remote }
}

/** One fresh route mock resolving to the given decision or rejection. */
function routeMock(
  outcome: ModelRouteDecision | Error,
): ModelRouter['route'] & ReturnType<typeof vi.fn> {
  return vi.fn(outcome instanceof Error
    ? async () => { throw outcome }
    : async () => outcome)
}

/** The config one step's agent/request waterfall resolves to for the bench's agent. */
async function requestConfig(bench: RoutingBench, step: number): Promise<LlmCallConfig> {
  await bench.ctx.systemPrompt.assemble()
  const seed: LlmCallConfig = { provider: 'seed', model: 'seed' }
  const signal = new AbortController().signal
  return await agentEvents(bench.ctx, bench.agent).waterfall(
    'agent/request', { turn: 1, step, signal }, () => Promise.resolve(seed),
  )
}

function expectValue<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error('expected successful response')
  return result.value
}

describe('auto model routing at the prompt boundary', () => {
  it('keeps the current model resolution when no router is registered', async () => {
    const bench = await harness()
    const result = await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'hi' }],
    }))
    expect(result.ok).toBe(true)
    expect(bench.followup).toHaveBeenCalledOnce()
    await expect(requestConfig(bench, 1)).resolves.toMatchObject(DEFAULT)
    await bench.ctx.fiber.dispose()
  })

  it('routes a new turn once and keeps the routed model across its steps', async () => {
    const route = routeMock(ROUTED)
    const bench = await harness({ router: { route } })
    const info = vi.spyOn(bench.ctx.logger, 'info')
    const result = await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'hello world' }],
    }))
    expect(result.ok).toBe(true)
    expect(route).toHaveBeenCalledOnce()
    expect(route.mock.calls[0]?.[0]).toMatchObject({
      sessionId: bench.sessionId,
      promptText: 'hello world',
      hasImages: false,
      hasFiles: false,
    })
    expect(info).toHaveBeenCalledWith(expect.stringMatching(
      /^\[model-router\] router=litellm provider=litellm model=smart-router reason=virtual-model latency=\d+ms fallback=false$/,
    ))
    // The turn's later steps keep the routed model; only a new prompt re-routes.
    await expect(requestConfig(bench, 1)).resolves.toMatchObject({ provider: 'litellm', model: 'smart-router' })
    await expect(requestConfig(bench, 2)).resolves.toMatchObject({ provider: 'litellm', model: 'smart-router' })
    expect(route).toHaveBeenCalledOnce()
    await bench.ctx.fiber.dispose()
  })

  it('re-routes on the next new turn', async () => {
    const route = routeMock(ROUTED)
    const bench = await harness({ router: { route } })
    expectValue(await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'first' }],
    })))
    expectValue(await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'second' }],
    })))
    expect(route).toHaveBeenCalledTimes(2)
    expect(bench.followup).toHaveBeenCalledTimes(2)
    await bench.ctx.fiber.dispose()
  })

  it('does not route a steer joining the running turn', async () => {
    const route = routeMock(ROUTED)
    const bench = await harness({ router: { route } })
    expectValue(await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'steer', content: [{ type: 'text', text: 'mid-turn' }],
    })))
    expect(route).not.toHaveBeenCalled()
    expect(bench.steer).toHaveBeenCalledOnce()
    expect(bench.followup).not.toHaveBeenCalled()
    await bench.ctx.fiber.dispose()
  })

  it('lets a pending manual selection outrank the router', async () => {
    const route = routeMock(ROUTED)
    const bench = await harness({ router: { route } })
    expectValue(await bench.remote.selectModel({
      sessionId: bench.sessionId, provider: 'deepseek-official', model: 'deepseek-reasoner',
    }))
    expectValue(await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'hi' }],
    })))
    expect(route).not.toHaveBeenCalled()
    await expect(requestConfig(bench, 1))
      .resolves.toMatchObject({ provider: 'deepseek-official', model: 'deepseek-reasoner' })
    await bench.ctx.fiber.dispose()
  })

  it('lets a consumed manual selection outrank the router for the session life', async () => {
    const route = routeMock(ROUTED)
    const manual = { provider: 'deepseek-official', model: 'deepseek-reasoner' }
    const bench = await harness({ router: { route }, loggedManual: manual })
    expectValue(await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'hi' }],
    })))
    expect(route).not.toHaveBeenCalled()
    await expect(requestConfig(bench, 1)).resolves.toMatchObject(manual)
    await bench.ctx.fiber.dispose()
  })

  it('falls back to the deployment default model when the router fails', async () => {
    const route = routeMock(new Error('litellm preflight timed out'))
    const bench = await harness({ router: { route } })
    const warn = vi.spyOn(bench.ctx.logger, 'warn')
    const result = await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'hi' }],
    }))
    expect(result.ok).toBe(true)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(
      /^\[model-router\] fallback provider=deepseek-official model=deepseek-chat latency=\d+ms error=litellm preflight timed out$/,
    ))
    await expect(requestConfig(bench, 1)).resolves.toMatchObject(DEFAULT)
    await bench.ctx.fiber.dispose()
  })

  it('falls back when the decision names an unusable route', async () => {
    const route = vi.fn()
      .mockResolvedValueOnce({ ...ROUTED, model: '' })
      .mockResolvedValueOnce({ ...ROUTED, provider: 'missing-gateway' })
    const bench = await harness({ router: { route } })
    const warn = vi.spyOn(bench.ctx.logger, 'warn')
    expectValue(await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'hi' }],
    })))
    expectValue(await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'again' }],
    })))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the unusable route litellm/'))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the unusable route missing-gateway/smart-router'))
    await expect(requestConfig(bench, 1)).resolves.toMatchObject(DEFAULT)
    await bench.ctx.fiber.dispose()
  })

  it('installs an effort-bearing tiered decision and logs its tier', async () => {
    const route = routeMock({
      provider: 'litellm',
      model: 'smart-router',
      reasoningEffort: ReasoningEffortId('high'),
      router: 'litellm',
      routeTier: 'complex',
    })
    const bench = await harness({ router: { route } })
    const info = vi.spyOn(bench.ctx.logger, 'info')
    expectValue(await bench.remote.prompt(promptRequest({
      sessionId: bench.sessionId, mode: 'queue', content: [{ type: 'text', text: 'hard task' }],
    })))
    expect(info).toHaveBeenCalledWith(expect.stringMatching(
      /^\[model-router\] router=litellm provider=litellm model=smart-router tier=complex latency=\d+ms fallback=false$/,
    ))
    await expect(requestConfig(bench, 1)).resolves.toMatchObject({
      provider: 'litellm',
      model: 'smart-router',
      reasoningEffort: 'high',
    })
    await bench.ctx.fiber.dispose()
  })

  it('fails loud when the model-selection projection is not registered', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    ctx.provide('typert', {
      lookups: { configure: () => () => {} },
      contexts: { configureHost: () => () => {} },
    } as never)
    ctx.provide('modelRouter', { route: vi.fn() } as never)
    const session = ctx.sessions.create()
    const agent = {
      id: session.id,
      session,
      status: 'running',
      ctx,
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent
    await expect(new ApiSessionAgentController(ctx).routeForTurn(agent, [{ type: 'text', text: 'hi' }]))
      .rejects.toThrow('api-session: required modelSelection projection is not registered')
    await ctx.fiber.dispose()
  })

  it('describes the turn with the prompt text and attachment facts', async () => {
    const route = routeMock(ROUTED)
    const bench = await harness({ router: { route } })
    await new ApiSessionAgentController(bench.ctx).routeForTurn(bench.agent, [
      { type: 'text', text: 'look at' },
      { type: 'text', text: 'these' },
      { type: 'image', mediaType: 'image/png', data: 'AQ==' },
      { type: 'file', receiptId: 'receipt-1' as never },
    ])
    const request = route.mock.calls[0]?.[0] as ModelRouteRequest
    expect(request.promptText).toBe('look at\nthese')
    expect(request.hasImages).toBe(true)
    expect(request.hasFiles).toBe(true)
    await bench.ctx.fiber.dispose()
  })
})

describe('model-selection projection manual flag', () => {
  it('records manual origins without ever resetting them', async () => {
    const bench = await harness()
    const session = bench.ctx.sessions.get(bench.sessionId)
    if (session === undefined) throw new Error('expected a live test Session')
    const stateOf = () => bench.ctx.sessionProjections.stateOf(session, 'modelSelection')

    expect(stateOf()).toEqual({ lastUsed: null, pending: null, manual: false })

    session.append('model/selection', { provider: 'p', model: 'next' })
    expect(stateOf()).toEqual({
      lastUsed: null, pending: { provider: 'p', model: 'next' }, manual: true,
    })

    // A repeated selection keeps the already-manual state as-is.
    session.append('model/selection', { provider: 'p', model: 'next' })
    expect(stateOf()).toEqual({
      lastUsed: null, pending: { provider: 'p', model: 'next' }, manual: true,
    })

    session.append('request/header', {
      header: { config: { provider: 'p', model: 'next' } }, reason: 'initial',
    })
    expect(stateOf()).toEqual({
      lastUsed: { provider: 'p', model: 'next' }, pending: null, manual: true,
    })
    await bench.ctx.fiber.dispose()
  })

  it('keeps auto-routed request headers non-manual', async () => {
    const bench = await harness()
    const session = bench.ctx.sessions.get(bench.sessionId)
    if (session === undefined) throw new Error('expected a live test Session')
    session.append('request/header', {
      header: { config: { provider: 'litellm', model: 'smart-router' } }, reason: 'initial',
    })
    expect(bench.ctx.sessionProjections.stateOf(session, 'modelSelection')).toEqual({
      lastUsed: { provider: 'litellm', model: 'smart-router' }, pending: null, manual: false,
    })
    await bench.ctx.fiber.dispose()
  })
})
