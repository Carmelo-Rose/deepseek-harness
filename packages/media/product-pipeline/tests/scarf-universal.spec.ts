import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import type { SourceMetric } from '../src/classify.ts'
import { activeTemplateSlots, runImagesBranch } from '../src/images.ts'
import type { ImageSlotRecord } from '../src/images.ts'
import { EMPTY_PRODUCT_PARAMETERS, layoutProductParameters } from '../src/parameters.ts'
import type { ProductParameters } from '../src/types.ts'
import { assertTemplateServesRange, buildModelPrompt, listProductTemplates, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const templates = fileURLToPath(new URL('../templates', import.meta.url))
const templateId = 'scarf-universal-v1'
const templateRoot = join(templates, templateId)
const slotHeights = [1331, 1074, 1393, 1590, 1107, 1335, 1424, 927, 1682, 730]
const sourcePages = [
  ['01', 'E3', '02', 'model'], ['02', 'G3', '03', 'model'], ['03', 'I3', '04', 'model'],
  ['04', 'K3', '05', 'model'], ['05', 'M3', '06', 'model'], ['06', 'O3', '07', 'model'],
  ['07', 'Q3', '09', 'model'], ['08', 'S3', '12', 'model'], ['09', 'U3', '13', 'model'],
  ['10', 'W3', '08', 'parameters'],
] as const
const portraitSlots = new Set(['01', '04', '05', '07'])
const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  vi.restoreAllMocks()
  vi.doUnmock('../src/fonts.ts')
  vi.resetModules()
})

it.each([
  ['missing font', undefined], ['changed font', undefined], ['missing font', ['06']], ['changed font', ['09']],
] as const)('refuses %s before any vendor call, including text-free SVG selection %s', async (reason, onlySlots) => {
  const root = await tempRoot('dsh-scarf-font-preflight-')
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => failedRun())
  const input = await createInput(root, generate)
  const actual = await vi.importActual<typeof import('../src/fonts.ts')>('../src/fonts.ts')
  const prepare = vi.fn().mockRejectedValue(new Error(reason))
  vi.doMock('../src/fonts.ts', () => ({ ...actual, prepareProductFonts: prepare }))
  vi.resetModules()
  const { runImagesBranch: runWithBrokenFonts } = await import('../src/images.ts')
  await expect(runWithBrokenFonts({ ...input, ...(onlySlots === undefined ? {} : { onlySlots }) })).rejects.toThrow(reason)
  expect(prepare).toHaveBeenCalledTimes(1)
  expect(generate).not.toHaveBeenCalled()
})

it('keeps a font-free legacy paid-page retry independent of unused font resources', async () => {
  const root = await tempRoot('dsh-font-free-retry-')
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => failedRun())
  const templateRoot = join(templates, 'hat-62604171-v1')
  const input = { ...await createInput(root, generate), templateRoot, template: await loadProductTemplate(templateRoot),
    onlySlots: ['01'] }
  const actual = await vi.importActual<typeof import('../src/fonts.ts')>('../src/fonts.ts')
  const prepare = vi.fn().mockRejectedValue(new Error('unused fonts unavailable'))
  vi.doMock('../src/fonts.ts', () => ({ ...actual, prepareProductFonts: prepare }))
  vi.resetModules()
  const { runImagesBranch: runWithBrokenFonts } = await import('../src/images.ts')
  const result = await runWithBrokenFonts(input)
  expect(prepare).not.toHaveBeenCalled()
  expect(generate).toHaveBeenCalledTimes(3)
  expect(result.failedSlots.map(slot => slot.slot)).toEqual(['01'])
})

it.each(['\u0000', '\u0001'])('rejects illegal operator XML characters before paid detail calls (%s)', async (character) => {
  const root = await tempRoot('dsh-scarf-invalid-parameters-')
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => failedRun())
  const input = await createInput(root, generate)
  await expect(runImagesBranch({ ...input, parameters: { ...EMPTY_PRODUCT_PARAMETERS, code: `A${character}B` } }))
    .rejects.toThrow('invalid XML character')
  expect(generate).not.toHaveBeenCalled()
})

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  roots.push(root)
  return root
}

function successRun(image: ReturnType<typeof makeImageRef>): ImageGenerationRun {
  return {
    cancel() {},
    result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image }],
      succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }),
  }
}

function failedRun(): ImageGenerationRun {
  return {
    cancel() {},
    result: Promise.resolve({ slots: [{ index: 0, status: 'failed', attempt: 1, error: 'fixture vendor failure' }],
      succeeded: 0, failed: 1, stopped: false, model: 'gpt-image-2' }),
  }
}

