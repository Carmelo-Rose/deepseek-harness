import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { unzipSync } from 'fflate'
import sharp from 'sharp'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import * as watermark from '../src/ai-watermark.ts'
import { AiWatermarkFailure, aiWatermarkMetrics, applyAiWatermark } from '../src/ai-watermark.ts'
import { fileURLToPath } from 'node:url'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { resolveComfyClient } from '../src/comfyui.ts'
import { resolveCutoutClient } from '../src/cutout.ts'
import { handleProductDownloadHttp } from '../src/download.ts'
import { openDetailPublication } from '../src/detail-publication.ts'
import type { ImageSlotVendor } from '../src/images.ts'
import { listSourceImages } from '../src/prepare.ts'
import * as productFont from '../src/product-font.ts'
import { ProductFontError, closeProductFonts } from '../src/product-font.ts'
import { publishWatermarkedCopies } from '../src/publish.ts'
import { runProductSet } from '../src/pipeline.ts'
import { DISABLED_ANGLE_PROTOTYPE_CONFIG } from '../src/angle-reference.ts'
import { DISABLED_ANGLE_VISION_CONFIG } from '../src/vision-angle.ts'

const realApply = watermark.applyAiWatermark

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

afterAll(async () => {
  await closeProductFonts()
})

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function flatImage(width: number, height: number, background: string, format: 'png' | 'jpeg'): Promise<Buffer> {
  const image = sharp({ create: { width, height, channels: 3, background } })
  return format === 'png' ? await image.png().toBuffer() : await image.jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer()
}

async function raw(bytes: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const decoded = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data: decoded.data, width: decoded.info.width, height: decoded.info.height }
}

function regionChanged(
  before: Buffer,
  after: Buffer,
  width: number,
  left: number,
  top: number,
  block: number,
): boolean {
  for (let y = top; y < top + block; y += 1) {
    for (let x = left; x < left + block; x += 1) {
      const offset = (y * width + x) * 4
      if (before.readUInt8(offset) !== after.readUInt8(offset)) return true
      if (before.readUInt8(offset + 1) !== after.readUInt8(offset + 1)) return true
      if (before.readUInt8(offset + 2) !== after.readUInt8(offset + 2)) return true
    }
  }
  return false
}

