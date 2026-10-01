import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import SessionStore from '@deepseek-ai/dsh-session'
import { afterEach, expect, it, vi } from 'vitest'
import ProductPipeline from '../src/index.ts'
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

/** Real Loader composition, with the same durable storage used by product profiles. */
async function boot(root: string): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-storage', Storage], ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain], ['@deepseek-ai/dsh-attachment-local', LocalAttachmentStore],
    ['@deepseek-ai/dsh-image-generation', ImageGenerationService], ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-product-pipeline', ProductPipeline],
  ])
  ctx.loader.builtins.include = class extends Include {
    override import(name: string): unknown {
      if (name.startsWith('cordis:')) return super.import(name)
      const plugin = modules.get(name)
      if (plugin === undefined) throw new Error(`unexpected Loader import ${name}`)
      return plugin
    }
  }
  const config = join(root, 'cordis.yml')
  await writeFile(config, [
    "- name: '@deepseek-ai/dsh-storage'",
    "- name: '@deepseek-ai/dsh-storage-json'", '  config:', `    root: ${JSON.stringify(join(root, 'storage'))}`,
    "- name: '@deepseek-ai/dsh-storage-domain'", '  config:', '    backend: json',
    "- name: '@deepseek-ai/dsh-attachment-local'", '  config:', `    dshHome: ${JSON.stringify(join(root, 'home'))}`,
    "- name: '@deepseek-ai/dsh-image-generation'", "- name: '@deepseek-ai/dsh-session'",
    "- name: '@deepseek-ai/dsh-product-pipeline'", '  config:', `    sourceRoot: ${JSON.stringify(join(root, 'source'))}`,
    '',
  ].join('\n'))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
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
