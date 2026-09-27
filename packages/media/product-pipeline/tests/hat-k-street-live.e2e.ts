/** Opt-in generation for visual acceptance of seven cap portraits across brown and red references. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import { expect, it } from 'vitest'
import type { SourceMetric } from '../src/classify.ts'
import { runImagesBranch } from '../src/images.ts'
import { loadProductTemplate, validateTemplateBundle } from '../src/template.ts'
const enabled = process.env['DSH_HAT_K_STREET_LIVE'] === '1'
const onlySlot = process.env['DSH_HAT_K_STREET_ONLY_SLOT']
const brownPath = process.env['DSH_HAT_K_STREET_BROWN_IMAGE']
const redPath = process.env['DSH_HAT_K_STREET_RED_IMAGE']

it.skipIf(!enabled || !brownPath || !redPath || !process.env['MONO_IMAGE_BASE_URL']
  || !process.env['MONO_IMAGE_API_KEY'])(
  'generates portraits from the brown and red source hats',
  { timeout: 1_200_000, retry: 0 },
  async () => {
    const configuredOutput = process.env['DSH_HAT_K_STREET_OUTPUT_DIR']
    if (onlySlot !== undefined && configuredOutput === undefined) {
      throw new Error('DSH_HAT_K_STREET_OUTPUT_DIR is required to retry a page against its retained cover')
    }
    const stagingRoot = configuredOutput ?? await mkdtemp(join(tmpdir(), 'dsh-hat-k-street-live-'))
    const home = join(stagingRoot, 'attachments')
    await mkdir(stagingRoot, { recursive: true })
    const ctx = new Context()
    const controller = new AbortController()
    try {
      await ctx.plugin(LocalAttachmentStore, { dshHome: home })
      await ctx.plugin(ImageGenerationService, {
        baseUrl: process.env['MONO_IMAGE_BASE_URL']!, apiKeyEnv: 'MONO_IMAGE_API_KEY', timeoutMs: 300_000,
      })
      const templateRoot = fileURLToPath(new URL('../templates/hat-k-street-v1', import.meta.url))
      await validateTemplateBundle(templateRoot, 'hat-k-street-v1')
      const template = await loadProductTemplate(templateRoot)
      const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0.1,
        box: { left: 0, top: 0, width: 1, height: 1 } }
      const paths = [brownPath!, redPath!]
      const photos = await Promise.all(paths.map(path => readFile(path)))
      const colors = paths.map((path, rank) => {
        const representative = { path, metric }
        return { rank, lab: metric.lab, members: [representative], representative }
      })
      const cover = onlySlot === undefined ? undefined
        : await readFile(join(stagingRoot, 'images', 'hat-k-street-trial_01.jpg'))
      const result = await runImagesBranch({
        template, templateRoot, baseName: 'hat-k-street-trial', stagingRoot,
        classification: { colors, details: [], warnings: [] },
        prepared: paths.map((path, index) => ({ source: { path, name: path, stem: String(index),
          size: photos[index]!.length, mtimeMs: 0, hash: '' }, master: path, metric,
        foreground: photos[index]!, skuForeground: photos[index]! })),
        namedDetails: [], imageGeneration: ctx.imageGeneration, attachments: ctx.attachments,
        signal: controller.signal, paidSlotConcurrency: 2,
        ...(onlySlot === undefined ? {} : {
          onlySlots: [onlySlot], completed: [{ slot: '01', attempts: 1, qa: 'passed', colorRank: 0,
            sha256: createHash('sha256').update(cover!).digest('hex') }],
        }),
      })
      expect(result.failedSlots.filter(slot => onlySlot === undefined || slot.slot === onlySlot)).toEqual([])
      if (onlySlot === undefined) {
        expect(result.records.filter(record => ['01', '03', '04', '05', '06', '07', '08'].includes(record.slot))
          .map(record => record.colorRank)).toEqual([0, 0, 0, 0, 1, 1, 1])
      } else {
        expect(result.records.map(record => record.slot)).toContain(onlySlot)
      }
    } finally {
      controller.abort()
      await ctx.fiber.dispose()
    }
  },
)
