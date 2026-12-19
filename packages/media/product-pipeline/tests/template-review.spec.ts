import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import type ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import type { ImageGenerationRequest, ImageGenerationRunOptions, ImageGenerationSnapshot } from '@deepseek-ai/dsh-image-generation'
import { afterEach, expect, it, vi } from 'vitest'
import { productTemplateReviewDomain, TemplateReviewLedger } from '../src/template-review.ts'
import type { TemplateReviewConfig, TemplateReviewContext } from '../src/template-review.ts'
import { ProductPipelineStateFailure } from '../src/job-state-error.ts'

const contexts: Context[] = []
const roots: string[] = []
const releases: (() => void)[] = []
const pending: Promise<unknown>[] = []
const config: TemplateReviewConfig = { workflowId: 'fairwhale-hat-v1', campaignId: 'fairwhale-hat', paidLimit: 18, priorPaidSubmissions: 4 }
const context: TemplateReviewContext = { workflowId: config.workflowId, manifestHash: 'a'.repeat(64), sourceHashes: ['b'.repeat(64)] }
const request: ImageGenerationRequest = {
  model: 'gpt-image-2', prompt: 'Replace only the hat', aspectRatio: '3:4', variants: 1,
  referenceImages: ['data:image/png;base64,c2VjcmV0'], maxAttempts: 3, replyType: 'json',
}
const image = { attachmentId: AttachmentId('c'.repeat(64)), mediaType: 'image/png' as const, bytes: 200, width: 790, height: 1200 }
const success: ImageGenerationSnapshot = { slots: [{ index: 0, status: 'succeeded', attempt: 1, image }], succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }
type Vendor = Pick<ImageGenerationService, 'generate' | 'resume'>