function makeImageRef(data: Buffer) {
  return {
    attachmentId: AttachmentId('scarf-universal-generated'), mediaType: 'image/jpeg' as const,
    bytes: data.length, width: 80, height: 100,
  }
}

async function createInput(root: string, generate: (request: ImageGenerationRequest) => ImageGenerationRun) {
  const productPath = join(root, 'product.jpg')
  const product = await sharp({ create: { width: 80, height: 100, channels: 3, background: '#a53b4b' } }).jpeg().toBuffer()
  const generated = await sharp({ create: { width: 80, height: 100, channels: 3, background: '#a53b4b' } }).jpeg().toBuffer()
  await writeFile(productPath, product)
  const metric: SourceMetric = { lab: [48, 42, 18], coverage: 0.5, edgeRatio: 0.1,
    box: { left: 0, top: 0, width: 1, height: 1 } }
  const representative = { path: productPath, metric }
  const color = { rank: 0, lab: metric.lab, members: [representative], representative }
  const ref = makeImageRef(generated)
  return {
    template: await loadProductTemplate(templateRoot), templateRoot, baseName: 'universal', stagingRoot: root,
    classification: { colors: [color], details: [], warnings: [] }, namedDetails: [],
    prepared: [{ source: { path: productPath, name: 'product.jpg', stem: 'product', size: product.length,
      mtimeMs: 0, hash: createHash('sha256').update(product).digest('hex') }, master: productPath, metric,
    foreground: product, skuForeground: product }],
    imageGeneration: { generate },
    attachments: { async readImage() { return { ref, data: generated } } },
    signal: new AbortController().signal, paidSlotConcurrency: 1,
  }
}

it('verifies the stable ten-page bundle, source map, assets, roles, catalog, and prompt snapshot', async () => {
  const manifest = await validateTemplateBundle(templateRoot, templateId)
  const template = await loadProductTemplate(templateRoot)
  const mapping = JSON.parse(await readFile(join(templateRoot, 'source-map.json'), 'utf8')) as {
    zipSha256: string
    worksheet: string
    row: number
    pages: readonly { id: string; cell: string; fileSuffix: string; width: number; height: number; kind: string }[]
  }

  expect(manifest.version).toBe(templateId)
  expect(manifest.files['source-map.json']?.sha256)
    .toBe(createHash('sha256').update(await readFile(join(templateRoot, 'source-map.json'))).digest('hex'))
  expect(mapping.zipSha256).toMatch(/^[\da-f]{64}$/u)
  expect(mapping).toMatchObject({ worksheet: '周强', row: 3 })
  expect(mapping.pages.map(page => [page.id, page.cell, page.fileSuffix, page.width, page.height, page.kind]))
    .toEqual(sourcePages.map(([id, cell, suffix, kind], index) => [id, cell, suffix, 790, slotHeights[index], kind]))

  expect(template.detail?.slots.map(([id, width, height, kind]) => [id, width, height, kind]))
    .toEqual(slotHeights.map((height, index) => [String(index + 1).padStart(2, '0'), 790, height,
      index === 9 ? 'parameters' : 'model']))
  expect(template.detail?.parameterPage).toMatchObject({ alwaysPresent: true, artwork: { asset: 'parameter-10.png' } })
  expect(template.supportedRanges).toEqual(['images'])
  expect(() => { assertTemplateServesRange(template, templateId, 'main-sku') }).toThrow('does not serve')
  expect(() => { assertTemplateServesRange(template, templateId, 'all') }).toThrow('does not serve')
  expect(() => { assertTemplateServesRange(template, templateId, undefined) }).toThrow('requires an explicit range')
  expect(template.detail?.taxonomy).toEqual({
    brand: { id: 'universal', zh: '通用', en: 'Universal', order: 1 },
    category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 },
  })
  expect(activeTemplateSlots(template, undefined).map(slot => slot[0])).toEqual(slotHeights.map((_, index) => String(index + 1).padStart(2, '0')))
  expect(activeTemplateSlots(template, EMPTY_PRODUCT_PARAMETERS).at(-1)).toEqual(['10', 790, 730, 'parameters'])

  for (const id of slotHeights.slice(0, 9).map((_, index) => String(index + 1).padStart(2, '0'))) {
    const design = template.modelSlots[id]
    expect(design?.master?.asset).toBe(`master-${id}.jpg`)
    expect(design?.master?.role).toBe(portraitSlots.has(id) ? 'person' : 'pose')
    expect(design?.color).toBe(portraitSlots.has(id) ? 'distributed' : 'hero')
    const master = await readFile(join(templateRoot, `master-${id}.jpg`))
    const metadata = await sharp(master).metadata()
    expect(metadata.format).toBe('jpeg')
    expect(metadata.width).toBeGreaterThan(0)
    expect(metadata.height).toBeGreaterThan(0)
    expect(manifest.files[`master-${id}.jpg`]?.sha256).toBe(createHash('sha256').update(master).digest('hex'))
    const overlay = design?.photo?.overlay
    expect(overlay).toBe(`overlay-${id}.svg`)
    const overlayBytes = await readFile(join(templateRoot, overlay!))
    expect(overlayBytes.toString('utf8')).toContain('font-family="Source Han Sans CN"')
    expect(manifest.files[overlay!]?.sha256).toBe(createHash('sha256').update(overlayBytes).digest('hex'))
    expect(await sharp(overlayBytes).metadata()).toMatchObject({ width: 790, height: slotHeights[Number(id) - 1] })
  }

  const prompts = slotHeights.slice(0, 9).map((_, index) => {
    const id = String(index + 1).padStart(2, '0')
    const design = template.modelSlots[id]!
    expect(design.photo).toBeDefined()
    expect(design.master?.role).toBe(portraitSlots.has(id) ? 'person' : 'pose')
    return `PAGE ${id}\n${buildModelPrompt(template, id, 0, design.photo!.width, design.photo!.height)}`
  }).join('\n\n') + '\n'
  for (const forbiddenExample of ['MINISO', '型麦', '名创优品', 'SKU-62601063', '100%羊毛', '羊绒']) {
    expect(prompts).not.toContain(forbiddenExample)
  }
  await expect(prompts).toMatchFileSnapshot('./expected/scarf-universal-v1-prompts.expected.txt')

  const choice = (await listProductTemplates(templates)).find(row => row.workflowId === templateId)
  expect(choice).toMatchObject({ release: 'stable', paidCount: 9, informationCount: 1,
    supportedRanges: ['images'], parameterPage: { width: 790, height: 730, alwaysPresent: true },
    brand: { id: 'universal', zh: '通用', en: 'Universal', order: 1 },
    category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 },
  })
})

