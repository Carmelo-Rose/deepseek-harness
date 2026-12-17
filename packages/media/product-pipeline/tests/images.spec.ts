import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { MAX_REFERENCE_IMAGES } from '@deepseek-ai/dsh-image-generation'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import type { SourceClassification, SourceMetric } from '../src/classify.ts'
import { runImagesBranch } from '../src/images.ts'
import type { PreparedArticleSource } from '../src/prepare.ts'
import type { ProductTemplate } from '../src/template.ts'
import * as layouts from '../src/layouts.ts'
import { detailPageSources, modelSlotColorRanks, nearestAspectRatio, selectModelSlots } from '../src/images.ts'
import { ProductPipelineStateFailure } from '../src/job-state-error.ts'
import { TemplateReviewFailure } from '../src/template-review.ts'
import * as productFonts from '../src/product-font.ts'

const roots: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await productFonts.closeProductFonts()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function modelFixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-images-review-'))
  roots.push(root)
  const product = join(root, 'product.png')
  const data = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#336699' } }).png().toBuffer()
  await writeFile(product, data)
  const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0.1, box: { left: 0, top: 0, width: 1, height: 1 } }
  const representative = { path: product, metric }
  const template: ProductTemplate = {
    version: 'synthetic-v1', supportedRanges: ['images'], category: 'hat', categoryLabel: '帽子',
    productLock: 'hat', framingRule: 'rule', negative: 'none', looks: [{ id: '0', text: 'look' }],
    modelSlots: { '01': { framing: 'First portrait.' }, '02': { framing: 'Second portrait.' } },
    pages: {
      '10': { title: { chinese: '标题', english: 'title' } },
      '11': { title: { chinese: '标题', english: 'title' }, caption: { headline: '说明', english: 'caption', sub: 'sub' } },
    },
    fixedSlots: { '03': 'product.png' },
    detail: {
      name: { zh: '帽子', en: 'hat' }, description: { zh: '试样', en: 'sample' }, release: 'beta',
      taxonomy: { brand: { id: 'test', zh: '测试', en: 'test', order: 0 }, category: { id: 'hat', zh: '帽子', en: 'hat', order: 0 } },
      order: 0, preview: 'product.png', photography: 'portrait', frame: { margin: 0, background: '#ffffff' },
      slots: [['01', 40, 40, 'model'], ['02', 40, 40, 'model'], ['03', 40, 40, 'fixed']],
    },
  }
  const image = { attachmentId: AttachmentId('images-review'), mediaType: 'image/png' as const, bytes: data.length, width: 40, height: 40 }
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => ({
    cancel() {}, result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image }],
      succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }),
  }))
  const readImage = vi.fn(async () => ({ ref: image, data }))
  return {
    root, generate, readImage,
    input: {
      template, templateRoot: root, baseName: 'cap', stagingRoot: root,
      classification: { colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }], details: [], warnings: [] },
      prepared: [{ source: { path: product, name: 'product.png', stem: 'product', size: data.length, mtimeMs: 0, hash: '' }, master: product, metric, foreground: data, skuForeground: data }],
      namedDetails: [], imageGeneration: { generate }, attachments: { readImage },
      signal: new AbortController().signal, paidSlotConcurrency: 1,
    },
  }
}

