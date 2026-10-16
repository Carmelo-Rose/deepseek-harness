/**
 * REAL-composition: boot attachment-local, image-generation, and product-pipeline
 * through the Loader. Vendor HTTP (ComfyUI, Toolbox, MONO_IMAGE) is mocked.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import SessionStore from '@deepseek-ai/dsh-session'
import ProductPipeline from '../src/index.ts'
import { WHITE_FIELD_MAIN_PARAMS } from '../src/main.ts'
import { WHITE_FIELD_SKU_FIELD_PARAMS } from '../src/sku.ts'
import sharp from 'sharp'
import { writeFile } from 'node:fs/promises'

let root: string | undefined
let context: Context | undefined
const originalFetch = globalThis.fetch
const originalToken = process.env.TOOLBOX_TOKEN

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

afterEach(async () => {
  globalThis.fetch = originalFetch
  vi.unstubAllGlobals()
  if (originalToken === undefined) delete process.env.TOOLBOX_TOKEN
  else process.env.TOOLBOX_TOKEN = originalToken
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('product-pipeline Loader composition', () => {
  it.each([
    ...([undefined, 'main-sku', 'images', 'all'] as const).map(range => ({ range, workflowId: range === undefined ? 'hat-62604171-v1' : 'hat-heart-u-v1' })),
    { range: 'images' as const, workflowId: 'hat-heart-u-v2' },
    { range: 'images' as const, workflowId: 'scarf-original-v1' },
    { range: 'images' as const, workflowId: 'scarf-new-model-v1' },
    { range: 'images' as const, workflowId: 'scarf-sweet-model-v1' },
    { range: 'images' as const, workflowId: 'scarf-pierre-cardin-v1' },
  ])('publishes $workflowId / $range against mocked vendor HTTP', async ({ range, workflowId }) => {
    const scarf = workflowId.startsWith('scarf-')
    const pierre = workflowId === 'scarf-pierre-cardin-v1'
    root = await mkdtemp(join(tmpdir(), 'dsh-product-pipeline-loader-'))
    const sourceRoot = join(root, 'source')
    const detailRoot = join(root, 'detail')
    const dshHome = join(root, 'home')
    const originals = join(sourceRoot, 'sku-1', '原图')
    await mkdir(originals, { recursive: true })
    const product = await sharp({
      create: { width: 40, height: 40, channels: 3, background: '#202020' },
    }).png().toBuffer()
    await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
      .composite([{ input: product, left: 20, top: 20 }])
      .png()
      .toFile(join(originals, 'cap1_slot1.png'))
    for (const index of [2, 3, 4, 5, 6]) {
      await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
        .composite([{ input: product, left: 20, top: 20 }])
        .png()
        .toFile(join(originals, `cap${index}_slot${index}.png`))
    }

    const matte = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } })
      .composite([{
        input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } }).png().toBuffer(),
        left: 20,
        top: 20,
      }])
      .removeAlpha()
      .png()
      .toBuffer()
    const mainPng = await sharp({
      create: { width: 800, height: 800, channels: 3, background: '#f4f4f4' },
    }).png().toBuffer()
    const plate = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
      .composite([{ input: product, left: 20, top: 20 }])
      .png()
      .toBuffer()
    const paidJpeg = await sharp({
      create: { width: 32, height: 48, channels: 3, background: '#808080' },
    }).jpeg().toBuffer()

    let paidCalls = 0
    let jobs = 0
    let mains = 0
    let whitefieldV1Cutouts = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.includes('whitefield-v1')) whitefieldV1Cutouts += 1
      if (url.includes('/files/raw')) return Response.json({ file_id: `file-${jobs}` })
      if (url.endsWith('/jobs') && init?.method === 'POST') {
        jobs += 1
        return Response.json({ id: `job-${jobs}` })
      }
      if (/\/jobs\/job-\d+$/u.test(url)) {
        return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
      }
      if (url.includes('/artifacts/')) return new Response(matte, { status: 200 })
      if (url.endsWith('/upload/image')) return Response.json({ name: 'in.png' })
      if (url.endsWith('/prompt') && init?.method === 'POST') {
        const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
          prompt?: Record<string, { inputs?: Record<string, unknown> }>
        }
        const prefixValue = body.prompt?.['15']?.inputs?.filename_prefix
        const prefix = typeof prefixValue === 'string' ? prefixValue : ''
        const isMain = prefix.includes('_main')
        if (isMain) {
          mains += 1
          expect(body.prompt?.['7']?.inputs).toMatchObject({ shadow_gain: WHITE_FIELD_MAIN_PARAMS.SHADOW_GAIN })
          return Response.json({ prompt_id: `main-${mains}` })
        }
        expect(body.prompt?.['7']?.inputs).toMatchObject({ shadow_gain: WHITE_FIELD_SKU_FIELD_PARAMS.SHADOW_GAIN })
        return Response.json({ prompt_id: 'field-1' })
      }
      if (/\/history\/main-\d+$/u.test(url)) {
        const id = url.split('/').at(-1)
        return Response.json({
          [id ?? 'main-1']: {
            status: { completed: true, status_str: 'success' },
            outputs: {
              '9': { text: ['[0] product_delta_max=0.000'] },
              '15': { images: [{ filename: 'cap_main_00001_.png', subfolder: '', type: 'output' }] },
            },
          },
        })
      }
      if (url.endsWith('/history/field-1')) {
        return Response.json({
          'field-1': {
            status: { completed: true, status_str: 'success' },
            outputs: {
              '9': { text: ['[0] product_delta_max=0.000'] },
              '15': { images: [{ filename: 'cap_field_00001_.png', subfolder: '', type: 'output' }] },
            },
          },
        })
      }
      if (url.includes('/view?')) {
        const filename = new URL(url).searchParams.get('filename') ?? ''
        return new Response(filename.includes('_main') ? mainPng : plate, { status: 200 })
      }
      if (url.endsWith('/v1/api/generate') && init?.method === 'POST') {
        paidCalls += 1
        return Response.json({ url: 'http://image.example/result.jpg' })
      }
      if (url.endsWith('/result.jpg')) return new Response(paidJpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } })
      return new Response('not found', { status: 404 })
    }))

    process.env.TOOLBOX_TOKEN = 't'
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      '- name: \'@deepseek-ai/dsh-attachment-local\'',
      '  config:',
      `    dshHome: ${JSON.stringify(dshHome)}`,
      '- name: \'@deepseek-ai/dsh-image-generation\'',
      '  config:',
      '    baseUrl: http://image.example',
      '    apiKey: test-key',
      '    pollIntervalMs: 0',
      '    timeoutMs: 60000',
      '- name: \'@deepseek-ai/dsh-session\'',
      '- name: \'@deepseek-ai/dsh-storage\'',
      '- name: \'@deepseek-ai/dsh-storage-json\'',
      '  config:',
      `    root: ${JSON.stringify(join(root, 'storage'))}`,
      '- name: \'@deepseek-ai/dsh-storage-domain\'',
      '  config:',
      '    backend: json',
      '- name: \'@deepseek-ai/dsh-product-pipeline\'',
      '  config:',
      `    sourceRoot: ${JSON.stringify(sourceRoot)}`,
      `    detailRoot: ${JSON.stringify(detailRoot)}`,
      '    comfyUrl: http://comfy.example',
      '    gatewayUrl: http://gw.example',
      '    paidSlotConcurrency: 4',
      '',
    ].join('\n'))

    context = new Context()
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(Loader)
    const modules = new Map<string, unknown>([
      ['@deepseek-ai/dsh-attachment-local', LocalAttachmentStore],
      ['@deepseek-ai/dsh-image-generation', ImageGenerationService],
      ['@deepseek-ai/dsh-session', SessionStore],
      ['@deepseek-ai/dsh-storage', Storage],
      ['@deepseek-ai/dsh-storage-json', StorageJson],
      ['@deepseek-ai/dsh-storage-domain', StorageDomain],
      ['@deepseek-ai/dsh-product-pipeline', ProductPipeline],
    ])
    // A composition test has no Node internal loader to install as `loader.internal`,
    // so the include resolves row specifiers through the source-plane map.
    context.loader.builtins.include = class SourcePlaneInclude extends Include {
      override import(name: string, getOuterStack?: () => string[]): unknown {
        if (name.startsWith('.') || name.startsWith('cordis:')) return super.import(name, getOuterStack)
        const resolved = modules.get(name)
        if (resolved === undefined) throw new Error(`unexpected Loader import: ${name}`)
        return resolved
      }
    }
    await context.loader.create({
      name: 'cordis:include',
      config: { path: pathToFileURL(configPath).href },
    })
    await context.loader.await()

    const result = await context.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId,
      ...(workflowId.endsWith('-v2') ? { parameters: { code: 'SKU-1', brand: '名创优品', name: '帽子', material: '主面料100%棉\n里料100%聚酯纤维', size: '55cm-60cm' } }
        : pierre ? { parameters: { code: 'SKU-1', brand: '品牌甲', name: '围巾', material: '棉', size: '180cm' } } : {}),
      ...(range === undefined ? {} : { range }),
    })
    expect(result.mains).toHaveLength(range === 'images' ? 0 : 6)
    expect(whitefieldV1Cutouts).toBe(range === 'images' ? 0 : 6)
    // Every main lands on the packaged WhiteField V1 preset: the angle
    // defaults assign slots 1-6, and the mocked vendor cannot complete the
    // V2.5 calibrated rerender, so each frame falls back with the render
    // failure recorded on the result.
    expect(result.mains.every(item =>
      item.actualVersion === 'whitefield-v1'
      && item.fallbackReason?.startsWith('product-pipeline: V2 native render failed:')))
      .toBe(true)
    expect(result.skus).toEqual(range === 'images' ? [] : [{ rank: 0, fileName: 'SKU1.png' }])
    expect(paidCalls).toBe(range === 'main-sku' ? 0 : pierre ? 9 : scarf ? 12 : 7)
    expect(result.slots.map(slot => slot.slot).sort()).toEqual(
      range === 'main-sku' ? [] : pierre ? Array.from({ length: 9 }, (_, index) => String(index + 1).padStart(2, '0'))
        : scarf ? Array.from({ length: 13 }, (_, index) => String(index + 1).padStart(2, '0')) : range === undefined
          ? ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11']
          : ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'],
    )
    expect(result.failedBranches).toEqual([])
    if (range !== 'images') {
      await expect(sharp(join(detailRoot, 'sku-1', '主图', 'cap1_slot1.png')).metadata())
        .resolves.toMatchObject({ width: 800, height: 800 })
      await expect(sharp(join(detailRoot, 'sku-1', 'SKU', 'SKU1.png')).metadata())
        .resolves.toMatchObject({ width: 800, height: 800 })
    }
    if (range !== 'main-sku') {
      await expect(sharp(join(detailRoot, 'sku-1', 'images', 'sku-1_01.jpg')).metadata())
        .resolves.toMatchObject({ width: 790, height: pierre ? 1116 : scarf ? 1330 : 1243 })
      if (!pierre) {
        await expect(sharp(join(detailRoot, 'sku-1', 'images', 'sku-1_10.jpg')).metadata())
          .resolves.toMatchObject({ width: 790, height: scarf ? 1324 : range === undefined ? 610 : 1049 })
      }
    }
    if (workflowId === 'hat-heart-u-v2') {
      await expect(sharp(join(detailRoot, 'sku-1', 'images', 'sku-1_02.jpg')).metadata())
        .resolves.toMatchObject({ width: 790, height: 681 })
      const cleared = await context.productPipeline.run({ relativePath: 'sku-1', workflowId, range: 'images',
        parameters: { code: '', brand: '', name: '', material: '', size: '' },
      })
      expect(cleared.slots.map(slot => slot.slot)).not.toContain('02')
      expect(cleared.failedBranches).toEqual([])
      await expect(sharp(join(detailRoot, 'sku-1', 'images', 'sku-1_02.jpg')).metadata()).rejects.toThrow()
      const callsBeforeRetry = paidCalls
      const retained = await context.productPipeline.run({ relativePath: 'sku-1', workflowId, range: 'images',
        parameters: { code: '', brand: '', name: '', material: '', size: '' }, onlySlots: ['01'],
      })
      expect(retained.failedBranches).toEqual([])
      expect(paidCalls - callsBeforeRetry).toBe(1)
      await expect(context.productPipeline.run({ relativePath: 'sku-1', workflowId, range: 'images',
        parameters: { code: 'NEW', brand: '', name: '', material: '', size: '' }, onlySlots: ['01'],
      })).rejects.toThrow('retry template differs')
      expect(paidCalls - callsBeforeRetry).toBe(1)
    }
    if (workflowId === 'scarf-sweet-model-v1') {
      const previousCalls = paidCalls
      const retry = await context.productPipeline.run({ relativePath: 'sku-1', workflowId, range: 'images', onlySlots: ['01'] })
      expect(retry.failedBranches).toEqual([])
      expect(paidCalls - previousCalls).toBe(6)
      expect(retry.slots).toHaveLength(13)
    }
    if (pierre) {
      const previousCalls = paidCalls
      await expect(context.productPipeline.run({ relativePath: 'sku-1', workflowId, range: 'images',
        parameters: { code: 'SKU-1', brand: '品牌乙', name: '围巾', material: '棉', size: '180cm' }, onlySlots: ['01'],
      })).rejects.toThrow('retry template differs')
      expect(paidCalls).toBe(previousCalls)
    }
  }, 60_000)
})
