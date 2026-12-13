import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import { buildModelPrompt, computeTemplateManifest, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'
import type { ProductTemplate } from '../src/template.ts'
import { runImagesBranch } from '../src/images.ts'
import type { SourceMetric } from '../src/classify.ts'

const source = fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v1', import.meta.url))
let root: string | undefined
afterEach(async () => { if (root !== undefined) await rm(root, { recursive: true, force: true }) })

async function fixture(): Promise<{ folder: string; template: ProductTemplate }> {
  const folder = await mkdtemp(join(tmpdir(), 'dsh-slot-masters-'))
  root = folder
  await cp(source, folder, { recursive: true })
  const base = await loadProductTemplate(folder)
  const unbranded = { ...base }
  delete unbranded.brandMark
  const master = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#909090' } }).jpeg().toBuffer()
  await writeFile(join(folder, 'master.jpg'), master)
  await sharp({ create: { width: 100, height: 140, channels: 4, background: '#ffffff00' } })
    .composite([{ input: await sharp({ create: { width: 100, height: 10, channels: 3, background: '#ff0000' } }).png().toBuffer(), left: 0, top: 0 }])
    .png().toFile(join(folder, 'overlay.png'))
  const template: ProductTemplate = {
    ...unbranded, supportedRanges: ['images'],
    modelSlots: {
      '01': { framing: 'Front portrait.', master: { asset: 'master.jpg', role: 'person' }, photo: { left: 10, top: 20, width: 80, height: 80, background: '#ffffff', overlay: 'overlay.png' } },
      '02': { framing: 'Fabric spiral.', color: 'hero', master: { asset: 'master.jpg', role: 'pose' } },
      '03': { framing: 'New person.' },
    },
    detail: { ...base.detail!, slots: [['01', 100, 140, 'model'], ['02', 100, 140, 'model'], ['03', 100, 140, 'model'], ['07', 790, 681, 'fixed']] },
    fixedSlots: { '07': 'fixed-02.jpg' },
  }
  await save(folder, template)
  return { folder, template }
}

async function save(folder: string, template: ProductTemplate): Promise<void> {
  await writeFile(join(folder, 'template.json'), `${JSON.stringify(template, null, 2)}\n`)
  await writeFile(join(folder, 'manifest.json'), `${JSON.stringify(await computeTemplateManifest(folder), null, 2)}\n`)
}

it('loads master roles and rejects unverified assets, off-page photographs and wrong-size overlays', async () => {
  const { folder, template } = await fixture()
  const loaded = await loadProductTemplate(folder)
  expect(loaded.modelSlots).toEqual(template.modelSlots)
  await validateTemplateBundle(folder, template.version)
  const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8')) as { files: Record<string, unknown> }
  delete manifest.files['master.jpg']
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(manifest))
  await expect(validateTemplateBundle(folder, template.version)).rejects.toThrow('unverified template asset master.jpg')
  const slot = template.modelSlots['01']!
  await save(folder, { ...template, modelSlots: { ...template.modelSlots, '01': { ...slot, photo: { ...slot.photo!, left: 30 } } } })
  await expect(validateTemplateBundle(folder, template.version)).rejects.toThrow('photo area exceeds page 01')
  await save(folder, template)
  await writeFile(join(folder, 'overlay.png'), await sharp({ create: { width: 10, height: 10, channels: 4, background: '#00000000' } }).png().toBuffer())
  await save(folder, template)
  await expect(validateTemplateBundle(folder, template.version)).rejects.toThrow('overlay size differs from page 01')
})

it('rejects damaged and missing master files before generation', async () => {
  const { folder, template } = await fixture()
  await writeFile(join(folder, 'master.jpg'), 'not an image')
  await expect(validateTemplateBundle(folder, template.version)).rejects.toThrow()
  await save(folder, template)
  await expect(validateTemplateBundle(folder, template.version)).rejects.toThrow()
  await rm(join(folder, 'master.jpg'))
  await expect(validateTemplateBundle(folder, template.version)).rejects.toThrow()
})

