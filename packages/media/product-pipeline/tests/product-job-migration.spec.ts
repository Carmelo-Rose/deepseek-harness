import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import { domainProductJobsStore, SqliteProductJobsStore } from '../src/job-store.ts'
import { productJobRecordSchema, productJobsDomain } from '../src/product-jobs.ts'
import { ProductJobMigration, productJobMigrationDomain } from '../src/product-job-migration.ts'
import type { ProductJobRecord } from '../src/product-jobs.ts'

const roots: string[] = []
const contexts: Context[] = []
const stores: SqliteProductJobsStore[] = []

function record(index: number, status: ProductJobRecord['status'] = 'completed'): ProductJobRecord {
  const id = `product-set-00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
  return productJobRecordSchema.parse({
    id, owner: 'session-owner', tenant: 'tenant-a', sourceRoot: '/source', detailRoot: '/output',
    request: { relativePath: `brand/A${index}`, workflowId: 'hat-v1', mainBackend: 'cloud', range: 'main' },
    cloudConfig: {
      model: 'gpt-image-2', promptVersion: 'v1', prompt: 'retain product details', concurrency: 1,
      referenceMaxEdge: 2000, referenceJpegQuality: 95, sourceVisionMaxTokens: 64, classificationVersion: 'whole-v1',
      classifier: { enabled: true, baseUrl: 'https://vision.example', model: 'vision', apiKeyEnv: 'TEST_KEY',
        minConfidence: 0.8, timeoutMs: 1000 },
    },
    sourceManifest: [], stagingRoot: `/output/.dsh-product-jobs/job-${index}`,
    startedAt: 1000 + index, deadline: 10_000 + index, status,
    ...(status === 'completed' ? { finishedAt: 2000 + index, result: 'published' } : {}),
    read: false, noticeAck: true, removed: false, settledLogged: true, cleaned: true, ready: true,
    ...(status === 'completed' ? { settled: {
      jobId: id, relativePath: `brand/A${index}`, overall: 'succeeded', mainBackend: 'cloud',
      branches: [{ branch: 'main', status: 'succeeded', failedSources: [] }],
      publishedFiles: ['主图/main.png'], error: null,
    } } : {}),
    cloud: {}, comfy: {}, published: [],
  })
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-product-job-migration-'))
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const legacyDomain = await ctx.storageDomain.open(productJobsDomain)
  const stateDomain = await ctx.storageDomain.open(productJobMigrationDomain)
  const legacy = domainProductJobsStore(legacyDomain)
  const sqlite = await SqliteProductJobsStore.open(join(root, 'tenant-jobs.sqlite'))
  stores.push(sqlite)
  let activeJobs = false
  let paused = false
  const activations: ('legacy' | 'sqlite')[] = []
  const migration = new ProductJobMigration(stateDomain, legacy, sqlite, {
    pauseWrites: async () => { paused = true },
    resumeWrites: () => { paused = false },
    activate: async (store) => { activations.push(store) },
    hasActiveJobs: () => activeJobs,
  })
  return { root, ctx, legacy, sqlite, migration, get paused() { return paused }, activations,
    set activeJobs(value: boolean) { activeJobs = value } }
}

async function reopen(root: string) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const legacyDomain = await ctx.storageDomain.open(productJobsDomain)
  const stateDomain = await ctx.storageDomain.open(productJobMigrationDomain)
  const legacy = domainProductJobsStore(legacyDomain)
  const sqlite = await SqliteProductJobsStore.open(join(root, 'tenant-jobs.sqlite'))
  stores.push(sqlite)
  const activations: ('legacy' | 'sqlite')[] = []
  const migration = new ProductJobMigration(stateDomain, legacy, sqlite, {
    pauseWrites: async () => {},
    resumeWrites: () => {},
    activate: async (store) => { activations.push(store) },
    hasActiveJobs: () => false,
  })
  return { ctx, legacy, sqlite, migration, activations }
}

afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.close()))
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('product task store migration', () => {
  it('copies stable pages, verifies the persisted backup, switches, and rolls back the latest rows', async () => {
    const target = await fixture()
    const records = [record(1), record(2), record(3)]
    for (const item of records) await target.legacy.jobs.put(item.id, item)
    await target.legacy.classifications.put('classification-one', { kind: 'full', confidence: 0.9, reason: 'whole product' })

    await target.migration.run('start', 1)
    expect(target.migration.report()).toMatchObject({ status: 'copying', count: 3, progress: 25 })
    expect(target.migration.selectedStore()).toBe('legacy')
    await target.migration.run('resume', 10)
    expect(target.migration.report()).toMatchObject({ status: 'copied', progress: 100 })
    await target.migration.run('verify', 10)
    expect(target.migration.report()).toMatchObject({ status: 'verified', verified: true, backup: true })
    await target.migration.run('switch', 10)
    expect(target.migration.selectedStore()).toBe('sqlite')
    expect(target.activations).toEqual(['sqlite'])
    expect(target.paused).toBe(false)
    for (const item of records) expect(target.sqlite.jobs.get(item.id)).toEqual(item)
    expect(target.sqlite.pageBackup('jobs', null, 10)).toHaveLength(3)

    const latest = { ...records[0]!, read: true }
    await target.sqlite.jobs.put(latest.id, latest)
    await target.migration.run('rollback', 10)
    expect(target.migration.selectedStore()).toBe('legacy')
    expect(target.activations).toEqual(['sqlite', 'legacy'])
    expect(target.paused).toBe(false)
    expect(target.legacy.jobs.get(latest.id)).toEqual(latest)
  })

  it('requires a completed copy and verification before cutover', async () => {
    const target = await fixture()
    const active = record(1, 'running')
    await target.legacy.jobs.put(active.id, active)
    await target.legacy.jobs.put(record(2).id, record(2))
    await target.migration.run('start', 1)
    await expect(target.migration.run('switch', 10)).rejects.toThrow('verify the job copy')
    await expect(target.migration.run('verify', 10)).rejects.toThrow('finish the bounded job copy')
  })

  it('synchronizes writes made during copy and releases the write pause after rejection', async () => {
    const target = await fixture()
    const active = record(1, 'running')
    await target.legacy.jobs.put(active.id, active)
    await target.migration.run('start', 10)
    // The live-source change is synchronized before comparison and verification.
    const finished = record(1)
    await target.legacy.jobs.put(finished.id, finished)
    await target.migration.run('verify', 10)
    target.activeJobs = true
    await expect(target.migration.run('switch', 10)).rejects.toThrow('wait for active product jobs')
    expect(target.migration.selectedStore()).toBe('legacy')
    expect(target.paused).toBe(false)
    expect(target.activations).toEqual([])
  })

  it('resumes an interrupted copy after reopening storage, then switches, reconciles CRUD, and rolls back exactly', async () => {
    const first = await fixture()
    const records = [record(1), record(2), record(3)]
    for (const item of records) await first.legacy.jobs.put(item.id, item)
    await first.legacy.classifications.put('classification-one', { kind: 'full', confidence: 0.9, reason: 'whole product' })

    let interrupted = false
    const putBackup = first.sqlite.putBackup.bind(first.sqlite)
    first.sqlite.putBackup = (table, key, value) => {
      putBackup(table, key, value)
      if (!interrupted) {
        interrupted = true
        throw new Error('simulated interruption after durable row write')
      }
    }
    await expect(first.migration.run('start', 1)).rejects.toThrow('simulated interruption')
    expect(first.sqlite.count('jobs')).toBe(1)
    expect(first.migration.report()).toMatchObject({ status: 'failed', checkpoint: 'jobs' })

    const { root } = first
    await first.sqlite.close()
    await first.ctx.fiber.dispose()
    const restored = await reopen(root)
    await restored.migration.run('resume', 2)
    await restored.migration.run('resume', 10)
    await restored.migration.run('verify', 10)
    expect(restored.migration.report()).toMatchObject({ status: 'verified', verified: true, backup: true })
    expect(restored.sqlite.page('jobs', null, 10)).toHaveLength(3)
    expect(restored.sqlite.pageBackup('jobs', null, 10)).toHaveLength(3)
    expect(restored.sqlite.pageBackup('jobs', null, 10).map(([, value]) => value)).toEqual(records)
    expect(restored.sqlite.pageBackup('classifications', null, 10)).toEqual([
      ['classification-one', { kind: 'full', confidence: 0.9, reason: 'whole product' }],
    ])
    await restored.migration.run('switch', 10)
    expect(restored.migration.selectedStore()).toBe('sqlite')

    const changed = { ...records[0]!, read: true }
    await restored.sqlite.jobs.put(changed.id, changed)
    await restored.sqlite.jobs.put(changed.id, changed)
    await restored.sqlite.jobs.delete(records[1]!.id)
    await restored.sqlite.jobs.put(record(4).id, record(4))
    await restored.sqlite.classifications.put('classification-one', { kind: 'full', confidence: 0.75, reason: 'updated product' })
    await restored.sqlite.classifications.put('classification-two', { kind: 'full', confidence: 0.95, reason: 'second product' })
    expect(restored.sqlite.count('jobs')).toBe(3)
    expect(restored.sqlite.jobs.get(changed.id)).toEqual(changed)
    expect(restored.sqlite.pageBackup('jobs', null, 10)).toHaveLength(3)

    await restored.migration.run('rollback', 10)
    expect(restored.migration.report()).toMatchObject({ status: 'rolled-back', progress: 100, verified: false, rollbackReady: false })
    expect(restored.migration.selectedStore()).toBe('legacy')
    expect(restored.legacy.count('jobs')).toBe(3)
    expect(restored.legacy.jobs.get(changed.id)).toEqual(changed)
    expect(restored.legacy.jobs.get(records[1]!.id)).toBeUndefined()
    expect(restored.legacy.jobs.get(record(4).id)).toEqual(record(4))
    expect(restored.legacy.classifications.get('classification-one')).toEqual({
      kind: 'full', confidence: 0.75, reason: 'updated product',
    })
    expect(restored.legacy.classifications.get('classification-two')).toEqual({
      kind: 'full', confidence: 0.95, reason: 'second product',
    })
  })
})
