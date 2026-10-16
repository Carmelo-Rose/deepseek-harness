import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import { TemplateAuthoringStore, readTemplateWorkbook, type CreateTemplateDraft } from '../src/template-authoring.ts'
import { computeTemplateManifest, listProductTemplates, loadProductTemplate,
  TemplateAcceptanceMismatchError, validateTemplateBundle } from '../src/template.ts'
import { runImagesBranch } from '../src/images.ts'
import type { SourceMetric } from '../src/classify.ts'
import { handleTemplateAuthoringHttp, PRODUCT_TEMPLATE_ASSET_PATH } from '../src/template-authoring-http.ts'

const token = 'internal-review-fixture'
const roots: string[] = []
const priorReviewer = process.env['DSH_TEMPLATE_TEST_REVIEWER']
afterEach(async () => {
  if (priorReviewer === undefined) delete process.env['DSH_TEMPLATE_TEST_REVIEWER']
  else process.env['DSH_TEMPLATE_TEST_REVIEWER'] = priorReviewer
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

const input: CreateTemplateDraft = {
  name: { zh: '围巾固定母版', en: 'Fixed scarf pages' },
  description: { zh: '逐页复刻', en: 'Page matched' },
  brand: { id: 'sample', zh: '样例', en: 'Sample', order: 0 },
  category: { id: 'scarf', zh: '围巾', en: 'Scarf', order: 0 },
  photography: '保持原页人物、围法、文字与光线', pageCount: 9,
}
const checks = { pose: true, edges: true, text: true, logo: true, claims: true }
const submission = { pageCount: true, order: true, dimensions: true, textAndLogo: true, replacementRegions: true }

async function setup(limit = 18): Promise<{ store: TemplateAuthoringStore; published: string }> {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-template-authoring-'))
  roots.push(root)
  process.env['DSH_TEMPLATE_TEST_REVIEWER'] = token
  return { store: new TemplateAuthoringStore({ draftsRoot: path.join(root, 'drafts'),
    publishedRoot: path.join(root, 'published'), maxPaidSubmissions: limit,
    reviewerTokenEnv: 'DSH_TEMPLATE_TEST_REVIEWER' }), published: path.join(root, 'published') }
}

async function image(color: string): Promise<Buffer> {
  return await sharp({ create: { width: 40, height: 48, channels: 3, background: color } }).png().toBuffer()
}

async function mask(): Promise<Buffer> {
  const pixels = Buffer.alloc(40 * 48 * 4)
  for (let y = 8; y < 40; y += 1) for (let x = 8; x < 32; x += 1) pixels.fill(255, (y * 40 + x) * 4, (y * 40 + x + 1) * 4)
  return await sharp(pixels, { raw: { width: 40, height: 48, channels: 4 } }).png().toBuffer()
}

async function uploadPages(store: TemplateAuthoringStore, id: string, count: number): Promise<void> {
  await store.saveAsset(id, 'sample', await image('#3344aa'))
  for (let number = 1; number <= count; number += 1) {
    const slot = String(number).padStart(2, '0')
    await store.saveAsset(id, 'source', await image('#e5d8c0'), slot)
  }
  await store.submit({ id, expectedRevision: (await store.get(id)).revision, confirmed: submission })
  for (let number = 1; number <= count; number += 1) {
    const slot = String(number).padStart(2, '0')
    await store.saveMask(id, slot, await mask(), token)
  }
}

it('keeps nine pages private until every real preview and edge check passes, then publishes immutable bytes', async () => {
  const { store, published } = await setup()
  const draft = await store.create(input)
  expect(draft.pages.map(page => page.slot)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09'])
  await uploadPages(store, draft.id, 9)
  for (const page of draft.pages) {
    const request = await store.preparePreview(draft.id, page.slot)
    expect(request.referenceImages).toHaveLength(2)
    await store.completePreview(draft.id, page.slot, await image('#aabbcc'))
    await store.review(draft.id, page.slot, page.slot !== '09', '核对边缘', checks, token)
  }
  await expect(store.publish(draft.id, token)).rejects.toThrow('every page')
  expect(await listProductTemplates(published).catch(() => [])).toEqual([])
  const preview = await readFile(path.join(store.draftFolder(draft.id), 'preview-09.png'))
  const original = await sharp(await store.asset(draft.id, 'source-09.png')).raw().toBuffer()
  const rendered = await sharp(preview).raw().toBuffer()
  expect(rendered.subarray(0, 3)).toEqual(original.subarray(0, 3))
  await store.review(draft.id, '09', true, '缺口已放大复核', checks, token)
  const source09 = path.join(store.draftFolder(draft.id), 'source-09.png')
  const approvedSource = await readFile(source09)
  await writeFile(source09, await image('#224466'))
  await expect(store.publish(draft.id, token)).rejects.toThrow('reviewed assets changed on page 09')
  await writeFile(source09, approvedSource)
  const publishedDraft = await store.publish(draft.id, token)
  expect(publishedDraft.status).toBe('published')
  expect((await listProductTemplates(published)).map(row => row.workflowId)).toEqual([draft.workflowId])
  await validateTemplateBundle(path.join(published, draft.workflowId), draft.workflowId)
  await expect(store.saveAsset(draft.id, 'sample', await image('#ffffff'))).rejects.toThrow('not editable')
})

it('limits paid submissions before the model call and requires internal review authorization', async () => {
  const { store } = await setup(1)
  const draft = await store.create({ ...input, pageCount: 1 })
  await store.saveAsset(draft.id, 'source', await image('#abcdef'), '01')
  await store.saveAsset(draft.id, 'sample', await image('#123456'))
  const before = await store.get(draft.id)
  const firstPage = before.pages[0]
  if (firstPage === undefined) throw new Error('fixture has no first page')
  await store.update({ id: draft.id, expectedRevision: before.revision, name: before.name,
    description: before.description, brand: before.brand, category: before.category,
    photography: before.photography, pages: [{ slot: '01', framing: firstPage.framing,
      lockedRects: [{ left: 10, top: 10, width: 4, height: 4 }] }] })
  await expect(store.submit({ id: draft.id, expectedRevision: (await store.get(draft.id)).revision,
    confirmed: { ...submission, textAndLogo: false } })).rejects.toThrow()
  await store.submit({ id: draft.id, expectedRevision: (await store.get(draft.id)).revision, confirmed: submission })
  await expect(store.saveMask(draft.id, '01', await mask(), 'wrong')).rejects.toThrow('authorization failed')
  await store.saveMask(draft.id, '01', await mask(), token)
  const savedMask = await sharp(await store.asset(draft.id, 'mask-01.png')).greyscale().raw().toBuffer()
  expect(savedMask[10 * 40 + 10]).toBe(0)
  expect(savedMask[20 * 40 + 20]).toBe(255)
  await store.preparePreview(draft.id, '01')
  await store.completePreview(draft.id, '01', null)
  await store.resumeEditing(draft.id)
  await expect(store.preparePreview(draft.id, '01')).rejects.toThrow('limit reached')
  expect((await store.get(draft.id)).paidSubmissions).toBe(1)
  const expanded = new TemplateAuthoringStore({ ...store.config, maxPaidSubmissions: 2 })
  expect((await expanded.get(draft.id)).paidLimit).toBe(2)
  await expanded.preparePreview(draft.id, '01')
})

it('retains the prior bundle and restores it to the shelf after a replacement', async () => {
  const { store, published } = await setup()
  const first = await store.create({ ...input, pageCount: 1 })
  await uploadPages(store, first.id, 1)
  await store.preparePreview(first.id, '01')
  await store.completePreview(first.id, '01', await image('#556677'))
  await store.review(first.id, '01', true, '', checks, token)
  await store.publish(first.id, token)
  const next = await store.create({ ...input, pageCount: 1, replacesWorkflowId: first.workflowId })
  await uploadPages(store, next.id, 1)
  await store.preparePreview(next.id, '01')
  await store.completePreview(next.id, '01', await image('#8899aa'))
  await store.review(next.id, '01', true, '', checks, token)
  await store.publish(next.id, token)
  expect((await listProductTemplates(published)).map(row => row.workflowId)).toEqual([next.workflowId])
  await validateTemplateBundle(path.join(published, first.workflowId), first.workflowId)
  const third = await store.create({ ...input, pageCount: 1, replacesWorkflowId: next.workflowId })
  await uploadPages(store, third.id, 1)
  await store.preparePreview(third.id, '01')
  await store.completePreview(third.id, '01', await image('#bbaa99'))
  await store.review(third.id, '01', true, '', checks, token)
  await store.publish(third.id, token)
  expect((await listProductTemplates(published)).map(row => row.workflowId)).toEqual([third.workflowId])
  await store.rollback(first.workflowId, token)
  expect((await listProductTemplates(published)).map(row => row.workflowId)).toEqual([first.workflowId])
})

it('delivers a PNG whose fixed page pixels survive the normal product generation path', async () => {
  const { store, published } = await setup()
  const draft = await store.create({ ...input, pageCount: 1 })
  await uploadPages(store, draft.id, 1)
  await store.preparePreview(draft.id, '01')
  await store.completePreview(draft.id, '01', await image('#556677'))
  await store.review(draft.id, '01', true, '', checks, token)
  await store.publish(draft.id, token)
  const templateRoot = path.join(published, draft.workflowId)
  const template = await loadProductTemplate(templateRoot)
  const sample = path.join(store.draftFolder(draft.id), 'sample.png')
  const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0.1,
    box: { left: 0, top: 0, width: 1, height: 1 } }
  const representative = { path: sample, metric }
  const ref = { attachmentId: AttachmentId('managed-result'), mediaType: 'image/png' as const,
    bytes: 1, width: 40, height: 48 }
  const generated = await image('#994455')
  const imageGeneration = { generate(_request: ImageGenerationRequest): ImageGenerationRun {
    return { cancel() {}, result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image: ref }],
      succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }) }
  } }
  const stagingRoot = path.join(store.draftFolder(draft.id), 'runtime')
  const result = await runImagesBranch({
    classification: { colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }],
      details: [], warnings: [] },
    prepared: [{ source: { path: sample, name: 'sample.png', stem: 'sample', size: 0, mtimeMs: 0, hash: '' },
      master: sample, metric, foreground: generated, skuForeground: generated }],
    namedDetails: [], template, templateRoot, baseName: 'sample', stagingRoot,
    imageGeneration, attachments: { async readImage() { return { ref, data: generated } } },
    signal: new AbortController().signal, paidSlotConcurrency: 1,
  })
  expect(result.failedSlots).toEqual([])
  const output = await readFile(path.join(stagingRoot, 'images', 'sample_01.png'))
  expect((await sharp(output).metadata()).format).toBe('png')
  const source = await sharp(await store.asset(draft.id, 'source-01.png')).raw().toBuffer()
  const pixels = await sharp(output).raw().toBuffer()
  expect(pixels.subarray(0, 3)).toEqual(source.subarray(0, 3))
})

