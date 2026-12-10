/**
 * Authored driver for the Image2 dispatch scenarios. It calls the real
 * `image2.generate` and `image2.splitLayers` services. The model transcript is
 * the existing PONG replay script, not a vendor recording. A joint or
 * transparent run reaches the local stub and ends in that stub's failure; it
 * does not show a generated image. A refusal run expects the product to throw
 * before any job or vendor call, and writes that thrown message beside the
 * session instead of inventing a session event. A layer run records the
 * persisted stack returned by `image2.splitLayers`.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCARF_PROMPT = '将图片1中的围巾的款式替换成图片2的款式，保留图片1围巾的系法。'
const EACH_PROMPT = '换不同的背景'

const pixel = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixture-pixel.png'))
const image = { mediaType: 'image/png', data: pixel.toString('base64'), name: 'fixture-pixel.png' }
const second = { mediaType: 'image/png', data: pixel.toString('base64'), name: 'fixture-pixel-2.png' }

export const name = 'image2-dispatch-driver'

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context with `image2`.
 */
export function apply(ctx) {
  const seen = new WeakSet()
  ctx.on('agent/request', async function drive({ agent }, next) {
    const { session } = agent
    if (seen.has(session)) return next()
    seen.add(session)
    const mode = process.env.DSH_IMAGE2_DISPATCH_CASE
    if (mode === 'joint') {
      session.append('session/title', {
        title: 'Image2 numbered joint fixture',
        messageSeqs: [],
        source: { kind: 'user' },
      })
      await ctx.image2.generate({
        sessionId: session.id,
        prompt: SCARF_PROMPT,
        model: { model: 'nano-banana-3', quality: 'hd', size: '2K' },
        aspectRatio: '1:1',
        variants: 1,
        images: [image, second],
      })
    } else if (mode === 'transparent') {
      session.append('session/title', {
        title: 'Image2 transparent background fixture',
        messageSeqs: [],
        source: { kind: 'user' },
      })
      await ctx.image2.generate({
        sessionId: session.id,
        prompt: '一顶红帽',
        model: { model: 'nano-banana-3', quality: 'hd', size: '2K' },
        aspectRatio: '1:1',
        variants: 1,
        inspiration: { origin: 'builtin', id: 'tpl-transparent' },
        includeReferenceModels: true,
        referenceModels: ['gpt-image-2.5'],
      })
    } else if (mode === 'refusal') {
      let message = ''
      try {
        await ctx.image2.generate({
          sessionId: session.id,
          prompt: EACH_PROMPT,
          aspectRatio: '1:1',
          variants: 1,
          includeReferenceModels: true,
          images: [image, second],
        })
        message = 'image2.generate returned without the reference-models refusal'
      } catch (error) {
        message = error instanceof Error ? error.message : String(error)
      }
      writeFileSync(join(process.cwd(), 'rejection.txt'), `${message}\n`)
    } else if (mode === 'layers') {
      const result = await ctx.image2.splitLayers({ sessionId: session.id, image })
      if (!result.ok) throw new Error(`Image2 layer split failed: ${JSON.stringify(result.error)}`)
    } else {
      throw new Error(`DSH_IMAGE2_DISPATCH_CASE must be joint, transparent, refusal, or layers, received ${String(mode)}`)
    }
    return next()
  })
}
