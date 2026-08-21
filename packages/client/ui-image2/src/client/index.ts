/**
 * Image2 surface plugin, browser half: the keyed `generate_image` toolview —
 * the summary row plus the committed-image gallery — over the conversation
 * service's session-authorized image resolver. Later slices add the dedicated
 * Image2 composer mode.
 * @module @deepseek-ai/dsh-client-ui-image2/client
 */

import type { ClientContext, SessionId } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the ui-tool SlotMap merge (the keyed toolview slot).
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
// Type-only: pulls the ui-conversation Context merge (ctx.conversation).
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { GenerateImageRow } from './GenerateImageRow.tsx'
import type { GenerateImageFace } from './slots.ts'
import { en, zh } from './locales.ts'

export type { GenerateImageFace } from './slots.ts'
export type { GenerateImageRowProps } from './GenerateImageRow.tsx'
export type { GenerateImageGallery, GeneratedImage, GeneratedSlotFailure } from './meta.ts'
export { galleryOf } from './meta.ts'
export type { Image2Key } from './locales.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'image2'

/** Required services: the slot registry, the conversation image resolver, and the copy. */
export const inject = ['slots', 'conversation', 'locale']

/**
 * Client plugin body: register the generate_image toolview.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-image2: dictionaries')

  ctx.slots.inject('tool.call.toolview', () => {
    const conversation = ctx.conversation
    return ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'generate_image',
      locale: NS,
      inject: (sessionId: SessionId): GenerateImageFace => ({
        loadImage: attachment => conversation.resolveImage(sessionId, attachment),
      }),
    }, GenerateImageRow)
  })
}
