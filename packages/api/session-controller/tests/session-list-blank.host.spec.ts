/**
 * The summary blank bit means "no conversation or accepted standalone work",
 * not "log empty": configuration commands, plan/mode, permission knobs,
 * and session titles do not clear it. A human prompt, turn start, owned job,
 * or supported media/report activity does. The list and create paths share
 * this predicate so a no-turn activity is visible and cannot be reused.
 * A resumed Session publishes its own blankness and recency regardless
 * of which projections were read before publication.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  MemorySessionDataService, createLiveSession, createUnpublishedSession, mountAgentLoopTestDependencies, mountAgentLoopTestHarness,
  registerTestAgent,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandId } from '@deepseek-ai/dsh-commands/types'
// Side-effect type imports: the configuration-event SessionEventMap merges.
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
// Side-effect type import: the configuration-event SessionEventMap merges Image2 job events.
import type {} from '@deepseek-ai/dsh-image2-mode/types'
import type { VideoJobId } from '@deepseek-ai/dsh-tool-generate-video/types'
import type { InventoryRunId } from '../../../client/ui-inventory-reconciliation/src/types.ts'
import type { SessionSummary } from '../src/types.ts'
import { createSessionTestRemote, type TestSessionRemote } from './test-remote.ts'
import { applySessionListMetadata } from '../src/list.ts'
type JobId = SessionEvent<'job/registered'>['data']['jobId']

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'session-controller-test-context': { kind: 'session-controller-test-context' }
  }
}

let nextFixtureId = 0
const ownedContexts = new Set<Context>()
const ownedRoots = new Set<string>()
afterEach(async () => {
  await Promise.all([...ownedContexts].map(ctx => ctx.fiber.dispose()))
  ownedContexts.clear()
  await Promise.all([...ownedRoots].map(root => rm(root, { recursive: true, force: true })))
  ownedRoots.clear()
})

async function harness(): Promise<{ ctx: Context; remote: TestSessionRemote; attach: (session: Session) => Promise<void> }> {
  const ctx = new Context()
  ownedContexts.add(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(AgentRegistry)
  return {
    ctx,
    remote: await createSessionTestRemote(ctx, { defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: '/tmp' }),
    attach: async (session) => {
      await registerTestAgent(ctx, { id: session.id, session, status: 'idle', ctx } as Agent)
    },
  }
}

/** Append the standalone (non-conversation) event family a fresh session can accumulate. */
function appendStandalone(session: Session): void {
  session.append('command/run', {
    commandId: brandString<CommandId>('blank-cmd-1'), name: 'plan', args: '', source: { kind: 'user' },
  })
  session.append('plan/mode', { active: true })
  session.append('command/done', { commandId: brandString<CommandId>('blank-cmd-1'), kind: 'success', text: 'Plan mode on.' })
  session.append('session/title', {
    title: 'standalone title', messageSeqs: [], source: { kind: 'fallback' },
  })
  // Permission configuration events from a /permission switch on a fresh session.
  session.append('permission/preset', { preset: 'danger-full-access' })
  session.append('sandbox/mode', { mode: 'danger-full-access' })
}

async function listBlank(remote: TestSessionRemote, id: string): Promise<boolean | undefined> {
  const result = await remote.list({})
  if (!result.ok) throw new Error('list failed')
  return result.value.items.find(item => item.sessionId === id)?.blank
}

