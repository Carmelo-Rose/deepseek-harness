/** Opt-in two-page visual acceptance using the actual template and image vendor. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import { expect, it } from 'vitest'
import { runImagesBranch } from '../src/images.ts'
import { loadProductTemplate, validateTemplateBundle } from '../src/template.ts'
import type { SourceMetric } from '../src/classify.ts'

const productPath = process.env['DSH_SCARF_PRODUCT_IMAGE']
const outputDir = process.env['DSH_SCARF_OUTPUT_DIR']
const baseUrl = process.env['MONO_IMAGE_BASE_URL']

it.skipIf(!productPath || !outputDir || !baseUrl || !process.env['MONO_IMAGE_API_KEY'])(
  'generates a sweet cover and a second portrait referencing the same person',
  // Two sequential vendor calls can each consume the five-minute provider budget.
  { timeout: 660_000, retry: 0 },
  async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-scarf-live-'))
    const ctx = new Context()
    const controller = new AbortController()
    try {
      await ctx.plugin(LocalAttachmentStore, { dshHome: home })
      // `baseUrl` is a required config field; `it.skipIf` above proves the variable is present.
      await ctx.plugin(ImageGenerationService, { baseUrl: baseUrl!, apiKeyEnv: 'MONO_IMAGE_API_KEY', timeoutMs: 300_000 })
      const templateRoot = fileURLToPath(new URL('../templates/scarf-sweet-model-v1', import.meta.url))
      await validateTemplateBundle(templateRoot, 'scarf-sweet-model-v1')
      const template = await loadProductTemplate(templateRoot)
      const metric: SourceMetric = { lab: [50, 0, 0], coverage: 0.5, edgeRatio: 0.1, box: { left: 0, top: 0, width: 1, height: 1 } }
      const representative = { path: productPath!, metric }
      const photo = await readFile(productPath!)
      const result = await runImagesBranch({
        template, templateRoot, baseName: 'scarf-sweet-trial', stagingRoot: outputDir!,
        classification: { colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }], details: [], warnings: [] },
        prepared: [{ source: { path: productPath!, name: 'scarf.jpg', stem: 'scarf', size: photo.length, mtimeMs: 0, hash: '' }, master: productPath!, metric, foreground: photo, skuForeground: photo }],
        namedDetails: [], imageGeneration: ctx.imageGeneration, attachments: ctx.attachments,
        signal: controller.signal, paidSlotConcurrency: 1, onlySlots: ['01', '04'],
      })
      expect(result.failedSlots.filter(slot => ['01', '04'].includes(slot.slot))).toEqual([])
      expect(result.records.map(slot => slot.slot)).toEqual(['01', '04', '07'])
    } finally {
      controller.abort()
      await ctx.fiber.dispose()
      await rm(home, { recursive: true, force: true })
    }
  },
)
