import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageGenerationRequest, ImageGenerationRun } from '@deepseek-ai/dsh-image-generation'
import type { SourceMetric } from '../src/classify.ts'
import { runImagesBranch } from '../src/images.ts'
import { assertTemplateServesRange, buildModelPrompt, loadProductTemplate, validateTemplateBundle } from '../src/template.ts'

const templates = fileURLToPath(new URL('../templates', import.meta.url))
const portraits = ['01', '04', '05', '08', '09', '10']
const heights = [1330, 1074, 1393, 1590, 1107, 1314, 775, 1407, 1159, 1324, 936, 824, 850]

it.each(['scarf-original-v1', 'scarf-new-model-v1', 'scarf-sweet-model-v1'])('%s keeps thirteen pages, fixed parameters and product-reference roles', async (id) => {
  const templateRoot = join(templates, id)
  await validateTemplateBundle(templateRoot, id)
  const template = await loadProductTemplate(templateRoot)
  expect(template.detail!.slots.map(slot => slot.slice(0, 3)))
    .toEqual(heights.map((height, index) => [String(index + 1).padStart(2, '0'), 790, height]))
  expect(template.supportedRanges).toEqual(['images'])
  expect(() => { assertTemplateServesRange(template, id, 'main-sku') }).toThrow('does not serve')
  expect(() => { assertTemplateServesRange(template, id, 'all') }).toThrow('does not serve')
  const paid = template.detail!.slots.filter(slot => slot[3] === 'model')
  const prompts = paid.map(([slot]) => {
    const design = template.modelSlots[slot]!
    expect(design.color).toBe(portraits.includes(slot) ? 'distributed' : 'hero')
    expect(design.master?.role).toBe(portraits.includes(slot) ? id === 'scarf-original-v1' ? 'person' : undefined : 'pose')
    return `PAGE ${slot}\n${buildModelPrompt(template, slot, 0, design.photo!.width, design.photo!.height)}`
  }).join('\n\n') + '\n'
  await expect(prompts).toMatchFileSnapshot(`./expected/${id}-prompts.expected.txt`)

  const stagingRoot = await mkdtemp(join(tmpdir(), 'dsh-scarf-pages-'))
  try {
    const photo = await sharp({ create: { width: 120, height: 180, channels: 3, background: '#336699' } }).jpeg().toBuffer()
    const reference = join(templateRoot, 'master-06.jpg')
    const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0.1, box: { left: 0, top: 0, width: 1, height: 1 } }
    const representative = { path: reference, metric }
    const colors = [0, 1].map(rank => ({ rank, lab: metric.lab, members: [representative], representative }))
    const ref = { attachmentId: AttachmentId('scarf-result'), mediaType: 'image/jpeg' as const, bytes: photo.length, width: 120, height: 180 }
    const generate = vi.fn((_request: ImageGenerationRequest): ImageGenerationRun => ({ cancel() {}, result: Promise.resolve({ slots: [{ index: 0, status: 'succeeded', attempt: 1, image: ref }], succeeded: 1, failed: 0, stopped: false, model: 'gpt-image-2' }) }))
    const input = {
      classification: { colors, details: [], warnings: [] },
      prepared: [{ source: { path: reference, name: 'scarf.jpg', stem: 'scarf', size: 0, mtimeMs: 0, hash: '' }, master: reference, metric, foreground: photo, skuForeground: photo }],
      namedDetails: [], template, templateRoot, baseName: 'test-scarf', stagingRoot,
      imageGeneration: { generate }, attachments: { async readImage() { return { ref, data: photo } } },
      signal: new AbortController().signal, paidSlotConcurrency: 2,
    }
    const result = await runImagesBranch(input)
    expect(result.failedSlots).toEqual([])
    expect(result.records).toHaveLength(13)
    expect(generate).toHaveBeenCalledTimes(12)
    expect(generate.mock.calls.map(([request]) => request.model)).toEqual(Array(12).fill('gpt-image-2'))
    if (id === 'scarf-sweet-model-v1') {
      expect(generate.mock.calls[0]![0].prompt).toContain('封面中近景')
      const anchor = await sharp(await readFile(join(stagingRoot, 'images', 'test-scarf_01.jpg'))).jpeg({ quality: 90 }).toBuffer()
      const followers = generate.mock.calls.filter(([request]) => request.prompt.includes('【人物一致性'))
      expect(followers).toHaveLength(5)
      for (const [request] of followers) {
        expect(request.referenceImages?.[0]).toBe(`data:image/jpeg;base64,${anchor.toString('base64')}`)
        expect(request.referenceImages).toHaveLength(2)
      }
      generate.mockClear()
      const retry = await runImagesBranch({
        ...input,
        completed: result.records.filter(record => record.slot !== '04'), onlySlots: ['04'],
      })
      expect(retry.failedSlots).toEqual([])
      expect(generate).toHaveBeenCalledTimes(1)
      expect(generate.mock.calls[0]![0].referenceImages?.[0]).toBe(`data:image/jpeg;base64,${anchor.toString('base64')}`)
      generate.mockClear()
      generate.mockImplementation(() => { throw new Error('vendor unavailable') })
      const failed = await runImagesBranch({ ...input, baseName: 'failed-scarf', onlySlots: ['01', '04'] })
      expect(generate).toHaveBeenCalledTimes(3)
      expect(generate.mock.calls.every(([request]) => !request.prompt.includes('【人物一致性'))).toBe(true)
      expect(failed.failedSlots.find(slot => slot.slot === '04')?.reason).toContain('person reference page 01 is incomplete')
    }
    expect(result.records.filter(record => portraits.includes(record.slot)).map(record => record.colorRank)).toEqual([0, 0, 0, 1, 1, 1])
    expect(result.records.filter(record => !portraits.includes(record.slot) && record.slot !== '07').map(record => record.colorRank)).toEqual([0, 0, 0, 0, 0, 0])
    for (const [index, height] of heights.entries()) {
      const slot = String(index + 1).padStart(2, '0')
      expect(await sharp(await readFile(join(stagingRoot, 'images', `test-scarf_${slot}.jpg`))).metadata()).toMatchObject({ width: 790, height })
    }
    const fixed = await readFile(join(templateRoot, 'fixed-07.jpg'))
    expect(await readFile(join(stagingRoot, 'images', 'test-scarf_07.jpg'))).toEqual(fixed)
    const sibling = id === 'scarf-original-v1' ? 'scarf-new-model-v1' : 'scarf-original-v1'
    expect(createHash('sha256').update(fixed).digest('hex'))
      .toBe(createHash('sha256').update(await readFile(join(templates, sibling, 'fixed-07.jpg'))).digest('hex'))
  } finally {
    await rm(stagingRoot, { recursive: true, force: true })
  }
})
