/** Opt-in visual acceptance of one fixed Pierre Cardin scarf page per invocation. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { runImagesBranch } from '../src/images.ts'
import { loadProductTemplate, validateTemplateBundle } from '../src/template.ts'
import { cropToProduct, isFullArticleShot, measureProductImage } from '../src/classify.ts'

const productPath = process.env['DSH_PIERRE_PRODUCT_IMAGE']
const outputDir = process.env['DSH_PIERRE_OUTPUT_DIR']
const baseUrl = process.env['MONO_IMAGE_BASE_URL']
const selectedSlot = process.env['DSH_PIERRE_SLOT'] ?? '01'

it.skipIf(!productPath || !outputDir || !baseUrl || !process.env['MONO_IMAGE_API_KEY'])(
  'generates a selected page through the fixed-photo template and actual image vendor',
  { timeout: 360_000, retry: 0 },
  async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-pierre-live-'))
    const ctx = new Context()
    const controller = new AbortController()
    try {
      await ctx.plugin(LocalAttachmentStore, { dshHome: home })
      await ctx.plugin(ImageGenerationService, { baseUrl: baseUrl!, apiKeyEnv: 'MONO_IMAGE_API_KEY', timeoutMs: 300_000 })
      const templateRoot = fileURLToPath(new URL('../templates/scarf-pierre-cardin-v1', import.meta.url))
      await validateTemplateBundle(templateRoot, 'scarf-pierre-cardin-v1')
      const template = await loadProductTemplate(templateRoot)
      const metric = await measureProductImage(productPath!)
      if (!isFullArticleShot(metric)) {
        throw new Error('Live acceptance source must show the complete scarf against a white frame')
      }
      if (template.modelSlots[selectedSlot]?.cropProductReferences === true) {
        const [sourceSize, croppedSize] = await Promise.all([
          sharp(productPath).metadata(),
          sharp(await cropToProduct(productPath!, metric.box, undefined, { lossless: true })).metadata(),
        ])
        if (sourceSize.width === croppedSize.width && sourceSize.height === croppedSize.height) {
          throw new Error('Live acceptance product crop did not narrow the reference image')
        }
      }
      const representative = { path: productPath!, metric }
      const photo = await readFile(productPath!)
      let vendorSubmissions = 0
      const imageGeneration = {
        generate: (...args: Parameters<typeof ctx.imageGeneration.generate>) => {
          vendorSubmissions += 1
          if (vendorSubmissions > 1) throw new Error('Live acceptance permits one vendor submission')
          return ctx.imageGeneration.generate(...args)
        },
      }
      const result = await runImagesBranch({
        template, templateRoot, baseName: 'scarf-pierre-trial', stagingRoot: outputDir!,
        classification: { colors: [{ rank: 0, lab: metric.lab, members: [representative], representative }],
          details: [], warnings: [] },
        prepared: [{ source: { path: productPath!, name: 'scarf.jpg', stem: 'scarf', size: photo.length,
          mtimeMs: 0, hash: '' }, master: productPath!, metric, foreground: photo, skuForeground: photo }],
        namedDetails: [], imageGeneration, attachments: ctx.attachments,
        signal: controller.signal, paidSlotConcurrency: 1, onlySlots: [selectedSlot],
      })
      expect(vendorSubmissions).toBe(1)
      expect(result.failedSlots.find(slot => slot.slot === selectedSlot)).toBeUndefined()
      // The unpaid parameter page (10) is always drawn alongside the selected paid page.
      expect(result.records.map(record => record.slot)).toEqual([selectedSlot, '10'])
    } finally {
      controller.abort()
      await ctx.fiber.dispose()
      await rm(home, { recursive: true, force: true })
    }
  },
)