it('validates person references and rejects missing, chained, self, fixed and master-conflicting sources', async () => {
  const { folder, template } = await fixture()
  const modelSlots = { ...template.modelSlots, '01': { framing: 'Same person.', identityFrom: '03' } }
  await save(folder, { ...template, modelSlots })
  expect((await loadProductTemplate(folder)).modelSlots['01']?.identityFrom).toBe('03')
  for (const identityFrom of ['99', '01', '07', '02']) {
    await save(folder, { ...template, modelSlots: { ...modelSlots, '01': { framing: 'Same person.', identityFrom } } })
    await expect(loadProductTemplate(folder)).rejects.toThrow('invalid identity source')
  }
  for (const change of [
    { ...modelSlots, '03': { framing: 'Chained.', identityFrom: '01' } },
    { ...modelSlots, '01': { ...template.modelSlots['01']!, identityFrom: '03' } },
    { ...modelSlots, '01': { ...modelSlots['01'], color: 'hero' as const } },
  ]) {
    await save(folder, { ...template, modelSlots: change })
    await expect(loadProductTemplate(folder)).rejects.toThrow('invalid identity source')
  }
})

it('validates the optional product-reference crop flag', async () => {
  const { folder, template } = await fixture()
  await save(folder, { ...template, modelSlots: {
    ...template.modelSlots, '02': { ...template.modelSlots['02']!, cropProductReferences: true },
  } })
  expect((await loadProductTemplate(folder)).modelSlots['02']?.cropProductReferences).toBe(true)
  const invalid = JSON.parse(await readFile(join(folder, 'template.json'), 'utf8')) as Record<string, unknown>
  const slots = invalid.modelSlots as Record<string, Record<string, unknown>>
  slots['02']!.cropProductReferences = 'yes'
  await writeFile(join(folder, 'template.json'), JSON.stringify(invalid))
  await expect(loadProductTemplate(folder)).rejects.toThrow()
})

it('separates the master role from product authority and retains product-first prompts without a master', async () => {
  const { template } = await fixture()
  expect(buildModelPrompt(template, '01', 0, 80, 80)).toContain('Product references start at image 2')
  expect(buildModelPrompt(template, '01', 0, 80, 80)).toContain('Preserve this person')
  expect(buildModelPrompt(template, '02', 0, 100, 140)).toContain('never a source of product colour')
  expect(buildModelPrompt(template, '03', 0, 100, 140)).toContain('Product references start at image 1')
  expect(buildModelPrompt(template, '03', 0, 100, 140)).not.toContain('Master reference')
})

it('puts the master first, distributes only portrait colours, preserves page layout and copies fixed bytes', async () => {
  const { folder, template } = await fixture()
  const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0.1, box: { left: 0, top: 0, width: 1, height: 1 } }
  const colors = await Promise.all(['#225588', '#88aa22'].map(async (background, rank) => {
    const file = join(folder, `product-${rank}.jpg`)
    await sharp({ create: { width: 80, height: 80, channels: 3, background } }).jpeg().toFile(file)
    const representative = { path: file, metric }
    return { rank, lab: metric.lab, representative, members: [representative, representative, representative, representative] }
  }))
  const data = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#225588' } }).jpeg().toBuffer()
  const ref = { attachmentId: AttachmentId('fixture'), mediaType: 'image/jpeg' as const, bytes: data.length, width: 80, height: 80 }
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => ({ cancel() {}, result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image: ref }], succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }) }))
  const input = {
    template, templateRoot: folder, baseName: 'scarf', stagingRoot: folder,
    classification: { colors, details: [], warnings: [] }, namedDetails: [],
    prepared: colors.map(color => ({ source: { path: color.representative.path, name: 'product.jpg', stem: 'product', size: 0, mtimeMs: 0, hash: '' }, master: color.representative.path, metric, foreground: data, skuForeground: data })),
    imageGeneration: { generate }, attachments: { async readImage() { return { ref, data } } },
    signal: new AbortController().signal, paidSlotConcurrency: 1,
  }
  const result = await runImagesBranch(input)
  expect(result.failedSlots).toEqual([])
  expect(result.records.map(record => [record.slot, record.colorRank])).toEqual([['01', 0], ['02', 0], ['03', 1], ['07', undefined]])
  const calls = generate.mock.calls
  expect(calls.map(([request]) => request.referenceImages?.length)).toEqual([4, 4, 3])
  const jpeg = await sharp(await readFile(join(folder, 'master.jpg'))).jpeg({ quality: 90 }).toBuffer()
  expect(calls[0]![0].referenceImages?.[0]).toBe(`data:image/jpeg;base64,${jpeg.toString('base64')}`)
  expect(calls[0]![0].aspectRatio).toBe('1:1')
  const page = sharp(await readFile(join(folder, 'images/scarf_01.jpg')))
  expect(await page.metadata()).toMatchObject({ width: 100, height: 140 })
  const { data: pixel } = await page.extract({ left: 50, top: 4, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true })
  expect(pixel[0]).toBeGreaterThan(240)
  expect(pixel[1]).toBeLessThan(20)
  expect(await readFile(join(folder, 'images/scarf_07.jpg'))).toEqual(await readFile(join(folder, 'fixed-02.jpg')))
  await runImagesBranch({ ...input, completed: result.records, onlySlots: ['01'] })
  expect(generate).toHaveBeenCalledTimes(3)
})

