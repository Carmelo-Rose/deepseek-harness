// Opt-in visual acceptance through the shipped Host composition and configured image vendor.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { launchWebScaffold } from './scaffold.ts'

const productPath = process.env['DSH_SCARF_PRODUCT_IMAGE']
const outputDir = process.env['DSH_SCARF_OUTPUT_DIR']

it.skipIf(productPath === undefined || outputDir === undefined)(
  'generates four scarf pose masters for visual acceptance',
  { timeout: 300_000, retry: 0 },
  async () => {
    // The Client test pins the prompt; read its master image without importing Client modules into the Host program.
    const prompt = (await readFile(join(import.meta.dirname, '../../../packages/client/ui-image2/tests/expected/scarf-fold-prompt.expected.txt'), 'utf8')).trimEnd()
    const masterSource = await readFile(join(import.meta.dirname, '../../../packages/client/ui-image2/src/client/scarf-fold-pose.ts'), 'utf8')
    const masterData = /data: '([A-Za-z0-9+/=]+)'/.exec(masterSource)?.[1]
    if (masterData === undefined) throw new Error('Scarf master image is missing')
    const scaffold = await launchWebScaffold({})
    try {
      const session = await createLiveSession(scaffold.ctx, { id: SessionId(randomUUID()) })
      const product = await readFile(productPath!)
      const result = await scaffold.ctx.image2.generate({
        sessionId: session.id,
        prompt,
        aspectRatio: '3:4',
        variants: 4,
        slotMasterCount: 4,
        model: { model: 'gpt-image-2.5', quality: 'standard' },
        // Host admission sniffs the uploaded bytes; the file must be a supported raster.
        images: [{ mediaType: 'image/jpeg', data: masterData }, { mediaType: 'image/png', data: product.toString('base64') }],
      })
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error(result.error.code)
      const { snapshot } = result.value
      expect(snapshot.slots.map(slot => slot.error).filter(Boolean)).toEqual([])
      expect(snapshot.succeeded).toBe(4)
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
      expect(row.slotMasterCount).toBe(4)
      expect(row.references).toHaveLength(5)
      const masterImage = await scaffold.ctx.attachments.readImage(row.references[0]!)
      expect(Buffer.from(masterImage.data).toString('base64')).toBe(masterData)
    } finally {
      await scaffold.close()
    }
  },
)