describe('private template samples', () => {
  it('uses only the selected original as the product reference without requiring classification', async () => {
    const { input, root, generate } = await modelFixture()
    const selected = join(root, 'x_1.png')
    const bytes = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#cc3344' } }).png().toBuffer()
    await writeFile(selected, bytes)
    const source = { ...input.prepared[0]!.source, path: selected, name: 'x_1.png', stem: 'x_1',
      hash: createHash('sha256').update(bytes).digest('hex') }
    const result = await runImagesBranch({ ...input, onlySlots: ['01'],
      classification: { colors: [], details: [], warnings: [] }, prepared: [],
      pageColors: new Map([['01', { id: 'selected', rank: 0, source }]]),
      template: {
        ...input.template,
        detail: { ...input.template.detail!, slots: [['01', 40, 40, 'model']] },
        fixedSlots: {},
        modelSlots: { '01': {
          framing: 'Portrait.', person: false, cropProductReferences: true, master: { asset: 'product.png', role: 'pose' },
        } },
      },
    })
    expect(result.failedSlots).toEqual([])
    expect(generate).toHaveBeenCalledTimes(1)
    expect(result.records.find(record => record.slot === '01')).toMatchObject({ colorId: 'selected', colorRank: 0, qa: 'passed' })
    expect(result.records.find(record => record.slot === '01')?.colorPresence).toBeUndefined()
    const request = generate.mock.calls[0]?.[0]
    const expected = await sharp(bytes).jpeg({ quality: 90 }).toBuffer()
    expect(request?.referenceImages).toHaveLength(2)
    expect(request?.referenceImages?.[1]).toBe(`data:image/jpeg;base64,${expected.toString('base64')}`)
    expect(request?.prompt).toContain('Use only the explicitly selected product photograph')
  })

  it('refuses a selected original that changed after selection', async () => {
    const { input, generate } = await modelFixture()
    const source = { ...input.prepared[0]!.source, hash: 'stale' }
    const result = await runImagesBranch({ ...input, onlySlots: ['01'],
      pageColors: new Map([['01', { id: 'selected', rank: 0, source }]]),
    })
    expect(generate).not.toHaveBeenCalled()
    expect(result.failedSlots).toContainEqual({ slot: '01', reason: '指定原图已变化，请重新选择' })
  })

  it('adds only same-colour macro references to explicitly non-person photographs', async () => {
    const { input, root, generate } = await modelFixture()
    const macro = join(root, 'macro.png')
    const macroMaster = join(root, 'macro-master.png')
    const other = join(root, 'other.png')
    const otherMacro = join(root, 'other-macro.png')
    const macroBytes = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#334455' } }).png().toBuffer()
    const otherBytes = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#00cc88' } }).png().toBuffer()
    await writeFile(macro, macroBytes)
    await writeFile(macroMaster, otherBytes)
    await writeFile(other, otherBytes)
    await writeFile(otherMacro, otherBytes)
    const prepared = input.prepared[0]!
    const otherMetric: SourceMetric = { ...prepared.metric, lab: [50, 80, 80] }
    const otherFrame = { path: other, metric: otherMetric }
    const classification: SourceClassification = {
      colors: [...input.classification.colors, { rank: 1, lab: otherMetric.lab, members: [otherFrame], representative: otherFrame }],
      details: [{ path: macroMaster, metric: prepared.metric }, { path: otherMacro, metric: otherMetric }], warnings: [],
    }
    const result = await runImagesBranch({ ...input, classification,
      prepared: [...input.prepared,
        { ...prepared, master: other, metric: otherMetric, source: { ...prepared.source, path: other } },
        { ...prepared, master: macroMaster, source: { ...prepared.source, path: macro } }],
      template: { ...input.template, modelSlots: {
        '01': { framing: 'Portrait.', person: true },
        '02': { framing: 'Fabric detail.', person: false, color: 'hero', master: { asset: 'product.png', role: 'pose' } },
      } },
    })
    expect(result.failedSlots).toEqual([])
    expect(generate.mock.calls[0]?.[0].referenceImages).toHaveLength(1)
    const references = generate.mock.calls[1]?.[0].referenceImages
    expect(references).toHaveLength(3)
    const expectedMacro = await sharp(macroBytes).jpeg({ quality: 90 }).toBuffer()
    expect(references?.[2]).toBe(`data:image/jpeg;base64,${expectedMacro.toString('base64')}`)
  })

  it('keeps appended macro references within the vendor limit', async () => {
    const { input, root, generate } = await modelFixture()
    const prepared = input.prepared[0]!
    const details = []
    for (let index = 0; index < MAX_REFERENCE_IMAGES; index++) {
      const path = join(root, `macro-${index}.png`)
      await writeFile(path, prepared.foreground)
      details.push({ path, metric: prepared.metric })
    }
    await runImagesBranch({ ...input, onlySlots: ['02'], classification: { ...input.classification, details },
      template: { ...input.template, modelSlots: { '02': {
        framing: 'Fabric detail.', person: false, master: { asset: 'product.png', role: 'pose' },
      } } },
    })
    expect(generate.mock.calls[0]?.[0].referenceImages).toHaveLength(MAX_REFERENCE_IMAGES)
  })

  it.each([false, true])('attempts an unavailable photograph once only in review mode (%s)', async (review) => {
    const { input, generate, readImage } = await modelFixture()
    generate.mockImplementation(() => ({ cancel() {}, result: Promise.reject(new Error('vendor unavailable')) }))
    const result = await runImagesBranch({ ...input, onlySlots: ['01'], ...(review ? { templateReview: true } : {}) })
    expect(generate).toHaveBeenCalledTimes(review ? 1 : 3)
    expect(readImage).not.toHaveBeenCalled()
    expect(result.failedSlots.find(slot => slot.slot === '01')?.reason).toBe('vendor unavailable')
    expect(result.records.map(slot => slot.slot)).toEqual(['03'])
  })

  it('stops later paid pages on a refused review submission while retaining local pages', async () => {
    const { input, generate } = await modelFixture()
    const failure = new TemplateReviewFailure('submission-outcome-unknown', 'investigate the original task')
    generate.mockImplementation(() => ({ cancel() {}, result: Promise.reject(failure) }))
    const result = await runImagesBranch({ ...input, templateReview: true })
    expect(generate).toHaveBeenCalledTimes(1)
    expect(result.failedSlots).toEqual([{ slot: '01', reason: failure.message }, { slot: '02', reason: failure.message }])
    expect(result.records.map(slot => slot.slot)).toEqual(['03'])
  })

  it('retries composition three times with the same fetched sample bytes', async () => {
    const { root, input, generate, readImage } = await modelFixture()
    await writeFile(join(root, 'overlay.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>')
    const render = vi.spyOn(productFonts, 'renderProductSvg')
    const result = await runImagesBranch({ ...input, templateReview: true, onlySlots: ['01'], template: {
      ...input.template, modelSlots: { '01': { framing: 'Portrait.',
        photo: { left: 0, top: 0, width: 40, height: 40, background: '#ffffff', overlay: 'overlay.svg' } } },
    } })
    expect(generate).toHaveBeenCalledTimes(1)
    expect(readImage).toHaveBeenCalledTimes(1)
    expect(render).toHaveBeenCalledTimes(3)
    expect(result.failedSlots.find(slot => slot.slot === '01')?.reason).toBe('product-pipeline: overlay size differs from page 01')
  })

  it.each([false, true])('propagates a vendor persistence failure before another submission (%s)', async (templateReview) => {
    const { input, generate } = await modelFixture()
    const failure = new ProductPipelineStateFailure('review reservation', new Error('storage unavailable'))
    generate.mockImplementation(() => ({ cancel() {}, result: Promise.reject(failure) }))
    await expect(runImagesBranch({ ...input, templateReview })).rejects.toBe(failure)
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])('propagates a recording failure even when the signal also aborts (%s)', async (templateReview) => {
    const { input, generate } = await modelFixture()
    const controller = new AbortController()
    const failure = new ProductPipelineStateFailure('sample record', new Error('storage unavailable'))
    const onRecord = vi.fn(async () => { controller.abort(); throw failure })
    await expect(runImagesBranch({ ...input, templateReview, signal: controller.signal, onRecord })).rejects.toBe(failure)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(onRecord).toHaveBeenCalledTimes(1)
  })
})

describe('layout geometry', () => {
  it('centres a short last row for three tiles', () => {
    const rects = layouts.tileRects(3, { left: 0, top: 0, width: 100, height: 100 }, 10, 10, 1)
    expect(rects).toHaveLength(3)
    expect(rects[0]?.left).toBe(0)
    expect(rects[2]?.left).toBeGreaterThan(0)
  })
})

describe('detail slot helpers', () => {
  it('picks the nearest closed aspect ratio', () => {
    expect(nearestAspectRatio(790, 1243)).toBe('9:16')
    expect(nearestAspectRatio(790, 1005)).toBe('3:4')
    expect(nearestAspectRatio(800, 800)).toBe('1:1')
  })

  it('allocates colour ranks over the full seven slots', () => {
    const ranks = modelSlotColorRanks(3)
    expect(ranks.get('01')).toBe(0)
    expect(ranks.get('05')).toBe(1)
    expect(ranks.get('08')).toBe(2)
  })

  it('uses the last of four crops as the hero', () => {
    expect(detailPageSources(['a', 'b', 'c', 'd', 'e'])).toEqual({
      hero: 'd',
      grid: ['a', 'b', 'c', 'd'],
    })
  })

  it('narrows paid slots for a targeted retry', () => {
    expect(selectModelSlots(['04']).map(slot => slot[0])).toEqual(['04'])
    expect(selectModelSlots(undefined).map(slot => slot[0])).toEqual(
      ['01', '03', '04', '05', '06', '07', '08'],
    )
  })
})

describe('runImagesBranch composited pages', () => {
  const metric: SourceMetric = {
    lab: [50, 0, 0],
    coverage: 0.5,
    edgeRatio: 0.1,
    box: { left: 0, top: 0, width: 1, height: 1 },
  }

  it('uses the selected original for detail and its matching foreground for tiled pages', async () => {
    const { input, root } = await modelFixture()
    const original = join(root, 'selected.png')
    const master = join(root, 'selected-master.png')
    const bytes = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#cc3344' } }).png().toBuffer()
    await writeFile(original, bytes)
    await writeFile(master, bytes)
    const source = { ...input.prepared[0]!.source, path: original, name: 'selected.png', stem: 'selected',
      hash: createHash('sha256').update(bytes).digest('hex') }
    const selected = { ...input.prepared[0]!, source, master, skuForeground: bytes }
    const detail = vi.spyOn(layouts, 'renderDetailPresentation').mockImplementation(async (_hero, _grid, output) => {
      await writeFile(output, bytes)
    })
    const tiled = vi.spyOn(layouts, 'renderTiledDisplay').mockImplementation(async (_sources, output) => {
      await writeFile(output, bytes)
    })
    const template: ProductTemplate = { ...input.template, detail: { ...input.template.detail!,
      slots: [['10', 40, 40, 'tiled'], ['11', 40, 40, 'detail']],
    } }
    const result = await runImagesBranch({ ...input, template, prepared: [...input.prepared, selected],
      pageColors: new Map([['10', { id: 'selected', rank: 0, source }], ['11', { id: 'selected', rank: 0, source }]]),
    })
    expect(result.failedSlots).toEqual([])
    expect(tiled.mock.calls[0]?.[0]).toEqual([{ path: master, metric: selected.metric }])
    expect(tiled.mock.calls[0]?.[5]).toEqual([bytes])
    expect(detail.mock.calls[0]?.[0]).toBe(original)
    expect(detail.mock.calls[0]?.[1]).toEqual([original])
  })

  it('rejects an unprepared original for tiled pages', async () => {
    const { input } = await modelFixture()
    const source = { ...input.prepared[0]!.source, path: 'x_1.png', stem: 'x_1' }
    const template: ProductTemplate = { ...input.template, detail: { ...input.template.detail!,
      slots: [['10', 40, 40, 'tiled']],
    } }
    const result = await runImagesBranch({ ...input, template,
      pageColors: new Map([['10', { id: 'selected', rank: 0, source }]]),
    })
    expect(result.failedSlots).toEqual([{ slot: '10', reason: '指定的平铺素材必须是已处理的整件商品原图' }])
  })

  it('retries unpaid pages and lists them as failed when the template lacks the asset', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-images-composited-'))
    try {
      const master = join(root, 'master.png')
      await sharp({ create: { width: 200, height: 300, channels: 3, background: '#336699' } }).png().toFile(master)
      const skuForeground = await sharp({
        create: { width: 40, height: 40, channels: 3, background: '#222222' },
      }).png().toBuffer()
      const representative = { path: master, metric }
      const classification: SourceClassification = {
        details: [],
        colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }],
        warnings: [],
      }
      const prepared: PreparedArticleSource[] = [{
        source: { path: master, name: 'master.png', stem: 'master', size: 0, mtimeMs: 0, hash: '' },
        master,
        metric,
        foreground: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#333333' } }).png().toBuffer(),
        skuForeground,
      }]
      const template: ProductTemplate = {
        version: 'synthetic-v1',
        supportedRanges: ['images'],
        category: 'hat',
        categoryLabel: '帽子',
        productLock: 'hat',
        framingRule: 'rule',
        negative: 'none',
        looks: [{ id: '0', text: 'look' }],
        modelSlots: {},
        pages: {
          '10': { title: { chinese: '标题', english: 'title' } },
          '11': { title: { chinese: '标题', english: 'title' }, caption: { headline: '说明', english: 'caption', sub: 'sub' } },
        },
        fixedSlots: {},
      }
      const generate = vi.fn(() => {
        throw new Error('product-pipeline: model slot must not run')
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
      expect(result.records.map(record => record.slot).sort()).toEqual(['10', '11'])
      expect(result.failedSlots.map(failure => failure.slot).sort()).toEqual(['02', '09'])
      expect(result.failedSlots.find(failure => failure.slot === '02')?.reason)
        .toBe('product-pipeline: template is missing fixed page 02')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

it('records the selected group only on the requested photograph', async () => {
  const { input } = await modelFixture()
  const result = await runImagesBranch({ ...input, pageColors: new Map([['02', { id: 'chosen', rank: 0 }]]) })
  expect(result.records.find(item => item.slot === '02')).toMatchObject({ colorId: 'chosen', colorRank: 0 })
  expect(result.records.find(item => item.slot === '01')).not.toHaveProperty('colorId')
})
