import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import type { SourceMetric } from '../src/classify.ts'
import { runImagesBranch } from '../src/images.ts'
import { buildModelPrompt, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const templateRoot = fileURLToPath(new URL('../templates/hat-k-street-v1', import.meta.url))
const modelPages = ['01', '03', '04', '05', '06', '07', '08']

it('keeps ten pages and records the complete seven-page model prompts', async () => {
  await validateTemplateBundle(templateRoot, 'hat-k-street-v1')
  const template = await loadProductTemplate(templateRoot)
  expect(template.detail!.slots.map(([id, , , kind]) => [id, kind])).toEqual([
    ['01', 'model'], ['02', 'fixed'], ['03', 'model'], ['04', 'model'], ['05', 'model'],
    ['06', 'model'], ['07', 'model'], ['08', 'model'], ['09', 'care-tiled'], ['10', 'detail'],
  ])
  expect(modelPages.map(id => template.modelSlots[id]?.identityFrom)).toEqual([
    undefined, '01', '01', '01', '01', '01', '01',
  ])
  const existing = fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v1', import.meta.url))
  for (const asset of ['fixed-02.jpg', 'fixed-09.jpg', 'shomarne-logo.png']) {
    expect(await readFile(join(templateRoot, asset))).toEqual(await readFile(join(existing, asset)))
  }
  const prompts = modelPages.map((id) => {
    const slot = template.detail!.slots.find(page => page[0] === id)!
    return `PAGE ${id}\n${buildModelPrompt(template, id, 0, slot[1], slot[2])}`
  }).join('\n\n') + '\n'
  await expect(prompts).toMatchFileSnapshot('./expected/hat-k-street-v1-prompts.expected.txt')
})

it('uses the retained cover before both colourways on retries and withholds dependents after cover failure', async () => {
  const template = await loadProductTemplate(templateRoot)
  const stagingRoot = await mkdtemp(join(tmpdir(), 'dsh-hat-k-street-'))
  try {
    const photo = await sharp({ create: { width: 120, height: 180, channels: 3, background: '#9b765b' } }).jpeg().toBuffer()
    const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0.1, box: { left: 0, top: 0, width: 1, height: 1 } }
    const products = await Promise.all(['brown', 'red'].map(async (name) => {
      const path = join(stagingRoot, `${name}.jpg`)
      await writeFile(path, await sharp({ create: { width: 120, height: 120, channels: 3,
        background: name === 'brown' ? '#654735' : '#9b2136' } }).jpeg().toBuffer())
      return path
    }))
    const colors = products.map((path, rank) => {
      const representative = { path, metric }
      return { rank, lab: metric.lab, members: [representative], representative }
    })
    const ref = { attachmentId: AttachmentId('hat-result'), mediaType: 'image/jpeg' as const,
      bytes: photo.length, width: 120, height: 180 }
    const succeeded = (): ImageGenerationRun => ({ cancel() {}, result: Promise.resolve({
      slots: [{ index: 0, status: 'succeeded', attempt: 1, image: ref }],
      succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2',
    }) })
    const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => succeeded())
    const input = {
      classification: { colors, details: [], warnings: [] },
      prepared: products.map(path => ({ source: { path, name: 'cap.jpg', stem: 'cap', size: 0, mtimeMs: 0, hash: '' },
        master: path, metric, foreground: photo, skuForeground: photo })),
      namedDetails: [], template, templateRoot, baseName: 'hat', stagingRoot,
      imageGeneration: { generate }, attachments: { async readImage() { return { ref, data: photo } } },
      signal: new AbortController().signal, paidSlotConcurrency: 2,
    }
    const result = await runImagesBranch(input)
    expect(result.failedSlots).toEqual([])
    expect(result.records.filter(record => modelPages.includes(record.slot)).map(record => record.colorRank))
      .toEqual([0, 0, 0, 0, 1, 1, 1])
    const rankBySlot = new Map(result.records
      .filter(record => modelPages.includes(record.slot))
      .map(record => [record.slot, record.colorRank] as const))
    const anchor = await sharp(await readFile(join(stagingRoot, 'images', 'hat_01.jpg'))).jpeg({ quality: 90 }).toBuffer()
    const firstReference = `data:image/jpeg;base64,${anchor.toString('base64')}`
    expect(generate.mock.calls[0]![0].referenceImages).toHaveLength(1)
    const followers = generate.mock.calls.slice(1)
    expect(followers).toHaveLength(6)
    const followerPages = modelPages.filter(id => id !== '01')
    const promptPages = new Map<string, string>()
    for (const id of followerPages) {
      const slot = template.detail!.slots.find(page => page[0] === id)!
      const rank = rankBySlot.get(id)
      if (rank === undefined) throw new Error(`hat-k-street: model page ${id} has no colourway rank`)
      const prompt = buildModelPrompt(template, id, rank, slot[1], slot[2])
      if (promptPages.has(prompt)) throw new Error(`hat-k-street: model pages ${promptPages.get(prompt)} and ${id} share a prompt`)
      promptPages.set(prompt, id)
    }
    const matchedPages = new Set<string>()
    for (const [request] of followers) {
      expect(request.prompt).toContain('【人物一致性 · 参考图1】')
      expect(request.referenceImages?.[0]).toBe(firstReference)
      expect(request.referenceImages).toHaveLength(2)
      const pageId = promptPages.get(request.prompt)
      if (pageId === undefined) throw new Error('hat-k-street: follower request matched no model page')
      if (matchedPages.has(pageId)) throw new Error(`hat-k-street: model page ${pageId} matched more than one follower request`)
      matchedPages.add(pageId)
      const rank = rankBySlot.get(pageId)!
      const productJpeg = await sharp(await readFile(products[rank]!)).jpeg({ quality: 90 }).toBuffer()
      expect(request.referenceImages?.[1]).toBe(`data:image/jpeg;base64,${productJpeg.toString('base64')}`)
    }
    expect(matchedPages.size).toBe(followerPages.length)
    generate.mockClear()
    const retry = await runImagesBranch({ ...input,
      completed: result.records.filter(record => record.slot !== '08'), onlySlots: ['08'] })
    expect(retry.failedSlots).toEqual([])
    expect(generate).toHaveBeenCalledTimes(1)
    expect(generate.mock.calls[0]![0].referenceImages?.[0]).toBe(firstReference)

    generate.mockClear()
    let attempted = false
    generate.mockImplementation(() => {
      if (!attempted) {
        attempted = true
        throw new Error('temporary vendor failure')
      }
      return succeeded()
    })
    const recovered = await runImagesBranch({ ...input,
      completed: result.records.filter(record => record.slot !== '05'), onlySlots: ['05'] })
    expect(recovered.failedSlots).toEqual([])
    expect(generate).toHaveBeenCalledTimes(2)
    expect(generate.mock.calls.map(([request]) => request.referenceImages?.[0])).toEqual([
      firstReference, firstReference,
    ])

    generate.mockClear()
    generate.mockImplementation(() => { throw new Error('vendor unavailable') })
    const failed = await runImagesBranch({ ...input, baseName: 'failed-hat', onlySlots: ['01', '03'] })
    expect(generate).toHaveBeenCalledTimes(3)
    expect(failed.failedSlots.find(slot => slot.slot === '03')?.reason).toContain('person reference page 01 is incomplete')
  } finally {
    await rm(stagingRoot, { recursive: true, force: true })
  }
})
