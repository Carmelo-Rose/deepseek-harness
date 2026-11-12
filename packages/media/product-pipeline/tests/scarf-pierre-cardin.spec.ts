import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import type { SourceMetric } from '../src/classify.ts'
import { activeTemplateSlots, runImagesBranch } from '../src/images.ts'
import { EMPTY_PRODUCT_PARAMETERS, layoutProductParameters } from '../src/parameters.ts'
import { buildModelPrompt, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const root = fileURLToPath(new URL('../templates/scarf-pierre-cardin-v1', import.meta.url))
const digest = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

it('keeps nine workbook poses, source wording and marks in fixed presentation', async () => {
  const manifest = await validateTemplateBundle(root, 'scarf-pierre-cardin-v1')
  const template = await loadProductTemplate(root)
  const source = JSON.parse(await readFile(join(root, 'source-map.json'), 'utf8')) as {
    sheet: string
    row: number
    pages: Array<{
      slot: string
      imageCell: string
      promptCell: string
      originalPrompt: string
      promptSha256?: string
      outputSizeFrom: string
      layers: Array<{
        drawingIndex: number
        relationshipId: string
        mediaPart: string
        asset: string
        sha256: string
        width: number
        height: number
      }>
    }>
  }
  const pages = [
    ['01', 'D2', 'E2', 14, 15, 1116, '05be8e515eaff02924c98336223f60b228ce4ed501a6d05c1cc1266bc9fdedd4'],
    ['02', 'F2', 'G2', 10, 11, 1177, '2ecb1d8bd07c2b1b28652bd2abc48950004c6f22fff3c215ec5cfb43acbd15d2'],
    ['03', 'H2', 'I2', 1, 2, 1206, '756a7527da4d9e9db8bfc9ec61db30d8606384d2d8900a9192b901e178fd20f6'],
    ['04', 'J2', 'K2', 16, 17, 1274, '590ce8ccb54e0438c4f584147753f30fabd9b99d3d59de414118bc68f97fb999'],
    ['05', 'L2', 'M2', 18, 19, 1106, '45b5006c7d835b6d1dcd50ab3ea74bdaeeea08266a95a00ee8ebfe88b5b8d7c7'],
    ['06', 'N2', 'O2', 3, 4, 1125, '82c47ec0be547f4bf063b368e709460160a7f2621605e86d1a6f40f1a8dc0e8f'],
    ['07', 'P2', 'Q2', 5, 6, 985, '340654430beb7bcdc44a5f6476d8efd836a62e1899046109f8e0d93afeb710e2'],
    ['08', 'R2', 'S2', 12, 13, 843, 'b349d5e8dd2df0f88559f7c676dc6ad75ad637b76a6b31b5575216403b54cf62'],
    ['09', 'T2', 'U2', 7, 8, 839, '084ea1f8989c2f71d508ac7c373b8f1168a702a2e321f0fec03d7d2e3b59248c'],
  ] as const
  expect([source.sheet, source.row]).toEqual(['周强', 2])
  expect(source.pages).toHaveLength(10)
  expect(source.pages.flatMap(page => page.layers)).toHaveLength(19)
  expect(template.supportedRanges).toEqual(['images'])
  expect(template.promptProductFacts).toBe(true)
  expect(template.detail?.parameterPage).toEqual({ alwaysPresent: true, artwork: { asset: 'parameter-10.png',
    layout: { left: 470, top: 245, width: 240, rowHeight: 43, fontSize: 28 } } })
  expect(activeTemplateSlots(template, undefined)).toEqual(
    [...pages.map(([slot, , , , , height]) => [slot, 790, height, 'model']), ['10', 790, 730, 'parameters']],
  )
  expect(activeTemplateSlots(template, { code: '123', brand: 'baoluo', name: '围巾',
    material: '商品材质', size: '商品尺寸' })).toHaveLength(10)
  for (const [index, [slot, imageCell, promptCell, lowerPart, upperPart, height, hash]] of pages.entries()) {
    const page = source.pages[index]!
    expect([page.slot, page.imageCell, page.promptCell, page.layers.length]).toEqual([slot, imageCell, promptCell, 2])
    expect(page.layers.map(layer => layer.mediaPart)).toEqual([
      `xl/media/image${lowerPart}.jpeg`, `xl/media/image${upperPart}.jpeg`,
    ])
    expect(page.layers.map(layer => layer.relationshipId)).toEqual([`rId${lowerPart}`, `rId${upperPart}`])
    expect(page.layers[0]!.drawingIndex).toBeLessThan(page.layers[1]!.drawingIndex)
    expect(page.outputSizeFrom).toBe(page.layers[1]!.asset)
    expect([page.layers[1]!.width, page.layers[1]!.height]).toEqual([790, height])
    expect([page.promptSha256, digest(page.originalPrompt)]).toEqual([hash, hash])
    const design = template.modelSlots[slot]!
    expect(design.master).toEqual({ asset: `master-${slot}.jpg`,
      role: ['01', '04', '05', '06'].includes(slot) ? 'person' : 'pose' })
    expect(design.identityFrom).toBeUndefined()
    expect(design.photo?.overlay).toBe(slot === '05' ? undefined : `overlay-${slot}.png`)
    expect(design.photo?.fit).toBe('cover')
    expect(design.photo?.left).toBe(0)
    expect(design.photo?.width).toBe(790)
    expect(design.photo!.top + design.photo!.height).toBeLessThanOrEqual(height)
    if (slot === '02') expect([design.photo!.top, design.photo!.height]).toEqual([0, height])
    for (const sampleFact of ['Pierre Cardin', 'pierre cardin', '皮尔·卡丹', '黑灰', '纯黑', '抗起球', 'NO PILLING', '羊绒', '羊毛混纺']) {
      expect(design.framing).not.toContain(sampleFact)
    }
    const master = await readFile(join(root, design.master!.asset))
    expect(await sharp(master).metadata()).toMatchObject({ width: 790, height: design.photo!.height, format: 'jpeg' })
    if (!design.person) {
      const { data, info } = await sharp(master).greyscale().raw().toBuffer({ resolveWithObject: true })
      let totalDifference = 0
      for (let y = 0; y < info.height; y += 1) {
        for (let x = 1; x < info.width; x += 1) {
          const offset = y * info.width + x
          totalDifference += Math.abs(data[offset]! - data[offset - 1]!)
        }
      }
      expect(totalDifference / (info.height * (info.width - 1))).toBeGreaterThan(1.5)
    }
    expect(manifest.files[design.master!.asset]?.sha256).toBe(digest(master))
    if (slot === '05') {
      expect([design.photo!.top, design.photo!.height, design.photo!.background]).toEqual([27, 1079, '#ffffff'])
      expect(design.photo!.top + design.photo!.height).toBe(height)
      expect(manifest.files['overlay-05.png']).toBeUndefined()
    } else {
      const overlay = await readFile(join(root, design.photo!.overlay!))
      expect(await sharp(overlay).metadata()).toMatchObject({ width: 790, height, format: 'png' })
      expect(manifest.files[design.photo!.overlay!]?.sha256).toBe(digest(overlay))
      const sourcePixels = await sharp(await readFile(join(root, page.layers[1]!.asset)))
        .ensureAlpha().raw().toBuffer()
      const overlayPixels = await sharp(overlay).ensureAlpha().raw().toBuffer()
      let fixedPixels = 0
      let replaceablePixels = 0
      let fixedDifference = 0
      let leftHeaderPixels = 0
      let centerHeaderPixels = 0
      let rightHeaderPixels = 0
      let outsideHeaderPixels = 0
      let fixedLeftTitlePixels = 0
      let sourceGlyphAlignedPixels = 0
      for (let offset = 0; offset < overlayPixels.length; offset += 4) {
        const alpha = overlayPixels[offset + 3]!
        if (alpha >= 254) {
          fixedPixels += 1
          for (let channel = 0; channel < 3; channel += 1) {
            fixedDifference += Math.abs(overlayPixels[offset + channel]! - sourcePixels[offset + channel]!)
          }
        }
        if (alpha <= 1) replaceablePixels += 1
        if (slot === '01' && alpha > 0) {
          const pixel = offset / 4
          const x = pixel % 790
          const y = Math.floor(pixel / 790)
          if (y >= 210) outsideHeaderPixels += 1
          if (x < 290) leftHeaderPixels += 1
          if (x >= 290 && x < 580) centerHeaderPixels += 1
          if (x >= 580) rightHeaderPixels += 1
          if (alpha >= 254 && x < 290 && y < 210) {
            fixedLeftTitlePixels += 1
            const sourceLuminance = (sourcePixels[offset]! + sourcePixels[offset + 1]! +
              sourcePixels[offset + 2]!) / 3
            if (sourceLuminance < 120) sourceGlyphAlignedPixels += 1
          }
        }
      }
      expect(fixedPixels).toBeGreaterThan(1000)
      expect(replaceablePixels).toBeGreaterThan(50_000)
      if (slot === '01') {
        expect(fixedPixels).toBeLessThan(10_000)
        expect(leftHeaderPixels).toBeGreaterThan(1000)
        expect(rightHeaderPixels).toBeGreaterThan(1000)
        expect(centerHeaderPixels).toBe(0)
        expect(outsideHeaderPixels).toBe(0)
        expect(fixedLeftTitlePixels).toBeGreaterThan(1000)
        expect(sourceGlyphAlignedPixels / fixedLeftTitlePixels).toBeGreaterThan(0.8)
      } else {
        expect(fixedDifference / (fixedPixels * 3)).toBeLessThan(2)
        const fixedHeaderHeights: Readonly<Record<string, number>> = {
          '03': 380, '04': 176, '06': 46, '07': 208, '08': 65,
        }
        const fixedHeaderHeight = fixedHeaderHeights[slot]
        if (fixedHeaderHeight !== undefined) {
          let minimumHeaderAlpha = 255
          for (let offset = 3; offset < 790 * fixedHeaderHeight * 4; offset += 4) {
            minimumHeaderAlpha = Math.min(minimumHeaderAlpha, overlayPixels[offset]!)
          }
          expect(minimumHeaderAlpha).toBe(255)
        }
      }
    }
    const prompt = buildModelPrompt(template, slot, 0, design.photo!.width, design.photo!.height)
    expect(prompt).not.toContain(page.originalPrompt)
    expect(prompt).toContain('参考图1是本页固定摄影母版')
    expect(prompt).toContain('Product references start at image 2.')
    const confirmedPrompt = buildModelPrompt(template, slot, 0, design.photo!.width, design.photo!.height, {
      code: 'SC-42', brand: '实际品牌', name: '细条纹围巾', material: '棉', size: '170 × 30 cm',
    })
    expect(confirmedPrompt).not.toContain(page.originalPrompt)
    for (const fact of ['SC-42', '实际品牌', '细条纹围巾', '棉', '170 × 30 cm']) {
      expect(confirmedPrompt).toContain(fact)
    }
    for (const layer of page.layers) {
      expect(digest(await readFile(join(root, layer.asset)))).toBe(layer.sha256)
      expect(manifest.files[layer.asset]?.sha256).toBe(layer.sha256)
    }
  }
  const last = source.pages[9]!
  expect([last.slot, last.imageCell, last.promptCell, last.originalPrompt]).toEqual(['10', 'V2', 'W2', ''])
  expect(last.layers).toHaveLength(1)
  expect([last.layers[0]!.mediaPart, last.layers[0]!.width, last.layers[0]!.height])
    .toEqual(['xl/media/image9.jpeg', 790, 730])
  expect(await readFile(join(root, 'preview.jpg'))).toEqual(await readFile(join(root, source.pages[0]!.layers[1]!.asset)))
  const prompts = pages.map(([slot]) => {
    const photo = template.modelSlots[slot]!.photo!
    return `PAGE ${slot}\n${buildModelPrompt(template, slot, 0, photo.width, photo.height)}`
  }).join('\n\n') + '\n'
  await expect(prompts).toMatchFileSnapshot('./expected/scarf-pierre-cardin-v1-prompts.expected.txt')
})

it('passes confirmed facts into the paid image request and omits unconfirmed values', async () => {
  const stage = await mkdtemp(join(tmpdir(), 'scarf-pierre-facts-'))
  try {
    const productPath = join(stage, 'product.jpg')
    const pixels = await sharp({ create: { width: 80, height: 100, channels: 3, background: '#383838' } }).jpeg().toBuffer()
    await writeFile(productPath, pixels)
    const metric: SourceMetric = { lab: [25, 0, 0], coverage: 0.5, edgeRatio: 0.1,
      box: { left: 0, top: 0, width: 1, height: 1 } }
    const representative = { path: productPath, metric }
    const image = { attachmentId: AttachmentId('scarf-pierre-generated'), mediaType: 'image/jpeg' as const,
      bytes: pixels.length, width: 80, height: 100 }
    const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => ({
      cancel() {},
      result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image }],
        succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }),
    }))
    const result = await runImagesBranch({
      template: await loadProductTemplate(root), templateRoot: root, baseName: 'confirmed', stagingRoot: stage,
      classification: { colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }], details: [], warnings: [] },
      namedDetails: [], prepared: [{ source: { path: productPath, name: 'product.jpg', stem: 'product',
        size: pixels.length, mtimeMs: 0, hash: digest(pixels) }, master: productPath, metric,
      foreground: pixels, skuForeground: pixels }],
      imageGeneration: { generate }, attachments: { async readImage() { return { ref: image, data: pixels } } },
      signal: new AbortController().signal, paidSlotConcurrency: 1, onlySlots: ['01'],
      parameters: { code: '', brand: '实际品牌', name: '', material: '棉', size: '' },
    })
    expect(result.records.map(record => record.slot)).toContain('01')
    expect(generate).toHaveBeenCalledTimes(1)
    const request = generate.mock.calls[0]![0]
    expect(request.prompt).toContain('brand: "实际品牌"')
    expect(request.prompt).toContain('material: "棉"')
    expect(request.prompt).not.toContain('No product facts were confirmed.')
    expect(request.prompt).not.toContain('code: ""')
    expect(request.prompt).toContain('For blank fields, do not infer product facts')
    expect(request.referenceImages).toHaveLength(2)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
})