afterEach(async () => {
  for (const release of releases.splice(0)) release()
  await Promise.allSettled(pending.splice(0))
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

function vendor(): Vendor {
  return {
    generate: vi.fn(() => ({ result: Promise.resolve(success), cancel: vi.fn() })),
    resume: vi.fn(() => ({ result: Promise.resolve(success), cancel: vi.fn() })),
  }
}

async function fixture(rootOverride?: string, overrides: Partial<TemplateReviewConfig> = {}) {
  const root = rootOverride ?? await mkdtemp(join(tmpdir(), 'dsh-template-review-'))
  if (rootOverride === undefined) roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const domain = await ctx.storageDomain.open(productTemplateReviewDomain)
  const ledger = new TemplateReviewLedger(domain, { ...config, ...overrides }, 'tenant-a')
  return { root, ctx, domain, ledger, table: domain.table('campaigns') }
}

it('reuses a committed attachment across restart without retaining encoded references', async () => {
  const first = await fixture()
  const external = vendor()
  const output = await first.ledger.vendor(external, context).generate(request).result
  expect(output).toEqual(success)
  expect(external.generate).toHaveBeenCalledWith(expect.objectContaining({ maxAttempts: 1, replyType: 'async' }), expect.any(Object))
  const stored = [...first.table.entries()][0]?.[1]
  expect(JSON.stringify(stored)).not.toContain('c2VjcmV0')
  expect(JSON.stringify(stored)).toContain(request.prompt)
  await first.ctx.fiber.dispose()
  const restarted = await fixture(first.root)
  expect(await restarted.ledger.vendor(external, context).generate(request).result).toEqual(success)
  expect(external.generate).toHaveBeenCalledTimes(1)
  expect(external.resume).not.toHaveBeenCalled()
})

it('reuses the latest generated sample across a manifest-only revision without reserving again', async () => {
  const f = await fixture()
  const external = vendor()
  await f.ledger.vendor(external, context).generate(request).result
  const [campaignKey, campaign] = [...f.table.entries()][0]!
  const [originalKey, sample] = Object.entries(campaign.samples)[0]!
  const newestImage = { ...image, attachmentId: AttachmentId('d'.repeat(64)) }
  await f.table.put(campaignKey, {
    ...campaign,
    samples: {
      ...campaign.samples,
      ['e'.repeat(64)]: {
        ...sample,
        manifestHash: 'f'.repeat(64),
        result: { ...sample.result!, image: newestImage },
      },
    },
  })
  const exact = await f.ledger.vendor(external, context).generate(request).result
  expect(exact.slots[0]).toMatchObject({ image })
  const revised = { ...context, manifestHash: '9'.repeat(64) }
  const snapshot = await f.ledger.vendor(external, revised).generate(request).result
  expect(snapshot.slots[0]).toMatchObject({ image: newestImage })
  const stored = f.table.get(campaignKey)?.samples
  expect(Object.keys(stored ?? {})).toEqual([originalKey, 'e'.repeat(64)])
  expect(stored?.[originalKey]).toMatchObject({ manifestHash: context.manifestHash })
  expect(external.generate).toHaveBeenCalledTimes(1)
  expect(external.resume).not.toHaveBeenCalled()
})

it('reuses a generated sample when a later matching failure exists', async () => {
  const f = await fixture()
  const external = vendor()
  await f.ledger.vendor(external, context).generate(request).result
  const [campaignKey, campaign] = [...f.table.entries()][0]!
  const sample = Object.values(campaign.samples)[0]!
  await f.table.put(campaignKey, {
    ...campaign,
    samples: {
      ...campaign.samples,
      ['f'.repeat(64)]: {
        ...sample,
        manifestHash: 'e'.repeat(64),
        state: 'failed',
        reason: 'later collection failed',
        result: undefined,
      },
    },
  })

  const revised = { ...context, manifestHash: '9'.repeat(64) }
  expect(await f.ledger.vendor(external, revised).generate(request).result).toEqual(success)
  expect(Object.keys(f.table.get(campaignKey)?.samples ?? {})).toHaveLength(2)
  expect(external.generate).toHaveBeenCalledTimes(1)
  expect(external.resume).not.toHaveBeenCalled()
})

it('atomically caps concurrent distinct samples at 18 including four historical submissions', async () => {
  const f = await fixture()
  const external = vendor()
  const bound = f.ledger.vendor(external, context)
  const results = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => bound.generate({ ...request, prompt: `sample ${index}` }).result))
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(14)
  const failures = results.filter(result => result.status === 'rejected')
  expect(failures).toHaveLength(6)
  for (const failure of failures) expect(failure).toMatchObject({ status: 'rejected', reason: { code: 'budget-exhausted' } })
  expect(external.generate).toHaveBeenCalledTimes(14)
  expect(Object.keys([...f.table.entries()][0]?.[1].samples ?? {})).toHaveLength(14)
})

it('retains reservations across bundle versions and refuses changed campaign budgets', async () => {
  const f = await fixture(undefined, { paidLimit: 5 })
  const external = vendor()
  await f.ledger.vendor(external, context).generate(request).result
  await f.ctx.fiber.dispose()
  const next = await fixture(f.root, { paidLimit: 5, workflowId: 'fairwhale-hat-v2' })
  await expect(next.ledger.vendor(external, { ...context, workflowId: 'fairwhale-hat-v2' }).generate(request).result)
    .rejects.toMatchObject({ code: 'budget-exhausted' })
  await next.ctx.fiber.dispose()
  const changed = await fixture(f.root, { paidLimit: 19 })
  await expect(changed.ledger.vendor(external, context).generate(request).result).rejects.toMatchObject({ code: 'campaign-config-mismatch' })
  await changed.ctx.fiber.dispose()
  const priorChanged = await fixture(f.root, { paidLimit: 5, priorPaidSubmissions: 0 })
  await expect(priorChanged.ledger.vendor(external, context).generate(request).result).rejects.toMatchObject({ code: 'campaign-config-mismatch' })
  expect(external.generate).toHaveBeenCalledTimes(1)
})

