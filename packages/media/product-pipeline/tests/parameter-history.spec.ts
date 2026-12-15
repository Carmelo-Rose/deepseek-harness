import { bootProductStorage } from './fixtures/storage-composition.ts'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { EMPTY_PRODUCT_PARAMETERS } from '../src/parameters.ts'

const contexts: Context[] = []
const roots: string[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-parameter-history-'))
  roots.push(root)
  for (const product of ['sku-1', 'sku-2']) await mkdir(join(root, 'source', product, '原图'), { recursive: true })
  return root
}

async function boot(root: string): Promise<Context> {
  const ctx = await bootProductStorage(root)
  contexts.push(ctx)
  return ctx
}

it('retains changed confirmations across restarts, isolates products and records clearing and restoration', async () => {
  const root = await workspace()
  const ctx = await boot(root)
  const parameters = { ...EMPTY_PRODUCT_PARAMETERS, code: ' SKU-1 ', material: '主面料100%棉\r\n里料100%聚酯纤维' }
  const first = await ctx.productPipeline.saveParameters({ relativePath: 'sku-1', parameters })
  const duplicate = await ctx.productPipeline.saveParameters({ relativePath: 'sku-1', parameters })
  expect(duplicate.id).toBe(first.id)
  expect(first.parameters).toMatchObject({ code: 'SKU-1', material: '主面料100%棉\n里料100%聚酯纤维' })
  await ctx.productPipeline.saveParameters({ relativePath: 'sku-2', parameters: { ...EMPTY_PRODUCT_PARAMETERS, code: 'SKU-2' } })
  await ctx.productPipeline.saveParameters({ relativePath: 'sku-1', parameters: EMPTY_PRODUCT_PARAMETERS })
  const restored = await ctx.productPipeline.saveParameters({ relativePath: 'sku-1', parameters: first.parameters })
  expect(restored.id).not.toBe(first.id)
  await ctx.fiber.dispose()
  const next = await boot(root)
  const history = await next.productPipeline.parameterHistory({ relativePath: 'sku-1' })
  expect(history[0]?.versions.map(version => version.parameters.code)).toEqual(['SKU-1', '', 'SKU-1'])
  expect((await next.productPipeline.parameterHistory({ relativePath: 'sku-2' }))[0]?.versions).toHaveLength(1)
  expect(await next.productPipeline.parameterHistory({})).toHaveLength(2)
})

it('reads and saves flat operations folders independently of the brand source', async () => {
  const root = await workspace()
  const brandFolder = '【商品套图-原图-运营】'
  const operations = join(root, brandFolder)
  const relativePath = `${brandFolder}/sku-1`
  await mkdir(join(operations, 'sku-1'), { recursive: true })
  const ctx = await bootProductStorage(root, { browseRoots: [operations] })
  contexts.push(ctx)
  const service = ctx.productPipeline
  expect(await service.parameterHistory({ relativePath, brandFolder })).toEqual([])
  await service.saveParameters({ relativePath: 'sku-1', parameters: EMPTY_PRODUCT_PARAMETERS })
  const version = await service.saveParameters({ relativePath, parameters: { ...EMPTY_PRODUCT_PARAMETERS, code: 'OPS' } })
  const rows = [{ relativePath, versions: [version] }]
  expect(await service.parameterHistory({ relativePath })).toEqual(rows)
  expect(await service.parameterHistory({ brandFolder })).toEqual(rows)
  expect((await service.parameterHistory({})).map(row => row.relativePath)).toEqual(['sku-1'])
  await expect(service.parameterHistory({ relativePath, brandFolder: 'sku-1' })).rejects.toThrow('outside')
  await expect(service.saveParameters({ relativePath: `${brandFolder}/..`, parameters: EMPTY_PRODUCT_PARAMETERS })).rejects.toThrow()
})