describe('applyAiWatermark', () => {
  it('keeps the mark visible but low-contrast on light and dark backgrounds', async () => {
    for (const background of ['#ffffff', '#000000', '#808080']) {
      const source = await flatImage(800, 800, background, 'png')
      const before = await raw(source)
      const after = await raw(await applyAiWatermark(source))
      let maxDifference = 0
      for (let index = 0; index < before.data.length; index += 4) {
        maxDifference = Math.max(maxDifference, Math.abs(before.data.readUInt8(index) - after.data.readUInt8(index)))
      }
      expect(maxDifference).toBeGreaterThan(8)
      expect(maxDifference).toBeLessThanOrEqual(40)
    }
  })

  it('keeps size and format and marks only the bottom-right on white, black, and gray', async () => {
    expect(aiWatermarkMetrics(200)).toEqual({ fontSize: 14, margin: 8 })
    expect(aiWatermarkMetrics(3000)).toEqual({ fontSize: 64, margin: 60 })
    const sizes = [
      { width: 800, height: 800 },
      { width: 1024, height: 1536 },
      { width: 3000, height: 3000 },
      { width: 200, height: 200 },
      { width: 790, height: 6000 },
    ]
    const backgrounds = ['#ffffff', '#000000', '#808080']
    for (const size of sizes) {
      for (const background of backgrounds) {
        for (const format of ['png', 'jpeg'] as const) {
          const source = await flatImage(size.width, size.height, background, format)
          const marked = await applyAiWatermark(source)
          const before = await raw(source)
          const after = await raw(marked)
          expect(after.width).toBe(size.width)
          expect(after.height).toBe(size.height)
          expect((await sharp(marked).metadata()).format).toBe(format === 'jpeg' ? 'jpeg' : 'png')
          const shortSide = Math.min(size.width, size.height)
          const { fontSize, margin } = aiWatermarkMetrics(shortSide)
          expect(regionChanged(before.data, after.data, size.width, 0, 0, 16)).toBe(false)
          expect(regionChanged(
            before.data,
            after.data,
            size.width,
            size.width - margin - fontSize,
            size.height - margin - fontSize,
            fontSize,
          )).toBe(true)
          if (size.height > size.width * 2) {
            expect(regionChanged(before.data, after.data, size.width, 0, Math.floor(size.height / 2), 16)).toBe(false)
          }
        }
      }
    }
  }, 120_000)

  it('marks a file path the same way as its bytes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-mark-'))
    try {
      const source = await flatImage(220, 180, '#ffffff', 'png')
      const file = join(root, 'page.png')
      await writeFile(file, source)
      expect(await applyAiWatermark(file)).toEqual(await applyAiWatermark(source))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a missing file, a non-image, and a page too small for the mark', async () => {
    await expect(applyAiWatermark(join(tmpdir(), 'missing-watermark.png'))).rejects.toBeInstanceOf(AiWatermarkFailure)
    await expect(applyAiWatermark(Buffer.from('not-an-image'))).rejects.toBeInstanceOf(AiWatermarkFailure)
    const tiny = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } }).png().toBuffer()
    await expect(applyAiWatermark(tiny)).rejects.toThrow(/does not fit/)
    const webp = await sharp({ create: { width: 200, height: 160, channels: 3, background: '#fff' } }).webp().toBuffer()
    await expect(applyAiWatermark(webp)).rejects.toThrow(/JPEG or PNG/)
    expect(new AiWatermarkFailure(['page.jpg']).message).toContain('watermark failed')
    expect(new AiWatermarkFailure(['page.jpg'], 'renderer stopped').message).toContain('renderer stopped')
    const source = await flatImage(220, 160, '#ffffff', 'png')
    vi.spyOn(productFont, 'renderProductSvg').mockRejectedValue(new ProductFontError('Medium face missing'))
    await expect(applyAiWatermark(source)).rejects.toBeInstanceOf(ProductFontError)
  })
})

