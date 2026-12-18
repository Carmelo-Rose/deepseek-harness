import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createLiveSession, unsupportedInbox, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import { brandString } from '@deepseek-ai/dsh-brand'
import { JobId } from '@deepseek-ai/dsh-jobs'
import type { JobEvent } from '@deepseek-ai/dsh-jobs'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { bindScopeParent, createScope, scopeOf } from '@deepseek-ai/dsh-scope'
import { externalProvider } from './external-provider.ts'

const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())) })

async function setup(maxConcurrentJobsPerOwner?: number) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(PersistedSessionData)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(LocalJobRegistry, maxConcurrentJobsPerOwner === undefined ? {} : { maxConcurrentJobsPerOwner })
  ctx.jobs.attachController('durable-test')
  return ctx
}

async function owner(ctx: Context) {
  const fiber = ctx.plugin(() => {})
  const id = brandString<SessionId>('owner')
  const session = await createLiveSession(ctx, { id })
  const agent: Agent = {
    id, ctx: createScope(fiber.ctx, {}).ctx, options: {}, model: unsupportedModel(), session, inbox: unsupportedInbox(), status: 'idle',
    send() {}, wakePending() {}, followup() {}, inject() {}, steer() {}, cancel() {}, whenIdle: () => Promise.resolve(),
    runMaintenance: task => task(new AbortController().signal),
  }
  const detach = ctx.agents.enter(agent)
  await ctx.agents.announce(agent, 'startup')
  return { agent, dispose: async () => { await detach(); await fiber.dispose() } }
}