it('rolls back a failed shelf-index update without exposing the copied bundle', async () => {
  const { store, published } = await setup()
  const draft = await store.create({ ...input, pageCount: 1 })
  await uploadPages(store, draft.id, 1)
  await store.preparePreview(draft.id, '01')
  await store.completePreview(draft.id, '01', await image('#556677'))
  await store.review(draft.id, '01', true, '', checks, token)
  const originalActivation: unknown = Reflect.get(store, 'activate')
  try {
    Reflect.set(store, 'activate', async () => { throw new Error('index write failed') })
    await expect(store.publish(draft.id, token)).rejects.toThrow()
  } finally {
    Reflect.set(store, 'activate', originalActivation)
  }
  expect((await store.get(draft.id)).status).toBe('review')
  await expect(stat(path.join(published, draft.workflowId))).rejects.toMatchObject({ code: 'ENOENT' })
  await store.publish(draft.id, token)
  expect((await listProductTemplates(published)).map(row => row.workflowId)).toEqual([draft.workflowId])
})

it('rejects reviewer actions at the HTTP endpoint without the internal key', async () => {
  const { store } = await setup()
  const draft = await store.create({ ...input, pageCount: 1 })
  await uploadPages(store, draft.id, 1)
  await store.preparePreview(draft.id, '01')
  await store.completePreview(draft.id, '01', await image('#556677'))
  const url = `http://localhost${PRODUCT_TEMPLATE_ASSET_PATH}?${new URLSearchParams({ id: draft.id, action: 'review' })}`
  const body = JSON.stringify({ slot: '01', passed: true, note: '', checks })
  const denied = await handleTemplateAuthoringHttp(store, new Request(url,
    { method: 'POST', headers: { 'x-product-template-reviewer': 'wrong' }, body }), 25 * 1024 * 1024)
  expect(denied.status).toBe(400)
  expect((await store.get(draft.id)).pages[0]?.review).toBe('pending')
  const accepted = await handleTemplateAuthoringHttp(store, new Request(url,
    { method: 'POST', headers: { 'x-product-template-reviewer': token }, body }), 25 * 1024 * 1024)
  expect(accepted.status).toBe(200)
  expect((await store.get(draft.id)).pages[0]?.review).toBe('passed')
  const oversized = await handleTemplateAuthoringHttp(store,
    new Request(`http://localhost${PRODUCT_TEMPLATE_ASSET_PATH}?action=prefill`,
      { method: 'POST', body: new Uint8Array(10) }), 5)
  expect(oversized.status).toBe(413)
})

