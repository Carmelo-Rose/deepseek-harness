import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import { masterReferenceFrame, nearestAspectRatio, padMasterReference, restoreMasterPage } from '../src/reference-frame.ts'
import { buildModelPrompt, computeTemplateManifest, loadProductTemplate, PRODUCT_DETAIL_MODEL, validateTemplateBundle } from '../src/template.ts'
import type { ProductTemplate } from '../src/template.ts'
import { runImagesBranch } from '../src/images.ts'
import { assertFixedPixels } from '../src/fixed-pixels.ts'
import type { SourceMetric } from '../src/classify.ts'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

async function image(width: number, height: number, background: string): Promise<Buffer> {
  return await sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()
}

it('centres an unscaled page inside its selected ratio, keeping odd padding on the bottom or right', () => {
  expect(nearestAspectRatio(790, 1226)).toBe('9:16')
  expect(masterReferenceFrame(790, 1226, '9:16')).toEqual({ width: 790, height: 1405, aspectRatio: '9:16',
    page: { left: 0, top: 89, width: 790, height: 1226 } })
  expect(masterReferenceFrame(1226, 790, '16:9')).toEqual({ width: 1405, height: 790, aspectRatio: '16:9',
    page: { left: 89, top: 0, width: 1226, height: 790 } })
  expect(masterReferenceFrame(80, 60, '4:3')).toMatchObject({ width: 80, height: 60, page: { left: 0, top: 0 } })
})

it('pads and restores every page pixel without stretching it or losing the page edges', async () => {
  const pixels = Buffer.alloc(79 * 122 * 3)
  for (let y = 0; y < 122; y += 1) {
    for (let x = 0; x < 79; x += 1) {
      const offset = (y * 79 + x) * 3
      pixels[offset] = (x * 7) % 255
      pixels[offset + 1] = (y * 11) % 255
      pixels[offset + 2] = (x + y) % 255
    }
  }
  const source = await sharp(pixels, { raw: { width: 79, height: 122, channels: 3 } }).png().toBuffer()
  for (const ratio of ['9:16', '1:1'] as const) {
    const frame = masterReferenceFrame(79, 122, ratio)
    const padded = await padMasterReference(source, frame)
    expect(await sharp(padded).metadata()).toMatchObject({ width: frame.width, height: frame.height, format: 'png' })
    expect(await sharp(padded).extract(frame.page).raw().toBuffer()).toEqual(pixels)
    const restored = await restoreMasterPage(padded, frame)
    expect(await sharp(restored).metadata()).toMatchObject({ width: 79, height: 122, format: 'png' })
    expect(await sharp(restored).raw().toBuffer()).toEqual(pixels)
    const padding = await sharp(padded).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer()
    expect([...padding]).toEqual([255, 255, 255])
  }
})

it('allows vendor rounding within one pixel and rejects invalid pages, masters and returned ratios', async () => {
  for (const [width, height] of [[0, 10], [-1, 10], [10, 1.5], [NaN, 10], [10, Infinity]]) {
    await expect(async () => masterReferenceFrame(width!, height!, '9:16')).rejects.toThrow('positive integers')
  }
  const frame = masterReferenceFrame(79, 122, '9:16')
  const exact = await image(80, 60, '#336699')
  const exactFrame = masterReferenceFrame(80, 60, '4:3')
  expect(await sharp(await padMasterReference(exact, exactFrame)).raw().toBuffer()).toEqual(await sharp(exact).raw().toBuffer())
  await expect(padMasterReference(await image(78, 122, '#000000'), frame)).rejects.toThrow('master size differs')
  for (const width of [940, 941]) {
    const restored = await restoreMasterPage(await image(width, 1672, '#336699'), frame)
    expect(await sharp(restored).metadata()).toMatchObject({ width: 79, height: 122 })
  }
  await expect(restoreMasterPage(await image(200, 100, '#000000'), frame)).rejects.toThrow('generated image ratio differs')
})

it('keeps omitted and false flags byte-identical and describes the full padded canvas only when enabled', async () => {
  const template = await loadProductTemplate(fileURLToPath(new URL('../templates/scarf-universal-v1/', import.meta.url)))
  const original = template.modelSlots['01']!
  const legacy = buildModelPrompt(template, '01', 0, 790, 1226)
  const disabled: ProductTemplate = { ...template, modelSlots: { ...template.modelSlots,
    '01': { ...original, master: { ...original.master!, padToAspectRatio: false } } } }
  expect(buildModelPrompt(disabled, '01', 0, 790, 1226)).toBe(legacy)
  const enabled: ProductTemplate = { ...template, modelSlots: { ...template.modelSlots,
    '01': { ...original, master: { ...original.master!, padToAspectRatio: true } } } }
  const prompt = buildModelPrompt(enabled, '01', 0, 790, 1226)
  expect(prompt).toContain('790x1405 canvas with white padding')
  expect(prompt).toContain('page starts at x=0, y=89')
  expect(prompt).toContain('Output ratio 9:16.')
  expect(prompt).toContain('Do not crop padding, rearrange the page')
  expect(prompt).not.toContain('Output ratio 790:1226.')
})