it('rejects an overlapping identical vendor request across manifests before another submission', async () => {
  const f = await fixture()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<ImageGenerationSnapshot>()
  releases.push(() => { release.resolve(success) })
  const external = vendor()
  vi.mocked(external.generate).mockImplementation(() => {
    entered.resolve(undefined)
    return { result: release.promise, cancel: vi.fn() }
  })
  const bound = f.ledger.vendor(external, context)
  const revised = f.ledger.vendor(external, { ...context, manifestHash: '9'.repeat(64) })
  const original = bound.generate(request).result
  pending.push(original)
  await entered.promise
  await expect(revised.generate(request).result).rejects.toMatchObject({ code: 'sample-busy' })
  expect(external.generate).toHaveBeenCalledTimes(1)
  release.resolve(success)
  await original
})

it('never resubmits an unknown acceptance after reopening the domain under a new manifest', async () => {
  const f = await fixture()
  const external = vendor()
  const transportFailure = new Error('connection lost')
  vi.mocked(external.generate).mockImplementation(() => ({ result: Promise.reject(transportFailure), cancel: vi.fn() }))
  await expect(f.ledger.vendor(external, context).generate(request).result).rejects.toMatchObject({ code: 'submission-outcome-unknown', cause: transportFailure })
  expect(Object.values([...f.table.entries()][0]?.[1].samples ?? {})[0]?.state).toBe('unknown')
  await f.ctx.fiber.dispose()
  const restarted = await fixture(f.root)
  await expect(restarted.ledger.vendor(external, { ...context, manifestHash: '9'.repeat(64) }).generate(request).result)
    .rejects.toMatchObject({ code: 'submission-outcome-unknown' })
  expect(external.generate).toHaveBeenCalledTimes(1)
})

it('persists acceptance and resumes the original task across a manifest-only revision', async () => {
  const f = await fixture()
  const deadline = Date.now() - 60_000
  const accepted = { taskId: 'vendor-task', model: 'gpt-image-2', slotIndex: 0, deadline }
  const external = vendor()
  const onTaskAccepted = vi.fn(async () => {
    expect(Object.values([...f.table.entries()][0]?.[1].samples ?? {})[0]).toMatchObject({ state: 'accepted', taskId: accepted.taskId, deadline })
  })
  vi.mocked(external.generate).mockImplementation((_request, options) => ({
    result: (async () => { await options?.onTaskAccepted?.(accepted); throw new Error('poll interrupted') })(), cancel: vi.fn(),
  }))
  await expect(f.ledger.vendor(external, context).generate(request, { onTaskAccepted }).result).rejects.toThrow('poll interrupted')
  expect(onTaskAccepted).toHaveBeenCalledTimes(1)
  await f.ctx.fiber.dispose()
  const restarted = await fixture(f.root)
  expect(await restarted.ledger.vendor(external, { ...context, manifestHash: '9'.repeat(64) })
    .generate(request, { deadline: Date.now() + 9999 }).result).toEqual(success)
  expect(external.resume).toHaveBeenCalledWith({ taskId: accepted.taskId, model: accepted.model }, expect.objectContaining({ deadline }))
  expect(external.generate).toHaveBeenCalledTimes(1)
  expect(Object.keys([...restarted.table.entries()][0]?.[1].samples ?? {})).toHaveLength(1)
})

it('reserves a new sample when vendor inputs, source hashes or explicit sample key change', async () => {
  const f = await fixture()
  const external = vendor()
  const revised = { ...context, manifestHash: '9'.repeat(64) }
  await f.ledger.vendor(external, context).generate(request).result
  await f.ledger.vendor(external, revised).generate({ ...request, prompt: 'A changed prompt' }).result
  await f.ledger.vendor(external, revised).generate({ ...request, model: 'gpt-image-2.5' }).result
  await f.ledger.vendor(external, revised).generate({ ...request, referenceImages: ['data:image/png;base64,bmV3'] }).result
  await f.ledger.vendor(external, { ...revised, sourceHashes: ['c'.repeat(64)] }).generate(request).result
  await f.ledger.vendor(external, { ...revised, sampleKey: 'intentional-second-sample' }).generate(request).result
  expect(external.generate).toHaveBeenCalledTimes(6)
  expect(Object.keys([...f.table.entries()][0]?.[1].samples ?? {})).toHaveLength(6)
})

