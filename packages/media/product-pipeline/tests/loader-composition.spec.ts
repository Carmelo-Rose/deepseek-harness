/**
 * REAL-composition: boot attachment-local, image-generation, and product-pipeline
 * through the Loader. Vendor HTTP (ComfyUI, Toolbox, MONO_IMAGE) is mocked.
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type ProductPipeline from '../src/index.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { bootProductJobs } from './fixtures/storage-composition.ts'
import { WHITE_FIELD_MAIN_PARAMS } from '../src/main.ts'
import { WHITE_FIELD_SKU_FIELD_PARAMS } from '../src/sku.ts'
import { computeTemplateManifest } from '../src/template.ts'
import sharp from 'sharp'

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
  vi.unstubAllEnvs()
  if (originalToken === undefined) delete process.env.TOOLBOX_TOKEN
  else process.env.TOOLBOX_TOKEN = originalToken
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('product-pipeline Loader composition', () => {
  it.each([
    ...([undefined, 'main-sku', 'images', 'all'] as const).map(range => ({ range, workflowId: range === undefined ? 'hat-62604171-v1' : 'hat-62604171-v2' })),
    { range: 'images' as const, workflowId: 'scarf-pierre-cardin-v1' },
  ])('publishes $workflowId / $range against mocked vendor HTTP', async ({ range, workflowId }) => {
    const pierre = workflowId === 'scarf-pierre-cardin-v1'
    root = await mkdtemp(join(tmpdir(), 'dsh-product-pipeline-loader-'))
    const sourceRoot = join(root, 'source')
    const detailRoot = join(root, 'detail')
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
      if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: JSON.stringify({
        groups: [{ representativeStem: 'cap2_slot2', memberStems: Array.from({ length: 6 }, (_, index) => `cap${index + 1}_slot${index + 1}`),
          label: 'Dark plain product', evidence: 'Same article and plain material across all six views', confidence: 0.99 }],
        nonIdentifying: [], excludedDetails: [], unresolved: [],
      }) } }] })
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
    vi.stubEnv('DSH_TEST_CLOUD_IMAGE_API_KEY', 'test-image-key')
    vi.stubEnv('DSH_TEST_SKU_VISION_KEY', 'test-vision-key')
    const ctx = await bootProductJobs(root, { sourceRoot, detailRoot, comfyUrl: 'http://comfy.example',
      gatewayUrl: 'http://gw.example', paidSlotConcurrency: 4, angleVisionEnabled: true,
      angleVisionBaseUrl: 'http://vision.example', angleVisionApiKeyEnv: 'DSH_TEST_SKU_VISION_KEY',
    }, false)
    context = ctx
    const owner = (await ctx.agents.create({ sessionId: SessionId('product-loader-owner'),
      agentOptions: { provider: 'product-test', model: 'idle' },
    })).agent
    const run = (request: Parameters<ProductPipeline['run']>[0]) =>
      ctx.agents.withInitiator(owner, () => ctx.productPipeline.run(request))

    let parameters: { code: string; brand: string; name: string; material: string; size: string } | undefined
    if (workflowId.endsWith('-v2')) {
      parameters = { code: 'SKU-1', brand: '名创优品', name: '帽子', material: '主面料100%棉\n里料100%聚酯纤维', size: '55cm-60cm' }
    } else if (pierre) {
      parameters = { code: 'SKU-1', brand: '品牌甲', name: '围巾', material: '棉', size: '180cm' }
    }
    const result = await run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId,
      ...(parameters === undefined ? {} : { parameters }),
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
    let expectedPaidCalls = 7
    if (range === 'main-sku') expectedPaidCalls = 0
    else if (pierre) expectedPaidCalls = 9
    expect(paidCalls).toBe(expectedPaidCalls)
    let expectedSlots: string[]
    if (range === 'main-sku') expectedSlots = []
    else if (pierre) expectedSlots = Array.from({ length: 10 }, (_, index) => String(index + 1).padStart(2, '0'))
    else expectedSlots = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11']
    expect(result.slots.map(slot => slot.slot).sort()).toEqual(expectedSlots)
    expect(result.failedBranches).toEqual([])
    if (range !== 'images') {
      await expect(sharp(join(detailRoot, 'sku-1', '主图', 'cap1_slot1.png')).metadata())
        .resolves.toMatchObject({ width: 800, height: 800 })
      await expect(sharp(join(detailRoot, 'sku-1', 'SKU', 'SKU1.png')).metadata())
        .resolves.toMatchObject({ width: 800, height: 800 })
    }
    if (range !== 'main-sku') {
      await expect(sharp(join(detailRoot, 'sku-1', 'images', 'sku-1_01.jpg')).metadata())
        .resolves.toMatchObject({ width: 790, height: pierre ? 1116 : 1243 })
      await expect(sharp(join(detailRoot, 'sku-1', 'images', 'sku-1_10.jpg')).metadata())
        .resolves.toMatchObject({ width: 790, height: pierre ? 730 : 610 })
    }
    if (workflowId === 'hat-62604171-v2' && range === 'images') {
      await expect(sharp(join(detailRoot, 'sku-1', 'images', 'sku-1_02.jpg')).metadata())
        .resolves.toMatchObject({ width: 790, height: 681 })
      const cleared = await run({ relativePath: 'sku-1', workflowId, range: 'images',
        parameters: { code: '', brand: '', name: '', material: '', size: '' },
      })
      expect(cleared.slots.map(slot => slot.slot)).not.toContain('02')
      expect(cleared.failedBranches).toEqual([])
      await expect(sharp(join(detailRoot, 'sku-1', 'images', 'sku-1_02.jpg')).metadata()).rejects.toThrow()
      const callsBeforeRetry = paidCalls
      const retained = await run({ relativePath: 'sku-1', workflowId, range: 'images',
        parameters: { code: '', brand: '', name: '', material: '', size: '' }, onlySlots: ['01'],
      })
      expect(retained.failedBranches).toEqual([])
      expect(paidCalls - callsBeforeRetry).toBe(1)
      await expect(run({ relativePath: 'sku-1', workflowId, range: 'images',
        parameters: { code: 'NEW', brand: '', name: '', material: '', size: '' }, onlySlots: ['01'],
      })).rejects.toThrow('retry template differs')
      expect(paidCalls - callsBeforeRetry).toBe(1)
    }
    if (pierre) {
      const previousCalls = paidCalls
      await expect(run({ relativePath: 'sku-1', workflowId, range: 'images',
        parameters: { code: 'SKU-1', brand: '品牌乙', name: '围巾', material: '棉', size: '180cm' }, onlySlots: ['01'],
      })).rejects.toThrow('retry template differs')
      expect(paidCalls).toBe(previousCalls)
    }
  }, 60_000)

  it('retries an identity source together with the portrait that follows it', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-product-pipeline-identity-'))
    const sourceRoot = join(root, 'source')
    const detailRoot = join(root, 'detail')
    const originals = join(sourceRoot, 'sku-1', '原图')
    await mkdir(originals, { recursive: true })
    const product = await sharp({
      create: { width: 40, height: 40, channels: 3, background: '#202020' },
    }).png().toBuffer()
    for (const index of [1, 2, 3, 4, 5, 6]) {
      await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
        .composite([{ input: product, left: 20, top: 20 }])
        .png()
        .toFile(join(originals, `cap${index}_slot${index}.png`))
    }
    const templatesDir = join(root, 'templates')
    const bundle = join(templatesDir, 'hat-closeup-ulzzang-v2')
    await cp(fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v2', import.meta.url)), bundle, { recursive: true })
    const authored = JSON.parse(await readFile(join(bundle, 'template.json'), 'utf8')) as {
      modelSlots: Record<string, { identityFrom?: string }>
    }
    const followed = authored.modelSlots['03']
    if (followed === undefined) throw new Error('close-up slot 03 is missing')
    followed.identityFrom = '01'
    await writeFile(join(bundle, 'template.json'), `${JSON.stringify(authored, null, 2)}\n`)
    await writeFile(join(bundle, 'manifest.json'), `${JSON.stringify(await computeTemplateManifest(bundle), null, 2)}\n`)

    const matte = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } })
      .composite([{
        input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } }).png().toBuffer(),
        left: 20, top: 20,
      }]).removeAlpha().png().toBuffer()
    const paidJpeg = await sharp({
      create: { width: 32, height: 48, channels: 3, background: '#808080' },
    }).jpeg().toBuffer()
    let paidCalls = 0
    let jobs = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: JSON.stringify({
        groups: [{ representativeStem: 'cap2_slot2', memberStems: Array.from({ length: 6 }, (_, index) => `cap${index + 1}_slot${index + 1}`),
          label: 'Dark plain product', evidence: 'Same article and plain material across all six views', confidence: 0.99 }],
        nonIdentifying: [], excludedDetails: [], unresolved: [],
      }) } }] })
      if (url.includes('/files/raw')) return Response.json({ file_id: `file-${jobs}` })
      if (url.endsWith('/jobs') && init?.method === 'POST') {
        jobs += 1
        return Response.json({ id: `job-${jobs}` })
      }
      if (/\/jobs\/job-\d+$/u.test(url)) return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
      if (url.includes('/artifacts/')) return new Response(matte, { status: 200 })
      if (url.endsWith('/v1/api/generate') && init?.method === 'POST') {
        paidCalls += 1
        return Response.json({ url: 'http://image.example/result.jpg' })
      }
      if (url.endsWith('/result.jpg')) return new Response(paidJpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } })
      return new Response('not found', { status: 404 })
    }))
    process.env.TOOLBOX_TOKEN = 't'
    vi.stubEnv('DSH_TEST_CLOUD_IMAGE_API_KEY', 'test-image-key')
    vi.stubEnv('DSH_TEST_SKU_VISION_KEY', 'test-vision-key')
    const ctx = await bootProductJobs(root, {
      sourceRoot, detailRoot, templatesDir, comfyUrl: 'http://comfy.example',
      gatewayUrl: 'http://gw.example', paidSlotConcurrency: 4, angleVisionEnabled: true,
      angleVisionBaseUrl: 'http://vision.example', angleVisionApiKeyEnv: 'DSH_TEST_SKU_VISION_KEY',
    }, false)
    context = ctx
    const owner = (await ctx.agents.create({ sessionId: SessionId('product-identity-owner'),
      agentOptions: { provider: 'product-test', model: 'idle' },
    })).agent
    const run = (request: Parameters<ProductPipeline['run']>[0]) =>
      ctx.agents.withInitiator(owner, () => ctx.productPipeline.run(request))
    const parameters = { code: 'SKU-1', brand: '型麦', name: '帽子', material: '棉', size: '55cm-60cm' }
    const first = await run({ relativePath: 'sku-1', workflowId: 'hat-closeup-ulzzang-v2', range: 'images', parameters })
    expect(first.failedBranches).toEqual([])
    expect(paidCalls).toBe(4)
    const before = paidCalls
    const retry = await run({
      relativePath: 'sku-1', workflowId: 'hat-closeup-ulzzang-v2', range: 'images', parameters, onlySlots: ['01'],
    })
    expect(retry.failedBranches).toEqual([])
    expect(paidCalls - before).toBe(2)
  }, 60_000)
})
