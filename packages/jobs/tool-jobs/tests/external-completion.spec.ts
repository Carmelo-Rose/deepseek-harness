import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import AgentRegistry, { agentEvents } from '@deepseek-ai/dsh-agent'
import type { Agent, InboxTarget } from '@deepseek-ai/dsh-agent'
import { createInboxStub, createLiveSession, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import type { Session } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import { createScope } from '@deepseek-ai/dsh-scope'
import * as ToolJobs from '@deepseek-ai/dsh-tool-jobs'
import { externalProvider } from '../../jobs-local/tests/external-provider.ts'
import { completionMessageId, completionNoticeProjection } from '../src/completion.ts'

const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })

/** Satisfies the AgentRegistry requirement while yielding no projection state. */
class UnavailableSessionProjections extends Service {
  constructor(ctx: Context) {
    super(ctx, 'sessionProjections')
  }

  async register(): Promise<{ stateOf: () => undefined }> {
    return { stateOf: () => undefined }
  }
}

async function setup(withProjection = true) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(PersistedSessionData)
  await ctx.plugin(SessionStore)
  ctx.on('session/flush', async () => {})
  await ctx.plugin(AgentRegistry)
  if (withProjection) await ctx.plugin(SessionProjections)
  else await ctx.plugin(UnavailableSessionProjections)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(LocalJobRegistry)
  const tools = await ctx.plugin(ToolJobs, { completionDelivery: 'quiet' })
  return { ctx, tools }
}

async function registerOwner(ctx: Context, session: Session) {
  const fiber = ctx.plugin(() => {})
  const inbox = createInboxStub()
  const pending: Record<InboxTarget, UserMessage[]> = { 'next-turn': [], 'next-step': [] }
  for (const event of session.snapshotEvents()) {
    if (event.type !== 'agent/inbox/spliced') continue
    pending[event.data.target].splice(event.data.start, event.data.removedCount ?? 0, ...event.data.inserted)
  }
  for (const target of ['next-turn', 'next-step'] as const) {
    for (const message of pending[target]) inbox.append(target, message)
  }
  const remove = inbox.remove.bind(inbox)
  vi.spyOn(inbox, 'remove').mockImplementation((id) => {
    for (const [target, messages] of [['next-turn', inbox.nextTurn], ['next-step', inbox.nextStep]] as const) {
      const index = messages.findIndex(message => message.id === id)
      if (index < 0) continue
      session.append('agent/inbox/spliced', { target, start: index, removedCount: 1, inserted: [], outcome: 'canceled' })
      return remove(id)
    }
    return false
  })
  const sent = vi.fn<(message: UserMessage, target: InboxTarget) => void>((message, target) => {
    session.append('agent/inbox/spliced', { target, start: target === 'next-turn' ? inbox.nextTurn.length : inbox.nextStep.length, inserted: [message] })
    inbox.append(target, message)
  })
  const agent: Agent = {
    id: session.id, session, inbox, ctx: createScope(fiber.ctx, {}).ctx, options: {}, model: unsupportedModel(), status: 'running',
    send: (message, target) => { sent(message, target) },
    followup: (message) => { sent(message, 'next-turn') },
    inject: (message) => { sent(message, 'next-step') },
    steer: (message) => { sent(message, 'next-step') }, cancel: () => { inbox.clear() }, whenIdle: () => Promise.resolve(),
    runMaintenance: task => task(new AbortController().signal),
    wakePending: () => {},
  }
  const detach = ctx.agents.enter(agent)
  await ctx.agents.announce(agent, 'resume')
  return { agent, sent, dispose: async () => {
    for (const [target, messages] of [['next-turn', inbox.nextTurn], ['next-step', inbox.nextStep]] as const) {
      if (messages.length > 0) session.append('agent/inbox/spliced', {
        target, start: 0, removedCount: messages.length, inserted: [], outcome: 'canceled',
      })
    }
    inbox.clear()
    await detach()
    await fiber.dispose()
  } }
}

async function loadOwner(ctx: Context, agent: Agent) {
  await agentEvents(ctx, agent).serial('agent/created', { source: 'resume' })
}