it.each(['vendor-rejected', 'vendor-task-failed', 'vendor-task-violation'] as const)('retains %s as a known failure instead of spending another attempt', async (errorCode) => {
  const f = await fixture()
  const external = vendor()
  vi.mocked(external.generate).mockReturnValue({
    result: Promise.resolve({ ...success, succeeded: 0, failed: 1, slots: [{
      index: 0, status: 'failed', attempt: 1, error: 'rejected', errorCode,
      ...(errorCode === 'vendor-rejected' ? {} : { taskId: 'accepted-task' }),
    }] }), cancel: vi.fn(),
  })
  const bound = f.ledger.vendor(external, context)
  await expect(bound.generate(request).result).rejects.toMatchObject({ code: 'generation-failed' })
  await expect(f.ledger.vendor(external, { ...context, manifestHash: '9'.repeat(64) }).generate(request).result)
    .rejects.toMatchObject({ code: 'generation-failed' })
  expect(external.generate).toHaveBeenCalledTimes(1)
  expect(external.resume).not.toHaveBeenCalled()
})

it('refuses a stored submitting record without a task id after a crash', async () => {
  const f = await fixture()
  const external = vendor()
  await f.ledger.vendor(external, context).generate(request).result
  const [key, campaign] = [...f.table.entries()][0]!
  const [sampleKey, sample] = Object.entries(campaign.samples)[0]!
  await f.table.put(key, { ...campaign, samples: { [sampleKey]: { ...sample, state: 'submitting' } } })
  await f.ctx.fiber.dispose()
  const restarted = await fixture(f.root)
  await expect(restarted.ledger.vendor(external, context).generate(request).result).rejects.toMatchObject({ code: 'submission-outcome-unknown' })
  expect(external.generate).toHaveBeenCalledTimes(1)
})

it('stops before the vendor when initialization or reservation persistence fails', async () => {
  const f = await fixture()
  const external = vendor()
  vi.spyOn(f.table, 'put').mockRejectedValueOnce(new Error('disk full'))
  await expect(f.ledger.vendor(external, context).generate(request).result).rejects.toBeInstanceOf(ProductPipelineStateFailure)
  expect(external.generate).not.toHaveBeenCalled()
  const repaired = new TemplateReviewLedger(f.domain, config, 'tenant-a')
  vi.spyOn(f.table, 'update').mockRejectedValueOnce(new Error('write failed'))
  await expect(repaired.vendor(external, context).generate(request).result).rejects.toBeInstanceOf(ProductPipelineStateFailure)
  expect(external.generate).not.toHaveBeenCalled()
  expect(Object.keys([...f.table.entries()][0]?.[1].samples ?? {})).toHaveLength(0)
})

it('keeps an acceptance-persistence failure fatal and never repeats the original submission', async () => {
  const f = await fixture()
  const external = vendor()
  const update = f.table.update.bind(f.table)
  let writes = 0
  vi.spyOn(f.table, 'update').mockImplementation(async (...args) => {
    writes++
    if (writes === 2) throw new Error('accepted ID disk write failed')
    return await update(...args)
  })
  vi.mocked(external.generate).mockImplementation((_request, options) => ({
    result: (async () => {
      await options?.onTaskAccepted?.({ slotIndex: 0, taskId: 'accepted-but-unrecorded', model: 'gpt-image-2', deadline: Date.now() + 60_000 })
      return success
    })(), cancel: vi.fn(),
  }))
  const bound = f.ledger.vendor(external, context)
  await expect(bound.generate(request).result).rejects.toBeInstanceOf(ProductPipelineStateFailure)
  await expect(bound.generate(request).result).rejects.toMatchObject({ code: 'submission-outcome-unknown' })
  expect(external.generate).toHaveBeenCalledTimes(1)
})

