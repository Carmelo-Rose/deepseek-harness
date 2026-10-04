/** Observe maintenance admission inside the shipped headless profile. */
import { writeFile } from 'node:fs/promises'

export const inject = ['grsaiModelStatus', 'imageGeneration']

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - Loader context.
 * @param {{report: string}} config - isolated report destination.
 */
export function apply(ctx, config) {
  ctx.effect(async () => {
    let rejection = ''
    try {
      await ctx.imageGeneration.generate({
        prompt: 'a plain circle', aspectRatio: '1:1', variants: 1, model: 'gpt-image-2.5-sunburst', imageSize: '2K',
      }).result
    } catch (error) {
      rejection = String(error)
    }
    await writeFile(config.report, JSON.stringify({ snapshot: ctx.grsaiModelStatus.snapshot(), rejection }) + '\n')
  })
}
