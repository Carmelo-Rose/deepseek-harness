import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import type { KvUnit } from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import type { JobEvent, JobSpec, JobView } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  ProductJobs, ProductJobStateFailure, productJobRecordSchema, productJobsDomain,
} from '../src/product-jobs.ts'
import type { ProductJobCompletion, ProductJobExecutor, ProductJobRecord } from '../src/product-jobs.ts'
import type { ProductPipelineJobId } from '../src/types.ts'
import { domainProductJobsStore } from '../src/job-store.ts'

const owner = 'product-owner' as SessionId
const contexts: Context[] = []
const providers: ProductJobs[] = []
const roots: string[] = []
const releaseBarriers: (() => void)[] = []

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((resolveValue, rejectValue) => { resolve = resolveValue; reject = rejectValue })
  releaseBarriers.push(() => { reject(new Error('fixture barrier released during teardown')) })
  // Teardown can reject a barrier after an assertion failed before its owner awaited it.
  void promise.catch(() => {})
  return { promise, resolve, reject }
}

function completion(record: ProductJobRecord, status: 'completed' | 'killed' = 'completed'): ProductJobCompletion {
  return {
    outcome: { status, result: 'published main.png' },
    settled: {
      jobId: record.id.toString() as ProductPipelineJobId, relativePath: record.request.relativePath,
      overall: status === 'killed' ? 'cancelled' : 'succeeded', mainBackend: 'cloud',
      branches: [{ branch: 'main', status: 'succeeded', failedSources: [] }], publishedFiles: ['main.png'], error: null,
    },
  }
}

async function mount(executor: Omit<ProductJobExecutor, 'ownerArchived' | 'publishedFiles'>
  & Partial<Pick<ProductJobExecutor, 'ownerArchived' | 'publishedFiles'>>, rootOverride?: string, notifyOnSuccess = true) {
  const root = rootOverride ?? await mkdtemp(join(tmpdir(), 'dsh-product-jobs-'))
  if (rootOverride === undefined) roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const kv = ctx.storage.backend.get('json').kv!
  const open = kv.open.bind(kv)
  let unit: KvUnit | undefined
  vi.spyOn(kv, 'open').mockImplementation(async (descriptor) => {
    const opened = await open(descriptor)
    if (descriptor.name === 'product_jobs') unit = opened
    return opened
  })
  const domain = await ctx.storageDomain.open(productJobsDomain)
  if (unit === undefined) throw new Error('fixture did not capture product_jobs unit')
  const jobs = new ProductJobs(ctx, domainProductJobsStore(domain), {
    ownerArchived: () => false, publishedFiles: async () => [], ...executor,
  }, notifyOnSuccess)
  providers.push(jobs)
  return { ctx, jobs, unit, root }
}

async function admit(jobs: ProductJobs) {
  return await jobs.admit({
    owner, tenant: 'tenant', sourceRoot: '/sources', detailRoot: '/details',
    request: { relativePath: '62604171', workflowId: '', mainBackend: 'cloud', range: 'main' },
    cloudConfig: {
      model: 'gpt-image-2.5', promptVersion: 'trial-v1', prompt: 'retain product details', concurrency: 2,
      referenceMaxEdge: 2000, referenceJpegQuality: 95, sourceVisionMaxTokens: 800, classificationVersion: 'whole-v1',
      classifier: { enabled: true, baseUrl: 'https://vision.example', model: 'vision', apiKeyEnv: 'TEST_KEY',
        minConfidence: 0.8, timeoutMs: 10_000 },
    },
    sourceManifest: [{ stem: 'original', name: 'original.jpg', hash: 'source-hash' }],
    stagingRoot: '/staging', startedAt: Date.now(), deadline: Date.now() + 60_000,
  })
}

async function start(jobs: ProductJobs, record: ProductJobRecord): Promise<void> {
  const spec: JobSpec = { id: record.id, owner, kind: 'product-set', label: 'main',
    run: () => { throw new Error('external provider must use its persisted executor') } }
  expect(jobs.start(spec)).toBe(record.id)
  await jobs.activate(record.id, owner)
}

