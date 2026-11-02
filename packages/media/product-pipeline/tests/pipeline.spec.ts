import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { resolveComfyClient } from '../src/comfyui.ts'
import { resolveCutoutClient } from '../src/cutout.ts'
import type { ImageSlotVendor } from '../src/images.ts'
import { WHITE_FIELD_MAIN_PARAMS } from '../src/main.ts'
import { WHITEFIELD_MAIN_IMAGE_VERSION } from '../src/calibrated-shadow.ts'
import { runProductSet } from '../src/pipeline.ts'
import { DISABLED_ANGLE_PROTOTYPE_CONFIG } from '../src/angle-reference.ts'
import { DISABLED_ANGLE_VISION_CONFIG } from '../src/vision-angle.ts'
import { WHITE_FIELD_SKU_FIELD_PARAMS } from '../src/sku.ts'
import { listSourceImages } from '../src/prepare.ts'

async function saveSingleSkuPlan(stagingRoot: string, originals: string): Promise<void> {
  const sources = await listSourceImages(originals)
  const source = sources[0]!
  await mkdir(stagingRoot, { recursive: true })
  await writeFile(join(stagingRoot, '.sku-variants.json'), JSON.stringify({
    sources: sources.map(({ name, hash }) => ({ name, hash })),
    plan: { version: 'visual-v1', groups: [{ rank: 0, representativeStem: source.stem,
      memberStems: sources.map(item => item.stem), label: 'Plain dark cap', evidence: 'Complete front', confidence: 0.98 }],
    nonIdentifying: [], excludedDetails: [] },
  }))
}

const workflowsDir = fileURLToPath(new URL('../workflows', import.meta.url))
const templatesDir = fileURLToPath(new URL('../templates', import.meta.url))
const shadowsDir = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

async function prepareOnlySlotProduct(root: string): Promise<{ folder: string; paidJpeg: Buffer }> {
  const folder = join(root, 'sku-1')
  const originals = join(folder, '原图')
  await mkdir(originals, { recursive: true })
  const product = await sharp({
    create: { width: 40, height: 40, channels: 3, background: '#202020' },
  }).png().toBuffer()
  await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
    .composite([{ input: product, left: 20, top: 20 }])
    .png()
    .toFile(join(originals, 'cap1.png'))
  const matte = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } })
    .composite([{
      input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } }).png().toBuffer(),
      left: 20,
      top: 20,
    }])
    .removeAlpha()
    .png()
    .toBuffer()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    if (url.includes('/files/raw')) return Response.json({ file_id: 'file-1' })
    if (url.endsWith('/jobs') && init?.method === 'POST') return Response.json({ id: 'job-1' })
    if (/\/jobs\/job-1$/u.test(url)) {
      return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
    }
    if (url.includes('/artifacts/')) return new Response(matte, { status: 200 })
    if (url.endsWith('/prompt')) throw new Error('WhiteField must not run for onlySlots')
    return new Response('not found', { status: 404 })
  }))
  const paidJpeg = await sharp({
    create: { width: 32, height: 48, channels: 3, background: '#808080' },
  }).jpeg().toBuffer()
  return { folder, paidJpeg }
}

function paidJpegStore(paidJpeg: Buffer) {
  return {
    readImage: vi.fn(async () => ({
      ref: {
        attachmentId: AttachmentId('img-1'),
        mediaType: 'image/jpeg' as const,
        bytes: paidJpeg.length,
        width: 32,
        height: 48,
      },
      data: paidJpeg,
    })),
  }
}

function runOnlySlot04(
  folder: string,
  stagingRoot: string,
  imageGeneration: ImageSlotVendor,
  attachments: ReturnType<typeof paidJpegStore>,
) {
  return runProductSet({
    sourceFolder: folder,
    relativePath: 'sku-1',
    workflowId: 'hat-62604171-v1',
    onlyMain: undefined,
    retryMain: false,
    onlySlots: ['04'],
    stagingRoot,
    comfy: resolveComfyClient({
      comfyUrl: 'http://comfy.example',
      timeoutMs: 5_000,
      pollIntervalMs: 0,
    }),
    workflowsDir,
    templatesDir,
    shadowsDir,
    cutout: resolveCutoutClient({
      gatewayUrl: 'http://gw.example',
      token: 't',
      timeoutMs: 5_000,
      pollIntervalMs: 0,
    }),
    signal: new AbortController().signal,
    perFolderCutouts: 2,
    paidSlotConcurrency: 2,
    paidSlotsEnabled: true,
    angleVision: DISABLED_ANGLE_VISION_CONFIG,
    anglePrototype: DISABLED_ANGLE_PROTOTYPE_CONFIG,
    imageGeneration,
    attachments,
  })
}