it('crops only opted-in original product references and keeps the full fringe', async () => {
  const { folder, template } = await fixture()
  const original = join(folder, 'original.jpg')
  const master = join(folder, 'product-master.jpg')
  const weave = Buffer.alloc(40 * 50 * 3)
  for (let y = 0; y < 50; y += 1) {
    for (let x = 0; x < 40; x += 1) {
      const thread = (x + y) % 4 < 2
      const offset = (y * 40 + x) * 3
      weave[offset] = thread ? 0xdd : 0x7a
      weave[offset + 1] = thread ? 0x52 : 0x24
      weave[offset + 2] = thread ? 0x35 : 0x15
    }
  }
  const body = await sharp(weave, { raw: { width: 40, height: 50, channels: 3 } }).png().toBuffer()
  const fringe = await sharp({ create: { width: 20, height: 8, channels: 3, background: '#111111' } }).png().toBuffer()
  const product = [{ input: body, left: 30, top: 22 }, { input: fringe, left: 40, top: 72 }]
  await sharp({ create: { width: 100, height: 100, channels: 3, background: '#11aa22' } })
    .composite(product).jpeg({ quality: 96, chromaSubsampling: '4:4:4' }).toFile(original)
  await sharp({ create: { width: 100, height: 100, channels: 3, background: '#ffffff' } })
    .composite(product).jpeg().toFile(master)
  const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.4, edgeRatio: 0.02,
    box: { left: 0.3, top: 0.22, width: 0.4, height: 0.58 } }
  const measured = { path: master, metric }
  const generated = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#dd2222' } }).jpeg().toBuffer()
  const ref = { attachmentId: AttachmentId('cropped-reference'), mediaType: 'image/jpeg' as const,
    bytes: generated.length, width: 80, height: 80 }
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => ({
    cancel() {}, result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image: ref }],
      succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }),
  }))
  const input = {
    template, templateRoot: folder, baseName: 'scarf', stagingRoot: folder,
    classification: { colors: [{ rank: 0, lab: metric.lab, representative: measured, members: [measured] }],
      details: [], warnings: [] }, namedDetails: [],
    prepared: [{ source: { path: original, name: 'original.jpg', stem: 'original', size: 0, mtimeMs: 0, hash: '' },
      master, metric, foreground: generated, skuForeground: generated }],
    imageGeneration: { generate }, attachments: { async readImage() { return { ref, data: generated } } },
    signal: new AbortController().signal, paidSlotConcurrency: 1, onlySlots: ['02'],
  }
  expect((await runImagesBranch(input)).records.map(record => record.slot)).toContain('02')
  expect((await runImagesBranch({ ...input, template: { ...template, modelSlots: {
    ...template.modelSlots, '02': { ...template.modelSlots['02']!, cropProductReferences: true },
  } } })).records.map(record => record.slot)).toContain('02')
  const references = generate.mock.calls.map(([request]) => request.referenceImages?.[1])
  expect(generate.mock.calls[1]![0].referenceImages?.[0]).toBe(generate.mock.calls[0]![0].referenceImages?.[0])
  const defaultJpeg = await sharp(await readFile(original)).jpeg({ quality: 90 }).toBuffer()
  expect(references[0]).toBe(`data:image/jpeg;base64,${defaultJpeg.toString('base64')}`)
  const croppedReference = references[1]
  if (typeof croppedReference !== 'string') throw new Error('cropped product reference is missing')
  const cropped = Buffer.from(croppedReference.replace('data:image/jpeg;base64,', ''), 'base64')
  const cropRect = { left: 26, top: 18, width: 48, height: 66 }
  const singlePass = await sharp(original).extract(cropRect).jpeg({ quality: 90 }).toBuffer()
  const doublePass = await sharp(await sharp(original).extract(cropRect).toBuffer()).jpeg({ quality: 90 }).toBuffer()
  expect(cropped).toEqual(singlePass)
  expect(cropped).not.toEqual(doublePass)
  expect(await sharp(cropped).metadata()).toMatchObject({ width: 48, height: 66 })
  const corner = await sharp(cropped).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer()
  expect(corner[1]).toBeGreaterThan(100)
  const fringePixel = await sharp(cropped).extract({ left: 24, top: 58, width: 1, height: 1 }).raw().toBuffer()
  expect(Math.max(...fringePixel)).toBeLessThan(70)
})