it('passes cancellation, progress and signals through while cancelling before admission spends nothing', async () => {
  const f = await fixture()
  const external = vendor()
  const bound = f.ledger.vendor(external, context)
  const cancelled = bound.generate(request)
  cancelled.cancel()
  await expect(cancelled.result).rejects.toMatchObject({ code: 'generation-failed' })
  expect(external.generate).not.toHaveBeenCalled()
  const controller = new AbortController()
  const onUpdate: NonNullable<ImageGenerationRunOptions['onUpdate']> = vi.fn()
  await bound.generate(request, { signal: controller.signal, onUpdate }).result
  expect(external.generate).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ signal: controller.signal, onUpdate }))
})

it('forwards soft cancellation to the running vendor and preserves the completed snapshot on reuse', async () => {
  const f = await fixture()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<ImageGenerationSnapshot>()
  releases.push(() => { release.resolve(success) })
  const cancel = vi.fn()
  const external = vendor()
  vi.mocked(external.generate).mockImplementation(() => {
    entered.resolve(undefined)
    return { result: release.promise, cancel }
  })
  const bound = f.ledger.vendor(external, context)
  const run = bound.generate(request)
  pending.push(run.result)
  await entered.promise
  run.cancel()
  expect(cancel).toHaveBeenCalledTimes(1)
  const stopped: ImageGenerationSnapshot = { ...success, stopped: true, slots: [{ ...success.slots[0]!, taskId: 'finished-task' }] }
  release.resolve(stopped)
  expect(await run.result).toEqual(stopped)
  const onUpdate = vi.fn()
  expect(await bound.generate(request, { onUpdate }).result).toEqual(stopped)
  expect(onUpdate).toHaveBeenCalledWith(stopped)
  expect(external.generate).toHaveBeenCalledTimes(1)
})

it('rejects multi-variant, implicit-model and mismatched workflow requests without admission', async () => {
  const f = await fixture()
  const external = vendor()
  await expect(f.ledger.vendor(external, context).generate({ ...request, variants: 2 }).result).rejects.toMatchObject({ code: 'invalid-request' })
  const { model: _model, ...implicit } = request
  await expect(f.ledger.vendor(external, context).generate(implicit).result).rejects.toMatchObject({ code: 'invalid-request' })
  await expect(f.ledger.vendor(external, { ...context, workflowId: 'other' }).generate(request).result).rejects.toMatchObject({ code: 'invalid-request' })
  expect(external.generate).not.toHaveBeenCalled()
  expect(f.table.size).toBe(0)
})

it.each(['image', 'result', 'accepted', 'budget'] as const)('rejects corrupt durable %s records on reopen', async (kind) => {
  const f = await fixture()
  await f.ledger.vendor(vendor(), context).generate(request).result
  const [key, campaign] = [...f.table.entries()][0]!
  const [sampleKey, sample] = Object.entries(campaign.samples)[0]!
  if (kind === 'budget') await f.table.put(key, { ...campaign, paidLimit: 4 })
  else {
    const invalid = (() => {
      if (kind === 'image') return { ...sample, result: { image: { ...image, width: 0 }, model: success.model, attempt: 1, stopped: false } }
      if (kind === 'result') return { ...sample, result: undefined }
      return { ...sample, state: 'accepted' as const, deadline: undefined, taskId: undefined }
    })()
    await f.table.put(key, { ...campaign, samples: { [sampleKey]: invalid } })
  }
  await f.domain.close()
  await expect(f.ctx.storageDomain.open(productTemplateReviewDomain)).rejects.toMatchObject({ code: 'invalid-record' })
})