describe('external job providers', () => {
  it('counts live provider work in the same owner limit before dispatch', async () => {
    const ctx = await setup(1)
    const { agent } = await owner(ctx)
    const durable = externalProvider()
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const first = durable.seed('durable-test-first', agent.id)
    const second = durable.seed('durable-test-second', agent.id)
    const started = vi.spyOn(durable.provider, 'start')
    // The candidate itself is already present in durable storage before registry.start.
    durable.settle(second, agent.id)
    const spec = (id: JobId) => ({ id, kind: 'durable-test' as const, label: 'main', owner: agent.id,
      run: () => { throw new Error('provider must own execution') } })
    expect(ctx.jobs.start(spec(first))).toBe(first)
    const third = durable.seed('durable-test-third', agent.id)
    expect(() => ctx.jobs.start(spec(third))).toThrow('(limit: 1)')
    expect(started).toHaveBeenCalledTimes(1)
    durable.settle(first, agent.id)
    expect(ctx.jobs.start(spec(third))).toBe(third)
    expect(started).toHaveBeenCalledTimes(2)
  })

  it('shares owner capacity between local and external jobs', async () => {
    const ctx = await setup(1)
    const { agent } = await owner(ctx)
    const durable = externalProvider()
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const id = durable.seed('durable-test-local-limit', agent.id)
    const done = Promise.withResolvers<{ status: 'completed' }>()
    const local = () => ctx.jobs.start({ kind: 'bash', label: 'local', owner: agent.id,
      run: () => ({ cancel() {}, done: done.promise }) })
    expect(() => local()).toThrow('(limit: 1)')
    durable.settle(id, agent.id)
    expect(local()).toMatch(/^bash-[0-9a-f]{16}$/)
    const next = durable.seed('durable-test-after-local', agent.id)
    const started = vi.spyOn(durable.provider, 'start')
    expect(() => ctx.jobs.start({ id: next, kind: 'durable-test', label: 'main', owner: agent.id,
      run: () => { throw new Error('provider must own execution') } })).toThrow('(limit: 1)')
    expect(started).not.toHaveBeenCalled()
    done.resolve({ status: 'completed' })
  })

  it('routes stable identities and awaits consuming reads without executing local callbacks', async () => {
    const ctx = await setup()
    const { agent } = await owner(ctx)
    const durable = externalProvider()
    const id = durable.seed('durable-test-fixed-uuid', agent.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const run = vi.fn(() => ({ cancel() {}, done: Promise.resolve({ status: 'completed' as const }) }))
    expect(ctx.jobs.start({ id, kind: 'durable-test', label: 'main', owner: agent.id, run })).toBe(id)
    expect(run).not.toHaveBeenCalled()
    expect(ctx.jobs.list(agent.id).map(job => job.id)).toEqual([id])
    expect(() => ctx.jobs.get(id, SessionId('foreign'))).toThrow('belongs to another session')
    expect(() => ctx.jobs.readAt(id, -1, agent.id)).toThrow('invalid output read offset')
    durable.settle(id, agent.id)
    const commit = Promise.withResolvers<undefined>()
    durable.blockRead(commit.promise)
    let fulfilled = false
    const read = Promise.resolve(ctx.jobs.read(id, agent.id)).then((value) => { fulfilled = true; return value })
    await Promise.resolve()
    expect(fulfilled).toBe(false)
    commit.resolve(undefined)
    expect((await read).result).toBe('main completed; SKU failed')
    expect((await ctx.jobs.read(id, agent.id)).result).toBeUndefined()
    expect(await ctx.jobs.wait(id, 100, agent.id)).toMatchObject({ id, detail: 'partial-success' })
    expect(ctx.jobs.readAt(id, 0, agent.id)).toEqual({ chunks: [], next: 0, lossy: false })
  })

  it('retains external jobs across Agent unload and registry replacement', async () => {
    const ctx = await setup()
    const live = await owner(ctx)
    const durable = externalProvider()
    const id = durable.seed('durable-test-restart', live.agent.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    await live.dispose()
    expect(durable.cancelled).toEqual([])
    expect(ctx.jobs.get(id, SessionId('owner')).status).toBe('running')
    await ctx.fiber.dispose()
    expect(durable.listeners.size).toBe(0)
    const resumed = await setup()
    resumed.jobs.registerExternalProvider('durable-test', durable.provider)
    durable.settle(id, SessionId('owner'))
    expect((await resumed.jobs.read(id, SessionId('owner'))).result).toContain('SKU failed')
    expect(durable.cancelled).toEqual([])
  })

  it('detaches subscriptions on provider HMR without cancelling or accepting stale events', async () => {
    const ctx = await setup()
    const durable = externalProvider()
    const id = durable.seed('durable-test-hmr')
    const seen: JobEvent[] = []
    ctx.jobs.events.subscribe({ owners: 'all' }, event => seen.push(event))
    const fiber = ctx.plugin({ inject: ['jobs'], apply(pluginCtx: Context) { pluginCtx.jobs.registerExternalProvider('durable-test', durable.provider) } })
    await fiber
    const late = [...durable.listeners][0]!
    await expect(ctx.plugin({ inject: ['jobs'], apply(pluginCtx: Context) { pluginCtx.jobs.registerExternalProvider('durable-test', durable.provider) } })).rejects.toThrow('already registered')
    await fiber.dispose()
    expect(durable.listeners.size).toBe(0)
    late({ type: 'progress', job: durable.provider.get(id) })
    expect(seen).toEqual([])
    expect(() => ctx.jobs.get(id)).toThrow('unknown job')
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    expect(ctx.jobs.get(id).id).toBe(id)
    expect(durable.cancelled).toEqual([])
  })

  it('waits for durable cancellation before finishing archive admission and terminal removal', async () => {
    const ctx = await setup()
    const durable = externalProvider()
    const sessionId = SessionId('owner')
    const id = durable.seed('durable-test-archive', sessionId)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    const commit = Promise.withResolvers<undefined>()
    durable.blockKill(commit.promise)
    let stopped = false
    const stop = ctx.parallel('workspace/session-stop', { sessionId }).then(() => { stopped = true })
    await Promise.resolve()
    expect(stopped).toBe(false)
    expect(ctx.jobs.get(id, sessionId).status).toBe('running')
    commit.resolve(undefined)
    await stop
    expect(durable.cancelled).toEqual(['session archived'])
    durable.settle(id, sessionId)
    const removal = Promise.withResolvers<undefined>()
    durable.blockRemove(removal.promise)
    const removed = ctx.jobs.remove(id, sessionId)
    expect(ctx.jobs.list(sessionId)).toHaveLength(1)
    removal.resolve(undefined)
    await removed
    expect(ctx.jobs.list(sessionId)).toEqual([])
  })

  it('filters completion replay by the registering scope and retains offline owner authorization', async () => {
    const ctx = await setup()
    const mine = createScope(ctx, {})
    const other = createScope(ctx, {})
    const live = await owner(ctx)
    const key = scopeOf(live.agent.ctx)
    if (key === undefined || scopeOf(mine.ctx) === undefined) throw new Error('missing test scope')
    bindScopeParent(key, scopeOf(mine.ctx)!)
    const durable = externalProvider()
    const id = durable.seed('durable-test-notice', live.agent.id)
    ctx.jobs.registerExternalProvider('durable-test', durable.provider)
    durable.settle(id, live.agent.id)
    expect(mine.ctx.get('jobs')!.pendingCompletions(live.agent.id)).toHaveLength(1)
    expect(other.ctx.get('jobs')!.pendingCompletions(live.agent.id)).toEqual([])
    const seen: JobEvent[] = []
    ctx.jobs.events.subscribe({ owner: SessionId('foreign') }, event => seen.push(event))
    await live.dispose()
    durable.settle(id, live.agent.id)
    expect(seen).toEqual([])
    expect(ctx.jobs.pendingCompletions(live.agent.id)).toHaveLength(1)
    await ctx.jobs.acknowledgeCompletion(id, live.agent.id)
    expect(ctx.jobs.pendingCompletions(live.agent.id)).toEqual([])
  })

  it('rejects preallocated process-local ids before calling a producer', async () => {
    const ctx = await setup()
    const run = vi.fn(() => ({ cancel() {}, done: Promise.resolve({ status: 'completed' as const }) }))
    expect(() => ctx.jobs.start({ id: JobId('bash-fixed'), kind: 'bash', label: 'invalid identity', run })).toThrow('do not accept preallocated')
    expect(run).not.toHaveBeenCalled()
  })
})