it('generates an identity source before its dependent and withholds the dependent when the source fails', async () => {
  const { folder, template } = await fixture()
  const next: ProductTemplate = {
    ...template,
    modelSlots: { ...template.modelSlots, '04': { framing: 'Same person later.', identityFrom: '03' } },
    detail: { ...template.detail!, slots: [...template.detail!.slots, ['04', 100, 140, 'model'] as const] },
  }
  await save(folder, next)
  const loaded = await loadProductTemplate(folder)
  expect(buildModelPrompt(loaded, '04', 0, 100, 140)).toContain('【人物一致性 · 参考图1】')
  const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0.1, box: { left: 0, top: 0, width: 1, height: 1 } }
  const file = join(folder, 'product-0.jpg')
  await sharp({ create: { width: 80, height: 80, channels: 3, background: '#225588' } }).jpeg().toFile(file)
  const representative = { path: file, metric }
  const data = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#225588' } }).jpeg().toBuffer()
  const ref = { attachmentId: AttachmentId('identity'), mediaType: 'image/jpeg' as const, bytes: data.length, width: 80, height: 80 }
  const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => ({
    cancel() {}, result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image: ref }],
      succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }),
  }))
  const input = {
    template: loaded, templateRoot: folder, baseName: 'scarf', stagingRoot: folder,
    classification: { colors: [{ rank: 0, lab: metric.lab, representative, members: [representative] }],
      details: [], warnings: [] }, namedDetails: [],
    prepared: [{ source: { path: file, name: 'product.jpg', stem: 'product', size: 0, mtimeMs: 0, hash: '' },
      master: file, metric, foreground: data, skuForeground: data }],
    imageGeneration: { generate }, attachments: { async readImage() { return { ref, data } } },
    signal: new AbortController().signal, paidSlotConcurrency: 1,
  }
  const result = await runImagesBranch(input)
  expect(result.failedSlots).toEqual([])
  const follower = generate.mock.calls.find(([request]) => request.prompt.includes('【人物一致性 · 参考图1】'))
  if (follower === undefined) throw new Error('identity follower was not generated')
  const sourceJpeg = await sharp(await readFile(join(folder, 'images/scarf_03.jpg'))).jpeg({ quality: 90 }).toBuffer()
  expect(follower[0].referenceImages?.[0]).toBe(`data:image/jpeg;base64,${sourceJpeg.toString('base64')}`)
  const before = generate.mock.calls.length
  const retried = await runImagesBranch({
    ...input, completed: result.records.filter(record => record.slot !== '04'), onlySlots: ['04'],
  })
  expect(retried.failedSlots).toEqual([])
  expect(generate.mock.calls.length - before).toBe(1)
  const failing = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => { throw new Error('vendor down') })
  const failed = await runImagesBranch({
    ...input, imageGeneration: { generate: failing }, baseName: 'failed-scarf', onlySlots: ['03', '04'],
  })
  expect(failing).toHaveBeenCalledTimes(3)
  expect(failed.failedSlots).toContainEqual({
    slot: '04', reason: 'person reference page 03 is incomplete; retry it with this page',
  })
})