function pendingExecution(signal: AbortSignal): Promise<ProductJobCompletion> {
  return new Promise((_resolve, reject) => {
    const abort = (): void => {
      const reason: unknown = signal.reason
      reject(reason instanceof Error ? reason : new Error('execution aborted'))
    }
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

function errorMessages(context: Context): string[] {
  return context.logger.buffer.filter(message => message.type === 'error').map((message) => {
    const text: unknown = message.args[0]
    return typeof text === 'string' ? text : ''
  })
}

afterEach(async () => {
  const closing = providers.splice(0).map(provider => provider.close())
  for (const release of releaseBarriers.splice(0)) release()
  await Promise.all(closing)
  await Promise.all(contexts.splice(0).map(context => context.fiber.dispose()))
  vi.useRealTimers()
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('durable product jobs', () => {
  it('cancels archived owners on restart without launching their vendor executor and retains verified published paths', async () => {
    const first = await mount({ run: async record => completion(record), recordSettlement: async () => true })
    const record = await admit(first.jobs)
    await first.jobs.update(record.id, current => ({ ...current, ready: true,
      published: [{ branch: 'main', path: '主图/keep.png', sha256: 'a'.repeat(64) }] }))
    await first.jobs.close()
    const run = vi.fn(async (saved: ProductJobRecord) => completion(saved))
    const publishedFiles = vi.fn(async () => ['主图/keep.png'])
    const restored = await mount({ run, recordSettlement: async () => false,
      ownerArchived: () => true, publishedFiles }, first.root)
    await restored.jobs.restore()
    expect((await restored.jobs.wait(record.id, 30_000, owner)).status).toBe('killed')
    expect(run).not.toHaveBeenCalled()
    expect(publishedFiles).toHaveBeenCalledTimes(1)
    expect(restored.jobs.record(record.id)).toMatchObject({ detail: 'session-archived',
      noticeAck: true, read: false, settled: { overall: 'cancelled', publishedFiles: ['主图/keep.png'] } })
    expect(restored.jobs.pendingCompletions(owner)).toEqual([])
    expect((await restored.jobs.read(record.id, owner)).result).toContain('会话已归档')
    await expect(admit(restored.jobs)).rejects.toMatchObject({ name: 'AbortError' })
    expect(() => restored.jobs.start({ id: record.id, owner, kind: 'product-set', label: 'archived', run: () => { throw new Error('must stay cancelled') } }))
      .toThrow('owner is archived')
    await expect(restored.jobs.activate(record.id, owner)).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('aborts an archived live executor despite a cancellation commit fault, then cancels it before vendor execution on restart', async () => {
    let archived = false
    let aborted = false
    const cleanup = vi.fn(async () => {})
    const first = await mount({ ownerArchived: () => archived, cleanup,
      run: async (_record, signal) => {
        signal.addEventListener('abort', () => { aborted = true }, { once: true })
        return await pendingExecution(signal)
      }, recordSettlement: async () => true })
    const record = await admit(first.jobs)
    await start(first.jobs, record)
    archived = true
    vi.spyOn(first.unit, 'putRecord').mockRejectedValueOnce(new Error('cancel commit unavailable'))
    await expect(first.jobs.kill(record.id, owner, 'session archived')).rejects.toThrow('cancel commit unavailable')
    expect(aborted).toBe(true)
    expect(first.jobs.record(record.id)?.status).toBe('running')
    expect(cleanup).not.toHaveBeenCalled()
    await first.jobs.close()
    const run = vi.fn(async (saved: ProductJobRecord) => completion(saved))
    const restored = await mount({ ownerArchived: () => true, run, recordSettlement: async () => false }, first.root)
    await restored.jobs.restore()
    expect((await restored.jobs.wait(record.id, 30_000, owner)).status).toBe('killed')
    expect(run).not.toHaveBeenCalled()
  })

  it('retains archived work without launching or cleaning it when published-byte verification fails', async () => {
    const first = await mount({ run: async record => completion(record), recordSettlement: async () => true })
    const record = await admit(first.jobs)
    await first.jobs.update(record.id, current => ({ ...current, ready: true }))
    await first.jobs.close()
    const run = vi.fn(async (saved: ProductJobRecord) => completion(saved))
    const cleanup = vi.fn(async () => {})
    const restored = await mount({ run, cleanup, ownerArchived: () => true, recordSettlement: async () => false,
      publishedFiles: async () => { throw new Error('published bytes unavailable') } }, first.root)
    await restored.jobs.restore()
    await expect(restored.jobs.wait(record.id, 30_000, owner)).rejects.toBeInstanceOf(ProductJobStateFailure)
    expect(restored.jobs.record(record.id)?.status).toBe('running')
    expect(run).not.toHaveBeenCalled()
    expect(cleanup).not.toHaveBeenCalled()
  })

  it('rejects unsafe publication receipts and execution facts in an inactive durable admission', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    const receipt = { branch: 'main' as const, path: '主图/main.png', sha256: 'a'.repeat(64) }
    expect(productJobRecordSchema.safeParse({ ...record, ready: true, published: [receipt] }).success).toBe(true)
    for (const invalid of [
      { ...receipt, path: 'SKU/main.png' }, { ...receipt, path: '主图/../main.png' },
      { ...receipt, path: '主图/nested/main.png' }, { ...receipt, path: '主图/..' },
      { ...receipt, path: '主图/nested\\main.png' }, { ...receipt, sha256: 'not-a-hash' },
    ]) {
      expect(productJobRecordSchema.safeParse({ ...record, ready: true, published: [invalid] }).success).toBe(false)
    }
    expect(productJobRecordSchema.safeParse({ ...record, published: [receipt] }).success).toBe(false)
  })

  it('rejects nonpositive or nonfinite wait budgets and uses get for a snapshot', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    for (const budget of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(fixture.jobs.wait(record.id, budget, owner)).rejects.toThrow('invalid wait budget')
    }
    expect(fixture.jobs.get(record.id, owner).status).toBe('running')
  })

  it('keeps registration inactive until activation durably commits, and repeated activation never duplicates execution', async () => {
    const release = deferred<ProductJobCompletion>()
    const run = vi.fn(async () => await release.promise)
    const fixture = await mount({ run, recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    expect(record.ready).toBe(false)
    fixture.jobs.start({ id: record.id, owner, kind: 'product-set', label: 'main',
      run: () => { throw new Error('the inactive admission must not call a starter') } })
    expect(run).not.toHaveBeenCalled()
    await Promise.all([fixture.jobs.activate(record.id, owner), fixture.jobs.activate(record.id, owner)])
    expect(fixture.jobs.record(record.id)?.ready).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
    release.resolve(completion(record))
    await fixture.jobs.wait(record.id, 30_000, owner)
    await fixture.jobs.activate(record.id, owner)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('reconnects an admission and a live executor without activating, settling or resubmitting either', async () => {
    const release = deferred<ProductJobCompletion>()
    const run = vi.fn(async () => await release.promise)
    const fixture = await mount({ run, recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    const events: JobEvent[] = []
    const unsubscribe = fixture.jobs.subscribe((event) => { events.push(event) })
    try {
      await fixture.jobs.reconnect()
      expect(fixture.jobs.record(record.id)).toMatchObject({ ready: false, status: 'running' })
      expect(run).not.toHaveBeenCalled()
      expect(events.map(event => event.type)).toEqual(['registered'])
      await start(fixture.jobs, record)
      await fixture.jobs.reconnect()
      expect(fixture.jobs.record(record.id)).toMatchObject({ ready: true, status: 'running' })
      expect(run).toHaveBeenCalledTimes(1)
      expect(events.every(event => event.type === 'registered')).toBe(true)
      release.resolve(completion(record))
      expect((await fixture.jobs.wait(record.id, 30_000, owner)).status).toBe('completed')
    } finally {
      unsubscribe()
    }
  })

  it('settles an admission interrupted before activation after restart without calling its vendor executor', async () => {
    const run = vi.fn(async (record: ProductJobRecord) => completion(record))
    const first = await mount({ run, recordSettlement: async () => false })
    const record = await admit(first.jobs)
    await first.jobs.close()
    const cleanup = vi.fn(async () => {})
    const restored = await mount({ run, cleanup, recordSettlement: async () => false }, first.root)
    await Promise.all([restored.jobs.restore(), restored.jobs.restore()])
    expect(run).not.toHaveBeenCalled()
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(restored.jobs.record(record.id)).toMatchObject({ ready: false, status: 'failed', detail: 'admission-interrupted' })
    const result = await restored.jobs.read(record.id, owner)
    expect(result.result).toContain('未提交生图请求')
    expect(restored.jobs.record(record.id)?.settled?.publishedFiles).toEqual([])
  })

  it('does not launch when activation storage fails and leaves the unactivated admission visible', async () => {
    const run = vi.fn(async (record: ProductJobRecord) => completion(record))
    const fixture = await mount({ run, recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    vi.spyOn(fixture.unit, 'putRecord').mockRejectedValueOnce(new Error('activation commit failed'))
    await expect(fixture.jobs.activate(record.id, owner)).rejects.toThrow('activation commit failed')
    expect(run).not.toHaveBeenCalled()
    expect(fixture.jobs.record(record.id)).toMatchObject({ ready: false, status: 'running' })
    expect(await fixture.jobs.kill(record.id, owner)).toBe('requested')
    expect(fixture.jobs.get(record.id, owner).status).toBe('killed')
    expect(run).not.toHaveBeenCalled()
    await expect(fixture.jobs.activate(record.id, owner)).rejects.toThrow('admission already ended')
  })

  it('retains interrupted admission after a settlement write fault without breaking recovery of the provider', async () => {
    const run = vi.fn(async (record: ProductJobRecord) => completion(record))
    const fixture = await mount({ run, recordSettlement: async () => false })
    const record = await admit(fixture.jobs)
    vi.spyOn(fixture.unit, 'putRecord').mockRejectedValueOnce(new Error('admission settlement write failed'))
    await expect(fixture.jobs.restore()).resolves.toBeUndefined()
    expect(fixture.jobs.record(record.id)).toMatchObject({ ready: false, status: 'running' })
    expect(run).not.toHaveBeenCalled()
    expect(errorMessages(fixture.ctx).some(message => message.includes(record.id) && message.includes('could not be durably confirmed'))).toBe(true)
    await fixture.jobs.restore()
    expect(fixture.jobs.record(record.id)).toMatchObject({ ready: false, status: 'failed', detail: 'admission-interrupted' })
    expect(run).not.toHaveBeenCalled()
  })

  it('drains interrupted-admission cleanup when shutdown overlaps restoration', async () => {
    const entered = deferred<undefined>()
    const release = deferred<undefined>()
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => false,
      cleanup: async () => { entered.resolve(undefined); await release.promise } })
    await admit(fixture.jobs)
    const restoring = fixture.jobs.restore()
    await entered.promise
    let closed = false
    const closing = fixture.jobs.close().then(() => { closed = true })
    expect(closed).toBe(false)
    release.resolve(undefined)
    await Promise.all([restoring, closing])
    expect(closed).toBe(true)
  })

  it('announces a plan only after its durable commit, and does not announce failed writes or ordinary checkpoints', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    const plan = { eligible: 1, pending: 1, model: 'gpt-image-2.5', sourceStems: ['original'] }
    const progress: JobView[] = []
    fixture.jobs.subscribe((event) => {
      if (event.type !== 'progress') return
      expect(fixture.jobs.record(record.id)?.plan).toEqual(plan)
      progress.push(event.job)
    })
    vi.spyOn(fixture.unit, 'putRecord').mockRejectedValueOnce(new Error('plan commit failed'))
    await expect(fixture.jobs.update(record.id, current => ({ ...current, plan }))).rejects.toThrow('plan commit failed')
    expect(fixture.jobs.record(record.id)?.plan).toBeUndefined()
    expect(progress).toHaveLength(0)
    await fixture.jobs.update(record.id, current => ({ ...current, plan }))
    expect(progress).toHaveLength(1)
    expect(progress[0]?.id).toBe(record.id)
    expect(progress[0]?.progress).toContain('本次新提交1张')
    await fixture.jobs.update(record.id, current => ({ ...current,
      comfy: { sku: { state: 'accepted', promptId: 'kept-prompt', deadline: current.deadline } } }))
    await fixture.jobs.update(record.id, current => ({ ...current, plan: { ...plan, sourceStems: [...plan.sourceStems] } }))
    expect(progress).toHaveLength(1)
  })

  it('waits for staging cleanup after committing terminal metadata, before releasing job waiters', async () => {
    const cleanupEntered = deferred<undefined>()
    const releaseCleanup = deferred<undefined>()
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => false,
      cleanup: async (saved) => {
        expect(fixture.jobs.record(saved.id)?.status).toBe('completed')
        cleanupEntered.resolve(undefined)
        await releaseCleanup.promise
      } })
    const record = await admit(fixture.jobs)
    const events: JobEvent[] = []
    fixture.jobs.subscribe((event) => { events.push(event) })
    await start(fixture.jobs, record)
    const waiting = fixture.jobs.wait(record.id, 30_000, owner)
    await cleanupEntered.promise
    expect(events.filter(event => event.type === 'settled')).toHaveLength(0)
    releaseCleanup.resolve(undefined)
    expect((await waiting).status).toBe('completed')
  })

  it('retains a confirmed result when cleanup fails and retries terminal cleanup once during concurrent restore', async () => {
    const cleanup = vi.fn(async () => { throw new Error('staging directory busy') })
    const first = await mount({ run: async record => completion(record), recordSettlement: async () => false, cleanup })
    const record = await admit(first.jobs)
    await start(first.jobs, record)
    expect((await first.jobs.wait(record.id, 30_000, owner)).status).toBe('completed')
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(errorMessages(first.ctx).some(text => text.includes('staging cleanup failed'))).toBe(true)
    expect((await first.jobs.read(record.id, owner)).result).toBe('published main.png')
    await first.jobs.close()
    const releaseCleanup = deferred<undefined>()
    const retryCleanupEntered = deferred<undefined>()
    const retryCleanup = vi.fn(async () => { retryCleanupEntered.resolve(undefined); await releaseCleanup.promise })
    const resumed = vi.fn(async (saved: ProductJobRecord) => completion(saved))
    const restored = await mount({ run: resumed, recordSettlement: async () => false, cleanup: retryCleanup }, first.root)
    const restores = [restored.jobs.restore(), restored.jobs.restore()]
    await retryCleanupEntered.promise
    expect(retryCleanup).toHaveBeenCalledTimes(1)
    releaseCleanup.resolve(undefined)
    await Promise.all(restores)
    expect(resumed).not.toHaveBeenCalled()
  })

  it('keeps a committed completion collectible when its cleanup logger fails', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => false,
      cleanup: async () => { throw new Error('cleanup rejected') } })
    fixture.ctx.logger.exporter({ export: () => { throw new Error('log exporter rejected') } })
    const fallback = vi.spyOn(console, 'error').mockImplementation(() => {})
    const record = await admit(fixture.jobs)
    await start(fixture.jobs, record)
    expect((await fixture.jobs.wait(record.id, 30_000, owner)).status).toBe('completed')
    expect(fallback).toHaveBeenCalledWith(expect.stringContaining(record.id))
    expect((await fixture.jobs.read(record.id, owner)).result).toBe('published main.png')
  })

  it('persists a validated cloud plan and exposes its model and pending spend while running', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    const plan = { eligible: 1, pending: 0, model: 'gpt-image-2.5', sourceStems: ['original'] }
    const planned = await fixture.jobs.update(record.id, current => ({ ...current, plan }))
    expect(fixture.jobs.get(record.id, owner).progress).toBe('云端主图：gpt-image-2.5；计划1张，本次新提交0张（按实际成功张数计量）')
    expect(productJobRecordSchema.safeParse({ ...planned, plan: { ...plan, pending: 2 } }).success).toBe(false)
    expect(productJobRecordSchema.safeParse({ ...planned, plan: { ...plan, sourceStems: [] } }).success).toBe(false)
    await fixture.jobs.close()
    const restored = await mount({ run: async saved => completion(saved), recordSettlement: async () => true }, fixture.root)
    expect(restored.jobs.record(record.id)?.plan).toEqual(plan)
    await start(restored.jobs, restored.jobs.record(record.id)!)
    const terminal = await restored.jobs.wait(record.id, 30_000, owner)
    expect(terminal).not.toHaveProperty('progress')
  })

  it('releases a live wait before observers run and reports awaited settlement', async () => {
    const run = deferred<ProductJobCompletion>()
    const fixture = await mount({ run: async () => await run.promise, recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    const controller = new AbortController()
    const events: JobEvent[] = []
    fixture.jobs.subscribe((event) => {
      events.push(event)
      if (event.type === 'settled') controller.abort(new Error('observer cancelled a released wait'))
    })
    await start(fixture.jobs, record)
    const waiting = fixture.jobs.wait(record.id, 30_000, owner, controller.signal)
    run.resolve(completion(record))
    expect((await waiting).status).toBe('completed')
    expect(events.find(event => event.type === 'settled')).toMatchObject({ awaited: true, cause: 'producer' })
  })

  it('cleans waiter timers on shutdown and restores the same running record after reopening storage', async () => {
    const first = await mount({ run: async (_record, signal) => await pendingExecution(signal), recordSettlement: async () => false })
    const record = await admit(first.jobs)
    await first.jobs.update(record.id, current => ({ ...current,
      comfy: { sku: { state: 'accepted', promptId: 'existing-prompt', deadline: current.deadline } } }))
    await start(first.jobs, record)
    vi.useFakeTimers()
    const waiting = first.jobs.wait(record.id, 30_000, owner)
    const rejected = expect(waiting).rejects.toMatchObject({ name: 'ProductPipelineSuspended' })
    await first.jobs.close()
    await rejected
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
    const resumed = vi.fn(async (saved: ProductJobRecord) => {
      expect(saved.id).toBe(record.id)
      expect(saved.comfy.sku?.promptId).toBe('existing-prompt')
      return completion(saved)
    })
    const restored = await mount({ run: resumed, recordSettlement: async () => true }, first.root)
    expect(restored.jobs.get(record.id, owner).status).toBe('running')
    await Promise.all([restored.jobs.restore(), restored.jobs.restore(), restored.jobs.restore()])
    expect((await restored.jobs.wait(record.id, 30_000, owner)).status).toBe('completed')
    expect(resumed).toHaveBeenCalledTimes(1)
  })

  it('replays a final result after read acknowledgement and provider restart', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    await start(fixture.jobs, record)
    await fixture.jobs.wait(record.id, 30_000, owner)
    await fixture.jobs.flushSettlement(record.id)
    vi.spyOn(fixture.unit, 'putRecord').mockRejectedValueOnce(new Error('read acknowledgement write failed'))
    await expect(fixture.jobs.read(record.id, owner)).rejects.toThrow('read acknowledgement write failed')
    expect(fixture.jobs.record(record.id)).toMatchObject({ read: false, noticeAck: false })
    const reads = await Promise.all([fixture.jobs.read(record.id, owner), fixture.jobs.read(record.id, owner)])
    expect(reads.map(read => read.result)).toEqual(['published main.png', 'published main.png'])
    expect(fixture.jobs.pendingCompletions(owner)).toHaveLength(1)
    await fixture.jobs.close()
    const restored = await mount({ run: async saved => completion(saved), recordSettlement: async () => true }, fixture.root)
    expect(restored.jobs.record(record.id)).toMatchObject({ read: true, noticeAck: false })
    expect((await restored.jobs.read(record.id, owner)).result).toBe('published main.png')
    expect((await restored.jobs.read(record.id, owner)).result).toBe('published main.png')
    expect(() => restored.jobs.readAt(record.id, 0, 'foreign' as SessionId)).toThrow('unknown or inaccessible job')
  })

  it('keeps succeeded settlements out of the completion outbox when the result card delivers them', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true }, undefined, false)
    const record = await admit(fixture.jobs)
    await start(fixture.jobs, record)
    await fixture.jobs.wait(record.id, 30_000, owner)
    await fixture.jobs.flushSettlement(record.id)
    expect(fixture.jobs.record(record.id)).toMatchObject({ status: 'completed', settled: { overall: 'succeeded' } })
    expect(fixture.jobs.pendingCompletions(owner)).toEqual([])
    await fixture.jobs.close()
    const restored = await mount({ run: async saved => completion(saved), recordSettlement: async () => true }, fixture.root, false)
    await restored.jobs.restore()
    expect(restored.jobs.pendingCompletions(owner)).toEqual([])
    expect((await restored.jobs.read(record.id, owner)).result).toBe('published main.png')
  })

  it('retains partial and failed settlements in the outbox when success is card-delivered', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true }, undefined, false)
    const record = await admit(fixture.jobs)
    await fixture.jobs.update(record.id, current => ({ ...current, status: 'completed', finishedAt: Date.now(),
      settled: { ...completion(record).settled, overall: 'partial-success' } }))
    expect(fixture.jobs.pendingCompletions(owner)).toHaveLength(1)
    await fixture.jobs.update(record.id, current => ({ ...current, status: 'failed',
      settled: { ...completion(record).settled, overall: 'failed' } }))
    expect(fixture.jobs.pendingCompletions(owner)).toHaveLength(1)
  })

  it('marks terminal output as read without acknowledging a notice, even when it has no producer result', async () => {
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    await fixture.jobs.update(record.id, current => ({ ...current, status: 'failed', finishedAt: Date.now(), detail: 'failed' }))
    expect(fixture.jobs.pendingCompletions(owner)).toHaveLength(1)
    expect(await fixture.jobs.read(record.id, owner)).not.toHaveProperty('result')
    expect(fixture.jobs.record(record.id)).toMatchObject({ read: true, noticeAck: false })
    expect(fixture.jobs.pendingCompletions(owner)).toHaveLength(1)
  })

  it('interrupts execution before persisting cancellation and never resumes a cancelled terminal job', async () => {
    let observedStatus: ProductJobRecord['status'] | undefined
    const fixture = await mount({ run: async (saved, signal) => await new Promise<ProductJobCompletion>((resolve) => {
      signal.addEventListener('abort', () => {
        observedStatus = fixture.jobs.record(saved.id)?.status
        resolve(completion(saved, 'killed'))
      }, { once: true })
    }), recordSettlement: async () => true })
    const record = await admit(fixture.jobs)
    await start(fixture.jobs, record)
    expect(await fixture.jobs.kill(record.id, owner, 'operator stopped it')).toBe('requested')
    expect((await fixture.jobs.wait(record.id, 30_000, owner)).status).toBe('killed')
    expect(observedStatus).toBe('running')
    expect(fixture.jobs.record(record.id)?.noticeAck).toBe(false)
    await fixture.jobs.close()
    const resumed = vi.fn(async (saved: ProductJobRecord) => completion(saved))
    const restored = await mount({ run: resumed, recordSettlement: async () => true }, fixture.root)
    await restored.jobs.restore()
    expect(restored.jobs.get(record.id, owner).status).toBe('killed')
    expect(resumed).not.toHaveBeenCalled()
  })

  it('serializes concurrent settlement flushes for one identity', async () => {
    const release = deferred<boolean>()
    const recordSettlement = vi.fn(async () => await release.promise)
    const fixture = await mount({ run: async record => completion(record), recordSettlement })
    const record = await admit(fixture.jobs)
    await fixture.jobs.update(record.id, current => ({ ...current, status: 'completed', settled: completion(current).settled }))
    const flushes = [
      fixture.jobs.flushSettlement(record.id), fixture.jobs.flushSettlement(record.id), fixture.jobs.flushSettlement(record.id),
    ]
    expect(recordSettlement).toHaveBeenCalledTimes(1)
    release.resolve(true)
    await Promise.all(flushes)
    expect(fixture.jobs.record(record.id)?.settledLogged).toBe(true)
    await fixture.jobs.flushSettlement(record.id)
    expect(recordSettlement).toHaveBeenCalledTimes(1)
  })

  it('announces committed terminal state when Session settlement recording fails', async () => {
    const fixture = await mount({ run: async record => completion(record),
      recordSettlement: async () => { throw new Error('Session persistence unavailable') } })
    const events: JobEvent[] = []
    fixture.jobs.subscribe((event) => { events.push(event) })
    const record = await admit(fixture.jobs)
    await start(fixture.jobs, record)
    expect((await fixture.jobs.wait(record.id, 30_000, owner)).status).toBe('completed')
    await fixture.jobs.flushSettlement(record.id)
    expect(events.find(event => event.type === 'settled')).toMatchObject({ awaited: true })
    expect(fixture.jobs.record(record.id)).toMatchObject({ status: 'completed', settledLogged: false })
    expect(errorMessages(fixture.ctx).some(text => text.includes(record.id))).toBe(true)
    expect((await fixture.jobs.read(record.id, owner)).result).toBe('published main.png')
  })

  it('reports an unknown terminal commit, releases waiters, and retains the prior durable record for recovery', async () => {
    const cleanup = vi.fn(async () => {})
    const fixture = await mount({ run: async record => completion(record), recordSettlement: async () => true, cleanup })
    const events: JobEvent[] = []
    fixture.jobs.subscribe((event) => { events.push(event) })
    const record = await admit(fixture.jobs)
    const publish = fixture.unit.putRecord.bind(fixture.unit)
    vi.spyOn(fixture.unit, 'putRecord').mockImplementationOnce(publish).mockRejectedValueOnce(new Error('terminal storage write failed'))
    await start(fixture.jobs, record)
    await expect(fixture.jobs.wait(record.id, 30_000, owner)).rejects.toBeInstanceOf(ProductJobStateFailure)
    expect(fixture.jobs.record(record.id)).toMatchObject({ status: 'running' })
    expect(events.filter(event => event.type === 'settled')).toHaveLength(0)
    expect(cleanup).not.toHaveBeenCalled()
    expect(fixture.jobs.get(record.id, owner).detail).toBe('job-state-outcome-unknown')
    expect(fixture.jobs.get(record.id, owner).progress).toContain('不要重复提交')
    await expect(fixture.jobs.read(record.id, owner)).rejects.toBeInstanceOf(ProductJobStateFailure)
    await expect(fixture.jobs.wait(record.id, 30_000, owner)).rejects.toBeInstanceOf(ProductJobStateFailure)
    expect(errorMessages(fixture.ctx).some(text => text.includes('could not be durably confirmed'))).toBe(true)
    await fixture.jobs.close()
    const restored = await mount({ run: async saved => completion(saved), recordSettlement: async () => true }, fixture.root)
    await restored.jobs.restore()
    expect((await restored.jobs.wait(record.id, 30_000, owner)).status).toBe('completed')
  })
})
