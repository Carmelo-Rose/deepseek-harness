import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import type { SourceClassification, SourceMetric } from '../src/classify.ts'
import { runImagesBranch } from '../src/images.ts'
import type { PreparedArticleSource } from '../src/prepare.ts'
import { closeProductFonts, prepareProductFonts, renderProductSvg } from '../src/product-font.ts'
import type { ProductTemplate } from '../src/template.ts'

const control = vi.hoisted(() => ({ failPrepare: false, failRender: false }))

vi.mock('../src/product-font.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/product-font.ts')>('../src/product-font.ts')
  return {
    ...actual,
    prepareProductFonts: vi.fn(async (fontPaths?: readonly string[], parentDirectory?: string) => {
      if (control.failPrepare) {
        throw new actual.ProductFontError('product-pipeline: bundled font is missing: missing.otf')
      }
      await actual.prepareProductFonts(fontPaths, parentDirectory)
    }),
    renderProductSvg: vi.fn(async (svg: string | Buffer, fontPaths?: readonly string[]) => {
      if (control.failRender) {
        throw new actual.ProductFontError('product-pipeline: SVG text render failed: forced')
      }
      return actual.renderProductSvg(svg, fontPaths)
    }),
  }
})

const roots: string[] = []
const metric: SourceMetric = {
  lab: [50, 0, 0],
  coverage: 0.5,
  edgeRatio: 0.1,
  box: { left: 0, top: 0, width: 1, height: 1 },
}

beforeEach(() => {
  control.failPrepare = false
  control.failRender = false
  vi.mocked(prepareProductFonts).mockClear()
  vi.mocked(renderProductSvg).mockClear()
})

afterEach(async () => {
  await closeProductFonts()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

function successRun(data: Buffer): ImageGenerationRun {
  const image = {
    attachmentId: AttachmentId('paid-font-precheck'),
    mediaType: 'image/jpeg' as const,
    bytes: data.length,
    width: 80,
    height: 80,
  }
  return {
    cancel() {},
    result: Promise.resolve({
      slots: [{ index: 0, status: 'succeeded', attempt: 1, image }],
      succeeded: 1,
      failed: 0,
      stopped: false,
      model: 'gpt-image-2',
    }),
  }
}

async function fixture(): Promise<{
  root: string
  template: ProductTemplate
  classification: SourceClassification
  prepared: PreparedArticleSource[]
  data: Buffer
}> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-paid-font-'))
  roots.push(root)
  const product = join(root, 'product.jpg')
  const data = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#225588' } }).jpeg().toBuffer()
  await sharp(data).toFile(product)
  await writeFile(join(root, 'overlay.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>')
  const representative = { path: product, metric }
  const classification: SourceClassification = {
    details: [],
    colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }],
    warnings: [],
  }
  const prepared: PreparedArticleSource[] = [{
    source: { path: product, name: 'product.jpg', stem: 'product', size: data.length, mtimeMs: 0, hash: '' },
    master: product,
    metric,
    foreground: data,
    skuForeground: data,
  }]
  const template: ProductTemplate = {
    version: 'synthetic-v1',
    supportedRanges: ['images'],
    category: 'scarf',
    categoryLabel: '围巾',
    productLock: 'scarf',
    framingRule: 'rule',
    negative: 'none',
    looks: [{ id: '0', text: 'look' }],
    modelSlots: {
      '01': {
        framing: 'Front portrait.',
        photo: { left: 0, top: 0, width: 80, height: 80, background: '#ffffff', overlay: 'overlay.svg' },
      },
    },
    pages: {
      '10': { title: { chinese: '标题', english: 'title' } },
      '11': { title: { chinese: '标题', english: 'title' }, caption: { headline: '说明', english: 'caption', sub: 'sub' } },
    },
    fixedSlots: {},
  }
  return { root, template, classification, prepared, data }
}

it('rejects a missing font before the first paid request', async () => {
  control.failPrepare = true
  const { root, template, classification, prepared } = await fixture()
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => {
    throw new Error('product-pipeline: paid request must not run')
  })
  const stagingRoot = join(root, 'staging')
  await mkdir(stagingRoot, { recursive: true })
  await expect(runImagesBranch({
    classification,
    prepared,
    namedDetails: [],
    template,
    templateRoot: root,
    baseName: 'sku-1',
    stagingRoot,
    imageGeneration: { generate },
    attachments: { readImage: vi.fn() },
    signal: new AbortController().signal,
    paidSlotConcurrency: 1,
    onlySlots: ['01'],
  })).rejects.toThrow('bundled font is missing')
  expect(generate).not.toHaveBeenCalled()
  expect(prepareProductFonts).toHaveBeenCalledTimes(1)
})

