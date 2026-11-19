import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { measureProductImage } from '../src/classify.ts'
import { resolveComfyClient } from '../src/comfyui.ts'
import { resolveCutoutClient } from '../src/cutout.ts'
import { listSourceImages } from '../src/prepare.ts'
import { applyAiWatermark } from '../src/ai-watermark.ts'
import { runSkuBranch, restoreCompletedSku } from '../src/sku.ts'
import { runProductSet } from '../src/pipeline.ts'
import type { ProductSetRun } from '../src/pipeline.ts'
import { DISABLED_ANGLE_VISION_CONFIG } from '../src/vision-angle.ts'
import { DISABLED_ANGLE_PROTOTYPE_CONFIG } from '../src/angle-reference.ts'
import type { SkuVariantPlan } from '../src/sku-variants.ts'

const roots: string[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input)
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sku-recovery-'))
  roots.push(root)
  const folder = join(root, 'product')
  const originals = join(folder, '原图')
  await mkdir(originals, { recursive: true })
  const product = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#252a31' } }).png().toBuffer()
  const plate = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
    .composite([{ input: product, left: 24, top: 24 }]).png().toBuffer()
  const mask = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } })
    .composite([{ input: await sharp({ create: { width: 32, height: 32, channels: 3, background: '#ffffff' } }).png().toBuffer(), left: 24, top: 24 }])
    .png().toBuffer()
  await writeFile(join(originals, 'cap.png'), plate)
  const source = (await listSourceImages(originals))[0]!
  const metric = await measureProductImage(source.path)
  const classification: SkuVariantPlan = { version: 'visual-v1', groups: [{ rank: 0,
    representativeStem: source.stem, memberStems: [source.stem], label: 'Plain dark cap',
    evidence: 'Complete front with no embroidery', confidence: 0.98 }], nonIdentifying: [], excludedDetails: [] }
  const prepared = [{ source, master: source.path, metric, foreground: product, skuForeground: product }]
  const comfy = resolveComfyClient({ comfyUrl: 'http://comfy.example', timeoutMs: 5_000, pollIntervalMs: 0 })
  const cutout = resolveCutoutClient({ gatewayUrl: 'http://cutout.example', token: 'test', timeoutMs: 5_000, pollIntervalMs: 0 })
  const workflowsDir = fileURLToPath(new URL('../workflows', import.meta.url))
  const stage = join(root, 'stage')
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    if (url.endsWith('/upload/image')) return Response.json({ name: 'in.png' })
    if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'p1' })
    if (url.endsWith('/history/p1')) return Response.json({ p1: { status: { completed: true },
      outputs: { '9': { text: ['product_delta_max=0.000'] }, '15': { images: [{ filename: 'field.png', subfolder: '', type: 'output' }] } },
    } })
    if (url.includes('/view?')) return new Response(plate)
    if (url.includes('/files/raw')) return Response.json({ file_id: 'f1' })
    if (url.endsWith('/jobs') && init?.method === 'POST') return Response.json({ id: 'c1' })
    if (url.endsWith('/jobs/c1')) return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
    if (url.includes('/artifacts/')) return new Response(mask)
    return new Response('not found', { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  const run = () => runSkuBranch(classification, prepared, [source], stage, comfy, workflowsDir, cutout, 'product', new AbortController().signal, 2)
  return { root, folder, originals, stage, run, fetch, source }
}

function productInput(f: Awaited<ReturnType<typeof fixture>>, resolveLocal: NonNullable<ProductSetRun['resolveLocal']>): ProductSetRun {
  return {
    sourceFolder: f.folder, relativePath: 'product', workflowId: '', range: 'sku',
    onlyMain: undefined, retryMain: false, onlySlots: undefined,
    stagingRoot: f.stage, detailFolder: join(f.root, 'published'), resolveLocal,
    workflowsDir: 'unused', templatesDir: 'unused', shadowsDir: 'unused',
    signal: new AbortController().signal, perFolderCutouts: 2, paidSlotConcurrency: 2,
    paidSlotsEnabled: false, angleVision: DISABLED_ANGLE_VISION_CONFIG,
    anglePrototype: DISABLED_ANGLE_PROTOTYPE_CONFIG,
  }
}

describe('SKU output reuse', () => {
  it('persists real WhiteField output and restores the batch while ComfyUI and cutout are offline', async () => {
    const f = await fixture()
    const first = await f.run()
    expect(first).toEqual([{ rank: 0, fileName: 'SKU1.png' }])
    const output = await readFile(join(f.stage, 'SKU', 'SKU1.png'))
    await rm(join(f.stage, 'SKU'), { recursive: true })
    const offline = vi.fn(async () => { throw new Error('all local services offline') })
    vi.stubGlobal('fetch', offline)
    const resolveLocal = vi.fn(async () => { throw new Error('credentials unavailable') })
    const result = await runProductSet(productInput(f, resolveLocal))
    expect(result.skus).toEqual(first)
    expect(resolveLocal).not.toHaveBeenCalled()
    expect(offline).not.toHaveBeenCalled()
    // The restored staging PNG stays unmarked; the published copy carries one mark.
    expect(await readFile(join(f.stage, 'SKU', 'SKU1.png'))).toEqual(output)
    expect(await readFile(join(f.root, 'published', 'SKU', 'SKU1.png'))).toEqual(await applyAiWatermark(output))
  })

  it('reuses one completed slot without another Comfy submission or matte request', async () => {
    const f = await fixture()
    await f.run()
    f.fetch.mockClear()
    expect(await f.run()).toEqual([{ rank: 0, fileName: 'SKU1.png' }])
    expect(f.fetch).not.toHaveBeenCalled()
  })

  it('rejects changed originals and damaged final images instead of generating a replacement silently', async () => {
    const f = await fixture()
    await f.run()
    await writeFile(join(f.stage, '.sku-results', 'SKU1.png'), await sharp({ create: { width: 10, height: 10, channels: 3, background: '#ffffff' } }).png().toBuffer())
    await expect(restoreCompletedSku(f.stage, f.originals, new AbortController().signal)).rejects.toThrow('integrity or size')
    await writeFile(f.source.path, await sharp({ create: { width: 80, height: 80, channels: 3, background: '#00aa55' } }).png().toBuffer())
    await expect(restoreCompletedSku(f.stage, f.originals, new AbortController().signal)).rejects.toThrow('originals changed')
  })

  it('checks the full source revision before restored SKU publication and preserves the previous published file', async () => {
    const f = await fixture()
    await f.run()
    const destination = join(f.root, 'published', 'SKU')
    await mkdir(destination, { recursive: true })
    await writeFile(join(destination, 'SKU1.png'), 'previous published output')
    const assertSourceVersion = vi.fn(async () => { throw new Error('another original changed before publication') })
    await expect(runProductSet({
      ...productInput(f, async () => { throw new Error('local clients must remain unused') }), assertSourceVersion,
    })).rejects.toThrow('another original changed before publication')
    expect(assertSourceVersion).toHaveBeenCalledTimes(1)
    expect((await readFile(join(destination, 'SKU1.png'))).toString('utf8')).toBe('previous published output')
  })
})
