import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import LlmRuntime, { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import type { Agent } from '@deepseek-ai/dsh-agent'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import * as ToolJobs from '../src/index.ts'
import { completionDeliveryProjection, completionMessageId } from '../src/completion.ts'
import { externalProvider } from '../../jobs-local/tests/external-provider.ts'

const contexts: Context[] = []
const roots: string[] = []
const releaseBarriers: (() => void)[] = []

function barrier() {
  const value = Promise.withResolvers<undefined>()
  releaseBarriers.push(() => { value.resolve(undefined) })
  return { promise: value.promise, resolve: () => { value.resolve(undefined) } }
}

class NoticeAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    options.signal?.throwIfAborted()
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'Completion received.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Completion received.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function boot(root: string, sessionsRoot = join(root, 'sessions'), jobConfig: ToolJobs.Config = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  const modules = new Map<string, unknown>([
    ['sessions', SessionStore], ['session-data', PersistedSessionDataService],
    ['projections', SessionProjections], ['persistence', JsonlSessionPersistence],
    ['llm', LlmRuntime], ['prompt', SystemPrompt], ['tools', ToolRuntime], ['agents', AgentRegistry],
    ['executor', NativeToolExecutor], ['loop', AgentLoop], ['jobs', LocalJobRegistry], ['job-tools', ToolJobs],
  ])
  ctx.loader.builtins.include = class extends Include {
    override import(name: string): unknown {
      if (name.startsWith('cordis:')) return super.import(name)
      const plugin = modules.get(name)
      if (plugin === undefined) throw new Error('unexpected completion fixture plugin ' + name)
      return plugin
    }
  }
  const config = join(root, 'completion.cordis.yml')
  await writeFile(config, [
    '- name: sessions', '- name: session-data', '- name: projections', '- name: persistence', '  config:',
    '    root: ' + JSON.stringify(sessionsRoot), '    compression: none',
    '- name: llm', '- name: prompt', '- name: tools', '- name: agents', '- name: executor', '- name: loop',
    '  config:', '    agents: []', '- name: jobs', '- name: job-tools', '  config:',
    '    completionDelivery: ' + JSON.stringify(jobConfig.completionDelivery ?? 'wakeup'),
    ...Object.entries(jobConfig).filter(([key]) => key !== 'completionDelivery')
      .map(([key, value]) => '    ' + key + ': ' + JSON.stringify(value)), '',
  ].join('\n'))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const adapter = new NoticeAdapter()
  ctx.effect(() => ctx.llm.registerAdapter(['notice-test'], adapter), 'completion fixture text model')
  return { ctx, adapter }
}

async function fixture(config: ToolJobs.Config = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-completion-loader-'))
  roots.push(root)
  const { ctx, adapter } = await boot(root, join(root, 'sessions'), config)
  const owner = (await ctx.agents.create({ sessionId: SessionId('notice-loader-owner'), meta: { cwd: root },
    agentOptions: { provider: 'notice-test', model: 'idle' } })).agent
  const durable = externalProvider()
  const id = durable.seed('durable-test-loader', owner.id)
  ctx.jobs.registerExternalProvider('durable-test', durable.provider)
  const reconnect = () => durable.provider.start({ id, owner: owner.id, kind: 'durable-test', label: 'retained completion fixture',
    run: () => { throw new Error('fixture job is already terminal') } })
  return { root, ctx, adapter, owner, durable, id, reconnect }
}

function admitted(owner: Agent, id: ReturnType<typeof completionMessageId>) {
  return owner.session.snapshotEvents().filter(event => event.type === 'user/message' && event.data.id === id)
}

function insertions(owner: Agent, id: ReturnType<typeof completionMessageId>) {
  return owner.session.snapshotEvents().flatMap(event => event.type === 'agent/inbox/spliced'
    ? event.data.inserted.filter(message => message.id === id) : [])
}

