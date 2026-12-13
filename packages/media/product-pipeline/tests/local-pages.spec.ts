import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { assertFixedPixels, assertOverlayPixels, parameterValueAreas } from '../src/fixed-pixels.ts'
import { renderTiledDisplay, tileRects } from '../src/layouts.ts'
import { renderParameterPage } from '../src/parameter-page.ts'
import { EMPTY_PRODUCT_PARAMETERS } from '../src/parameters.ts'
import { computeTemplateManifest, loadProductTemplate, PRODUCT_DETAIL_MODEL, validateTemplateBundle } from '../src/template.ts'
import type { ProductTemplate } from '../src/template.ts'
import { runImagesBranch } from '../src/images.ts'
import type { SourceMetric } from '../src/classify.ts'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
const area = { left: 20, top: 20, width: 118, height: 106 }
const layout = { left: 470, top: 245, width: 240, rowHeight: 43, fontSize: 24 }
const metric: SourceMetric = { lab: [50, 0, 0], coverage: 1, edgeRatio: 0,
  box: { left: 0, top: 0, width: 1, height: 1 } }

async function folder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-local-pages-'))
  roots.push(root)
  return root
}

async function image(width: number, height: number, background: string): Promise<Buffer> {
  return await sharp({ create: { width, height, channels: 4, background } }).png().toBuffer()
}