it('holds a template accepted with another model off the shelf while allowing a new reviewed version', async () => {
  const { store, published } = await setup()
  const first = await store.create({ ...input, pageCount: 1 })
  await uploadPages(store, first.id, 1)
  await store.preparePreview(first.id, '01')
  await store.completePreview(first.id, '01', await image('#556677'))
  await store.review(first.id, '01', true, '', checks, token)
  await store.publish(first.id, token)
  const folder = path.join(published, first.workflowId)
  const old = JSON.parse(await readFile(path.join(folder, 'template.json'), 'utf8')) as Record<string, unknown>
  await writeFile(path.join(folder, 'template.json'), JSON.stringify({ ...old, approvedModel: 'retired-image-model' }))
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify(await computeTemplateManifest(folder)))
  await expect(validateTemplateBundle(folder, first.workflowId)).rejects.toBeInstanceOf(TemplateAcceptanceMismatchError)
  expect(await listProductTemplates(published)).toEqual([])
  const replacement = await store.create({ ...input, pageCount: 1, replacesWorkflowId: first.workflowId })
  expect(replacement.replacesWorkflowId).toBe(first.workflowId)
})

it('extracts labeled workbook suggestions without treating them as a submitted template', async () => {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('模板信息')
  sheet.addRow(['模板中文名', '九页围巾'])
  sheet.addRow(['页数', 9])
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer())
  const result = await readTemplateWorkbook(bytes)
  expect(result.fields['模板中文名']).toBe('九页围巾')
  expect(result.fields['页数']).toBe('9')
  expect(result.hints).toHaveLength(2)
  const { store } = await setup()
  const draft = await store.create({ ...input, pageCount: 1 })
  await expect(store.saveAsset(draft.id, 'workbook', Buffer.from('PKbroken'))).rejects.toThrow('readable XLSX')
  expect((await store.get(draft.id)).workbookReady).toBe(false)
  await expect(store.asset(draft.id, 'source.xlsx')).rejects.toMatchObject({ code: 'ENOENT' })
}, 15_000)