afterEach(async () => {
  for (const release of releaseBarriers.splice(0)) release()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('completion notices through REAL Loader and AgentLoop', () => {
  it('reserves a claimed notice through request preparation, concurrent reconnects and tool-plugin HMR', async () => {
    const f = await fixture()
    const entered = barrier()
    const release = barrier()
    const off = f.ctx.on('agent/request', async (_request, next) => { entered.resolve(); await release.promise; return next() })
    f.durable.settle(f.id, f.owner.id)
    await entered.promise
    expect(f.owner.inbox.nextTurn).toEqual([])
    expect(f.owner.inbox.nextStep).toEqual([])
    await Promise.all(Array.from({ length: 4 }, async () => { f.reconnect(); await Promise.resolve() }))
    const entry = [...f.ctx.loader.entries()].find(candidate => candidate.options.name === 'job-tools')
    if (entry === undefined) throw new Error('completion Loader entry is unavailable')
    await entry.update({ config: { completionDelivery: 'wakeup', maxConsecutiveWakes: 10 } })
    await f.ctx.loader.await()
    expect(insertions(f.owner, completionMessageId(f.id))).toHaveLength(1)
    release.resolve()
    await f.owner.whenIdle()
    off()
    await vi.waitFor(() => { expect(f.ctx.jobs.pendingCompletions(f.owner.id)).toEqual([]) })
    expect(admitted(f.owner, completionMessageId(f.id))).toHaveLength(1)
    expect(f.adapter.requests).toHaveLength(1)
  })

  it.each(['error', 'cancel'] as const)('releases a claim after request preparation %s without acknowledging the outbox', async (failure) => {
    const f = await fixture()
    const entered = barrier()
    const release = barrier()
    const off = f.ctx.on('agent/request', async (_request, next) => {
      entered.resolve()
      await release.promise
      if (failure === 'error') throw new Error('request preparation unavailable')
      return next()
    })
    f.durable.settle(f.id, f.owner.id)
    await entered.promise
    if (failure === 'cancel') f.owner.cancel({ kind: 'user' })
    release.resolve()
    await f.owner.whenIdle()
    off()
    expect(admitted(f.owner, completionMessageId(f.id))).toEqual([])
    expect(f.ctx.jobs.pendingCompletions(f.owner.id)).toHaveLength(1)
    const delivery = await f.ctx.sessionProjections.register(completionDeliveryProjection)
    try {
      expect(delivery.stateOf(f.owner.session).claimed).toEqual([])
    } finally {
      await delivery.dispose()
    }
    f.reconnect()
    await vi.waitFor(() => { expect(admitted(f.owner, completionMessageId(f.id))).toHaveLength(1) })
    await f.owner.whenIdle()
    expect(f.adapter.requests).toHaveLength(1)
  })

  it('retries an unadmitted claim from a persisted crash snapshot on a new owner', async () => {
    const f = await fixture()
    const entered = barrier()
    const release = barrier()
    f.ctx.on('agent/request', async (_request, next) => { entered.resolve(); await release.promise; return next() })
    f.durable.settle(f.id, f.owner.id)
    await entered.promise
    await f.ctx.sessions.flush(f.owner.session)
    const crashRoot = join(f.root, 'crashed-sessions')
    await cp(join(f.root, 'sessions'), crashRoot, { recursive: true })
    f.owner.cancel({ kind: 'user' })
    release.resolve()
    await f.owner.whenIdle()
    await f.ctx.fiber.dispose()
    const restarted = await boot(f.root, crashRoot)
    restarted.ctx.jobs.registerExternalProvider('durable-test', f.durable.provider)
    const resumed = (await restarted.ctx.agents.resume({ resumeSessionId: f.owner.id,
      agentOptions: { provider: 'notice-test', model: 'idle' } })).agent
    await resumed.whenIdle()
    await vi.waitFor(() => { expect(admitted(resumed, completionMessageId(f.id))).toHaveLength(1) })
    expect(insertions(resumed, completionMessageId(f.id))).toHaveLength(2)
    expect(restarted.adapter.requests).toHaveLength(1)
  })

  it.each([
    { label: 'wakeup', config: { completionDelivery: 'wakeup' } as ToolJobs.Config, expectedRequests: 1 },
    { label: 'quiet', config: { completionDelivery: 'quiet' } as ToolJobs.Config, expectedRequests: 0 },
  ])('resumes a persisted notice queued before a crash under $label without another insertion', async ({ config, expectedRequests }) => {
    const f = await fixture()
    const entered = barrier()
    const release = barrier()
    const maintenance = f.owner.runMaintenance(async () => { entered.resolve(); await release.promise })
    await entered.promise
    f.durable.settle(f.id, f.owner.id)
    await vi.waitFor(() => { expect(f.owner.inbox.nextTurn).toHaveLength(1) })
    expect(admitted(f.owner, completionMessageId(f.id))).toEqual([])
    expect(insertions(f.owner, completionMessageId(f.id))).toHaveLength(1)
    await f.ctx.sessions.flush(f.owner.session)
    const crashRoot = join(f.root, 'queued-crash-sessions')
    await cp(join(f.root, 'sessions'), crashRoot, { recursive: true })
    f.owner.cancel({ kind: 'disposed' }, { keepInbox: true })
    release.resolve()
    await maintenance
    await f.ctx.fiber.dispose()
    expect(f.adapter.requests).toEqual([])
    const restarted = await boot(f.root, crashRoot, config)
    restarted.ctx.jobs.registerExternalProvider('durable-test', f.durable.provider)
    const initialized = barrier()
    const finishInitialization = barrier()
    restarted.ctx.on('agent/created', async () => { initialized.resolve(); await finishInitialization.promise })
    const resume = restarted.ctx.agents.resume({ resumeSessionId: f.owner.id,
      agentOptions: { provider: 'notice-test', model: 'idle' } })
      .then(result => ({ kind: 'created' as const, result }), (error: unknown) => ({ kind: 'failed' as const, error }))
    await initialized.promise
    const restoringOwner = restarted.ctx.agents.get(f.owner.id)
    if (restoringOwner === undefined) throw new Error('restoring completion owner is unavailable')
    await Promise.all(Array.from({ length: 4 }, async () => { f.reconnect(); await Promise.resolve() }))
    const entry = [...restarted.ctx.loader.entries()].find(candidate => candidate.options.name === 'job-tools')
    if (entry === undefined) throw new Error('restored completion Loader entry is unavailable')
    await entry.update({ config })
    await restarted.ctx.loader.await()
    await restoringOwner.ctx.plugin(ToolJobs, config)
    expect(insertions(restoringOwner, completionMessageId(f.id))).toHaveLength(1)
    finishInitialization.resolve()
    const creation = await resume
    if (creation.kind === 'failed') throw creation.error
    const resumed = creation.result.agent
    await resumed.whenIdle()
    if (expectedRequests === 1) {
      await vi.waitFor(() => { expect(admitted(resumed, completionMessageId(f.id))).toHaveLength(1) })
      await vi.waitFor(() => { expect(restarted.ctx.jobs.pendingCompletions(resumed.id)).toEqual([]) })
      expect(resumed.inbox.nextTurn).toEqual([])
      expect(resumed.inbox.nextStep).toEqual([])
    } else {
      expect(admitted(resumed, completionMessageId(f.id))).toEqual([])
      expect(resumed.inbox.nextTurn).toHaveLength(1)
      expect(resumed.inbox.nextStep).toEqual([])
      expect(restarted.ctx.jobs.pendingCompletions(resumed.id)).toHaveLength(1)
    }
    expect(insertions(resumed, completionMessageId(f.id))).toHaveLength(1)
    expect(restarted.adapter.requests).toHaveLength(expectedRequests)
  })

  it('leaves an existing queued notice asleep after the same owner exhausts its wake budget', async () => {
    const f = await fixture({ completionDelivery: 'wakeup', maxConsecutiveWakes: 1 })
    f.durable.settle(f.id, f.owner.id)
    await vi.waitFor(() => { expect(admitted(f.owner, completionMessageId(f.id))).toHaveLength(1) })
    await f.owner.whenIdle()
    await vi.waitFor(() => { expect(f.ctx.jobs.pendingCompletions(f.owner.id)).toEqual([]) })
    expect(f.adapter.requests).toHaveLength(1)
    const id = f.durable.seed('durable-test-budget-exhausted', f.owner.id)
    const wakePending = vi.spyOn(f.owner, 'wakePending')
    f.durable.settle(id, f.owner.id)
    await vi.waitFor(() => { expect(f.owner.inbox.nextStep).toHaveLength(1) })
    const replayedOutbox = vi.spyOn(f.durable.provider, 'pendingCompletions')
    await Promise.all(Array.from({ length: 4 }, async () => {
      f.durable.provider.start({ id, owner: f.owner.id, kind: 'durable-test', label: 'queued completion past wake cap',
        run: () => { throw new Error('fixture job is already terminal') } })
      await Promise.resolve()
    }))
    await vi.waitFor(() => { expect(replayedOutbox).toHaveBeenCalledTimes(4) })
    await f.owner.whenIdle()
    expect(insertions(f.owner, completionMessageId(id))).toHaveLength(1)
    expect(admitted(f.owner, completionMessageId(id))).toEqual([])
    expect(f.ctx.jobs.pendingCompletions(f.owner.id)).toHaveLength(1)
    expect(f.owner.inbox.nextStep).toHaveLength(1)
    expect(wakePending).not.toHaveBeenCalled()
    expect(f.adapter.requests).toHaveLength(1)
  })

  it('retries a failed Session checkpoint without re-enqueuing or re-admitting the notice', async () => {
    const f = await fixture()
    const failedCheckpoint = f.ctx.on('session/flush', async () => { throw new Error('notice checkpoint unavailable') })
    f.durable.settle(f.id, f.owner.id)
    await vi.waitFor(() => { expect(admitted(f.owner, completionMessageId(f.id))).toHaveLength(1) })
    await f.owner.whenIdle()
    expect(f.ctx.jobs.pendingCompletions(f.owner.id)).toHaveLength(1)
    failedCheckpoint()
    await Promise.all(Array.from({ length: 4 }, async () => { f.reconnect(); await Promise.resolve() }))
    await vi.waitFor(() => { expect(f.ctx.jobs.pendingCompletions(f.owner.id)).toEqual([]) })
    expect(insertions(f.owner, completionMessageId(f.id))).toHaveLength(1)
    expect(admitted(f.owner, completionMessageId(f.id))).toHaveLength(1)
    expect(f.adapter.requests).toHaveLength(1)
  })

  it('removes a queued legacy copy already admitted in duplicate history without another model request', async () => {
    const f = await fixture()
    const failedCheckpoint = f.ctx.on('session/flush', async () => { throw new Error('legacy notice checkpoint unavailable') })
    f.durable.settle(f.id, f.owner.id)
    await vi.waitFor(() => { expect(admitted(f.owner, completionMessageId(f.id))).toHaveLength(1) })
    await f.owner.whenIdle()
    const event = f.owner.session.snapshotEvents().find(item => item.type === 'user/message'
      && item.data.id === completionMessageId(f.id))
    if (event?.type !== 'user/message') throw new Error('expected model-admitted notice')
    f.owner.session.append('user/message', event.data, { surfaceOp: 'append' })
    f.owner.inject(event.data)
    expect(f.owner.inbox.nextStep).toHaveLength(1)
    failedCheckpoint()
    f.reconnect()
    await vi.waitFor(() => { expect(f.ctx.jobs.pendingCompletions(f.owner.id)).toEqual([]) })
    expect(f.owner.inbox.nextTurn).toEqual([])
    expect(f.owner.inbox.nextStep).toEqual([])
    expect(admitted(f.owner, completionMessageId(f.id))).toHaveLength(2)
    expect(f.owner.session.snapshotEvents().some(item => item.type === 'agent/inbox/spliced'
      && item.data.outcome === 'canceled' && item.data.removedCount === 1)).toBe(true)
    expect(f.adapter.requests).toHaveLength(1)
  })
})
