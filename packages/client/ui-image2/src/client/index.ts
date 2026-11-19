/**
 * Image2 surface plugin, browser half: the keyed `generate_image` toolview
 * plus, when the Host mounts `image2`, the composer-mode pill, dock, dual
 * slots, job Node, history, and reverse-prompt handoff.
 * @module @deepseek-ai/dsh-client-ui-image2/client
 */

import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { GenerateImageRow } from './GenerateImageRow.tsx'
import type { GenerateImageFace } from './slots.ts'
import { en, zh, ja, es, fr, de, ru, pt } from './locales.ts'
import { apply as applyComposer, inject as composerInject } from './composer.ts'
import { useImageForVideo, useImagesAsReferences } from './reference-handoff.ts'
import { uiActionRecorderFrom } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'

export type { GenerateImageFace } from './slots.ts'
export type { GenerateImageRowProps } from './GenerateImageRow.tsx'
export type { GenerateImageGallery, GeneratedImage, GeneratedSlotFailure } from './meta.ts'
export { galleryOf, galleryFromSnapshot } from './meta.ts'
export type { Image2Key } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'image2'

/**
 * Required services for the toolview. The composer-mode nested plugin adds
 * `remote.image2` so a Host without Image2 still shows `generate_image`.
 * `sessions` is required so continue-create can stage reference drafts.
 */
export const inject = ['slots', 'conversation', 'locale', 'sessions']

/**
 * Client plugin body: register the generate_image toolview and, when the
 * Image2 Remote is present, the composer-mode nested plugin.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const recordUiAction = uiActionRecorderFrom(ctx)
  ctx.effect(() => ctx.locale.register(NS, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'ui-image2: dictionaries')

  ctx.slots.inject('tool.call.toolview', () => {
    const conversation = ctx.conversation
    return ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'generate_image',
      locale: NS,
      inject: (sessionId: SessionId): GenerateImageFace => ({
        loadImage: (attachment, variant) => conversation.resolveImage(sessionId, attachment, variant),
        useAsReference: images => useImagesAsReferences(ctx, sessionId, images),
        generateVideoFromImage: image => useImageForVideo(ctx, sessionId, image),
        recordUiAction,
      }),
    }, GenerateImageRow)
  })

  ctx.plugin({ inject: [...composerInject], apply: applyComposer })
}