describe('external job completion delivery', () => {
  it('replays an offline completion once when its owner loads and acknowledges model admission', async () => {
    const { ctx } = await setup()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const durable = externalProvider()
    const id = durable.seed('durable-test-offline', session.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    durable.settle(id, session.id)
    expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
    const live = await registerOwner(ctx, session)
    await loadOwner(ctx, live.agent)
    expect(live.sent).toHaveBeenCalledTimes(1)
    const notice = live.agent.inbox.nextStep[0]!
    expect(notice.id).toBe(completionMessageId(id))
    expect(notice.content.filter(block => block.type === 'text').map(block => block.text).join('')).toContain('partial-success')
    await loadOwner(ctx, live.agent)
    expect(live.sent).toHaveBeenCalledTimes(1)
    expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
    session.append('user/message', notice, { surfaceOp: 'append' })
    await vi.waitFor(() => { expect(ctx.jobs.pendingCompletions(session.id)).toEqual([]) })
  })

  it('replays a notice discarded during temporary owner unload without acknowledging it early', async () => {
    const { ctx } = await setup()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const durable = externalProvider()
    const id = durable.seed('durable-test-unload', session.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const live = await registerOwner(ctx, session)
    durable.settle(id, session.id)
    await vi.waitFor(() => { expect(live.sent).toHaveBeenCalledTimes(1) })
    await live.dispose()
    expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
    const resumed = await registerOwner(ctx, session)
    await loadOwner(ctx, resumed.agent)
    expect(resumed.sent).toHaveBeenCalledTimes(1)
    expect(resumed.agent.inbox.nextStep[0]?.id).toBe(completionMessageId(id))
  })

  it('keeps the outbox pending until model-admitted notice history is flushed', async () => {
    const { ctx } = await setup()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const durable = externalProvider()
    const id = durable.seed('durable-test-flush', session.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const live = await registerOwner(ctx, session)
    durable.settle(id, session.id)
    await vi.waitFor(() => { expect(live.sent).toHaveBeenCalledTimes(1) })
    const checkpoint = Promise.withResolvers<undefined>()
    const entered = Promise.withResolvers<undefined>()
    ctx.on('session/flush', async () => { entered.resolve(undefined); await checkpoint.promise })
    session.append('user/message', live.agent.inbox.nextStep[0]!, { surfaceOp: 'append' })
    try {
      await entered.promise
      expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
    } finally {
      checkpoint.resolve(undefined)
    }
    await vi.waitFor(() => { expect(ctx.jobs.pendingCompletions(session.id)).toEqual([]) })
  })

  it('uses restored model-admission state after an outbox acknowledgement failure', async () => {
    const { ctx } = await setup()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const durable = externalProvider()
    const id = durable.seed('durable-test-ack-retry', session.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const live = await registerOwner(ctx, session)
    durable.settle(id, session.id)
    await vi.waitFor(() => { expect(live.sent).toHaveBeenCalledTimes(1) })
    const failed = Promise.withResolvers<undefined>()
    durable.blockAck(failed.promise)
    const notice = live.agent.inbox.nextStep[0]!
    session.append('user/message', notice, { surfaceOp: 'append' })
    failed.reject(new Error('ack storage unavailable'))
    await Promise.resolve()
    const seed = session.snapshotEvents()
    await live.dispose()
    await ctx.fiber.dispose()
    expect(seed.some(event => event.type === 'user/message' && event.data.id === notice.id)).toBe(true)
    durable.blockAck(Promise.resolve())
    const restart = await setup()
    restart.ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const restored = await createLiveSession(restart.ctx, { id: session.id, seed, meta: session.header })
    const resumed = await registerOwner(restart.ctx, restored)
    await loadOwner(restart.ctx, resumed.agent)
    expect(resumed.sent).not.toHaveBeenCalled()
    expect(restart.ctx.jobs.pendingCompletions(session.id)).toEqual([])
  })

  it('awaits job_output consumption without acknowledging the stable completion notice', async () => {
    const { ctx } = await setup()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const durable = externalProvider()
    const id = durable.seed('durable-test-read', session.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const live = await registerOwner(ctx, session)
    durable.settle(id, session.id)
    const commit = Promise.withResolvers<undefined>()
    durable.blockRead(commit.promise)
    const result = executeToolFixture(ctx, { name: 'job_output', arguments: { job_id: id }, callId: ToolCallId('durable-read'), signal: new AbortController().signal, agent: live.agent })
    commit.resolve(undefined)
    const value = await result
    expect(value.isError).toBeFalsy()
    expect(value.content.filter(block => block.type === 'text').map(block => block.text).join('')).toContain('main completed; SKU failed')
    expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
  })

  it('retains a completion after explicit output collection and a failed Session commit, then admits one stable notice after restart', async () => {
    const { ctx } = await setup()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const durable = externalProvider()
    const id = durable.seed('durable-test-read-commit-fault', session.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const live = await registerOwner(ctx, session)
    durable.settle(id, session.id)
    await vi.waitFor(() => { expect(live.sent).toHaveBeenCalledTimes(1) })
    const output = await executeToolFixture(ctx, { name: 'job_output', arguments: { job_id: id },
      callId: ToolCallId('read-before-session-fault'), signal: new AbortController().signal, agent: live.agent })
    expect(output.isError).toBeFalsy()
    expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
    const committed = session.snapshotEvents()
    ctx.on('session/flush', async () => { throw new Error('Session commit unavailable') })
    const notice = live.agent.inbox.nextStep[0]!
    session.append('user/message', notice, { surfaceOp: 'append' })
    await vi.waitFor(() => { expect(ctx.logger.buffer.some(message => message.type === 'error'
      && message.args.some(argument => String(argument).includes('Session commit unavailable')))).toBe(true) })
    expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
    await live.dispose()
    await ctx.fiber.dispose()
    const restart = await setup()
    restart.ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const restored = await createLiveSession(restart.ctx, { id: session.id, seed: committed, meta: session.header })
    const resumed = await registerOwner(restart.ctx, restored)
    await loadOwner(restart.ctx, resumed.agent)
    expect(resumed.sent).not.toHaveBeenCalled()
    const replayed = resumed.agent.inbox.nextStep[0]!
    expect(replayed.id).toBe(notice.id)
    restored.append('user/message', replayed, { surfaceOp: 'append' })
    await vi.waitFor(() => { expect(restart.ctx.jobs.pendingCompletions(session.id)).toEqual([]) })
    expect(restored.snapshotEvents().flatMap(event => event.type === 'user/message' ? [event.data.id] : [])).toEqual([completionMessageId(id)])
  })

  it('retains an awaited settlement through shutdown until its stable notice is durably admitted', async () => {
    const { ctx } = await setup()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const durable = externalProvider()
    const id = durable.seed('durable-test-awaited-shutdown', session.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const live = await registerOwner(ctx, session)
    durable.settle(id, session.id, true)
    await vi.waitFor(() => { expect(live.sent).toHaveBeenCalledTimes(1) })
    const stableId = live.agent.inbox.nextStep[0]?.id
    expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
    const seed = session.snapshotEvents()
    await live.dispose()
    await ctx.fiber.dispose()
    const restart = await setup()
    restart.ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const restored = await createLiveSession(restart.ctx, { id: session.id, seed, meta: session.header })
    const resumed = await registerOwner(restart.ctx, restored)
    await loadOwner(restart.ctx, resumed.agent)
    expect(resumed.agent.inbox.nextStep[0]?.id).toBe(stableId)
    const notice = resumed.agent.inbox.nextStep[0]!
    restored.append('user/message', notice, { surfaceOp: 'append' })
    await vi.waitFor(() => { expect(restart.ctx.jobs.pendingCompletions(session.id)).toEqual([]) })
    await loadOwner(restart.ctx, resumed.agent)
    expect(resumed.sent).not.toHaveBeenCalled()
    expect(restored.snapshotEvents().flatMap(event => event.type === 'user/message' ? [event.data.id] : [])).toEqual([completionMessageId(id)])
  })

  it('retains the outbox with a visible failure when the projection dependency is unavailable', async () => {
    const { ctx } = await setup(false)
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const durable = externalProvider()
    const id = durable.seed('durable-test-no-projection', session.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    durable.settle(id, session.id)
    const live = await registerOwner(ctx, session)
    await loadOwner(ctx, live.agent)
    expect(live.sent).not.toHaveBeenCalled()
    expect(ctx.jobs.pendingCompletions(session.id)).toHaveLength(1)
    expect(ctx.logger.buffer.some(message => message.type === 'error' && message.args.some(argument => String(argument).includes('pending notices are retained')))).toBe(true)
  })

  it('folds only admitted stable notices and keeps released rows after HMR', async () => {
    const { ctx, tools } = await setup()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('owner') })
    const ordinary = createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } })
    session.append('user/message', ordinary, { surfaceOp: 'append' })
    const notices = await ctx.sessionProjections.register(completionNoticeProjection)
    try {
      expect(notices.stateOf(session)).toEqual([])
      expect(completionNoticeProjection.stateVersion).toBe(1)
    } finally {
      await notices.dispose()
    }
    await tools.dispose()
    // A released unit keeps this Session's last row without advancing it.
    const rows = session.readonlyView()
    const noticeRow = rows.getState('jobCompletionNotices')
    const deliveryRow = rows.getState('jobCompletionDelivery')
    expect(noticeRow).toBeDefined()
    expect(deliveryRow).toBeDefined()
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'after the unload' }], source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const afterUnload = session.readonlyView()
    expect(afterUnload.getState('jobCompletionNotices')).toEqual(noticeRow)
    expect(afterUnload.getState('jobCompletionDelivery')).toEqual(deliveryRow)
  })
})