it.each([false, true])('pads only the master and restores fixed PNG pixels with product cropping %s', async (cropProductReferences) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-reference-frame-'))
  roots.push(root)
  const base = await loadProductTemplate(fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v1/', import.meta.url)))
  const unbranded = { ...base }
  delete unbranded.brandMark
  const detail = { ...base.detail! }
  delete detail.careAsset
  delete detail.careHeight
  const source = await image(79, 122, '#557799')
  const changedArea = { left: 15, top: 20, width: 30, height: 40 }
  const generatedPage = await sharp(source).composite([{ input: await image(30, 40, '#aa2255'), left: 15, top: 20 }]).png().toBuffer()
  const overlayPixels = await sharp(source).ensureAlpha().raw().toBuffer()
  for (let y = changedArea.top; y < changedArea.top + changedArea.height; y += 1) {
    for (let x = changedArea.left; x < changedArea.left + changedArea.width; x += 1) overlayPixels[(y * 79 + x) * 4 + 3] = 0
  }
  const overlay = await sharp(overlayPixels, { raw: { width: 79, height: 122, channels: 4 } }).png().toBuffer()
  const product = await image(100, 100, '#aa2255')
  await writeFile(join(root, 'source-01.png'), source)
  await writeFile(join(root, 'master.png'), source)
  await writeFile(join(root, 'mask-01.png'), await image(79, 122, '#ffffff'))
  await writeFile(join(root, 'overlay.png'), overlay)
  await writeFile(join(root, 'product.png'), product)
  const template: ProductTemplate = { ...unbranded, version: 'reference-frame-v1', supportedRanges: ['images'], fixedSlots: {},
    modelSlots: { '01': { framing: 'Keep every object in place.', cropProductReferences,
      master: { asset: 'master.png', role: 'pose', padToAspectRatio: true },
      photo: { left: 0, top: 0, width: 79, height: 122, fit: 'cover', background: '#ffffff', overlay: 'overlay.png' } } },
    detail: { ...detail, outputFormat: 'png', preview: 'source-01.png', slots: [['01', 79, 122, 'model']],
      frame: { margin: 0, background: '#ffffff' } }, approvedModel: PRODUCT_DETAIL_MODEL,
  }
  const accepted = { ...template, approvedPromptHashes: { '01': createPromptHash(template) } }
  await writeFile(join(root, 'template.json'), JSON.stringify(accepted) + '\n')
  await writeFile(join(root, 'manifest.json'), JSON.stringify(await computeTemplateManifest(root)) + '\n')
  expect((await loadProductTemplate(root)).modelSlots['01']?.master?.padToAspectRatio).toBe(true)
  await validateTemplateBundle(root, template.version)
  const frame = masterReferenceFrame(79, 122, '9:16')
  const generated = await padMasterReference(generatedPage, frame)
  const ref = { attachmentId: AttachmentId('padded-master-result'), mediaType: 'image/png' as const,
    bytes: generated.length, width: frame.width, height: frame.height }
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => ({ cancel() {},
    result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image: ref }],
      succeeded: 1, failed: 0, stopped: false, model: PRODUCT_DETAIL_MODEL }) }))
  const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0,
    box: { left: 0.3, top: 0.2, width: 0.4, height: 0.5 } }
  const master = join(root, 'product.png')
  const representative = { path: master, metric }
  const input = { template: accepted, templateRoot: root, stagingRoot: root, baseName: 'hat',
    classification: { colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }], details: [], warnings: [] },
    namedDetails: [], prepared: [{ source: { path: master, name: 'product.png', stem: 'product', size: 0, mtimeMs: 0, hash: '' },
      master, metric, foreground: product, skuForeground: product }], imageGeneration: { generate },
    attachments: { async readImage() { return { ref, data: generated } } }, signal: new AbortController().signal, paidSlotConcurrency: 1 }
  expect((await runImagesBranch(input)).failedSlots).toEqual([])
  const request = generate.mock.calls[0]![0]
  expect(request.aspectRatio).toBe('9:16')
  const paddedData = request.referenceImages?.[0]
  if (typeof paddedData !== 'string') throw new Error('expected a master data URL')
  const paddedReference = Buffer.from(paddedData.split(',')[1]!, 'base64')
  expect(await sharp(paddedReference).metadata()).toMatchObject({ width: 79, height: 141 })
  const productImage = sharp(product)
  const expectedProduct = await (cropProductReferences
    ? productImage.extract({ left: 26, top: 16, width: 48, height: 58 }) : productImage).jpeg({ quality: 90 }).toBuffer()
  expect(request.referenceImages?.[1]).toBe(`data:image/jpeg;base64,${expectedProduct.toString('base64')}`)
  const output = await readFile(join(root, 'images/hat_01.png'))
  expect(await sharp(output).metadata()).toMatchObject({ width: 79, height: 122, format: 'png' })
  await assertFixedPixels(source, output, [changedArea], '01')
  expect(await sharp(output).removeAlpha().raw().toBuffer()).toEqual(await sharp(generatedPage).removeAlpha().raw().toBuffer())
  const legacy: ProductTemplate = { ...accepted, modelSlots: { '01': { ...accepted.modelSlots['01']!,
    master: { asset: 'master.png', role: 'pose' } } } }
  await runImagesBranch({ ...input, template: legacy, baseName: 'legacy' })
  const oldData = generate.mock.calls[1]![0].referenceImages?.[0]
  if (typeof oldData !== 'string') throw new Error('expected a legacy master data URL')
  const oldReference = Buffer.from(oldData.split(',')[1]!, 'base64')
  expect(await sharp(oldReference).metadata()).toMatchObject({ width: 79, height: 122 })
  await writeFile(join(root, 'master.png'), product)
  await writeFile(join(root, 'manifest.json'), JSON.stringify(await computeTemplateManifest(root)) + '\n')
  await expect(validateTemplateBundle(root, template.version)).rejects.toThrow('master size differs from page 01')
})

function createPromptHash(template: ProductTemplate): string {
  return createHash('sha256').update(buildModelPrompt(template, '01', 0, 79, 122)).digest('hex')
}
