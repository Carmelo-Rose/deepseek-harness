import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { DISABLED_ANGLE_PROTOTYPE_CONFIG } from '../src/angle-reference.ts'
import { DISABLED_ANGLE_VISION_CONFIG } from '../src/vision-angle.ts'
import { resolveComfyClient } from '../src/comfyui.ts'
import { resolveCutoutClient } from '../src/cutout.ts'
import { runProductSet } from '../src/pipeline.ts'
import type { SkuVariantPlan } from '../src/sku-variants.ts'

const roots: string[] = []

/** The request URL one fetch mock call received. @param input - the call's first argument. */
function requestedUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input)
}

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sku-variants-'))
  roots.push(root)
  const sourceFolder = join(root, 'product')
  const originals = join(sourceFolder, '原图')
  await mkdir(originals, { recursive: true })
  const plate = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#fff' } })
    .composite([{ input: await sharp({ create: { width: 32, height: 32, channels: 3, background: '#252a31' } }).png().toBuffer(), left: 24, top: 24 }])
    .png().toBuffer()
  const mask = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000' } })
    .composite([{ input: await sharp({ create: { width: 32, height: 32, channels: 3, background: '#fff' } }).png().toBuffer(), left: 24, top: 24 }])
    .png().toBuffer()
  // Identical average colours isolate whether SKU uses the visual plan or the old colour clusters.
  await Promise.all(['yellow', 'blue'].map(stem => writeFile(join(originals, stem + '.png'), plate)))
  const images = new Map<AttachmentId, StoredImageAttachment>()
  const attachments = {
    async saveImage(input: SaveImageAttachment): Promise<ImageAttachmentRef> {
      const metadata = await sharp(input.data).metadata()
      const ref: ImageAttachmentRef = { attachmentId: AttachmentId(createHash('sha256').update(input.data).digest('hex')),
        mediaType: input.mediaType, bytes: input.data.length, width: metadata.width, height: metadata.height,
        ...(input.name === undefined ? {} : { name: input.name }) }
      images.set(ref.attachmentId, { ref, data: input.data })
      return ref
    },
    async readImage(ref: ImageAttachmentRef): Promise<StoredImageAttachment> {
      const value = images.get(ref.attachmentId)
      if (value === undefined) throw new Error('missing test image')
      return value
    },
  }
  const onModelInput = vi.fn(async () => {})
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestedUrl(input)
    if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: JSON.stringify({
      groups: ['blue', 'yellow'].map(stem => ({ representativeStem: stem, memberStems: [stem],
        label: stem + ' embroidery', evidence: stem + ' logo colour', confidence: 0.98 })),
      nonIdentifying: [], excludedDetails: [], unresolved: [],
    }) } }] })
    if (url.endsWith('/upload/image')) return Response.json({ name: 'in.png' })
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'p1' })
    if (url.endsWith('/history/p1')) return Response.json({ p1: { status: { completed: true }, outputs: {
      '9': { text: ['product_delta_max=0.000'] }, '15': { images: [{ filename: 'field.png', subfolder: '', type: 'output' }] },
    } } })
    if (url.includes('/view?')) return new Response(plate)
    if (url.includes('/files/raw')) return Response.json({ file_id: 'f1' })
    if (url.endsWith('/jobs') && init?.method === 'POST') return Response.json({ id: 'c1' })
    if (url.endsWith('/jobs/c1')) return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
    if (url.includes('/artifacts/')) return new Response(mask)
    return new Response('not found', { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  const resolveSkuVariants = vi.fn(async () => ({
    config: { ...DISABLED_ANGLE_VISION_CONFIG, enabled: true, baseUrl: 'http://vision.example', model: 'vision-test', disableThinking: true },
    apiKey: 'test-key', maxTokens: 4096, maxSources: 60, referenceMaxEdge: 2000, referenceJpegQuality: 95,
    attachments, onModelInput,
  }))
  const input = {
    sourceFolder, relativePath: 'product', workflowId: '', range: 'sku' as const,
    onlyMain: undefined, retryMain: false, onlySlots: undefined,
    stagingRoot: join(root, 'stage'), detailFolder: join(root, 'published'), resolveSkuVariants,
    comfy: resolveComfyClient({ comfyUrl: 'http://comfy.example', timeoutMs: 5000, pollIntervalMs: 0 }),
    cutout: resolveCutoutClient({ gatewayUrl: 'http://cutout.example', token: 'test', timeoutMs: 5000, pollIntervalMs: 0 }),
    workflowsDir: fileURLToPath(new URL('../workflows', import.meta.url)), templatesDir: 'unused', shadowsDir: 'unused',
    signal: new AbortController().signal, perFolderCutouts: 2, paidSlotConcurrency: 2, paidSlotsEnabled: false,
    angleVision: DISABLED_ANGLE_VISION_CONFIG, anglePrototype: DISABLED_ANGLE_PROTOTYPE_CONFIG,
  }
  return { root, input, fetch, resolveSkuVariants, onModelInput }
}

describe('visual SKU plan publication', () => {
  it('publishes both logo variants even when their whole-product colour metrics are identical', async () => {
    const f = await fixture()
    const result = await runProductSet(f.input)
    expect(result.failedBranches).toEqual([])
    expect(result.skus.map(x => x.fileName)).toEqual(['SKU1.png', 'SKU2.png'])
    expect(await readdir(join(f.root, 'published', 'SKU'))).toEqual(['SKU1.png', 'SKU2.png'])
    expect(f.onModelInput).toHaveBeenCalledTimes(1)
  })

  it('retains published SKU when visual identification is unavailable', async () => {
    const f = await fixture()
    const destination = join(f.root, 'published', 'SKU')
    await mkdir(destination, { recursive: true })
    await writeFile(join(destination, 'SKU2.png'), 'previous variant')
    f.resolveSkuVariants.mockRejectedValue(new Error('SKU vision credentials unavailable'))
    await expect(runProductSet(f.input)).rejects.toThrow('SKU vision credentials unavailable')
    expect(await readFile(join(destination, 'SKU2.png'), 'utf8')).toBe('previous variant')
    expect(f.fetch.mock.calls.some(([url]) => requestedUrl(url).endsWith('/prompt'))).toBe(false)
  })

  it('reuses the saved decision and completed first variant after an incomplete batch', async () => {
    const f = await fixture()
    await runProductSet(f.input)
    for (const file of ['complete.json', 'SKU2.png', 'SKU2.png.json']) {
      await rm(join(f.input.stagingRoot, '.sku-results', file))
    }
    await rm(join(f.input.stagingRoot, 'SKU'), { recursive: true, force: true })
    f.resolveSkuVariants.mockRejectedValue(new Error('classifier is now offline'))
    f.fetch.mockClear()
    const result = await runProductSet(f.input)
    expect(result.skus.map(x => x.fileName)).toEqual(['SKU1.png', 'SKU2.png'])
    expect(f.onModelInput).toHaveBeenCalledTimes(1)
    expect(f.resolveSkuVariants).toHaveBeenCalledTimes(1)
    expect(f.fetch.mock.calls.filter(([url]) => requestedUrl(url).endsWith('/prompt'))).toHaveLength(1)
  })

  it('rejects a saved decision missing an original without replacing published SKU', async () => {
    const f = await fixture()
    await runProductSet(f.input)
    const file = join(f.input.stagingRoot, '.sku-variants.json')
    const state = JSON.parse(await readFile(file, 'utf8')) as { plan: SkuVariantPlan }
    state.plan.groups = state.plan.groups.slice(0, 1)
    await writeFile(file, JSON.stringify(state))
    await rm(join(f.input.stagingRoot, '.sku-results', 'complete.json'))
    const previous = await readFile(join(f.root, 'published', 'SKU', 'SKU2.png'))
    f.fetch.mockClear()
    await expect(runProductSet(f.input)).rejects.toThrow('original assignments are missing')
    expect(await readFile(join(f.root, 'published', 'SKU', 'SKU2.png'))).toEqual(previous)
    expect(f.fetch.mock.calls.some(([url]) => requestedUrl(url).endsWith('/prompt'))).toBe(false)
  })

  it('refuses to discard a possible whole-product variant as a detail crop', async () => {
    const f = await fixture()
    const originalFetch = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (input, init) => {
      if (requestedUrl(input).endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: JSON.stringify({
        groups: [{ representativeStem: 'blue', memberStems: ['blue'], label: 'Blue logo', evidence: 'Blue embroidery', confidence: 0.98 }],
        nonIdentifying: [], excludedDetails: [{ stem: 'yellow', reason: 'Detail crop', confidence: 0.99 }], unresolved: [],
      }) } }] })
      return originalFetch(input, init)
    })
    await expect(runProductSet(f.input)).rejects.toThrow('excluded possible whole-product originals: yellow')
    expect(f.fetch.mock.calls.some(([url]) => requestedUrl(url).endsWith('/prompt'))).toBe(false)
  })
})