describe('prepare + main V1 + SKU over mock HTTP', () => {
  let root: string | undefined
  const originalFetch = globalThis.fetch

  afterEach(async () => {
    globalThis.fetch = originalFetch
    vi.unstubAllGlobals()
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  it('writes an 800×800 main and SKU from a small fixture PNG', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-pipeline-'))
    const folder = join(root, 'sku-1')
    const originals = join(folder, '原图')
    await mkdir(originals, { recursive: true })
    const product = await sharp({
      create: { width: 40, height: 40, channels: 3, background: '#202020' },
    }).png().toBuffer()
    await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
      .composite([{ input: product, left: 20, top: 20 }])
      .png()
      .toFile(join(originals, 'cap1.png'))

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

    let jobs = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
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
          expect(body.prompt?.['7']?.inputs).toMatchObject({ shadow_gain: WHITE_FIELD_MAIN_PARAMS.SHADOW_GAIN })
          expect(body.prompt?.['14']?.inputs).toMatchObject({ fill: 0.9, out_side: 800 })
        } else {
          expect(body.prompt?.['7']?.inputs).toMatchObject({ shadow_gain: WHITE_FIELD_SKU_FIELD_PARAMS.SHADOW_GAIN })
          expect(body.prompt?.['14']).toBeUndefined()
        }
        return Response.json({ prompt_id: isMain ? 'main-1' : 'field-1' })
      }
      if (url.endsWith('/history/main-1')) {
        return Response.json({
          'main-1': {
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
      return new Response('not found', { status: 404 })
    }))

    const stagingRoot = join(root, 'staging')
    await saveSingleSkuPlan(stagingRoot, originals)
    const result = await runProductSet({
      sourceFolder: folder,
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      onlyMain: undefined,
      retryMain: false,
      onlySlots: undefined,
      stagingRoot,
      comfy: resolveComfyClient({
        comfyUrl: 'http://comfy.example',
        timeoutMs: 5_000,
        pollIntervalMs: 0,
      }),
      workflowsDir,
      templatesDir,
      shadowsDir,
      cutout: resolveCutoutClient({
        gatewayUrl: 'http://gw.example',
        token: 't',
        timeoutMs: 5_000,
        pollIntervalMs: 0,
      }),
      signal: new AbortController().signal,
      perFolderCutouts: 2,
      paidSlotConcurrency: 2,
      paidSlotsEnabled: true,
      angleVision: DISABLED_ANGLE_VISION_CONFIG,
      anglePrototype: DISABLED_ANGLE_PROTOTYPE_CONFIG,
    })

    expect(result.mains).toHaveLength(1)
    expect(result.mains[0]?.actualVersion).toBe(WHITEFIELD_MAIN_IMAGE_VERSION)
    expect(result.mains[0]?.fallbackReason).toMatch(/unknown/u)
    expect(result.skus).toEqual([{ rank: 0, fileName: 'SKU1.png' }])
    expect(result.slots).toEqual([])
    await expect(sharp(join(stagingRoot, '主图', 'cap1.png')).metadata())
      .resolves.toMatchObject({ width: 800, height: 800 })
    await expect(sharp(join(stagingRoot, 'SKU', 'SKU1.png')).metadata())
      .resolves.toMatchObject({ width: 800, height: 800 })
  })

  it('skips the images branch when paidSlotsEnabled is false even with a mounted vendor', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-pipeline-paid-off-'))
    const folder = join(root, 'sku-1')
    const originals = join(folder, '原图')
    await mkdir(originals, { recursive: true })
    const product = await sharp({
      create: { width: 40, height: 40, channels: 3, background: '#202020' },
    }).png().toBuffer()
    await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
      .composite([{ input: product, left: 20, top: 20 }])
      .png()
      .toFile(join(originals, 'cap1.png'))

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

    let jobs = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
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
        return Response.json({ prompt_id: prefix.includes('_main') ? 'main-1' : 'field-1' })
      }
      if (url.endsWith('/history/main-1')) {
        return Response.json({
          'main-1': {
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
      return new Response('not found', { status: 404 })
    }))

    const generate = vi.fn(() => {
      throw new Error('images branch must not run when paidSlotsEnabled is false')
    })
    const imageGeneration: ImageSlotVendor = { generate }
    const attachments = {
      readImage: vi.fn(() => {
        throw new Error('images branch must not run when paidSlotsEnabled is false')
      }),
    }

    const stagingRoot = join(root, 'staging')
    await saveSingleSkuPlan(stagingRoot, originals)
    const result = await runProductSet({
      sourceFolder: folder,
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      onlyMain: undefined,
      retryMain: false,
      onlySlots: undefined,
      stagingRoot,
      comfy: resolveComfyClient({
        comfyUrl: 'http://comfy.example',
        timeoutMs: 5_000,
        pollIntervalMs: 0,
      }),
      workflowsDir,
      templatesDir,
      shadowsDir,
      cutout: resolveCutoutClient({
        gatewayUrl: 'http://gw.example',
        token: 't',
        timeoutMs: 5_000,
        pollIntervalMs: 0,
      }),
      signal: new AbortController().signal,
      perFolderCutouts: 2,
      paidSlotConcurrency: 2,
      paidSlotsEnabled: false,
      angleVision: DISABLED_ANGLE_VISION_CONFIG,
      anglePrototype: DISABLED_ANGLE_PROTOTYPE_CONFIG,
      imageGeneration,
      attachments,
    })

    expect(result.slots).toEqual([])
    expect(result.failedSlots).toEqual([])
    expect(result.failedBranches).toEqual([])
    expect(generate).not.toHaveBeenCalled()
    expect(attachments.readImage).not.toHaveBeenCalled()
  })

  it('runs only paid slots when onlySlots is set', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-pipeline-only-slots-'))
    const { folder, paidJpeg } = await prepareOnlySlotProduct(root)
    const generate = vi.fn(() => ({
      result: Promise.resolve({
        slots: [{ status: 'succeeded', attempt: 1, image: { id: 'img-1' } }],
      }),
    } as never))
    const result = await runOnlySlot04(folder, join(root, 'staging'), { generate }, paidJpegStore(paidJpeg))
    expect(result.mains).toEqual([])
    expect(result.skus).toEqual([])
    expect(result.slots.map(slot => slot.slot)).toEqual(['04'])
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('retries a failed paid slot three times before listing it', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-pipeline-slot-retry-'))
    const { folder, paidJpeg } = await prepareOnlySlotProduct(root)
    const generate = vi.fn(() => ({
      result: Promise.resolve({
        slots: [{ status: 'failed', attempt: 3, error: 'vendor timeout' }],
      }),
    } as never))
    const result = await runOnlySlot04(folder, join(root, 'staging'), { generate }, paidJpegStore(paidJpeg))
    expect(generate).toHaveBeenCalledTimes(3)
    expect(result.failedSlots.map(slot => slot.slot)).toEqual(['04'])
    expect(result.failedSlots[0]?.reason).toContain('vendor timeout')
    expect(result.recoveryRoot).toBeUndefined()
  })

  it('keeps a paid slot that succeeds on the third attempt', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-pipeline-slot-retry-ok-'))
    const { folder, paidJpeg } = await prepareOnlySlotProduct(root)
    let calls = 0
    const generate = vi.fn(() => {
      calls += 1
      if (calls < 3) {
        return {
          result: Promise.resolve({
            slots: [{ status: 'failed', attempt: 3, error: 'vendor timeout' }],
          }),
        } as never
      }
      return {
        result: Promise.resolve({
          slots: [{ status: 'succeeded', attempt: 1, image: { id: 'img-1' } }],
        }),
      } as never
    })
    const result = await runOnlySlot04(folder, join(root, 'staging'), { generate }, paidJpegStore(paidJpeg))
    expect(generate).toHaveBeenCalledTimes(3)
    expect(result.slots.map(slot => slot.slot)).toEqual(['04'])
    expect(result.failedSlots).toEqual([])
  })
})
