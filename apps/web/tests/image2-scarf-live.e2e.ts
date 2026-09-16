// Opt-in visual acceptance through the shipped Host composition and configured image vendor.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { image2Template } from '../../../packages/client/ui-image2/src/client/templates.ts'
import { launchWebScaffold } from './scaffold.ts'

const productPath = process.env['DSH_SCARF_PRODUCT_IMAGE']
const outputDir = process.env['DSH_SCARF_OUTPUT_DIR']

it.skipIf(productPath === undefined || outputDir === undefined)(
  'generates two scarf master edits for visual acceptance',
  { timeout: 300_000, retry: 0 },
  async () => {
    const template = image2Template('tpl-scarf-fold')!
    const scaffold = await launchWebScaffold({})
    try {
      const session = scaffold.ctx.sessions.create(SessionId(randomUUID()))
      const product = await readFile(productPath!)
      const result = await scaffold.ctx.image2.generate({
        sessionId: session.id,
        prompt: template.prompt,
        aspectRatio: template.aspectRatio!,
        variants: 2,
        model: { model: 'gpt-image-2.5', quality: 'standard' },
        // Host admission sniffs the uploaded bytes; the file must be a supported raster.
        images: [template.baseImage!, { mediaType: 'image/png', data: product.toString('base64') }],
      })
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error(result.error.code)
      const { snapshot } = result.value
      expect(snapshot.slots.map(slot => slot.error).filter(Boolean)).toEqual([])
      expect(snapshot.succeeded).toBe(2)
      await mkdir(outputDir!, { recursive: true })
      for (const slot of snapshot.slots) {
        const image = await scaffold.ctx.attachments.readImage(slot.image!)
        const extension = image.ref.mediaType.slice('image/'.length)
        await writeFile(join(outputDir!, `scarf-${String(slot.index + 1)}.${extension}`), image.data)
      }
      const history = await scaffold.ctx.image2.list({})
      expect(history.ok).toBe(true)
      if (!history.ok) throw new Error('Image2 history unavailable')
      const row = history.value.items.find(item => item.jobId === result.value.jobId)!
      expect(row.references).toHaveLength(2)
      const master = await scaffold.ctx.attachments.readImage(row.references[0]!)
      expect(Buffer.from(master.data).toString('base64')).toBe(template.baseImage!.data)
    } finally {
      await scaffold.close()
    }
  },
)