it('renders all nine photographs with distributed portraits and hero details', async () => {
  const stage = await mkdtemp(join(tmpdir(), 'scarf-pierre-colours-'))
  try {
    const swatches = ['#bd8795', '#31526b', '#d5b699']
    const samples = await Promise.all(swatches.map(async (background, rank) => {
      const path = join(stage, `product-${rank}.jpg`)
      const bytes = await sharp({ create: { width: 80, height: 100, channels: 3, background } }).jpeg().toBuffer()
      await writeFile(path, bytes)
      const metric: SourceMetric = { lab: [rank * 20, 0, 0], coverage: 0.5, edgeRatio: 0.1,
        box: { left: 0, top: 0, width: 1, height: 1 } }
      return { path, bytes, metric, measured: { path, metric } }
    }))
    const generated = { attachmentId: AttachmentId('scarf-pierre-colours'), mediaType: 'image/jpeg' as const,
      bytes: samples[0]!.bytes.length, width: 80, height: 100 }
    const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => ({
      cancel() {},
      result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image: generated }],
        succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }),
    }))
    const template = await loadProductTemplate(root)
    const result = await runImagesBranch({
      template, templateRoot: root, baseName: 'colours', stagingRoot: stage,
      classification: { colors: samples.map(({ measured, metric }, rank) => ({
        rank, lab: metric.lab, members: [measured], representative: measured,
      })), details: [], warnings: [] },
      prepared: samples.map(({ path, bytes, metric }) => ({
        source: { path, name: path, stem: path, size: bytes.length, mtimeMs: 0, hash: digest(bytes) },
        master: path, metric, foreground: bytes, skuForeground: bytes,
      })),
      namedDetails: [], imageGeneration: { generate },
      attachments: { async readImage() { return { ref: generated, data: samples[0]!.bytes } } },
      signal: new AbortController().signal, paidSlotConcurrency: 1,
    })
    expect(result.failedSlots).toEqual([])
    const page02Corner = await sharp(join(stage, 'images', 'colours_02.jpg'))
      .extract({ left: 4, top: 4, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
    expect(page02Corner[0]).toBeLessThan(210)
    expect(page02Corner[1]).toBeLessThan(160)
    const page05 = sharp(join(stage, 'images', 'colours_05.jpg'))
    const page05Border = await page05.clone()
      .extract({ left: 395, top: 13, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
    const page05Photo = await page05.clone()
      .extract({ left: 100, top: 500, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
    const generatedPixel = await sharp(samples[0]!.bytes)
      .extract({ left: 40, top: 50, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
    expect([...page05Border].every(channel => channel > 245)).toBe(true)
    for (let channel = 0; channel < 3; channel += 1) {
      expect(Math.abs(page05Photo[channel]! - generatedPixel[channel]!)).toBeLessThan(10)
    }
    const requests = generate.mock.calls.map(([request]) => request)
    expect(requests).toHaveLength(9)
    const productReferences = await Promise.all(samples.map(async ({ bytes }) =>
      `data:image/jpeg;base64,${(await sharp(bytes).jpeg({ quality: 90 }).toBuffer()).toString('base64')}`))
    for (const [index, expectedRank] of [0, 0, 0, 0, 1, 2, 0, 0, 0].entries()) {
      expect(requests[index]?.referenceImages).toHaveLength(2)
      expect(requests[index]?.referenceImages?.[1]).toBe(productReferences[expectedRank])
      expect(requests[index]?.model).toBe('gpt-image-2')
    }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
})

it('keeps the parameter card with five blank rows at the artwork value column when facts are absent', async () => {
  const artwork = (await loadProductTemplate(root)).detail!.parameterPage!.artwork!
  const layout = layoutProductParameters(EMPTY_PRODUCT_PARAMETERS, 790, 730, true, artwork.layout)
  expect(layout).toEqual({ ok: true, rows: [
    { field: 'code', lines: [''], baseline: 273 },
    { field: 'brand', lines: [''], baseline: 316 },
    { field: 'name', lines: [''], baseline: 359 },
    { field: 'material', lines: [''], baseline: 402 },
    { field: 'size', lines: [''], baseline: 445 },
  ] })
})
