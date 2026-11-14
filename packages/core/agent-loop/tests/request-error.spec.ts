import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import LlmRuntime, { createUserMessage, LlmError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmFailure, LlmResolvedModelInfo, ResolvedRetryPolicy } from '@deepseek-ai/dsh-llm'
import SessionStore, { type SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { MockAdapter, textResponse, toolCallResponse } from './mock-adapter.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

afterEach(() => {
  vi.useRealTimers()
})

async function harness(adapter: MockAdapter): Promise<Context> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, { agents: [] })
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}

function fail(message: string, code: string): () => never {
  return () => {
    throw LlmError.fromFailure({ message: message, code: code })
  }
}

describe('agent/request-error', () => {
  it('does not offer middleware failures to request recovery', async () => {
    const adapter = new MockAdapter([textResponse('unused')])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-narrow'), { provider: 'mock', model: 'mock' })
    let recoveries = 0
    ctx.on('agent/request', () => {
      throw LlmError.fromFailure({ message: 'middleware failed', code: 'MIDDLEWARE' })
    })
    ctx.on('agent/request-error', async () => {
      recoveries += 1
    })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await agent.whenIdle()

    expect(recoveries).toBe(0)
    expect(adapter.requests).toHaveLength(0)
  })

  it('lets each failed request return a retry action before its turn closes', async () => {
    const adapter = new MockAdapter([
      fail('busy', 'RATE_LIMIT'),
      fail('unavailable', 'SERVICE_UNAVAILABLE'),
      textResponse('ok'),
    ])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-retry'), { provider: 'mock', model: 'mock' })
    const seen: {
      turn: number
      step: number
      failure: LlmFailure
      retryPolicy: ResolvedRetryPolicy | undefined
    }[] = []
    const statuses: string[] = []
    ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent) statuses.push(status)
    })
    ctx.on('agent/request-error', async ({ agent: subject, turn, step, failure, retryPolicy }) => {
      expect(subject).toBe(agent)
      seen.push({ turn, step, failure, retryPolicy })
      return { kind: 'retry' }
    })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await agent.whenIdle()

    expect(seen.map(item => ({
      turn: item.turn,
      step: item.step,
      code: item.failure.code,
    }))).toEqual([
      {
        turn: 1,
        step: 1,
        code: 'RATE_LIMIT',
      },
      {
        turn: 1,
        step: 1,
        code: 'SERVICE_UNAVAILABLE',
      },
    ])
    expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
    expect(seen.map(item => item.retryPolicy)).toEqual([
      expect.objectContaining({ mode: 'normal' }),
      expect.objectContaining({ mode: 'normal' }),
    ])
    expect(statuses).toEqual(['running', 'idle'])
    expect(agent.session.snapshotEvents().flatMap(event =>
      event.type === 'request/header' ? [event.data.reason] : [])).toEqual(['initial'])
  })

  it('lets cancellation win over a retry action', async () => {
    const adapter = new MockAdapter([fail('busy', 'RATE_LIMIT'), textResponse('unused')])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-cancel'), { provider: 'mock', model: 'mock' })
    ctx.on('agent/request-error', async ({ agent: subject }) => {
      subject.cancel({ kind: 'user' })
      return { kind: 'retry' }
    })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await agent.whenIdle()

    expect(adapter.requests).toHaveLength(1)
    expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'aborted', reason: { kind: 'user' } } },
    })
  })

  it('aborts an active retry at its deadline and reports the last provider failure', async () => {
    vi.useFakeTimers()
    let retryStreamStarted: () => void = () => undefined
    const retryStreamReady = new Promise<void>((resolve) => { retryStreamStarted = resolve })
    const adapter = new class extends MockAdapter {
      override async * stream(options: GenerateOptions) {
        if (this.requests.length === 1) retryStreamStarted()
        yield* super.stream(options)
      }
    }([fail('provider is rate limiting', 'RATE_LIMIT'), 'hang'])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-deadline'), { provider: 'mock', model: 'mock' })
    let recoveries = 0
    ctx.on('agent/request-error', async () => {
      recoveries += 1
      return { kind: 'retry', deadline: Date.now() + 100 }
    })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    const idle = agent.whenIdle()
    await retryStreamReady
    await vi.advanceTimersByTimeAsync(100)
    await idle

    expect(recoveries).toBe(1)
    expect(adapter.requests).toHaveLength(2)
    expect(adapter.requests[1]?.signal?.aborted).toBe(true)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'error', error: { code: 'RATE_LIMIT', message: 'provider is rate limiting' } } },
    })
    expect(vi.getTimerCount()).toBe(0)
    await ctx.fiber.dispose()
  })

  it('aborts retry model preparation at its deadline and reports the last provider failure', async () => {
    vi.useFakeTimers()
    let retryPreparationStarted: () => void = () => undefined
    const preparingRetry = new Promise<void>((resolve) => { retryPreparationStarted = resolve })
    let modelResolutions = 0
    let retryPreparationSignal: AbortSignal | undefined
    const adapter = new class extends MockAdapter {
      override resolveModel(
        provider: string,
        model: string,
        signal?: AbortSignal,
      ): Promise<LlmResolvedModelInfo> {
        modelResolutions += 1
        if (modelResolutions === 2) {
          retryPreparationSignal = signal
          retryPreparationStarted()
          return new Promise((_resolve, reject) => {
            const failPreparation = (): void => { reject(signal?.reason instanceof Error ? signal.reason : new Error('preparation aborted')) }
            if (signal?.aborted) failPreparation()
            else signal?.addEventListener('abort', failPreparation, { once: true })
          })
        }
        return super.resolveModel(provider, model)
      }
    }([fail('provider is rate limiting', 'RATE_LIMIT'), textResponse('unused')])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-prepare-deadline'), { provider: 'mock', model: 'mock' })
    ctx.on('agent/request-error', async () => ({ kind: 'retry', deadline: Date.now() + 100 }))
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    const idle = agent.whenIdle()
    await preparingRetry
    await vi.advanceTimersByTimeAsync(100)
    await idle

    expect(retryPreparationSignal?.aborted).toBe(true)
    expect(adapter.requests).toHaveLength(1)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'error', error: { code: 'RATE_LIMIT', message: 'provider is rate limiting' } } },
    })
    expect(vi.getTimerCount()).toBe(0)
    await ctx.fiber.dispose()
  })

  it('preserves assistant-attempt settlement failure when a retry deadline expires', async () => {
    vi.useFakeTimers()
    let retryStreamStarted: () => void = () => undefined
    const retryStreamReady = new Promise<void>((resolve) => { retryStreamStarted = resolve })
    const adapter = new class extends MockAdapter {
      override async * stream(options: GenerateOptions) {
        if (this.requests.length === 1) retryStreamStarted()
        yield* super.stream(options)
      }
    }([fail('provider is rate limiting', 'RATE_LIMIT'), 'hang'])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-settlement-deadline'), { provider: 'mock', model: 'mock' })
    const settlementFailure = new Error('retry attempt settlement rejected')
    const append = agent.session.append.bind(agent.session)
    let rejectRetryAttempt = false
    Object.defineProperty(agent.session, 'append', {
      configurable: true,
      value: (...args: Parameters<typeof agent.session.append>): ReturnType<typeof agent.session.append> => {
        if (rejectRetryAttempt && args[0] === 'assistant/attempt') {
          rejectRetryAttempt = false
          throw settlementFailure
        }
        return Reflect.apply(append, agent.session, args) as ReturnType<typeof agent.session.append>
      },
    })
    ctx.on('agent/request-error', async () => {
      rejectRetryAttempt = true
      return { kind: 'retry', deadline: Date.now() + 100 }
    })
    const errors: unknown[] = []
    ctx.on('agent/error', ({ agent: subject, error }) => {
      if (subject === agent) errors.push(error)
    })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    const idle = agent.whenIdle()
    await retryStreamReady
    await vi.advanceTimersByTimeAsync(100)
    await idle

    const combined = errors.find((error): error is AggregateError => error instanceof AggregateError)
    expect(combined?.errors[1]).toBe(settlementFailure)
    expect(vi.getTimerCount()).toBe(0)
    await ctx.fiber.dispose()
  })

  it('preserves a thrown retry stream failure when the deadline expires', async () => {
    vi.useFakeTimers()
    const adapter = new MockAdapter([fail('provider is rate limiting', 'RATE_LIMIT')])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-stream-cleanup'), { provider: 'mock', model: 'mock' })
    const cleanupFailure = new Error('retry stream cleanup rejected')
    let ready: () => void = () => undefined
    const retryReady = new Promise<void>((resolve) => { ready = resolve })
    let attempts = 0
    ctx.on('llm/stream', (options, next) => {
      if (++attempts === 1) return next()
      const signal = options.signal
      return (async function* () {
        if (signal === undefined) throw new Error('retry signal is missing')
        ready()
        await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
        throw cleanupFailure
      })()
    })
    ctx.on('agent/request-error', async () => ({ kind: 'retry', deadline: Date.now() + 100 }))
    const errors: unknown[] = []
    ctx.on('agent/error', ({ error }) => { errors.push(error) })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    const idle = agent.whenIdle()
    await retryReady
    await vi.advanceTimersByTimeAsync(100)
    await idle

    expect(errors).toContain(cleanupFailure)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'error', error: { code: 'UNKNOWN', message: 'retry stream cleanup rejected' } } },
    })
    expect(vi.getTimerCount()).toBe(0)
    await ctx.fiber.dispose()
  })

  it('keeps a successful retry signal live through tool execution after its deadline', async () => {
    vi.useFakeTimers()
    let toolStarted: () => void = () => undefined
    const toolStartedPromise = new Promise<void>((resolve) => { toolStarted = resolve })
    const adapter = new MockAdapter([
      fail('provider is rate limiting', 'RATE_LIMIT'),
      toolCallResponse('c1', 'wait', {}),
      textResponse('done'),
    ])
    const ctx = await harness(adapter)
    ctx.tools.register(defineContentToolFixture({
      name: 'wait',
      description: 'wait for completion',
      parameters: {},
      async execute() {
        toolStarted()
        await new Promise<void>(resolve => setTimeout(resolve, 150))
        return []
      },
    }))
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-tool-after-deadline'), { provider: 'mock', model: 'mock' })
    ctx.on('agent/request-error', async () => ({ kind: 'retry', deadline: Date.now() + 100 }))
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    const idle = agent.whenIdle()
    await toolStartedPromise
    const retrySignal = adapter.requests[1]?.signal
    await vi.advanceTimersByTimeAsync(150)
    await idle

    expect(retrySignal?.aborted).toBe(false)
    expect(adapter.requests).toHaveLength(3)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'completed' } },
    })
    expect(vi.getTimerCount()).toBe(0)
    await ctx.fiber.dispose()
  })

  it('keeps user cancellation distinct while a deadline-bounded retry is active', async () => {
    vi.useFakeTimers()
    const adapter = new MockAdapter([fail('provider is rate limiting', 'RATE_LIMIT'), 'hang'])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-deadline-cancel'), { provider: 'mock', model: 'mock' })
    ctx.on('agent/request-error', async () => ({ kind: 'retry', deadline: Date.now() + 60_000 }))
    ctx.on('agent/assistant-stream', ({ agent: subject, frame }) => {
      if (subject === agent && frame.type === 'chunk'
        && frame.chunk.type === 'text-delta' && frame.chunk.text === 'partial') {
        subject.cancel({ kind: 'user' })
      }
    })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    const idle = agent.whenIdle()
    await idle

    expect(adapter.requests).toHaveLength(2)
    expect(adapter.requests[1]?.signal?.aborted).toBe(true)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'aborted', reason: { kind: 'user' } } },
    })
    expect(vi.getTimerCount()).toBe(0)
    await ctx.fiber.dispose()
  })

  it('does not retry when the recovery listener fails before returning its action', async () => {
    const adapter = new MockAdapter([fail('busy', 'RATE_LIMIT'), textResponse('unused')])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('request-error-recovery-failed'), {
      provider: 'mock',
      model: 'mock',
    })
    ctx.on('agent/request-error', async () => {
      throw new Error('recovery failed')
    })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
    await agent.whenIdle()

    expect(adapter.requests).toHaveLength(1)
    expect(agent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
    expect(agent.session.snapshotEvents().find(event => event.type === 'turn/end')).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'error' } },
    })
  })
})
