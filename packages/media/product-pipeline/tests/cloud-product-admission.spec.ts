import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { productJobRecordSchema } from '../src/product-jobs.ts'
import { bootProductJobs } from './fixtures/storage-composition.ts'

// The private Session root has one writer; kernel lock behavior belongs to
// session-persistence-jsonl's lease tests rather than this admission test.
vi.mock('@deepseek-ai/node-addon-system/flock', () => ({ tryLockExclusive: async () => {} }))

const roots: string[] = []
const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('admits one concurrent product request at owner limit one, then recovers rejection and archive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-product-admission-'))
  roots.push(root)
  const originals = join(root, 'source', 'p1', '原图')
  await mkdir(originals, { recursive: true })
  await writeFile(join(originals, 'rear.png'), await sharp({ create: {
    width: 160, height: 120, channels: 3, background: '#253350',
  } }).png().toBuffer())
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-vision-key')
  vi.stubEnv('DSH_TEST_CLOUD_IMAGE_API_KEY', 'test-image-key')
  const polled = Promise.withResolvers<undefined>()
  let generated = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: {
      content: '{"kind":"full","confidence":0.96,"reason":"完整背面"}',
    } }] })
    if (url.endsWith('/v1/api/generate')) { generated += 1; return Response.json({ id: 'task-p1' }) }
    if (url.includes('/v1/api/result')) {
      polled.resolve(undefined)
      return await new Promise<Response>((_resolve, reject) => {
        const abort = () => { reject(new Error('test polling aborted')) }
        init?.signal?.addEventListener('abort', abort, { once: true })
        if (init?.signal?.aborted) abort()
      })
    }
    throw new Error('unexpected vendor request: ' + url)
  }))
  const boot = async () => {
    const ctx = await bootProductJobs(root, { detailRoot: join(root, 'detail'), paidSlotsEnabled: false }, true, 1)
    contexts.push(ctx)
    return ctx
  }
  const ctx = await boot()
  const owner = (await ctx.agents.create({
    sessionId: SessionId('product-owner'), agentOptions: { provider: 'product-test', model: 'idle' },
  })).agent
  const flush = ctx.sessions.flush.bind(ctx.sessions)
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  let holdFirst = true
  vi.spyOn(ctx.sessions, 'flush').mockImplementation(async (session) => {
    if (holdFirst && session.id === owner.id) {
      holdFirst = false
      entered.resolve(undefined)
      await release.promise
    }
    return await flush(session)
  })
  const request = { sessionId: owner.id, relativePath: 'p1', workflowId: 'product-main', range: 'main' as const }
  const first = ctx.productPipeline.start(request)
  await entered.promise
  const second = ctx.productPipeline.start(request)
  // Let the competing request reach preadmission while the first Session flush is held.
  await new Promise(resolve => setTimeout(resolve, 100))
  const preadmittedCount = [...(ctx.storageDomain.get('product_jobs')?.table('jobs').entries() ?? [])].length
  release.resolve(undefined)
  const results = await Promise.all([first, second])
  expect(preadmittedCount).toBe(1)
  const accepted = results.filter(result => result.ok)
  const denied = results.filter(result => !result.ok)
  expect(accepted).toHaveLength(1)
  expect(denied).toHaveLength(1)
  expect(denied[0]).toMatchObject({ error: { code: 'admission-outcome-unknown' } })
  const domain = ctx.storageDomain.get('product_jobs')
  if (domain === undefined) throw new Error('expected admitted product domain')
  const records = [...domain.table('jobs').entries()].map(([, value]) => productJobRecordSchema.parse(value))
  expect(records).toHaveLength(2)
  expect(records.filter(record => record.ready && record.status === 'running')).toHaveLength(1)
  expect(records.filter(record => !record.ready && record.status === 'killed' && record.detail === 'admission-interrupted'))
    .toHaveLength(1)
  await polled.promise
  expect(generated).toBe(1)
  await ctx.workspaceRegistry.archiveSession(owner.id, { stopActivity: true })
  await ctx.fiber.dispose()
  const restored = await boot()
  expect(restored.workspaceRegistry.archivedSessionIds).toContain(owner.id)
  await vi.waitFor(() => { expect(restored.jobs.get(JobId(records[0]!.id), owner.id).status).toBe('killed') })
  const restoredDomain = restored.storageDomain.get('product_jobs')
  if (restoredDomain === undefined) throw new Error('expected restored product domain')
  const recovered = [...restoredDomain.table('jobs').entries()].map(([, value]) => productJobRecordSchema.parse(value))
  expect(recovered).toHaveLength(2)
  expect(recovered.every(record => record.status === 'killed')).toBe(true)
  expect(generated).toBe(1)
})
