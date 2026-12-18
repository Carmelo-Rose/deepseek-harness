import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId, createUserMessage } from '@deepseek-ai/dsh-llm'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { productJobRecordSchema } from '../src/product-jobs.ts'
import { ProductPipelineStateFailure } from '../src/job-state-error.ts'
import { bootProductJobs } from './fixtures/storage-composition.ts'
import type { Config } from '../src/index.ts'

const roots: string[] = []
const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function text(result: { readonly content: readonly { readonly type: string; readonly text?: string }[] }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text ?? '').join('\n')
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cloud-product-loader-'))
  roots.push(root)
  const originals = join(root, 'source', 'p1', '原图')
  await mkdir(originals, { recursive: true })
  const original = await sharp({ create: { width: 160, height: 120, channels: 3, background: '#253350' } }).png().toBuffer()
  await writeFile(join(originals, 'rear.png'), original)
  const native = await sharp({ create: { width: 1254, height: 1254, channels: 3, background: '#ffffff' } }).png().toBuffer()
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-vision-key')
  vi.stubEnv('DSH_TEST_CLOUD_IMAGE_API_KEY', 'test-image-key')
  const generated: unknown[] = []
  const requests: string[] = []
  const polling = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  let mode: 'success' | 'failed' | 'unknown' | 'hold' = 'success'
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    requests.push(url)
    if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: {
      content: '{"kind":"full","confidence":0.96,"reason":"完整背面"}',
    } }] })
    if (url.endsWith('/v1/api/generate')) {
      const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}')
      generated.push(body)
      if (mode === 'unknown') throw new Error('lost submission response')
      return Response.json({ id: 'task-p1' })
    }
    if (url.includes('/v1/api/result')) {
      polling.resolve(undefined)
      if (mode === 'hold') return await new Promise<Response>((resolve, reject) => {
        const onAbort = () => {
          const reason: unknown = init?.signal?.reason
          reject(reason instanceof Error ? reason : new Error('aborted'))
        }
        init?.signal?.addEventListener('abort', onAbort, { once: true })
        if (init?.signal?.aborted) onAbort()
        void release.promise.then(() => {
          init?.signal?.removeEventListener('abort', onAbort)
          resolve(Response.json({ status: 'succeeded', url: 'https://image.example/native.png' }))
        })
      })
      return mode === 'failed' ? Response.json({ status: 'failed', error: 'vendor rejected this product' })
        : Response.json({ status: 'succeeded', url: 'https://image.example/native.png' })
    }
    if (url.endsWith('/native.png')) return new Response(native, { headers: { 'content-type': 'image/png' } })
    throw new Error('unexpected local/vendor request: ' + url)
  })
  vi.stubGlobal('fetch', fetch)
  const boot = async (overrides: Config = {}) => {
    const ctx = await bootProductJobs(root, Object.assign({ detailRoot: join(root, 'detail'), paidSlotsEnabled: false }, overrides))
    contexts.push(ctx)
    return ctx
  }
  const owner = async (ctx: Context) => (await ctx.agents.create({
    sessionId: SessionId('product-owner'), agentOptions: { provider: 'product-test', model: 'idle' },
  })).agent
  let call = 0
  const execute = (ctx: Context, agent: Agent, name: string, args: unknown) =>
    ctx.agents.withInitiator(agent, () => executeToolFixture(ctx, {
      agent,
      signal: new AbortController().signal,
      callId: ToolCallId('cloud-product-call-' + String(++call)),
      name,
      arguments: args,
    }))
  return { root, originals, original, native, generated, requests, polling, release, fetch, boot, owner, execute,
    mode: (value: typeof mode) => { mode = value } }
}