describe('publishWatermarkedCopies', () => {
  it('publishing the same staging image twice matches publishing it once and leaves staging unmarked', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-publish-'))
    try {
      const stage = join(root, 'stage')
      const destination = join(root, 'published')
      await mkdir(stage)
      const source = await flatImage(240, 180, '#101010', 'jpeg')
      await writeFile(join(stage, 'SKU1.jpg'), source)
      const before = sha256(await readFile(join(stage, 'SKU1.jpg')))
      const first = await publishWatermarkedCopies(stage, destination, ['SKU1.jpg'], 'replace')
      const once = await readFile(join(destination, 'SKU1.jpg'))
      const second = await publishWatermarkedCopies(stage, destination, ['SKU1.jpg'], 'replace')
      expect(second.published).toEqual(first.published)
      expect(await readFile(join(destination, 'SKU1.jpg'))).toEqual(once)
      expect(once).toEqual(await applyAiWatermark(source))
      expect(sha256(await readFile(join(stage, 'SKU1.jpg')))).toBe(before)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('records a render failure and still publishes the other image', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-fail-'))
    try {
      const stage = join(root, 'stage')
      const destination = join(root, 'published')
      await mkdir(stage)
      const source = await flatImage(240, 180, '#ffffff', 'png')
      await writeFile(join(stage, 'good.png'), source)
      await writeFile(join(stage, 'bad.png'), source)
      const stagingGood = sha256(await readFile(join(stage, 'good.png')))
      vi.spyOn(watermark, 'applyAiWatermark').mockImplementation(async (input) => {
        if (typeof input === 'string' && input.endsWith(`${sep}bad.png`)) throw new Error('render exploded')
        return realApply(input)
      })
      const outcome = await publishWatermarkedCopies(stage, destination, ['good.png', 'bad.png'], 'merge')
      expect(outcome.published).toEqual(['good.png'])
      expect(outcome.failed).toEqual([{ fileName: 'bad.png', reason: 'render exploded' }])
      expect(await readFile(join(destination, 'good.png'))).toEqual(await realApply(source))
      await expect(readFile(join(destination, 'bad.png'))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(sha256(await readFile(join(stage, 'good.png')))).toBe(stagingGood)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('publishes nothing when the packaged font cannot be rendered', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-font-'))
    try {
      const stage = join(root, 'stage')
      await mkdir(stage)
      await writeFile(join(stage, 'a.png'), await flatImage(240, 180, '#fff', 'png'))
      await writeFile(join(stage, 'b.png'), await flatImage(240, 180, '#fff', 'png'))
      vi.spyOn(watermark, 'applyAiWatermark').mockRejectedValue(new ProductFontError('Medium face missing'))
      await expect(publishWatermarkedCopies(stage, join(root, 'published'), ['a.png', 'b.png'], 'replace'))
        .rejects.toBeInstanceOf(ProductFontError)
      await expect(readdir(join(root, 'published'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a path segment and records a non-Error failure without publishing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-name-'))
    try {
      await expect(publishWatermarkedCopies(root, join(root, 'out'), ['../escape.png'], 'merge')).rejects.toThrow(/invalid/)
      vi.spyOn(watermark, 'applyAiWatermark').mockRejectedValue('renderer stopped')
      const stage = join(root, 'stage')
      await mkdir(stage)
      await writeFile(join(stage, 'a.png'), Buffer.from('x'))
      const outcome = await publishWatermarkedCopies(stage, join(root, 'out'), ['a.png'], 'merge')
      expect(outcome.published).toEqual([])
      expect(outcome.failed[0]?.reason).toContain('renderer stopped')
      await expect(readdir(join(root, 'out'))).rejects.toMatchObject({ code: 'ENOENT' })
      vi.spyOn(watermark, 'applyAiWatermark').mockImplementation(async (input) => {
        if (typeof input === 'string' && input.endsWith(`${sep}bad.png`)) throw new Error('render exploded')
        return realApply(input)
      })
      const replaceStage = join(root, 'replace')
      const replaceDest = join(root, 'replace-out')
      await mkdir(replaceDest, { recursive: true })
      await writeFile(join(replaceDest, 'old.png'), Buffer.from('previous'))
      await mkdir(replaceStage)
      await writeFile(join(replaceStage, 'good.png'), await flatImage(220, 160, '#fff', 'png'))
      await writeFile(join(replaceStage, 'bad.png'), Buffer.from('x'))
      const partial = await publishWatermarkedCopies(replaceStage, replaceDest, ['good.png', 'bad.png'], 'replace')
      expect(partial.published).toEqual(['good.png'])
      expect(partial.failed.map(item => item.fileName)).toEqual(['bad.png'])
      expect((await readFile(join(replaceDest, 'old.png'))).toString()).toBe('previous')
      await expect(readFile(join(replaceDest, 'bad.png'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('detail publication watermark', () => {
  it('keeps one mark when a targeted retry republishes an already marked page', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-detail-'))
    try {
      const destination = join(root, 'detail')
      const input = { destination, workflowId: 'hat-closeup-v1', fingerprint: 'source', baseName: 'cap', slots: ['01', '02'] }
      const first = await openDetailPublication(input)
      const source = await flatImage(220, 160, '#777777', 'jpeg')
      const recordFor = async (slot: string): Promise<{ slot: string; attempts: number; qa: string; sha256: string }> => {
        await writeFile(join(first.root, 'images', `cap_${slot}.jpg`), source)
        return { slot, attempts: 1, qa: 'passed', sha256: sha256(source) }
      }
      const records = [await recordFor('01'), await recordFor('02')]
      for (const record of records) await first.save(record)
      expect(await first.publish(records)).toBe(true)
      const once = await readFile(join(destination, 'images', 'cap_01.jpg'))
      expect(once).toEqual(await applyAiWatermark(source))
      const retry = await openDetailPublication({ ...input, onlySlots: ['01'] })
      expect(retry.completed.map(item => item.slot)).toEqual(['02'])
      await writeFile(join(retry.root, 'images', 'cap_01.jpg'), source)
      const regenerated = { slot: '01', attempts: 1, qa: 'passed', sha256: sha256(source) }
      await retry.save(regenerated)
      expect(await retry.publish([...retry.completed, regenerated])).toBe(true)
      expect(await readFile(join(destination, 'images', 'cap_01.jpg'))).toEqual(once)
      expect(await readFile(join(destination, 'images', 'cap_02.jpg'))).toEqual(once)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('does not publish the detail set when one page cannot be marked', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-detail-fail-'))
    try {
      const destination = join(root, 'detail')
      const publication = await openDetailPublication({
        destination, workflowId: 'hat-closeup-v1', fingerprint: 'source', baseName: 'cap', slots: ['01', '02'],
      })
      const source = await flatImage(220, 160, '#ffffff', 'jpeg')
      await writeFile(join(publication.root, 'images', 'cap_01.jpg'), source)
      await writeFile(join(publication.root, 'images', 'cap_02.jpg'), Buffer.from('broken'))
      const records = ['01', '02'].map(slot => ({ slot, attempts: 1, qa: 'passed', sha256: sha256(source) }))
      await expect(publication.publish(records)).rejects.toBeInstanceOf(AiWatermarkFailure)
      await expect(readdir(join(destination, 'images'))).rejects.toMatchObject({ code: 'ENOENT' })
      const font = await openDetailPublication({
        destination: join(root, 'font'), workflowId: 'hat-closeup-v1', fingerprint: 'source', baseName: 'cap', slots: ['01'],
      })
      await writeFile(join(font.root, 'images', 'cap_01.jpg'), source)
      const fontSpy = vi.spyOn(watermark, 'applyAiWatermark').mockRejectedValue(new ProductFontError('face missing'))
      await expect(font.publish([{ slot: '01', attempts: 1, qa: 'passed', sha256: sha256(source) }])).rejects.toBeInstanceOf(ProductFontError)
      fontSpy.mockRejectedValue(new Error('render exploded'))
      await expect(font.publish([{ slot: '01', attempts: 1, qa: 'passed', sha256: sha256(source) }])).rejects.toBeInstanceOf(AiWatermarkFailure)
      fontSpy.mockRejectedValue(new AiWatermarkFailure(['image']))
      await expect(font.publish([{ slot: '01', attempts: 1, qa: 'passed', sha256: sha256(source) }])).rejects.toBeInstanceOf(AiWatermarkFailure)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

const workflowsDir = fileURLToPath(new URL('../workflows', import.meta.url))
const templatesDir = fileURLToPath(new URL('../templates', import.meta.url))
const shadowsDir = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

async function saveSingleSkuPlan(stagingRoot: string, originals: string): Promise<void> {
  const sources = await listSourceImages(originals)
  const source = sources[0]
  if (source === undefined) throw new Error('fixture has no original')
  await mkdir(stagingRoot, { recursive: true })
  await writeFile(join(stagingRoot, '.sku-variants.json'), JSON.stringify({
    sources: sources.map(({ name, hash }) => ({ name, hash })),
    plan: { version: 'visual-v1', groups: [{ rank: 0, representativeStem: source.stem,
      memberStems: sources.map(item => item.stem), label: 'Plain dark cap', evidence: 'Complete front', confidence: 0.98 }],
    nonIdentifying: [], excludedDetails: [] },
  }))
}

/** Local ComfyUI and Toolbox stand-ins, plus one JPEG the image vendor returns for every paid slot. */
async function installReplay(folder: string): Promise<{ original: Buffer; photograph: Buffer }> {
  const originals = join(folder, '原图')
  await mkdir(originals, { recursive: true })
  const product = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#202020' } }).png().toBuffer()
  await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
    .composite([{ input: product, left: 20, top: 20 }])
    .png()
    .toFile(join(originals, 'cap1.png'))
  const matte = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } })
    .composite([{
      input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } }).png().toBuffer(),
      left: 20, top: 20,
    }])
    .removeAlpha().png().toBuffer()
  const mainPng = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#f4f4f4' } }).png().toBuffer()
  const plate = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
    .composite([{ input: product, left: 20, top: 20 }]).png().toBuffer()
  const photograph = await sharp({ create: { width: 80, height: 120, channels: 3, background: '#303030' } }).jpeg().toBuffer()
  let jobs = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    if (url.includes('/files/raw')) return Response.json({ file_id: `file-${jobs}` })
    if (url.endsWith('/jobs') && init?.method === 'POST') {
      jobs += 1
      return Response.json({ id: `job-${jobs}` })
    }
    if (/\/jobs\/job-\d+$/u.test(url)) return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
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
      return Response.json({ 'main-1': { status: { completed: true, status_str: 'success' }, outputs: {
        '9': { text: ['[0] product_delta_max=0.000'] },
        '15': { images: [{ filename: 'cap_main_00001_.png', subfolder: '', type: 'output' }] },
      } } })
    }
    if (url.endsWith('/history/field-1')) {
      return Response.json({ 'field-1': { status: { completed: true, status_str: 'success' }, outputs: {
        '9': { text: ['[0] product_delta_max=0.000'] },
        '15': { images: [{ filename: 'cap_field_00001_.png', subfolder: '', type: 'output' }] },
      } } })
    }
    if (url.includes('/view?')) {
      const filename = new URL(url).searchParams.get('filename') ?? ''
      return new Response(filename.includes('_main') ? mainPng : plate, { status: 200 })
    }
    return new Response('not found', { status: 404 })
  }))
  return { original: await readFile(join(originals, 'cap1.png')), photograph }
}

function replayRun(
  folder: string,
  stagingRoot: string,
  detailFolder: string,
  photograph: Buffer,
  onPublished?: (branch: 'main' | 'sku' | 'images', names: readonly string[]) => Promise<void>,
  range?: 'all' | 'images',
) {
  const imageGeneration: ImageSlotVendor = {
    generate: () => ({
      result: Promise.resolve({ slots: [{ status: 'succeeded', attempt: 1, image: { id: 'img-1' } }] }),
    } as never),
  }
  return runProductSet({
    sourceFolder: folder,
    relativePath: 'sku-1',
    workflowId: 'hat-62604171-v1',
    onlyMain: undefined,
    retryMain: false,
    onlySlots: undefined,
    stagingRoot,
    ...(range === undefined ? {} : { range }),
    detailFolder,
    comfy: resolveComfyClient({ comfyUrl: 'http://comfy.example', timeoutMs: 5_000, pollIntervalMs: 0 }),
    workflowsDir,
    templatesDir,
    shadowsDir,
    cutout: resolveCutoutClient({ gatewayUrl: 'http://gw.example', token: 't', timeoutMs: 5_000, pollIntervalMs: 0 }),
    signal: new AbortController().signal,
    perFolderCutouts: 2,
    paidSlotConcurrency: 2,
    paidSlotsEnabled: range === 'all' || range === 'images',
    angleVision: DISABLED_ANGLE_VISION_CONFIG,
    anglePrototype: DISABLED_ANGLE_PROTOTYPE_CONFIG,
    imageGeneration,
    attachments: {
      readImage: async () => ({
        ref: { attachmentId: AttachmentId('img-1'), mediaType: 'image/jpeg' as const, bytes: photograph.length, width: 80, height: 120 },
        data: photograph,
      }),
    },
    ...(onPublished === undefined ? {} : { onPublished }),
  })
}

describe('simulated vendor product set', () => {
  const roots: string[] = []

  afterEach(async () => {
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  })

  it('watermarks every published deliverable once, keeps 原图, and matches the receipt and ZIP', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-set-'))
    roots.push(root)
    const folder = join(root, 'sku-1')
    const { original, photograph } = await installReplay(folder)
    const originalHash = sha256(original)
    const stagingRoot = join(root, 'staging')
    await saveSingleSkuPlan(stagingRoot, join(folder, '原图'))
    const detailFolder = join(root, 'published')
    const receipt = new Map<string, string>()
    const result = await replayRun(folder, stagingRoot, detailFolder, photograph, async (branch, names) => {
      let dir = '主图'
      if (branch === 'images') dir = 'images'
      else if (branch === 'sku') dir = 'SKU'
      for (const name of names) receipt.set(`${branch}/${name}`, sha256(await readFile(join(detailFolder, dir, name))))
    }, 'all')
    expect(result.failedBranches).toEqual([])
    expect(result.failedSlots).toEqual([])
    expect(result.mains.map(item => item.fileName)).toEqual(['cap1.png'])
    expect(result.skus.map(item => item.fileName)).toEqual(['SKU1.png'])
    expect(result.slots.map(item => item.slot).sort()).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11'])
    expect(sha256(await readFile(join(folder, '原图', 'cap1.png')))).toBe(originalHash)

    const published = new Map<string, Buffer>()
    for (const dir of ['主图', 'SKU', 'images'] as const) {
      const names = (await readdir(join(detailFolder, dir))).filter(name => !name.startsWith('.'))
      expect(names.length).toBeGreaterThan(0)
      for (const name of names) {
        const delivered = await readFile(join(detailFolder, dir, name))
        const staged = await readFile(join(stagingRoot, dir, name))
        expect(delivered).toEqual(await realApply(staged))
        expect(delivered.equals(staged)).toBe(false)
        published.set(`${dir}/${name}`, delivered)
        let branch = 'images'
        if (dir === '主图') branch = 'main'
        else if (dir === 'SKU') branch = 'sku'
        expect(receipt.get(`${branch}/${name}`)).toBe(sha256(delivered))
      }
    }

    const response = await handleProductDownloadHttp(
      new Request('http://localhost/api/product-pipeline/download?relativePath=sku-1'),
      (relativePath) => {
        expect(relativePath).toBe('sku-1')
        return { detailFolder, outputName: 'sku-1.zip' }
      },
    )
    expect(response.status).toBe(200)
    const zip = unzipSync(new Uint8Array(await response.arrayBuffer()))
    const entries = Object.keys(zip).filter(name => !name.endsWith('/'))
    expect(entries.sort()).toEqual([...published.keys()].sort())
    for (const name of entries) expect(Buffer.from(zip[name] ?? new Uint8Array())).toEqual(published.get(name))
  }, 180_000)

  it('puts a failed main watermark in the failure list and still publishes the SKU', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-set-fail-'))
    roots.push(root)
    const folder = join(root, 'sku-1')
    const { photograph } = await installReplay(folder)
    const stagingRoot = join(root, 'staging')
    await saveSingleSkuPlan(stagingRoot, join(folder, '原图'))
    vi.spyOn(watermark, 'applyAiWatermark').mockImplementation(async (input) => {
      if (typeof input === 'string' && input.includes(`${sep}主图${sep}`)) throw new Error('render exploded')
      return realApply(input)
    })
    const detailFolder = join(root, 'published')
    const result = await replayRun(folder, stagingRoot, detailFolder, photograph)
    expect(result.failedMain.map(item => item.name)).toEqual(['cap1.png'])
    expect(result.failedMain[0]?.reason).toContain('render exploded')
    expect(result.mains).toEqual([])
    await expect(readFile(join(detailFolder, '主图', 'cap1.png'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(result.skus.map(item => item.fileName)).toEqual(['SKU1.png'])
    const staged = await readFile(join(stagingRoot, 'SKU', 'SKU1.png'))
    expect(await readFile(join(detailFolder, 'SKU', 'SKU1.png'))).toEqual(await realApply(staged))
  }, 120_000)

  it('fails the SKU branch when its watermark cannot be drawn and still publishes the main', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-sku-fail-'))
    roots.push(root)
    const folder = join(root, 'sku-1')
    const { photograph } = await installReplay(folder)
    const stagingRoot = join(root, 'staging')
    await saveSingleSkuPlan(stagingRoot, join(folder, '原图'))
    vi.spyOn(watermark, 'applyAiWatermark').mockImplementation(async (input) => {
      if (typeof input === 'string' && input.includes(`${sep}SKU${sep}`)) throw new Error('render exploded')
      return realApply(input)
    })
    const detailFolder = join(root, 'published')
    const result = await replayRun(folder, stagingRoot, detailFolder, photograph)
    expect(result.failedBranches.map(item => item.branch)).toEqual(['sku'])
    expect(result.failedBranches[0]?.reason).toContain('render exploded')
    expect(result.mains.map(item => item.fileName)).toEqual(['cap1.png'])
    expect(result.skus).toEqual([])
    await expect(readFile(join(detailFolder, 'SKU', 'SKU1.png'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(detailFolder, '主图', 'cap1.png'))).toEqual(
      await realApply(await readFile(join(stagingRoot, '主图', 'cap1.png'))),
    )
  }, 120_000)

  it('leaves an unmarked detail page unpublished and still publishes the pages that were marked', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-images-fail-'))
    roots.push(root)
    const folder = join(root, 'sku-1')
    const { photograph } = await installReplay(folder)
    const stagingRoot = join(root, 'staging')
    vi.spyOn(watermark, 'applyAiWatermark').mockImplementation(async (input) => {
      if (typeof input === 'string' && input.endsWith(`${sep}sku-1_03.jpg`)) throw new Error('render exploded')
      return realApply(input)
    })
    const detailFolder = join(root, 'published')
    const result = await replayRun(folder, stagingRoot, detailFolder, photograph, undefined, 'images')
    expect(result.failedSlots.map(item => item.slot)).toEqual(['03'])
    expect(result.failedSlots[0]?.reason).toContain('render exploded')
    expect(result.slots.map(item => item.slot)).not.toContain('03')
    await expect(readFile(join(detailFolder, 'images', 'sku-1_03.jpg'))).rejects.toMatchObject({ code: 'ENOENT' })
    const kept = await readFile(join(detailFolder, 'images', 'sku-1_01.jpg'))
    expect(kept).toEqual(await realApply(await readFile(join(stagingRoot, 'images', 'sku-1_01.jpg'))))
  }, 120_000)

  it('publishes no detail page when every mark fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ai-images-all-fail-'))
    roots.push(root)
    const folder = join(root, 'sku-1')
    const { photograph } = await installReplay(folder)
    const stagingRoot = join(root, 'staging')
    vi.spyOn(watermark, 'applyAiWatermark').mockRejectedValue(new Error('render exploded'))
    const detailFolder = join(root, 'published')
    const result = await replayRun(folder, stagingRoot, detailFolder, photograph, undefined, 'images')
    expect(result.slots).toEqual([])
    expect(result.failedSlots.length).toBeGreaterThan(0)
    expect(result.failedSlots.every(item => item.reason.includes('render exploded'))).toBe(true)
    await expect(readdir(join(detailFolder, 'images'))).rejects.toMatchObject({ code: 'ENOENT' })
  }, 120_000)
})