it('does not retry a deterministic font failure after the photograph is fetched', async () => {
  control.failRender = true
  const { root, template, classification, prepared, data } = await fixture()
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => successRun(data))
  const readImage = vi.fn(async () => ({
    ref: { attachmentId: AttachmentId('paid-font-precheck'), mediaType: 'image/jpeg' as const, bytes: data.length, width: 80, height: 80 },
    data,
  }))
  const stagingRoot = join(root, 'staging')
  await mkdir(stagingRoot, { recursive: true })
  const result = await runImagesBranch({
    classification,
    prepared,
    namedDetails: [],
    template,
    templateRoot: root,
    baseName: 'sku-1',
    stagingRoot,
    imageGeneration: { generate },
    attachments: { readImage },
    signal: new AbortController().signal,
    paidSlotConcurrency: 1,
    onlySlots: ['01'],
  })
  expect(generate).toHaveBeenCalledTimes(1)
  expect(readImage).toHaveBeenCalledTimes(1)
  expect(renderProductSvg).toHaveBeenCalledTimes(1)
  expect(result.failedSlots).toEqual([{ slot: '01', reason: 'product-pipeline: SVG text render failed: forced' }])
})

it('reuses the fetched photograph when composition fails', async () => {
  const { root, template, classification, prepared, data } = await fixture()
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => successRun(data))
  const readImage = vi.fn(async () => ({
    ref: { attachmentId: AttachmentId('paid-font-precheck'), mediaType: 'image/jpeg' as const, bytes: data.length, width: 80, height: 80 },
    data,
  }))
  const stagingRoot = join(root, 'staging')
  await mkdir(stagingRoot, { recursive: true })
  const result = await runImagesBranch({
    classification,
    prepared,
    namedDetails: [],
    template,
    templateRoot: root,
    baseName: 'sku-1',
    stagingRoot,
    imageGeneration: { generate },
    attachments: { readImage },
    signal: new AbortController().signal,
    paidSlotConcurrency: 1,
    onlySlots: ['01'],
  })
  expect(generate).toHaveBeenCalledTimes(1)
  expect(readImage).toHaveBeenCalledTimes(1)
  expect(renderProductSvg).toHaveBeenCalledTimes(3)
  expect(result.failedSlots.map(failure => failure.reason)).toEqual([
    'product-pipeline: overlay size differs from page 01',
  ])
})

it('does not retry composited pages after a deterministic font failure', async () => {
  control.failRender = true
  const { root, template, classification, prepared } = await fixture()
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => {
    throw new Error('product-pipeline: paid request must not run')
  })
  const stagingRoot = join(root, 'staging')
  await mkdir(stagingRoot, { recursive: true })
  const result = await runImagesBranch({
    classification,
    prepared,
    namedDetails: [],
    template,
    templateRoot: root,
    baseName: 'sku-1',
    stagingRoot,
    imageGeneration: { generate },
    attachments: { readImage: vi.fn() },
    signal: new AbortController().signal,
    paidSlotConcurrency: 1,
    onlySlots: [],
  })
  expect(generate).not.toHaveBeenCalled()
  expect(prepareProductFonts).not.toHaveBeenCalled()
  expect(renderProductSvg).toHaveBeenCalledTimes(1)
  expect(result.failedSlots.find(failure => failure.slot === '10')?.reason)
    .toBe('product-pipeline: SVG text render failed: forced')
  expect(result.failedSlots.find(failure => failure.slot === '11')?.reason)
    .toBe('product-pipeline: SVG text render failed: forced')
})

it('stops later paid pages after the first font failure', async () => {
  control.failRender = true
  const { root, template, classification, prepared, data } = await fixture()
  const framed = template.modelSlots['01']
  if (framed === undefined) throw new Error('fixture is missing slot 01')
  const withSlots: ProductTemplate = {
    ...template,
    modelSlots: { ...template.modelSlots, '03': framed, '04': framed },
  }
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => successRun(data))
  const readImage = vi.fn(async () => ({
    ref: { attachmentId: AttachmentId('paid-font-precheck'), mediaType: 'image/jpeg' as const, bytes: data.length, width: 80, height: 80 },
    data,
  }))
  const stagingRoot = join(root, 'staging')
  await mkdir(stagingRoot, { recursive: true })
  const result = await runImagesBranch({
    classification,
    prepared,
    namedDetails: [],
    template: withSlots,
    templateRoot: root,
    baseName: 'sku-1',
    stagingRoot,
    imageGeneration: { generate },
    attachments: { readImage },
    signal: new AbortController().signal,
    paidSlotConcurrency: 1,
    onlySlots: ['01', '03', '04'],
  })
  expect(generate).toHaveBeenCalledTimes(1)
  expect(readImage).toHaveBeenCalledTimes(1)
  expect(renderProductSvg).toHaveBeenCalledTimes(1)
  expect(result.failedSlots.map(failure => failure.slot)).toEqual(['01', '03', '04'])
  for (const failure of result.failedSlots) {
    expect(failure.reason).toBe('product-pipeline: SVG text render failed: forced')
  }
})