describe('cloud product REAL Loader composition', () => {
  it('replays public job_output after a committed read marker and restart', async () => {
    const f = await fixture()
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    expect(started.isError, text(started)).toBe(false)
    const value = started.value as { jobId: string }
    expect(value.jobId).toMatch(/^product-set-[0-9a-f-]{36}$/u)
    expect((await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).status).toBe('completed')
    await vi.waitFor(() => { expect(owner.session.snapshotEvents().some(event => event.type === 'productPipeline/job-settled')).toBe(true) })
    const output = await f.execute(ctx, owner, 'job_output', { job_id: value.jobId })
    expect(output.isError).toBe(false)
    expect(text(output)).toContain('```text')
    expect(text(output)).toContain(join(f.root, 'detail', 'p1'))
    await expect(sharp(join(f.root, 'detail', 'p1', '主图', 'rear.png')).metadata()).resolves.toMatchObject({ width: 1440, height: 1440, format: 'png' })
    expect(await readFile(join(f.originals, 'rear.png'))).toEqual(f.original)
    expect(f.generated).toHaveLength(1)
    expect(f.generated[0]).toMatchObject({ model: 'gpt-image-2-vip', aspectRatio: '2048x2048', quality: 'medium', replyType: 'async' })
    expect(f.requests.every(url => !url.includes('/upload/image') && !url.includes('/jobs'))).toBe(true)
    expect((await ctx.jobs.read(JobId(value.jobId), owner.id)).result).toContain(join(f.root, 'detail', 'p1'))
    const domain = ctx.storageDomain.get('product_jobs')
    if (domain === undefined) throw new Error('expected product job domain')
    expect(productJobRecordSchema.parse(domain.table('jobs').get(JobId(value.jobId))).read).toBe(true)
    await ctx.fiber.dispose()
    const restored = await f.boot()
    const resumed = (await restored.agents.resume({ resumeSessionId: owner.id, agentOptions: { provider: 'product-test', model: 'idle' } })).agent
    const replay = await f.execute(restored, resumed, 'job_output', { job_id: value.jobId })
    expect(replay.isError).toBe(false)
    expect(text(replay)).toContain('```text')
    expect(text(replay)).toContain(join(f.root, 'detail', 'p1'))
    expect(f.generated).toHaveLength(1)
  })

  it('keeps cloud main published and reports a truthful partial result when local SKU credentials are absent', async () => {
    const f = await fixture()
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main-sku' })
    expect(started.isError).toBe(false)
    const value = started.value as { jobId: string }
    expect(await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).toMatchObject({ status: 'completed', detail: 'partial-success' })
    const output = await f.execute(ctx, owner, 'job_output', { job_id: value.jobId })
    expect(text(output)).toContain('主图已完成')
    expect(text(output)).toContain('SKU 失败')
    expect(text(output)).toContain('部分成功')
    await expect(readFile(join(f.root, 'detail', 'p1', '主图', 'rear.png'))).resolves.toBeInstanceOf(Buffer)
    await vi.waitFor(() => {
      const settled = owner.session.snapshotEvents().find(event => event.type === 'productPipeline/job-settled')
      expect(settled?.data).toMatchObject({ overall: 'partial-success', publishedFiles: ['主图/rear.png'], branches: [
        { branch: 'main', status: 'succeeded' }, { branch: 'sku', status: 'failed' }, { branch: 'images', status: 'not-selected' },
      ] })
    })
  })

  it('publishes cloud main for all even when the selected detail template is missing', async () => {
    const f = await fixture()
    const ctx = await f.boot({ paidSlotsEnabled: true, templatesDir: join(f.root, 'absent-templates') })
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'all', workflowId: 'missing-detail-template' })
    expect(started.isError).toBe(false)
    const value = started.value as { jobId: string }
    expect(await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).toMatchObject({ status: 'completed', detail: 'partial-success' })
    await expect(sharp(join(f.root, 'detail', 'p1', '主图', 'rear.png')).metadata()).resolves.toMatchObject({ width: 1440, height: 1440 })
    expect(f.generated).toHaveLength(1)
    const output = await f.execute(ctx, owner, 'job_output', { job_id: value.jobId })
    expect(text(output)).toContain('主图已完成')
    expect(text(output)).toContain('详情图没生成成功')
    await vi.waitFor(() => {
      expect(owner.session.snapshotEvents().find(event => event.type === 'productPipeline/job-settled')?.data)
        .toMatchObject({ overall: 'partial-success', publishedFiles: ['主图/rear.png'], branches: [
          { branch: 'main', status: 'succeeded' }, { branch: 'sku', status: 'failed' }, { branch: 'images', status: 'failed' },
        ] })
    })
  })

  it('marks main-only all-failed as failed through both Remote and job_output', async () => {
    const f = await fixture()
    f.mode('failed')
    const ctx = await f.boot({ cloudMainFailedTaskRetries: 0 })
    const owner = await f.owner(ctx)
    const started = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'p1', workflowId: 'product-main', range: 'main' })
    if (!started.ok) throw new Error('expected Remote admission')
    expect((await ctx.jobs.wait(JobId(started.value.jobId), 10_000, owner.id)).status).toBe('failed')
    const output = await f.execute(ctx, owner, 'job_output', { job_id: started.value.jobId })
    expect(text(output)).toContain('主图失败 1 张')
    expect(text(output)).not.toContain('主图已完成')
    await vi.waitFor(() => {
      expect(owner.session.snapshotEvents().find(event => event.type === 'productPipeline/job-settled')?.data)
        .toMatchObject({ overall: 'failed', publishedFiles: [], branches: [{ branch: 'main', status: 'failed' },
          { branch: 'sku', status: 'not-selected' }, { branch: 'images', status: 'not-selected' }] })
    })
    expect(f.generated).toHaveLength(1)
  })

  it('submits a replacement task for each vendor failure up to the retry limit before settling failed', async () => {
    const f = await fixture()
    f.mode('failed')
    const ctx = await f.boot({ cloudMainFailedTaskRetries: 1, cloudMainFailedTaskRetryDelayMs: 0 })
    const owner = await f.owner(ctx)
    const started = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'p1', workflowId: 'product-main', range: 'main' })
    if (!started.ok) throw new Error('expected Remote admission')
    expect((await ctx.jobs.wait(JobId(started.value.jobId), 10_000, owner.id)).status).toBe('failed')
    const output = await f.execute(ctx, owner, 'job_output', { job_id: started.value.jobId })
    expect(text(output)).toContain('主图失败 1 张')
    expect(f.generated).toHaveLength(2)
    await vi.waitFor(() => {
      expect(owner.session.snapshotEvents().find(event => event.type === 'productPipeline/job-settled')?.data)
        .toMatchObject({ main: { planned: 1, completed: 0, failed: [{ stem: 'rear', name: 'rear.png', attempts: 2, retryable: true }] } })
    })
    expect(text(output)).toContain('rear.png（已尝试 2 次）')
  })

  it('generates with a model an entitlement policy would refuse, and never consults the policy', async () => {
    const f = await fixture()
    const ctx = await f.boot({ cloudMainModel: 'gpt-image-2-vip' })
    const consulted: string[] = []
    class RefusingPolicy extends Service {
      constructor(c: Context) { super(c, 'entitlementPolicy') }
      declare() { consulted.push('declare'); throw new Error('product sets must not declare entitlements') }
      check() { consulted.push('check'); throw new Error('product sets must not be allowlisted') }
      consumeOnce() { consulted.push('consumeOnce'); throw new Error('product sets must not be metered') }
    }
    await ctx.plugin(RefusingPolicy)
    const owner = await f.owner(ctx)
    const started = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'p1', workflowId: 'product-main', range: 'main' })
    if (!started.ok) throw new Error('expected Remote admission')
    expect((await ctx.jobs.wait(JobId(started.value.jobId), 10_000, owner.id)).status).toBe('completed')
    expect(f.generated).toHaveLength(1)
    expect(JSON.stringify(f.generated[0])).toContain('gpt-image-2-vip')
    expect(consulted).toEqual([])
  })

  it('restores the same failed unknown-submission ID from JSON without another generation', async () => {
    const f = await fixture()
    f.mode('unknown')
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    const value = started.value as { jobId: string }
    expect((await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).status).toBe('failed')
    await ctx.fiber.dispose()
    const restored = await f.boot()
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(value.jobId), owner.id).status).toBe('failed') })
    expect(f.generated).toHaveLength(1)
    expect(f.requests.filter(url => url.includes('/v1/api/result'))).toEqual([])
    const resumed = (await restored.agents.resume({ resumeSessionId: owner.id, agentOptions: { provider: 'product-test', model: 'idle' } })).agent
    const output = await f.execute(restored, resumed, 'job_output', { job_id: value.jobId })
    expect(text(output)).toContain('结果未知')
  })

  it('restores a committed native attachment and publishes it without generate or poll', async () => {
    const f = await fixture()
    f.mode('hold')
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    const value = started.value as { jobId: string }
    await f.polling.promise
    const domain = ctx.storageDomain.get('product_jobs')
    if (domain === undefined) throw new Error('expected admitted product domain')
    const table = domain.table('jobs')
    const current = productJobRecordSchema.parse(table.get(value.jobId))
    const originalSlot = current.cloud['rear']
    if (originalSlot === undefined) throw new Error('expected accepted cloud slot')
    const attachment = await ctx.attachments.saveImage({ data: f.native, mediaType: 'image/png' })
    await table.put(value.jobId, { ...current, cloud: { ...current.cloud, rear: {
      ...originalSlot, state: 'generated', resultAttachment: attachment, attempts: 1,
    } } })
    const polls = f.requests.filter(url => url.includes('/v1/api/result')).length
    await ctx.fiber.dispose()
    f.mode('success')
    const restored = await f.boot()
    // Recovery registers the job asynchronously. Wait for registration before awaiting its actual settlement.
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(value.jobId), owner.id)).toBeDefined() })
    expect((await restored.jobs.wait(JobId(value.jobId), 10_000, owner.id)).status).toBe('completed')
    expect(f.generated).toHaveLength(1)
    expect(f.requests.filter(url => url.includes('/v1/api/result'))).toHaveLength(polls)
    await expect(sharp(join(f.root, 'detail', 'p1', '主图', 'rear.png')).metadata()).resolves.toMatchObject({ width: 1440, height: 1440 })
    expect(restored.jobs.pendingCompletions(owner.id)).toEqual([])
    const resumed = (await restored.agents.resume({ resumeSessionId: owner.id, agentOptions: { provider: 'product-test', model: 'idle' } })).agent
    await vi.waitFor(() => { expect(resumed.session.snapshotEvents().filter(event => event.type === 'productPipeline/job-settled')).toHaveLength(1) })
    expect(resumed.inbox.nextStep).toHaveLength(0)
    expect(resumed.inbox.nextTurn).toHaveLength(0)
    const output = await f.execute(restored, resumed, 'job_output', { job_id: value.jobId })
    expect(text(output)).toContain('```text')
    expect(text(output)).toContain(join(f.root, 'detail', 'p1'))
    expect(restored.jobs.pendingCompletions(owner.id)).toEqual([])
  })

  it('replays a failed settlement notice after restart when success is card-delivered', async () => {
    const f = await fixture()
    f.mode('hold')
    const ctx = await f.boot({ cloudMainFailedTaskRetries: 0 })
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    const value = started.value as { jobId: string }
    await f.polling.promise
    await ctx.fiber.dispose()
    f.mode('failed')
    const restored = await f.boot()
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(value.jobId), owner.id).status).toBe('failed') }, { timeout: 30_000 })
    expect(restored.jobs.pendingCompletions(owner.id)).toHaveLength(1)
    const resumed = (await restored.agents.resume({ resumeSessionId: owner.id, agentOptions: { provider: 'product-test', model: 'idle' } })).agent
    await vi.waitFor(() => { expect(resumed.inbox.nextStep).toHaveLength(1) })
    const stableNoticeId = resumed.inbox.nextStep[0]?.id
    expect(stableNoticeId).toBeDefined()
    resumed.followup(createUserMessage({ content: [{ type: 'text', text: '核对失败通知。' }], source: { kind: 'user' } }))
    await resumed.whenIdle()
    await vi.waitFor(() => { expect(restored.jobs.pendingCompletions(owner.id)).toEqual([]) })
    expect(resumed.session.snapshotEvents().some(event => event.type === 'user/message' && event.data.id === stableNoticeId)).toBe(true)
  })

  it('retains a copied cloud file and resumes the same job when its publication receipt cannot commit', async () => {
    const f = await fixture()
    f.mode('hold')
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    const value = started.value as { jobId: string }
    await f.polling.promise
    const domain = ctx.storageDomain.get('product_jobs')
    if (domain === undefined) throw new Error('expected admitted product domain')
    const table = domain.table('jobs')
    const update = table.update.bind(table)
    const failure = Promise.withResolvers<undefined>()
    vi.spyOn(table, 'update').mockImplementation(async (key, transform) => await update(key, (current) => {
      const next = transform(current)
      if (key === value.jobId && productJobRecordSchema.parse(next).published.length > 0) {
        failure.resolve(undefined)
        throw new Error('publication receipt disk unavailable')
      }
      return next
    }))
    f.release.resolve(undefined)
    await failure.promise
    await expect(ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).rejects.toBeInstanceOf(ProductPipelineStateFailure)
    const retained = productJobRecordSchema.parse(table.get(value.jobId))
    expect(retained.status).toBe('running')
    expect(retained.cloud['rear']?.state).toBe('written')
    expect(retained.published).toEqual([])
    await expect(sharp(join(f.root, 'detail', 'p1', '主图', 'rear.png')).metadata()).resolves.toMatchObject({ width: 1440, height: 1440 })
    expect(owner.session.snapshotEvents().some(event => event.type === 'productPipeline/job-settled')).toBe(false)
    const polls = f.requests.filter(url => url.includes('/v1/api/result')).length
    await ctx.fiber.dispose()
    const restored = await f.boot()
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(value.jobId), owner.id).status).toBe('completed') })
    expect(f.generated).toHaveLength(1)
    expect(f.requests.filter(url => url.includes('/v1/api/result'))).toHaveLength(polls)
    expect(productJobRecordSchema.parse(restored.storageDomain.get('product_jobs')?.table('jobs').get(value.jobId)).published)
      .toMatchObject([{ path: '主图/rear.png' }])
  })

  it('retains the accepted ImageGeneration task ID after its checkpoint callback fails', async () => {
    const f = await fixture()
    const submitting = Promise.withResolvers<undefined>()
    const allowResponse = Promise.withResolvers<undefined>()
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url.endsWith('/v1/api/generate')) {
        submitting.resolve(undefined)
        await allowResponse.promise
      }
      return await f.fetch(input, init)
    }))
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    const value = started.value as { jobId: string }
    await submitting.promise
    const domain = ctx.storageDomain.get('product_jobs')
    if (domain === undefined) throw new Error('expected accepted task domain')
    const table = domain.table('jobs')
    const update = table.update.bind(table)
    let failed = false
    vi.spyOn(table, 'update').mockImplementation(async (key, transform) => await update(key, (current) => {
      const next = transform(current)
      if (key === value.jobId && !failed && productJobRecordSchema.parse(next).cloud['rear']?.state === 'accepted') {
        failed = true
        throw new Error('accepted task checkpoint unavailable once')
      }
      return next
    }))
    allowResponse.resolve(undefined)
    await expect(ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).rejects.toBeInstanceOf(ProductPipelineStateFailure)
    expect(productJobRecordSchema.parse(table.get(value.jobId))).toMatchObject({ status: 'running',
      cloud: { rear: { state: 'accepted', taskId: 'task-p1' } } })
    expect(f.requests.filter(url => url.includes('/v1/api/result'))).toEqual([])
    await ctx.fiber.dispose()
    const restored = await f.boot()
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(value.jobId), owner.id).status).toBe('completed') })
    expect(f.generated).toHaveLength(1)
    expect(f.requests.filter(url => url.includes('/v1/api/result'))).toHaveLength(1)
  })

  it('recovers delivery under the same ID after the publication directory becomes writable', async () => {
    const f = await fixture()
    await mkdir(join(f.root, 'detail', 'p1'), { recursive: true })
    const destination = join(f.root, 'detail', 'p1', '主图')
    await writeFile(destination, 'blocked destination')
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    const value = started.value as { jobId: string }
    await expect(ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).rejects.toBeInstanceOf(ProductPipelineStateFailure)
    const current = productJobRecordSchema.parse(ctx.storageDomain.get('product_jobs')?.table('jobs').get(value.jobId))
    expect(current.status).toBe('running')
    expect(current.cloud['rear']?.state).toBe('written')
    expect(current.published).toEqual([])
    expect((await readFile(destination)).toString('utf8')).toBe('blocked destination')
    await expect(readFile(join(current.stagingRoot, '主图', 'rear.png'))).resolves.toBeInstanceOf(Buffer)
    const polls = f.requests.filter(url => url.includes('/v1/api/result')).length
    await ctx.fiber.dispose()
    await rm(destination)
    const restored = await f.boot()
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(value.jobId), owner.id).status).toBe('completed') })
    expect(f.generated).toHaveLength(1)
    expect(f.requests.filter(url => url.includes('/v1/api/result'))).toHaveLength(polls)
    await expect(sharp(join(destination, 'rear.png')).metadata()).resolves.toMatchObject({ width: 1440, height: 1440 })
  })

  it('retains SKU staging after an accepted Comfy prompt cannot commit and never repeats that POST on restart', async () => {
    const f = await fixture()
    const product = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#253350' } }).png().toBuffer()
    const plate = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
      .composite([{ input: product, left: 24, top: 24 }]).png().toBuffer()
    const mask = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } })
      .composite([{ input: await sharp(product).linear(0, 255).png().toBuffer(), left: 24, top: 24 }]).png().toBuffer()
    await writeFile(join(f.originals, 'rear.png'), plate)
    vi.stubEnv('DSH_TEST_TOOLBOX_TOKEN', 'test-toolbox-key')
    const submitting = Promise.withResolvers<undefined>()
    const accept = Promise.withResolvers<undefined>()
    const localRequests: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      localRequests.push(url)
      if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: JSON.stringify({
        groups: [{ representativeStem: 'rear', memberStems: ['rear'], label: 'Navy article', evidence: 'Whole plain product', confidence: 0.99 }],
        nonIdentifying: [], excludedDetails: [], unresolved: [],
      }) } }] })
      if (url.endsWith('/upload/image')) return Response.json({ name: 'input.png' })
      if (url.endsWith('/prompt')) {
        submitting.resolve(undefined)
        await accept.promise
        return Response.json({ prompt_id: 'sku-p1' })
      }
      if (url.includes('/files/raw')) return Response.json({ file_id: 'f1' })
      if (url.endsWith('/jobs') && init?.method === 'POST') return Response.json({ id: 'c1' })
      if (url.endsWith('/jobs/c1')) return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
      if (url.includes('/artifacts/')) return new Response(mask)
      throw new Error('Unexpected request after uncommitted Comfy acceptance: ' + url)
    }))
    const config: Config = { comfyUrl: 'http://comfy.example', gatewayUrl: 'http://cutout.example',
      gatewayTokenEnv: 'DSH_TEST_TOOLBOX_TOKEN', angleVisionEnabled: true }
    const ctx = await f.boot(config)
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'sku' })
    const value = started.value as { jobId: string }
    await submitting.promise
    const domain = ctx.storageDomain.get('product_jobs')
    if (domain === undefined) throw new Error('expected admitted SKU domain')
    const table = domain.table('jobs')
    const update = table.update.bind(table)
    vi.spyOn(table, 'update').mockImplementation(async (key, transform) => await update(key, (current) => {
      const next = transform(current)
      if (key === value.jobId && Object.values(productJobRecordSchema.parse(next).comfy).some(checkpoint => checkpoint.state === 'accepted')) {
        throw new Error('Comfy acceptance checkpoint disk unavailable')
      }
      return next
    }))
    accept.resolve(undefined)
    await expect(ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).rejects.toBeInstanceOf(ProductPipelineStateFailure)
    const retained = productJobRecordSchema.parse(table.get(value.jobId))
    expect(retained.status).toBe('running')
    expect(Object.values(retained.comfy)).toMatchObject([{ state: 'submitting' }])
    await expect(readFile(join(retained.stagingRoot, 'masters', 'rear.jpg'))).resolves.toBeInstanceOf(Buffer)
    expect(localRequests.filter(url => url.endsWith('/prompt'))).toHaveLength(1)
    expect(owner.session.snapshotEvents().some(event => event.type === 'productPipeline/job-settled')).toBe(false)
    await ctx.fiber.dispose()
    const restored = await f.boot(config)
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(value.jobId), owner.id).status).toBe('failed') })
    expect(localRequests.filter(url => url.endsWith('/prompt'))).toHaveLength(1)
    const final = productJobRecordSchema.parse(restored.storageDomain.get('product_jobs')?.table('jobs').get(value.jobId))
    expect(final.settled?.branches).toMatchObject([{ status: 'not-selected' }, { status: 'failed' }, { status: 'not-selected' }])
    expect(final.result).toContain('先核查原任务')
  })

  it('does not collect or submit an archived owner task after its kill state failed to commit', async () => {
    const f = await fixture()
    f.mode('hold')
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    const value = started.value as { jobId: string }
    await f.polling.promise
    const domain = ctx.storageDomain.get('product_jobs')
    if (domain === undefined) throw new Error('expected owner task domain')
    const table = domain.table('jobs')
    const update = table.update.bind(table)
    const killFailed = Promise.withResolvers<undefined>()
    vi.spyOn(table, 'update').mockImplementation(async (key, transform) => await update(key, (current) => {
      const next = transform(current)
      const status = productJobRecordSchema.parse(next).status
      if (key === value.jobId && (status === 'stopping' || status === 'killed')) {
        killFailed.resolve(undefined)
        throw new Error('kill record disk unavailable')
      }
      return next
    }))
    await ctx.workspaceRegistry.archiveSession(owner.id, { stopActivity: true })
    await killFailed.promise
    expect(ctx.workspaceRegistry.archivedSessionIds).toContain(owner.id)
    expect(productJobRecordSchema.parse(table.get(value.jobId)).status).toBe('running')
    const polls = f.requests.filter(url => url.includes('/v1/api/result')).length
    await ctx.fiber.dispose()
    f.mode('success')
    const restored = await f.boot()
    expect(restored.workspaceRegistry.archivedSessionIds).toContain(owner.id)
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(value.jobId), owner.id).status).toBe('killed') })
    expect(f.generated).toHaveLength(1)
    expect(f.requests.filter(url => url.includes('/v1/api/result'))).toHaveLength(polls)
    expect(restored.agents.get(owner.id)).toBeUndefined()
    expect(restored.jobs.pendingCompletions(owner.id)).toEqual([])
    await expect(readFile(join(f.root, 'detail', 'p1', '主图', 'rear.png'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each([
    { label: 'jobs', name: '@deepseek-ai/dsh-jobs-local', service: 'jobs', config: { retainBytes: 262145 } },
    { label: 'projection', name: '@deepseek-ai/dsh-session-projection', service: 'sessionProjections', config: {} },
    { label: 'storage-domain', name: '@deepseek-ai/dsh-storage-domain', service: 'storageDomain',
      config: { backend: 'json', routes: { product_jobs: 'json' } } },
  ] as const)('continues the same accepted cloud task after only the $label Loader entry reloads', async ({ name, service, config }) => {
    const f = await fixture()
    f.mode('hold')
    const ctx = await f.boot()
    const owner = await f.owner(ctx)
    const started = await f.execute(ctx, owner, 'product_set', { relativePath: 'p1', range: 'main' })
    expect(started.isError).toBe(false)
    const value = started.value as { jobId: string }
    await f.polling.promise
    const previous = ctx.get(service)
    const entry = [...ctx.loader.entries()].find(candidate => candidate.options.name === name)
    if (entry === undefined) throw new Error('expected real Loader entry ' + name)
    await entry.update({ config })
    await ctx.loader.await()
    await vi.waitFor(() => { expect(ctx.get(service)).not.toBe(previous) })
    await vi.waitFor(() => { expect(ctx.jobs.get(JobId(value.jobId), owner.id).status).toBe('running') })
    expect(f.generated).toHaveLength(1)
    f.release.resolve(undefined)
    expect((await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).status).toBe('completed')
    const domain = ctx.storageDomain.get('product_jobs')
    if (domain === undefined) throw new Error('expected product jobs domain after reload')
    expect(productJobRecordSchema.parse(domain.table('jobs').get(value.jobId)).cloud['rear']?.taskId).toBe('task-p1')
    expect(f.generated).toHaveLength(1)
    let currentOwner = owner
    if (service === 'sessionProjections') {
      expect(ctx.sessions.get(owner.id)).toBeUndefined()
      expect(ctx.agents.get(owner.id)).toBeUndefined()
      expect(ctx.jobs.pendingCompletions(owner.id)).toEqual([])
      currentOwner = (await ctx.agents.resume({ resumeSessionId: owner.id,
        agentOptions: { provider: 'product-test', model: 'idle' } })).agent
    }
    const output = await f.execute(ctx, currentOwner, 'job_output', { job_id: value.jobId })
    expect(text(output)).toContain('```text')
    expect(text(output)).toContain(join(f.root, 'detail', 'p1'))
    await vi.waitFor(() => {
      expect(currentOwner.session.snapshotEvents().filter(event => event.type === 'productPipeline/job-settled')).toHaveLength(1)
    })
    await expect(sharp(join(f.root, 'detail', 'p1', '主图', 'rear.png')).metadata()).resolves.toMatchObject({ width: 1440, height: 1440 })
  })
})
