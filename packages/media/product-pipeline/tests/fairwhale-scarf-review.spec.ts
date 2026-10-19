import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { assertFixedPixels, parameterValueAreas } from '../src/fixed-pixels.ts'
import { runImagesBranch } from '../src/images.ts'
import { EMPTY_PRODUCT_PARAMETERS, layoutProductParameters } from '../src/parameters.ts'
import { masterReferenceFrame, nearestAspectRatio } from '../src/reference-frame.ts'
import { buildModelPrompt, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'
import { bootProductStorage } from './fixtures/storage-composition.ts'

const catalog = fileURLToPath(new URL('../../../../examples/product-template-review/templates/', import.meta.url))
const workflowId = 'scarf-fairwhale-v1'
const bundle = join(catalog, workflowId)
const heights = [1223, 1085, 1084, 1328, 1196, 1052, 850, 865, 730]

it('blends jaw and ear contact areas while retaining the fixed page artwork', async () => {
  for (const [id, x, top, bottom] of [
    ['02', 500, 190, 310],
    ['04', 385, 300, 445],
    ['05', 360, 220, 329],
  ] as const) {
    const overlay = await sharp(join(bundle, `overlay-${id}.png`)).ensureAlpha().raw().toBuffer()
    const alpha = Array.from({ length: bottom - top }, (_, row) => overlay[((top + row) * 790 + x) * 4 + 3]!)
    expect(alpha.some(value => value > 0 && value < 255)).toBe(true)
    expect(Math.max(...alpha.slice(1).map((value, row) => Math.abs(value - alpha[row]!)))).toBeLessThan(20)
    const source = await sharp(join(bundle, `source-${id}.png`)).ensureAlpha().raw().toBuffer()
    expect(overlay.subarray(0, 790 * 120 * 4)).toEqual(source.subarray(0, 790 * 120 * 4))
    if (id === '02') {
      for (let y = 350; y < 530; y += 1) {
        const start = y * 790 * 4
        expect(overlay.subarray(start, start + 315 * 4)).toEqual(source.subarray(start, start + 315 * 4))
      }
    }
  }
})

it('offers the unsigned scarf only through an isolated Host review and keeps all five blank fields', async () => {
  await expect(validateTemplateBundle(bundle, workflowId)).rejects.toThrow('acceptance metadata is missing')
  await validateTemplateBundle(bundle, workflowId, { allowCandidate: true })
  const root = await mkdtemp(join(tmpdir(), 'dsh-fairwhale-scarf-'))
  const resources: { ctx?: Awaited<ReturnType<typeof bootProductStorage>> } = {}
  onTestFinished(async () => {
    try { await resources.ctx?.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
  })
  const ctx = await bootProductStorage(root, { sourceRoot: join(root, 'source'), detailRoot: join(root, 'detail'),
    templatesDir: catalog, templateReview: { workflowId, campaignId: 'scarf-test', paidLimit: 43, priorPaidSubmissions: 27 } })
  resources.ctx = ctx
  const listed = await ctx.productPipeline.listTemplates({})
  expect(listed.ok, JSON.stringify(listed)).toBe(true)
  if (!listed.ok) throw new Error('expected private scarf catalog')
  expect(listed.value.templates).toMatchObject([{ workflowId, name: { zh: '马克华菲·围巾（待验收）' },
    release: 'beta', paidCount: 8, informationCount: 1, supportedRanges: ['images'], parameterPage: { alwaysPresent: true } }])
  const samples = listed.value.templates[0]?.previews
  expect(samples).toHaveLength(8)
  for (const [index, url] of (samples ?? []).entries()) {
    const name = `preview-${String(index + 1).padStart(2, '0')}.jpg`
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64').equals(await readFile(join(bundle, name)))).toBe(true)
  }
  expect(await readdir(fileURLToPath(new URL('../templates/', import.meta.url)))).not.toContain(workflowId)
  const template = await loadProductTemplate(bundle)
  expect(template.detail?.slots).toEqual(heights.map((height, index) =>
    [String(index + 1).padStart(2, '0'), 790, height, index === 8 ? 'parameters' : 'model']))
  const layout = template.detail?.parameterPage?.artwork?.layout
  if (layout === undefined) throw new Error('expected fixed parameter artwork')
  for (const parameters of [EMPTY_PRODUCT_PARAMETERS, { ...EMPTY_PRODUCT_PARAMETERS, code: 'TEST-SCARF' }]) {
    const placed = layoutProductParameters(parameters, 790, 730, true, layout)
    expect(placed.ok).toBe(true)
    if (placed.ok) expect(placed.rows).toHaveLength(5)
  }
  expect(layoutProductParameters({ ...EMPTY_PRODUCT_PARAMETERS, material: '长'.repeat(30) }, 790, 730, true, layout).ok).toBe(false)
  const prompts = Object.entries(template.modelSlots).map(([id, slot]) => {
    expect(slot.master?.padToAspectRatio).toBe(true)
    const size = template.detail!.slots.find(page => page[0] === id)!
    return `PAGE ${id}\n${buildModelPrompt(template, id, 0, size[1], size[2])}`
  }).join('\n\n') + '\n'
  await expect(prompts).toMatchFileSnapshot('./expected/scarf-fairwhale-review-prompts.expected.txt')
})

it('composes all nine PNG pages with padded references, original fixed pixels and a blank parameter card', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-fairwhale-compose-'))
  onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
  const template = await loadProductTemplate(bundle)
  const images = new Map<string, { ref: ImageAttachmentRef; data: Buffer }>()
  const requests: ImageGenerationRequest[] = []
  const generate = (request: ImageGenerationRequest): ImageGenerationRun => {
    requests.push(request)
    const reference = request.referenceImages?.[0]
    if (typeof reference !== 'string' || !reference.startsWith('data:image/')) throw new Error('expected actual padded master')
    const data = Buffer.from(reference.slice(reference.indexOf(',') + 1), 'base64')
    const attachmentId = AttachmentId(`scarf-master-${requests.length}`)
    const height = heights[requests.length - 1]!
    const frame = masterReferenceFrame(790, height, nearestAspectRatio(790, height))
    const ref: ImageAttachmentRef = { attachmentId, mediaType: 'image/jpeg', bytes: data.length,
      width: frame.width, height: frame.height }
    images.set(attachmentId, { ref, data })
    return { cancel() {}, result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image: ref }],
      succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }) }
  }
  const metric = { lab: [50, 0, 0] as const, coverage: 1, edgeRatio: 0, box: { left: 0, top: 0, width: 1, height: 1 } }
  const product = join(bundle, 'source-06.png')
  const result = await runImagesBranch({ template, templateRoot: bundle, stagingRoot: root, baseName: 'SCARF',
    classification: { colors: [{ rank: 0, lab: metric.lab,
      members: [{ path: product, metric }], representative: { path: product, metric } }],
    details: [], warnings: [] }, namedDetails: [],
    prepared: [{ source: { path: product, name: 'scarf.png', stem: 'scarf', size: 0, mtimeMs: 0, hash: '' },
      master: product, metric, foreground: await readFile(product), skuForeground: await readFile(product) }],
    imageGeneration: { generate }, attachments: { async readImage(ref) {
      const image = images.get(ref.attachmentId)
      if (image === undefined) throw new Error('missing composed test image')
      return image
    } }, signal: new AbortController().signal, paidSlotConcurrency: 1, parameters: EMPTY_PRODUCT_PARAMETERS })
  expect(result.failedSlots).toEqual([])
  expect(result.records).toHaveLength(9)
  expect(requests).toHaveLength(8)
  for (const [index, height] of heights.entries()) {
    const id = String(index + 1).padStart(2, '0')
    const output = await readFile(join(root, 'images', `SCARF_${id}.png`))
    expect(await sharp(output).metadata()).toMatchObject({ format: 'png', width: 790, height })
    if (id === '09') {
      expect(await sharp(output).ensureAlpha().raw().toBuffer())
        .toEqual(await sharp(await readFile(join(bundle, 'parameter-09.png'))).ensureAlpha().raw().toBuffer())
      await assertFixedPixels(await readFile(join(bundle, 'source-09.png')), output,
        parameterValueAreas(template.detail!.parameterPage!.artwork!.layout, 790), id)
    } else {
      const { data: overlay } = await sharp(join(bundle, `overlay-${id}.png`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      const source = await sharp(join(bundle, `source-${id}.png`)).ensureAlpha().raw().toBuffer()
      const actual = await sharp(output).ensureAlpha().raw().toBuffer()
      for (let offset = 0; offset < overlay.length; offset += 4) {
        if (overlay[offset + 3] !== 255) continue
        if (!source.subarray(offset, offset + 4).equals(actual.subarray(offset, offset + 4))) {
          throw new Error(`page ${id} changed a fixed pixel at ${offset / 4}`)
        }
      }
    }
  }
}, Math.max(30_000, Number(process.env['DSH_COVERAGE_TEST_TIMEOUT_MS'] ?? 0)))