async function fixture(root: string): Promise<ProductTemplate> {
  const base = await loadProductTemplate(fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v1/', import.meta.url)))
  const unbranded = { ...base }
  delete unbranded.brandMark
  const detail = { ...base.detail! }
  delete detail.careAsset
  delete detail.careHeight
  const artwork = await image(158, 146, '#6581a4')
  for (const name of ['source-04.png', 'source-09.png', 'tiled-04.png', 'parameter-09.png', 'preview.png']) {
    await writeFile(join(root, name), artwork)
  }
  const template: ProductTemplate = {
    ...unbranded, version: 'local-pages-v1', supportedRanges: ['images'], fixedSlots: {}, modelSlots: {},
    approvedModel: PRODUCT_DETAIL_MODEL, approvedPromptHashes: {},
    detail: { ...detail, outputFormat: 'png', preview: 'preview.png',
      slots: [['04', 158, 146, 'tiled'], ['09', 158, 146, 'parameters']],
      tiledPages: { '04': { artwork: 'tiled-04.png', area, gapX: 4, gapY: 4 } },
      parameterPage: { alwaysPresent: true, artwork: { asset: 'parameter-09.png', layout } },
    },
  }
  await save(root, template)
  return template
}

async function save(root: string, template: ProductTemplate): Promise<void> {
  await writeFile(join(root, 'template.json'), `${JSON.stringify(template)}\n`)
  await writeFile(join(root, 'manifest.json'), `${JSON.stringify(await computeTemplateManifest(root))}\n`)
}

it('checks decoded RGBA pixels and refuses changed alpha, wrong sizes and out-of-page regions', async () => {
  const source = await sharp(await image(2, 2, '#808080')).greyscale().png().toBuffer()
  const rgb = await image(2, 2, '#808080')
  await assertFixedPixels(source, rgb, [], '01')
  await expect(assertFixedPixels(source, await image(2, 2, '#80808080'), [], '01')).rejects.toThrow('fixed pixels changed')
  await expect(assertFixedPixels(source, await image(1, 1, '#808080'), [], '01')).rejects.toThrow('artwork size differs')
  await expect(assertFixedPixels(source, rgb, [{ left: 1, top: 1, width: 2, height: 2 }], '01')).rejects.toThrow('area exceeds page capacity')
  const hole = await sharp(rgb).composite([{ input: await image(1, 1, '#000000'), blend: 'dest-out' }]).png().toBuffer()
  await assertOverlayPixels(rgb, hole, '04')
  await expect(assertOverlayPixels(rgb, await image(2, 2, '#000000'), '04')).rejects.toThrow('fixed pixels changed')
  await expect(assertOverlayPixels(rgb, await image(1, 1, '#808080'), '04')).rejects.toThrow('overlay size differs from page')
})

it.each([1, 2, 3, 4, 5, 7])('keeps all %i colourways and fixed artwork in a real PNG', async (count) => {
  const root = await folder()
  const artwork = await image(158, 146, '#6581a4')
  const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff', '#ffffff'].slice(0, count)
  const foregrounds = await Promise.all(colors.map(color => image(20, 10, color)))
  const sources = foregrounds.map((_, index) => ({ path: join(root, `${index}.png`), metric }))
  const output = join(root, 'colors.png')
  await renderTiledDisplay(sources, output, 158, 146, { chinese: 'ignored', english: 'ignored' }, foregrounds,
    { artwork, area, gapX: 4, gapY: 4, outputFormat: 'png' })
  const rendered = await readFile(output)
  expect(await sharp(rendered).metadata()).toMatchObject({ width: 158, height: 146, format: 'png' })
  await assertFixedPixels(artwork, rendered, [area], '04')
  const pixels = await sharp(rendered).removeAlpha().raw().toBuffer()
  const rects = tileRects(count, area, 4, 4, 2)
  expect(rects).toHaveLength(count)
  for (const [index, rect] of rects.entries()) {
    const x = rect.left + Math.floor(rect.width / 2)
    const y = rect.top + Math.floor(rect.height / 2)
    const offset = (y * 158 + x) * 3
    expect(pixels.subarray(offset, offset + 3)).toEqual(Buffer.from(colors[index]!.slice(1), 'hex'))
  }
  const corner = await sharp(rendered).extract({ left: area.left, top: area.top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  if (count === 1) expect(corner).toEqual(Buffer.from('6581a4', 'hex'))
})

it('writes blank and partial parameter PNGs with only the five value rows editable', async () => {
  const root = await folder()
  const artwork = await image(158, 146, '#fafafa')
  const output = join(root, 'parameters.png')
  await renderParameterPage(EMPTY_PRODUCT_PARAMETERS, 158, 146, output, true, { background: artwork, layout }, 'png')
  expect(await sharp(output).metadata()).toMatchObject({ format: 'png' })
  expect(await sharp(output).raw().toBuffer()).toEqual(await sharp(artwork).raw().toBuffer())
  await renderParameterPage({ ...EMPTY_PRODUCT_PARAMETERS, code: 'ABC', size: '55cm' }, 158, 146, output, true,
    { background: artwork, layout }, 'png')
  const rendered = await readFile(output)
  await assertFixedPixels(artwork, rendered, parameterValueAreas(layout, 158), '09')
  expect(await sharp(rendered).raw().toBuffer()).not.toEqual(await sharp(artwork).raw().toBuffer())
  await expect(renderParameterPage({ ...EMPTY_PRODUCT_PARAMETERS, size: '大'.repeat(1000) }, 158, 146, output, true,
    { background: artwork, layout }, 'png')).rejects.toThrow('size exceeds page capacity')
})

it('refuses tiled count, gap, bounds and cell-capacity failures without writing a partial page', async () => {
  const root = await folder()
  const foreground = await image(20, 10, '#ff0000')
  const sources = [{ path: '', metric }, { path: '', metric }]
  const artwork = await image(158, 146, '#ffffff')
  const render = (grid: { area: typeof area; gapX: number; gapY: number }, foregrounds = [foreground, foreground]) =>
    renderTiledDisplay(sources, join(root, 'colors.png'), 158, 146, { chinese: 'ignored', english: 'ignored' }, foregrounds,
      { ...grid, artwork, outputFormat: 'png' })
  await expect(render({ area, gapX: 4, gapY: 4 }, [foreground])).rejects.toThrow('foreground count')
  await expect(render({ area, gapX: -1, gapY: 4 })).rejects.toThrow('gaps must be nonnegative integers')
  await expect(render({ area: { ...area, left: 100 }, gapX: 4, gapY: 4 })).rejects.toThrow('area exceeds page capacity')
  await expect(render({ area: { left: 0, top: 0, width: 1, height: 1 }, gapX: 4, gapY: 4 })).rejects.toThrow('cannot fit every colourway')
  await expect(readFile(join(root, 'colors.png'))).rejects.toMatchObject({ code: 'ENOENT' })
})

it('accepts local PNG page assets without model masks and rejects fixed changes, missing assets and invalid regions', async () => {
  const root = await folder()
  const template = await fixture(root)
  await validateTemplateBundle(root, template.version)
  const changed = await sharp(await readFile(join(root, 'tiled-04.png'))).composite([{ input: await image(1, 1, '#ff0000'), left: 0, top: 0 }]).png().toBuffer()
  await writeFile(join(root, 'tiled-04.png'), changed)
  await save(root, template)
  await expect(validateTemplateBundle(root, template.version)).rejects.toThrow('fixed pixels changed on page 04')
  await writeFile(join(root, 'tiled-04.png'), await readFile(join(root, 'source-04.png')))
  await writeFile(join(root, 'parameter-09.png'), changed)
  await save(root, template)
  await expect(validateTemplateBundle(root, template.version)).rejects.toThrow('fixed pixels changed on page 09')
  const source09 = await readFile(join(root, 'source-09.png'))
  await writeFile(join(root, 'parameter-09.png'), source09)
  await writeFile(join(root, 'source-09.png'), await sharp(source09).jpeg().toBuffer())
  await save(root, template)
  await expect(validateTemplateBundle(root, template.version)).rejects.toThrow('source-09.png is not PNG')
  await writeFile(join(root, 'source-09.png'), source09)
  await save(root, { ...template, detail: { ...template.detail!, tiledPages: { '04': { artwork: 'tiled-04.png',
    area: { ...area, left: 100 }, gapX: 4, gapY: 4 } } } })
  await expect(validateTemplateBundle(root, template.version)).rejects.toThrow('area exceeds page capacity')
  await save(root, { ...template, detail: { ...template.detail!, tiledPages: {} } })
  await expect(validateTemplateBundle(root, template.version)).rejects.toThrow('requires artwork and a display area')
  await save(root, template)
  const manifest = await computeTemplateManifest(root)
  const files = { ...manifest.files }
  delete files['source-09.png']
  await writeFile(join(root, 'manifest.json'), JSON.stringify({ ...manifest, files }))
  await expect(validateTemplateBundle(root, template.version)).rejects.toThrow('unverified template asset source-09.png')
})

it('preflights authored local pages before paid calls and keeps PNG outputs through retries', async () => {
  const root = await folder()
  const template = await fixture(root)
  const foreground = await image(20, 10, '#aa2255')
  const master = join(root, 'product.png')
  await writeFile(master, foreground)
  const representative = { path: master, metric }
  const generate = vi.fn(() => { throw new Error('paid call must not start') })
  const input = {
    classification: { colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }], details: [], warnings: [] },
    prepared: [{ source: { path: master, name: 'product.png', stem: 'product', size: 0, mtimeMs: 0, hash: '' },
      master, metric, foreground, skuForeground: foreground }], namedDetails: [], template, templateRoot: root,
    stagingRoot: root, baseName: 'sku', imageGeneration: { generate }, attachments: { readImage: vi.fn() },
    signal: new AbortController().signal, paidSlotConcurrency: 1 }
  const result = await runImagesBranch(input)
  expect(result.failedSlots).toEqual([])
  expect(result.records.map(record => record.slot)).toEqual(['04', '09'])
  expect(await runImagesBranch({ ...input, completed: result.records, onlySlots: [] }))
    .toMatchObject({ records: result.records, failedSlots: [] })
  const paidTemplate: ProductTemplate = { ...template, modelSlots: { '01': { framing: 'hat' } }, detail: { ...template.detail!,
    slots: [['01', 158, 146, 'model'], ...template.detail!.slots] } }
  await expect(runImagesBranch({ ...input, template: paidTemplate, parameters: { ...EMPTY_PRODUCT_PARAMETERS, code: 'W'.repeat(18) } }))
    .rejects.toThrow('code exceeds page capacity')
  const changed = await sharp(await readFile(join(root, 'tiled-04.png')))
    .composite([{ input: await image(1, 1, '#ff0000'), left: 0, top: 0 }]).png().toBuffer()
  await writeFile(join(root, 'tiled-04.png'), changed)
  await expect(runImagesBranch({ ...input, template: paidTemplate })).rejects.toThrow('fixed pixels changed on page 04')
  await writeFile(join(root, 'tiled-04.png'), await image(1, 1, '#ffffff'))
  await expect(runImagesBranch({ ...input, template: paidTemplate })).rejects.toThrow('tiled artwork size differs')
  expect(generate).not.toHaveBeenCalled()
})

it('rejects tiled artwork declared for a slot that is not tiled', async () => {
  const root = await folder()
  const template = await fixture(root)
  const stray: ProductTemplate = { ...template, detail: { ...template.detail!,
    tiledPages: { ...template.detail!.tiledPages, '09': { artwork: 'tiled-04.png', area, gapX: 4, gapY: 4 } } } }
  await writeFile(join(root, 'template.json'), `${JSON.stringify(stray)}\n`)
  await expect(loadProductTemplate(root)).rejects.toThrow('tiled artwork requires a tiled slot 09')
})

it('rejects tiled artwork whose decoded size differs from its slot page', async () => {
  const root = await folder()
  const template = await fixture(root)
  await writeFile(join(root, 'tiled-04.png'), await image(10, 10, '#6581a4'))
  await save(root, template)
  await expect(validateTemplateBundle(root, template.version)).rejects.toThrow('tiled artwork size differs from page 04')
})

it('rejects a lossless model page with no fixed overlay', async () => {
  const root = await folder()
  const template = await fixture(root)
  const variant: ProductTemplate = { ...template,
    modelSlots: { '01': { framing: 'hat' } },
    approvedPromptHashes: { '01': 'a'.repeat(64) },
    detail: { ...template.detail!, slots: [['01', 158, 146, 'model'], ...template.detail!.slots] } }
  await save(root, variant)
  await expect(validateTemplateBundle(root, variant.version, { allowHistoricalAcceptance: true }))
    .rejects.toThrow('lossless page 01 requires a model slot and fixed overlay')
})

it('rejects a lossless parameter page whose value layout is not authored', async () => {
  const root = await folder()
  const template = await fixture(root)
  const variant: ProductTemplate = { ...template, detail: { ...template.detail!,
    parameterPage: { alwaysPresent: true } } }
  await save(root, variant)
  await expect(validateTemplateBundle(root, variant.version))
    .rejects.toThrow('lossless parameter page 09 requires artwork and a value layout')
})

it('rejects a lossless page that is neither model, tiled nor parameter', async () => {
  const root = await folder()
  const template = await fixture(root)
  const variant: ProductTemplate = { ...template, detail: { ...template.detail!,
    slots: [...template.detail!.slots, ['05', 158, 146, 'fixed']] } }
  await save(root, variant)
  await expect(validateTemplateBundle(root, variant.version))
    .rejects.toThrow('lossless page 05 requires a model, tiled or parameter slot')
})

it('rejects a lossless fixed page whose asset is not PNG', async () => {
  const root = await folder()
  const template = await fixture(root)
  await writeFile(join(root, 'fixed-05.png'), await sharp(await image(158, 146, '#ffffff')).jpeg().toBuffer())
  const variant: ProductTemplate = { ...template,
    fixedSlots: { '05': 'fixed-05.png' },
    detail: { ...template.detail!, slots: [...template.detail!.slots, ['05', 158, 146, 'fixed']] } }
  await expect(runImagesBranch(await branchInput(root, variant))).rejects.toThrow('lossless page 05 is not PNG')
})

it('rejects a lossless fixed page with no authored local artwork', async () => {
  const root = await folder()
  const template = await fixture(root)
  await writeFile(join(root, 'fixed-05.png'), await image(158, 146, '#ffffff'))
  await writeFile(join(root, 'source-05.png'), await image(158, 146, '#ffffff'))
  const variant: ProductTemplate = { ...template,
    fixedSlots: { '05': 'fixed-05.png' },
    detail: { ...template.detail!, slots: [...template.detail!.slots, ['05', 158, 146, 'fixed']] } }
  await expect(runImagesBranch(await branchInput(root, variant)))
    .rejects.toThrow('lossless page 05 has no local artwork layout')
})

it('rejects a lossless model page whose fixed overlay is missing at runtime', async () => {
  const root = await folder()
  const template = await fixture(root)
  const variant: ProductTemplate = { ...template,
    modelSlots: { '01': { framing: 'hat' } },
    detail: { ...template.detail!, slots: [['01', 158, 146, 'model'], ...template.detail!.slots] } }
  await mkdir(join(root, 'images'), { recursive: true })
  await writeFile(join(root, 'images', 'sku_01.png'), await image(158, 146, '#ffffff'))
  await expect(runImagesBranch({ ...await branchInput(root, variant),
    completed: [{ slot: '01', attempts: 1, qa: 'passed', sha256: 'previous' }] }))
    .rejects.toThrow('lossless page requires a fixed overlay')
})

it('writes JPEG tiles when the bundle declares no exact-pixel format', async () => {
  const root = await folder()
  const template = await fixture(root)
  const detail = { ...template.detail! }
  delete detail.outputFormat
  const variant: ProductTemplate = { ...template, detail }
  const result = await runImagesBranch(await branchInput(root, variant))
  expect(result.records.map(record => record.slot)).toEqual(['04', '09'])
  expect((await sharp(join(root, 'images', 'sku_04.jpg')).metadata()).format).toBe('jpeg')
})

it('rejects parameter artwork whose decoded size differs from the requested page', async () => {
  const root = await folder()
  await expect(renderParameterPage(EMPTY_PRODUCT_PARAMETERS, 158, 146, join(root, 'parameters.png'), true,
    { background: await image(100, 100, '#fafafa'), layout }, 'png'))
    .rejects.toThrow('parameter artwork size differs from page')
})

it('rejects a parameter value column shorter than its font', async () => {
  const root = await folder()
  await expect(renderParameterPage(EMPTY_PRODUCT_PARAMETERS, 158, 146, join(root, 'parameters.png'), true,
    { background: await image(158, 146, '#fafafa'), layout: { ...layout, rowHeight: 8 } }, 'png'))
    .rejects.toThrow('parameter value area exceeds page capacity')
})

it('writes a blank parameter page as PNG when no authored artwork is supplied', async () => {
  const root = await folder()
  const output = join(root, 'parameters.png')
  await renderParameterPage(EMPTY_PRODUCT_PARAMETERS, 790, 730, output, true, undefined, 'png')
  expect(await sharp(output).metadata()).toMatchObject({ format: 'png', width: 790, height: 730 })
})

async function branchInput(root: string, template: ProductTemplate) {
  const foreground = await image(20, 10, '#aa2255')
  const master = join(root, 'product.png')
  await writeFile(master, foreground)
  const representative = { path: master, metric }
  return {
    classification: { colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }], details: [], warnings: [] },
    prepared: [{ source: { path: master, name: 'product.png', stem: 'product', size: 0, mtimeMs: 0, hash: '' },
      master, metric, foreground, skuForeground: foreground }],
    namedDetails: [], template, templateRoot: root, stagingRoot: root, baseName: 'sku',
    imageGeneration: { generate: vi.fn(() => { throw new Error('paid call must not start') }) },
    attachments: { readImage: vi.fn() }, signal: new AbortController().signal, paidSlotConcurrency: 1,
  }
}