it('generates all nine photographs, composites the parameter card, and applies the fixed divider pixels', async () => {
  const root = await tempRoot('dsh-scarf-universal-')
  const generated = await sharp({ create: { width: 80, height: 100, channels: 3, background: '#a53b4b' } }).jpeg().toBuffer()
  const ref = makeImageRef(generated)
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => successRun(ref))
  const input = await createInput(root, generate)

  const result = await runImagesBranch(input)
  expect(result.failedSlots).toEqual([])
  expect(result.records.map(record => record.slot)).toEqual(slotHeights.map((_, index) => String(index + 1).padStart(2, '0')))
  expect(generate).toHaveBeenCalledTimes(9)
  expect(generate.mock.calls.every(([request]) => request.model === 'gpt-image-2')).toBe(true)
  expect(generate.mock.calls.every(([request]) => request.referenceImages?.length === 2)).toBe(true)

  for (const [index, height] of slotHeights.entries()) {
    const id = String(index + 1).padStart(2, '0')
    const page = await sharp(await readFile(join(root, 'images', `universal_${id}.jpg`))).metadata()
    expect(page).toMatchObject({ width: 790, height, format: 'jpeg' })
  }
  const divider = await sharp(await readFile(join(root, 'images', 'universal_09.jpg')))
    .extract({ left: 250, top: 826, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  expect([...divider].every(channel => channel > 240)).toBe(true)
  const photoAbove = await sharp(await readFile(join(root, 'images', 'universal_09.jpg')))
    .extract({ left: 250, top: 790, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  expect([...photoAbove].some(channel => channel < 180)).toBe(true)
})

it('keeps a blank and a partial parameter page without invoking the image vendor', async () => {
  const root = await tempRoot('dsh-scarf-universal-parameters-')
  const template = await loadProductTemplate(templateRoot)
  const base = await createInput(root, vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => {
    throw new Error('parameter page must not call the image vendor')
  }))
  const images = join(root, 'images')
  await mkdir(images, { recursive: true })
  const completed: ImageSlotRecord[] = []
  for (const [id, width, height] of template.detail!.slots.filter(slot => slot[3] === 'model')) {
    const path = join(images, `blank_${id}.jpg`)
    const page = await sharp({ create: { width, height, channels: 3, background: '#a53b4b' } }).jpeg().toBuffer()
    await writeFile(path, page)
    completed.push({ slot: id, attempts: 1, qa: 'passed', sha256: createHash('sha256').update(page).digest('hex') })
  }
  const blank = await runImagesBranch({ ...base, baseName: 'blank', completed, onlySlots: ['10'] })
  expect(blank.records.map(record => record.slot)).toContain('10')
  expect(blank.failedSlots).toEqual([])
  expect(await sharp(await readFile(join(images, 'blank_10.jpg'))).metadata()).toMatchObject({ width: 790, height: 730, format: 'jpeg' })
  const blankValues = await sharp(await readFile(join(images, 'blank_10.jpg')))
    .extract({ left: 470, top: 245, width: 240, height: 215 }).raw().toBuffer()
  expect([...blankValues].every(channel => channel > 235)).toBe(true)
  expect(layoutProductParameters(EMPTY_PRODUCT_PARAMETERS, 790, 730, true))
    .toMatchObject({ ok: true, rows: [{ field: 'code' }, { field: 'brand' }, { field: 'name' }, { field: 'material' }, { field: 'size' }] })

  const partial: ProductParameters = { ...EMPTY_PRODUCT_PARAMETERS, code: 'SKU-002' }
  const partialCompleted: ImageSlotRecord[] = []
  for (const [id, width, height] of template.detail!.slots.filter(slot => slot[3] === 'model')) {
    const path = join(images, `partial_${id}.jpg`)
    const page = await sharp({ create: { width, height, channels: 3, background: '#a53b4b' } }).jpeg().toBuffer()
    await writeFile(path, page)
    partialCompleted.push({ slot: id, attempts: 1, qa: 'passed', sha256: createHash('sha256').update(page).digest('hex') })
  }
  const renderedPartial = await runImagesBranch({ ...base, baseName: 'partial', completed: partialCompleted, onlySlots: ['10'], parameters: partial })
  expect(renderedPartial.records.map(record => record.slot)).toContain('10')
  expect(renderedPartial.failedSlots).toEqual([])
  const partialValues = await sharp(await readFile(join(images, 'partial_10.jpg')))
    .extract({ left: 470, top: 245, width: 240, height: 43 }).raw().toBuffer()
  expect([...partialValues].some(channel => channel < 100)).toBe(true)
  expect(layoutProductParameters(partial, 790, 730, true))
    .toMatchObject({ ok: true, rows: [{ field: 'code', lines: ['SKU-002'] }, { field: 'brand', lines: [''] },
      { field: 'name', lines: [''] }, { field: 'material', lines: [''] }, { field: 'size', lines: [''] }] })
})

it('retries a failed page while reusing completed pages', async () => {
  const root = await tempRoot('dsh-scarf-universal-retry-')
  const template = await loadProductTemplate(templateRoot)
  const generated = await sharp({ create: { width: 80, height: 100, channels: 3, background: '#a53b4b' } }).jpeg().toBuffer()
  const ref = makeImageRef(generated)
  const failedCalls = vi.fn((request: ImageGenerationRequest): ImageGenerationRun =>
    request.prompt.includes(template.modelSlots['01']!.framing) ? failedRun() : successRun(ref))
  const input = await createInput(root, failedCalls)

  const first = await runImagesBranch({ ...input, onlySlots: ['01', '02'] })
  expect(failedCalls.mock.calls.filter(([request]) => request.prompt.includes(template.modelSlots['01']!.framing))).toHaveLength(3)
  expect(first.failedSlots.find(row => row.slot === '01')?.reason).toContain('fixture vendor failure')
  expect(first.records.map(record => record.slot)).toEqual(['02', '10'])
  const completedPage = first.records.find(record => record.slot === '02')
  const parameterPage = first.records.find(record => record.slot === '10')
  expect(completedPage).toBeDefined()
  expect(parameterPage).toBeDefined()

  const retryCalls = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => successRun(ref))
  const retry = await runImagesBranch({ ...input, imageGeneration: { generate: retryCalls }, onlySlots: ['01'], completed: first.records })
  expect(retryCalls).toHaveBeenCalledTimes(1)
  expect(retry.failedSlots.map(row => row.slot)).toEqual(['03', '04', '05', '06', '07', '08', '09'])
  expect(retry.records.find(record => record.slot === '02')?.sha256).toBe(completedPage?.sha256)
  expect(retry.records.find(record => record.slot === '10')?.sha256).toBe(parameterPage?.sha256)
  expect(retry.records.map(record => record.slot)).toEqual(['01', '02', '10'])
})