it('serializes overlapping identical confirmations without losing a later change', async () => {
  const ctx = await boot(await workspace())
  const parameters = { ...EMPTY_PRODUCT_PARAMETERS, code: 'A' }
  const request = { relativePath: 'sku-1', parameters }
  const pending = Promise.all([
    ctx.productPipeline.saveParameters(request),
    ctx.productPipeline.saveParameters({ relativePath: './sku-1', parameters }),
    ctx.productPipeline.saveParameters({ relativePath: 'sku-1', parameters: { ...parameters, code: 'B' } }),
  ])
  request.relativePath = 'sku-2'
  const [first, duplicate, changed] = await pending
  expect(first.id).toBe(duplicate.id)
  expect(changed.parameters.code).toBe('B')
  expect((await ctx.productPipeline.parameterHistory({ relativePath: 'sku-1' }))[0]?.versions).toHaveLength(2)
  expect(await ctx.productPipeline.parameterHistory({ relativePath: 'sku-2' })).toEqual([])
})

it('retains no confirmation after storage failure and permits retry; rejects an escaping product', async () => {
  const ctx = await boot(await workspace())
  const open = vi.spyOn(ctx.storageDomain, 'open').mockRejectedValueOnce(new Error('disk unavailable'))
  await expect(ctx.productPipeline.saveParameters({ relativePath: 'sku-1', parameters: EMPTY_PRODUCT_PARAMETERS })).rejects.toThrow('disk unavailable')
  const first = await ctx.productPipeline.saveParameters({ relativePath: 'sku-1', parameters: EMPTY_PRODUCT_PARAMETERS })
  expect(first.parameters).toEqual(EMPTY_PRODUCT_PARAMETERS)
  expect((await ctx.productPipeline.parameterHistory({ relativePath: 'sku-1' }))[0]?.versions).toHaveLength(1)
  open.mockRestore()
  await expect(ctx.productPipeline.saveParameters({ relativePath: '../outside', parameters: EMPTY_PRODUCT_PARAMETERS })).rejects.toThrow('escapes')
})

it('lists only the selected brand, including its business folders, and rejects mismatched product paths', async () => {
  const root = await workspace()
  for (const product of ['brand/stock/sku-1', 'brand/review/sku-2', 'brand-other/stock/sku-3']) {
    await mkdir(join(root, 'source', product, '原图'), { recursive: true })
  }
  const ctx = await boot(root)
  for (const relativePath of ['brand/stock/sku-1', 'brand/review/sku-2', 'brand-other/stock/sku-3']) {
    await ctx.productPipeline.saveParameters({ relativePath, parameters: { ...EMPTY_PRODUCT_PARAMETERS, code: relativePath } })
  }
  expect((await ctx.productPipeline.parameterHistory({ brandFolder: './brand' })).map(row => row.relativePath).sort())
    .toEqual(['brand/review/sku-2', 'brand/stock/sku-1'])
  expect(await ctx.productPipeline.parameterHistory({ brandFolder: 'brand-other' })).toHaveLength(1)
  expect(await ctx.productPipeline.parameterHistory({ brandFolder: 'brand', relativePath: 'brand/stock/sku-1' })).toHaveLength(1)
  await expect(ctx.productPipeline.parameterHistory({ brandFolder: 'brand', relativePath: 'brand-other/stock/sku-3' }))
    .rejects.toThrow('outside the selected brandFolder')
  await expect(ctx.productPipeline.parameterHistory({ brandFolder: 'brand/stock' })).rejects.toThrow('first-level')
  await expect(ctx.productPipeline.parameterHistory({ brandFolder: '.' })).rejects.toThrow('first-level')
  await expect(ctx.productPipeline.parameterHistory({ brandFolder: '../outside' })).rejects.toThrow('escapes')
  await writeFile(join(root, 'source', 'brand-file'), '')
  await expect(ctx.productPipeline.parameterHistory({ brandFolder: 'brand-file' })).rejects.toThrow('must be a directory')
})
