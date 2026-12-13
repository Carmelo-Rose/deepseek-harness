import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { Config, ProductPipelineRequest } from '../src/index.ts'
import { bootProductStorage } from './fixtures/storage-composition.ts'
import { computeTemplateManifest } from '../src/template.ts'

const contexts: Context[] = []
const roots: string[] = []
const workflowId = 'hat-closeup-ulzzang-v2'

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-template-usage-'))
  roots.push(root)
  for (const product of ['sku-1', 'sku-2']) await mkdir(join(root, 'source', product, '原图'), { recursive: true })
  await cp(fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v2', import.meta.url)), join(root, 'templates', workflowId), { recursive: true })
  await cp(fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v1', import.meta.url)), join(root, 'templates', 'hat-closeup-ulzzang-v1'), { recursive: true })
  return root
}

async function boot(root: string, overrides: Config = {}): Promise<Context> {
  vi.stubEnv('DSH_TEMPLATE_USAGE_TEST_TOKEN', 'fixture-token')
  const config: Config = {
    detailRoot: join(root, 'detail'), templatesDir: join(root, 'templates'),
    gatewayWorkspaceId: 'tenant-a', gatewayTokenEnv: 'DSH_TEMPLATE_USAGE_TEST_TOKEN',
    gatewayUrl: 'https://fixture.invalid', comfyUrl: 'https://fixture.invalid', anglePrototypeEnabled: false,
  }
  const ctx = await bootProductStorage(root, Object.assign(config, overrides))
  contexts.push(ctx)
  return ctx
}

const request: ProductPipelineRequest = { relativePath: 'sku-1', workflowId, range: 'images' }

it('counts concurrent starts durably even when generation fails, and separates tenant counters', async () => {
  const root = await workspace()
  const ctx = await boot(root)
  expect(await ctx.productPipeline.templateUsage({})).toEqual([{
    workspaceId: 'tenant-a', workflowId, useCount: 0, firstUsedAt: null, lastUsedAt: null, available: true,
  }])
  // Empty source directories fail after admission without contacting image vendors.
  const results = await Promise.allSettled([
    ctx.productPipeline.run(request),
    ctx.productPipeline.run({ ...request, relativePath: 'sku-2' }),
    ctx.productPipeline.run({ ...request, onlySlots: ['01'] }),
    ctx.productPipeline.run({ ...request, onlySlots: ['page-1'] }),
  ])
  // An absent retry page is rejected before admission.
  expect(results.every(result => result.status === 'rejected')).toBe(true)
  const [row] = await ctx.productPipeline.templateUsage({})
  expect(row).toMatchObject({ useCount: 3, available: true })
  expect(row?.firstUsedAt).toEqual(expect.any(Number))
  expect(row?.lastUsedAt).toEqual(expect.any(Number))
  await ctx.fiber.dispose()
  const tenantB = await boot(root, { gatewayWorkspaceId: 'tenant-b' })
  expect((await tenantB.productPipeline.templateUsage({}))[0]?.useCount).toBe(0)
  await expect(tenantB.productPipeline.run(request)).rejects.toThrow('no usable')
  expect((await tenantB.productPipeline.templateUsage({}))[0]?.useCount).toBe(1)
  await tenantB.fiber.dispose()
  const restarted = await boot(root)
  expect((await restarted.productPipeline.templateUsage({}))[0]).toEqual(row)
  // Removing a catalog entry must preserve its lifetime counter.
  await rm(join(root, 'templates', workflowId), { recursive: true, force: true })
  expect((await restarted.productPipeline.templateUsage({}))[0]).toMatchObject({ useCount: 3, available: false })
})

it('includes a newly authored template with zero usage and records its first start without registration', async () => {
  const root = await workspace()
  const ctx = await boot(root)
  const futureId = 'future-template-v1'
  const bundle = join(root, 'templates', futureId)
  await cp(join(root, 'templates', workflowId), bundle, { recursive: true })
  const raw: unknown = JSON.parse(await readFile(join(bundle, 'template.json'), 'utf8'))
  const template = z.looseObject({ version: z.string(), replaces: z.string().optional() }).parse(raw)
  template.version = futureId
  delete template.replaces
  await writeFile(join(bundle, 'template.json'), JSON.stringify(template) + '\n')
  await writeFile(join(bundle, 'manifest.json'), JSON.stringify(await computeTemplateManifest(bundle)) + '\n')
  const unused = (await ctx.productPipeline.templateUsage({})).find(row => row.workflowId === futureId)
  expect(unused).toMatchObject({ useCount: 0, available: true })
  await expect(ctx.productPipeline.run({ ...request, workflowId: futureId })).rejects.toThrow('no usable')
  expect((await ctx.productPipeline.templateUsage({}))[0]).toMatchObject({ workflowId: futureId, useCount: 1 })
})

it('omits previews, main/SKU and main retries, invalid or cancelled requests, and test-mode runs', async () => {
  const root = await workspace()
  const ctx = await boot(root)
  await ctx.productPipeline.listTemplates({})
  const excluded: ProductPipelineRequest[] = [
    { ...request, range: 'main-sku' },
    { relativePath: request.relativePath, workflowId, retryMain: true },
    { ...request, workflowId: 'missing' },
  ]
  for (const excludedRequest of excluded) {
    await expect(ctx.productPipeline.run(excludedRequest)).rejects.toThrow()
  }
  const cancellation = new AbortController()
  cancellation.abort(new Error('fixture cancelled'))
  await expect(ctx.productPipeline.run({ ...request, signal: cancellation.signal })).rejects.toThrow('fixture cancelled')
  expect((await ctx.productPipeline.templateUsage({}))[0]?.useCount).toBe(0)
  await ctx.fiber.dispose()
  const testMode = await boot(root, { testMode: true })
  await testMode.productPipeline.run(request)
  expect((await testMode.productPipeline.templateUsage({}))[0]?.useCount).toBe(0)
})

it('refuses an unrecorded start on storage failure, and permits retry without an extra count', async () => {
  const ctx = await boot(await workspace())
  vi.spyOn(ctx.storageDomain, 'open').mockRejectedValueOnce(new Error('disk unavailable'))
  await expect(ctx.productPipeline.run(request)).rejects.toThrow('disk unavailable')
  expect((await ctx.productPipeline.templateUsage({}))[0]?.useCount).toBe(0)
  await expect(ctx.productPipeline.run(request)).rejects.toThrow('no usable')
  expect((await ctx.productPipeline.templateUsage({}))[0]?.useCount).toBe(1)
  const domain = ctx.storageDomain.get('product_template_usage')
  if (domain === undefined) throw new Error('expected usage domain')
  vi.spyOn(domain.table('templates'), 'put').mockRejectedValueOnce(new Error('write unavailable'))
  await expect(ctx.productPipeline.run(request)).rejects.toThrow('write unavailable')
  expect((await ctx.productPipeline.templateUsage({}))[0]?.useCount).toBe(1)
  await expect(ctx.productPipeline.run(request)).rejects.toThrow('no usable')
  expect((await ctx.productPipeline.templateUsage({}))[0]?.useCount).toBe(2)
})

it('drains a pending usage write before closing storage during service disposal', async () => {
  const root = await workspace()
  const ctx = await boot(root)
  const pipeline = ctx.productPipeline
  await pipeline.templateUsage({})
  const domain = ctx.storageDomain.get('product_template_usage')
  if (domain === undefined) throw new Error('expected usage domain')
  const table = domain.table('templates')
  const put = table.put.bind(table)
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  vi.spyOn(table, 'put').mockImplementationOnce(async (...args) => {
    entered.resolve(undefined)
    await release.promise
    await put(...args)
  })
  const running = Promise.allSettled([pipeline.run(request)])
  await entered.promise
  const disposing = ctx.fiber.dispose()
  try {
    expect([...table.entries()]).toEqual([])
  } finally {
    release.resolve(undefined)
    await disposing
  }
  expect((await running)[0]?.status).toBe('rejected')
  await expect(pipeline.templateUsage({})).rejects.toThrow('product storage is closed')
  const restarted = await boot(root)
  expect((await restarted.productPipeline.templateUsage({}))[0]?.useCount).toBe(1)
})

it('sums each login home the way the console page does', async () => {
  const root = await workspace()
  const tenants = join(root, 'tenants')
  const record = (id: string, useCount: number, firstUsedAt: number, lastUsedAt: number) => ({
    workspaceId: 'home', workflowId: id, useCount, firstUsedAt, lastUsedAt,
  })
  const document = (templates: Record<string, ReturnType<typeof record>>): string => JSON.stringify({
    unit: { name: 'product_template_usage', version: 1 },
    tables: { templates },
  })
  await mkdir(join(tenants, 'one', 'storages'), { recursive: true })
  await mkdir(join(tenants, 'two', 'storages'), { recursive: true })
  await mkdir(join(tenants, 'none', 'storages'), { recursive: true })
  await mkdir(join(tenants, 'bad', 'storages'), { recursive: true })
  await writeFile(join(tenants, 'one', 'storages', 'product_template_usage.json'), document({
    a: record(workflowId, 4, 10, 30),
  }))
  await writeFile(join(tenants, 'two', 'storages', 'product_template_usage.json'), document({
    b: record(workflowId, 2, 5, 40),
    c: record('retired-template', 7, 1, 2),
  }))
  await writeFile(join(tenants, 'bad', 'storages', 'product_template_usage.json'), '{')
  const ctx = await boot(root, { templateUsageTenantsDir: tenants })
  const rows = await ctx.productPipeline.templateUsage({})
  expect(rows.find(row => row.workflowId === workflowId)).toMatchObject({
    useCount: 6, firstUsedAt: 5, lastUsedAt: 40, available: true, aggregated: true,
  })
  expect(rows.find(row => row.workflowId === 'retired-template')).toMatchObject({
    useCount: 7, available: false, aggregated: true,
  })
  expect(rows.every(row => row.aggregated === true)).toBe(true)
  await expect(boot(root, { templateUsageTenantsDir: join(root, 'missing-tenants') }).then(async (next) => {
    try { await next.productPipeline.templateUsage({}) }
    finally { await next.fiber.dispose() }
  })).rejects.toThrow()
})