describe('summary blank = no conversation or accepted standalone activity', () => {
  it('keeps a Session with only an inventory command visible in the list', async () => {
    const { ctx, remote, attach } = await harness()
    try {
      const session = await createLiveSession(ctx, { id: brandString<SessionId>(`blank-fixture-${String(++nextFixtureId)}`) })
      await attach(session)
      const commandId = brandString<CommandId>('inventory-command')
      session.append('command/run', {
        commandId, name: 'inventory-reconciliation', args: ' ["inventory.xlsx",5,98,0]', source: { kind: 'user' },
      })
      session.append('command/done', { commandId, kind: 'success' })
      expect(await listBlank(remote, session.id)).toBe(false)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps a Session with an inventory reconciliation visible in the list', async () => {
    const { ctx, remote, attach } = await harness()
    try {
      const session = await createLiveSession(ctx, { id: brandString<SessionId>(`blank-fixture-${String(++nextFixtureId)}`) })
      await attach(session)
      const record = {
        id: '00000000-0000-4000-8000-000000000001' as InventoryRunId,
        filename: 'inventory.xlsx', prompt: '', status: 'running',
      } as const
      session.append('inventory/reconciliation', record)
      expect(await listBlank(remote, session.id)).toBe(false)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps a direct-video Session visible and advances activity on completion', async () => {
    const { ctx, remote, attach } = await harness()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000)
      const session = await createLiveSession(ctx, { id: brandString<SessionId>(`blank-fixture-${String(++nextFixtureId)}`) })
      await attach(session)
      const settings = {
        jobId: 'list-video-job' as VideoJobId, prompt: 'paper plane', aspectRatio: 'portrait' as const,
        resolution: '768p' as const, duration: 5, content: [],
      }
      vi.setSystemTime(2_000)
      session.append('video/generation', { ...settings, status: 'running' })
      expect(await listBlank(remote, session.id)).toBe(false)
      vi.setSystemTime(3_000)
      session.append('video/generation', { ...settings, status: 'failed', error: 'provider unavailable' })
      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({ blank: false, updatedAt: 3_000 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('standalone events (command lifecycle, plan/mode, title) keep the session blank', async () => {
    const { ctx, remote, attach } = await harness()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('blank-standalone-events') })
    await attach(session)
    expect(await listBlank(remote, session.id)).toBe(true)
    appendStandalone(session)
    expect(await listBlank(remote, session.id)).toBe(true)
  })

  it('a direct human message clears blank before any model turn starts', async () => {
    const { ctx, remote, attach } = await harness()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000)
      const session = await createLiveSession(ctx, { id: brandString<SessionId>(`blank-fixture-${String(++nextFixtureId)}`) })
      await attach(session)
      vi.setSystemTime(2_000)
      session.append('user/message', createUserMessage({
        content: [{ type: 'text', text: 'Please inspect these products.' }],
        source: { kind: 'user' },
      }), { surfaceOp: 'append' })

      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({
        blank: false,
        updatedAt: 2_000,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not classify non-human user-source messages as activity', () => {
    const event: SessionEvent<'user/message'> = {
      type: 'user/message', seq: SessionSeq(0), time: 2_000,
      data: createUserMessage({
        content: [{ type: 'text', text: 'Injected context.' }],
        source: { kind: 'session-controller-test-context' },
      }),
      surfaceOp: 'append',
    }

    expect(applySessionListMetadata({ blank: true, lastPromptAt: null }, event)).toEqual({
      blank: true,
      lastPromptAt: null,
    })
  })

  it('owned background job events clear blank and advance activity on settlement', async () => {
    const { ctx, remote, attach } = await harness()
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000)
      const session = await createLiveSession(ctx, { id: brandString<SessionId>(`blank-fixture-${String(++nextFixtureId)}`) })
      await attach(session)
      vi.setSystemTime(2_000)
      session.append('job/registered', {
        jobId: brandString<JobId>('product-compliance-1'), owner: session.id, kind: 'product-compliance',
        label: 'Product compliance report', startedAt: 2_000,
      })
      expect(await listBlank(remote, session.id)).toBe(false)

      vi.setSystemTime(3_000)
      session.append('job/settled', {
        jobId: brandString<JobId>('product-compliance-1'), owner: session.id, kind: 'product-compliance',
        label: 'Product compliance report', startedAt: 2_000, finishedAt: 3_000,
        status: 'completed', cause: 'producer', producerReported: true,
      })
      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({
        blank: false,
        updatedAt: 3_000,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('the first turn clears blank', async () => {
    const { ctx, remote, attach } = await harness()
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('blank-first-turn') })
    await attach(session)
    appendStandalone(session)
    session.append('turn/start', { turn: 0 })
    expect(await listBlank(remote, session.id)).toBe(false)
  })

  it.each(['image2/job-start', 'image2/layer-task', 'image2/layers'] as const)('%s clears blank and advances the latest activity time', async (type) => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(1_000))
      const { ctx, remote, attach } = await harness()
      const session = await createLiveSession(ctx, { id: brandString<SessionId>(`blank-fixture-${String(++nextFixtureId)}`) })
      await attach(session)
      vi.setSystemTime(new Date(2_000))
      session.appendIgnorable(type, {} as never)

      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({
        blank: false,
        updatedAt: 2_000,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['luopan/report-published', 'luopan/picks-published'] as const)('a Luopan %s card clears blank and advances the latest activity time', async (type) => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(1_000))
      const { ctx, remote, attach } = await harness()
      const session = await createLiveSession(ctx, { id: brandString<SessionId>(`blank-fixture-${String(++nextFixtureId)}`) })
      await attach(session)
      vi.setSystemTime(new Date(2_000))
      session.append(type, {} as never)

      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({
        blank: false,
        updatedAt: 2_000,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a logo-removal publication clears blank so the dated title lists and the session is not reused', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(1_000))
      const { ctx, remote, attach } = await harness()
      const session = await createLiveSession(ctx, { id: brandString<SessionId>(`blank-fixture-${String(++nextFixtureId)}`) })
      await attach(session)
      vi.setSystemTime(new Date(2_000))
      session.append('productPipeline/logo-removal', {} as never)

      const response = await remote.list({})
      if (!response.ok) throw new Error('list failed')
      expect(response.value.items.find(item => item.sessionId === session.id)).toMatchObject({
        blank: false,
        updatedAt: 2_000,
      })
    } finally {
      vi.useRealTimers()
    }
  })
})

/**
 * Mount the real AgentLoop over JSONL persistence without the projection
 * cache, whose creation checkpoint would otherwise compute every unit before
 * the Session Controller observes the published Session.
 */
async function resumeHarness(): Promise<{ ctx: Context; memoryCtx: Context; remote: TestSessionRemote; cwd: string }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-list-blank-'))
  ownedRoots.add(root)
  const ctx = new Context()
  ownedContexts.add(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(JsonlSessionPersistence, { root })
  const remote = await createSessionTestRemote(ctx, { defaultModelSelection: () => ({ provider: 'p', model: 'm' }), cwd: root })
  await mountAgentLoopTestHarness(ctx)
  const memoryCtx = new Context()
  ownedContexts.add(memoryCtx)
  await memoryCtx.plugin(MemorySessionDataService)
  return { ctx, memoryCtx, remote, cwd: root }
}

/** Store one Session through persistence so a later resume seeds it from disk. */
async function storeSession(ctx: Context, memoryCtx: Context, id: SessionId, cwd: string, events: readonly SessionEvent[]): Promise<void> {
  const prepared = await createUnpublishedSession(memoryCtx, { id, meta: { cwd } })
  const handle = await ctx.sessionPersistence.create(prepared.header)
  await handle.append(events)
  await handle.close()
}

/** Configuration events a Session records at creation, before any prompt. */
const configurationEvents = [
  { type: 'permission/preset', seq: SessionSeq(0), time: 1, data: { preset: 'danger-full-access' } },
  { type: 'sandbox/mode', seq: SessionSeq(1), time: 2, data: { mode: 'danger-full-access' } },
  { type: 'approval/policy', seq: SessionSeq(2), time: 3, data: { policy: 'never' } },
] as SessionEvent[]

/** Resume one stored Session and collect the summaries published for it. */
async function resumeAndObserve(ctx: Context, remote: TestSessionRemote, id: SessionId): Promise<{
  added: SessionSummary[]
  listed: SessionSummary | undefined
}> {
  const added: SessionSummary[] = []
  ctx.on('api-session/added', (summary) => {
    if (summary.sessionId === id) added.push(summary)
  })
  await ctx.agents.resume({ resumeSessionId: id })
  const listed = await remote.list({})
  if (!listed.ok) throw new Error('list failed')
  return { added, listed: listed.value.items.find(item => item.sessionId === id) }
}

describe('resumed Session summaries', () => {
  it('publish a turnless resumed Session as blank', async () => {
    const { ctx, memoryCtx, remote, cwd } = await resumeHarness()
    const id = 'session-resumed-blank' as SessionId
    await storeSession(ctx, memoryCtx, id, cwd, configurationEvents)

    const { added, listed } = await resumeAndObserve(ctx, remote, id)

    expect(added.length).toBeGreaterThan(0)
    expect(added.map(summary => summary.blank)).toEqual(added.map(() => true))
    expect(listed?.blank).toBe(true)
  })

  it('publish a resumed conversation as non-blank', async () => {
    const { ctx, memoryCtx, remote, cwd } = await resumeHarness()
    const id = 'session-resumed-conversation' as SessionId
    await storeSession(ctx, memoryCtx, id, cwd, [
      ...configurationEvents,
      { type: 'turn/start', seq: SessionSeq(3), time: 4, data: { turn: 1 } },
      {
        type: 'user/message', seq: SessionSeq(4), time: 4,
        data: createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }),
        surfaceOp: 'append',
      },
      { type: 'turn/end', seq: SessionSeq(5), time: 5, data: { turn: 1, reason: { kind: 'completed' } } },
    ] as SessionEvent[])

    const { added, listed } = await resumeAndObserve(ctx, remote, id)

    expect(added.length).toBeGreaterThan(0)
    expect(added.map(summary => summary.blank)).toEqual(added.map(() => false))
    expect(listed?.blank).toBe(false)
  })

  it('publish a resumed conversation with its last prompt time from the first frame', async () => {
    const { ctx, memoryCtx, remote, cwd } = await resumeHarness()
    const id = 'session-resumed-recency' as SessionId
    const promptAt = Date.now() + 60_000
    await storeSession(ctx, memoryCtx, id, cwd, [
      ...configurationEvents,
      { type: 'turn/start', seq: SessionSeq(3), time: promptAt, data: { turn: 1 } },
      {
        type: 'user/message', seq: SessionSeq(4), time: promptAt,
        data: createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }),
        surfaceOp: 'append',
      },
      { type: 'turn/end', seq: SessionSeq(5), time: promptAt + 1, data: { turn: 1, reason: { kind: 'completed' } } },
    ] as SessionEvent[])

    const { added, listed } = await resumeAndObserve(ctx, remote, id)

    expect(added.length).toBeGreaterThan(0)
    expect(added.map(summary => [summary.updatedAt, summary.blank])).toEqual(added.map(() => [promptAt, false]))
    expect(Object.keys(added[0]?.projections?.values ?? {})).toContain('sessionListMetadata')
    expect(Object.keys(added[0]?.projections?.values ?? {})).toEqual(expect.arrayContaining([...ctx.sessionProjections.summaryKeys()]))
    expect(listed?.updatedAt).toBe(promptAt)
    expect(listed?.blank).toBe(false)
  })
})
