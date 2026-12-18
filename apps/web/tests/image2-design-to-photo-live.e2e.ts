// Opt-in visual acceptance using the shipped Host composition and image vendor.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-image2-mode'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { launchWebScaffold } from './scaffold.ts'

const designPath = process.env['DSH_DESIGN_IMAGE']
const photoPath = process.env['DSH_PHOTO_IMAGE']
const outputRoot = process.env['DSH_DESIGN_OUTPUT_DIR']

it.skipIf(designPath === undefined || photoPath === undefined || outputRoot === undefined)(
  'generates a design colorway from an ordered design and matching photograph',
  { timeout: 300_000, retry: 0 },
  async () => {
    const scaffold = await launchWebScaffold({})
    try {
      const session = await createLiveSession(scaffold.ctx, { id: SessionId(randomUUID()) })
      const images = await Promise.all([designPath!, photoPath!].map(async path => ({
        mediaType: 'image/png' as const, data: (await readFile(path)).toString('base64'),
      })))
      // The Client test pins this file to the template without importing Client modules into the Host program.
      const prompt = (await readFile(new URL(
        '../../../packages/client/ui-image2/tests/expected/design-to-photo-prompt.expected.txt', import.meta.url,
      ), 'utf8')).trimEnd()
      const result = await scaffold.ctx.image2.generate({
        sessionId: session.id, prompt, images,
        aspectRatio: '1:1', variants: 1,
        model: { model: 'gpt-image-2.5', quality: 'standard' },
      })
      if (!result.ok) throw new Error(result.error.code)
      const { snapshot, jobId } = result.value
      expect(snapshot.slots.map(slot => slot.error).filter(Boolean)).toEqual([])
      expect(snapshot.succeeded).toBe(1)
      const outputDir = join(outputRoot!, jobId)
      await mkdir(outputDir, { recursive: true })
      const output = await scaffold.ctx.attachments.readImage(snapshot.slots[0]!.image!)
      await writeFile(join(outputDir, `result.${output.ref.mediaType.slice('image/'.length)}`), output.data)
      await writeFile(join(outputDir, 'prompt.txt'), `${prompt}\n`)
      const history = await scaffold.ctx.image2.list({})
      if (!history.ok) throw new Error('Image2 history unavailable')
      const row = history.value.items.find(item => item.jobId === jobId)!
      expect(row.references).toHaveLength(2)
      for (const [index, reference] of row.references.entries()) {
        const image = await scaffold.ctx.attachments.readImage(reference)
        expect(Buffer.from(image.data).toString('base64')).toBe(images[index]!.data)
      }
    } finally {
      await scaffold.close()
    }
  },
)
