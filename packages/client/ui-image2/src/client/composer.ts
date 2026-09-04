/**
 * Image2 composer-mode nested plugin: mode pill, dock, structured attachments,
 * job Node, history, and reverse-prompt handoff. Injects `remote.image2` so
 * the generate_image toolview on the parent plugin still loads without it.
 */

import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-image2-mode/types'
import { Image2Chip } from './Image2Chip.tsx'
import { Image2Dock } from './Image2Dock.tsx'
import { Image2JobNode } from './Image2JobNode.tsx'
import { Image2UsePrompt } from './Image2UsePrompt.tsx'
import { StructuredAttachments } from './StructuredAttachments.tsx'
import { image2JobDefinition } from './image2-job-definition.ts'
import { IMAGE2_TOOL_ID } from './constants.ts'
import { createImage2Store } from './stores.ts'

const NS = 'image2'

/** Services required by the composer-mode nested plugin. */
export const inject = [
  'slots', 'remote', 'remote.image2', 'conversation', 'uiConversation', 'locale', 'sessions',
]

/**
 * Register the mode pill, dock, structured dual slots, job Node, and prompt handoff.
 * @param ctx - client root with the Image2 Remote mounted.
 */
export function apply(ctx: Context): void {
  const image2Store = createImage2Store()
  const t = ctx.locale.bind(NS)
  ctx.uiConversation.events.register(image2JobDefinition)

  /**
   * Put committed images back into the composer as reference drafts. Shared by
   * the history dialog and the per-result action on a job card.
   * @param sessionId - session whose composer receives the drafts.
   * @param refs - durable images to re-attach.
   */
  const attachImages = async (
    sessionId: SessionId,
    refs: readonly ImageAttachmentRef[],
  ): Promise<void> => {
    const files: File[] = []
    for (const ref of refs) {
      const url = await ctx.conversation.resolveImage(sessionId, ref)
      const blob = await (await fetch(url)).blob()
      files.push(new File([blob], ref.name ?? 'image.png', { type: ref.mediaType }))
    }
    if (files.length === 0) return
    const drafts = ctx.conversation.createDraftImages(files)
    const actx = ctx.sessions.scope(sessionId)
    if (actx === undefined) return
    ctx.conversation.input.for(actx).addImages(drafts.map(draft => draft.id))
  }

  const toolRoster = ctx.conversation.composerToolRoster()
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: IMAGE2_TOOL_ID,
    locale: NS,
    // The tool row names this entry in menus that do not mount it (overflow,
    // and the focused chip's tool switch), so the label is required.
    label: () => t('chip.label'),
    store: image2Store,
    inject: (sessionId: SessionId) => ({
      hooks: {
        toolFocus: ctx.conversation.toolFocus.storeFor(sessionId),
        toolRoster,
      },
      setFocus: (id: string | null) => { ctx.conversation.toolFocus.set(sessionId, id) },
      setPresentation: (presentation: Parameters<typeof ctx.conversation.attachmentPresentation.set>[1]) => {
        ctx.conversation.attachmentPresentation.set(sessionId, presentation)
      },
      registerSubmitInterceptor: (
        interceptor: Parameters<typeof ctx.conversation.registerSubmitInterceptor>[1],
      ) => ctx.conversation.registerSubmitInterceptor(sessionId, interceptor),
      serializeDraftImages: (imageIds: Parameters<typeof ctx.conversation.serializeDraftImages>[0]) =>
        ctx.conversation.serializeDraftImages(imageIds),
      releaseDraftImage: (id: Parameters<typeof ctx.conversation.releaseDraftImage>[0]) => {
        ctx.conversation.releaseDraftImage(id)
      },
      generate: async (request: {
        prompt: string
        aspectRatio: '1:1' | '3:4' | '9:16' | '4:3' | '16:9'
        variants: 1 | 2 | 4 | 6
        images?: readonly { mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; data: string; name?: string }[]
      }) => {
        // Flip list blank before the vendor wait so New Session during a run
        // does not reuse this session. Hub also engages on interceptor success.
        // binding may be absent while the session kit is only partially composed.
        const sessions = ctx.sessions as Omit<typeof ctx.sessions, 'binding'> & { binding?: typeof ctx.sessions.binding }
        sessions.binding?.(sessionId)?.session.engage()
        const result = await ctx.remote.image2.generate({ sessionId, ...request })
        if (!result.ok) throw new Error(result.error.code)
        return result.value
      },
    }),
  }, Image2Chip))

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: IMAGE2_TOOL_ID,
    order: 30,
    locale: NS,
    store: image2Store,
    inject: (sessionId: SessionId) => ({
      hooks: { toolFocus: ctx.conversation.toolFocus.storeFor(sessionId) },
      listHistory: async () => {
        const result = await ctx.remote.image2.list({})
        if (!result.ok) throw new Error('image2.list failed')
        return result.value.value.items
      },
      setFavorite: async (jobId: Parameters<typeof ctx.remote.image2.setFavorite>[0]['jobId'], favorite: boolean) => {
        const result = await ctx.remote.image2.setFavorite({ jobId, favorite })
        if (!result.ok) throw new Error(result.error.code)
      },
      deleteJob: async (jobId: Parameters<typeof ctx.remote.image2.delete>[0]['jobId']) => {
        const result = await ctx.remote.image2.delete({ jobId })
        if (!result.ok) throw new Error('image2.delete failed')
      },
      attachImages: (refs: readonly ImageAttachmentRef[]) => attachImages(sessionId, refs),
    }),
  }, Image2Dock))

  ctx.slots.inject('conversation.input.attachments.structured', () => ctx.slots.register({
    name: 'conversation.input.attachments.structured',
    locale: NS,
  }, StructuredAttachments))

  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'image2-job',
    locale: NS,
    inject: (sessionId: SessionId) => ({
      loadImage: (attachment: ImageAttachmentRef) => ctx.conversation.resolveImage(sessionId, attachment),
      cancel: (jobId: Parameters<typeof ctx.remote.image2.cancel>[0]['jobId']) =>
        ctx.remote.image2.cancel({ sessionId, jobId }).then((result) => {
          if (!result.ok) throw new Error(result.error.code)
        }),
      retrySlot: (jobId: Parameters<typeof ctx.remote.image2.retrySlot>[0]['jobId'], index: number) =>
        ctx.remote.image2.retrySlot({ sessionId, jobId, index }).then((result) => {
          if (!result.ok) throw new Error(result.error.code)
        }),
      useAsReference: async (image: ImageAttachmentRef) => {
        await attachImages(sessionId, [image])
        // Continue-from-this-image only reads as one gesture if the composer
        // comes back in Image2 mode with the reference already staged.
        ctx.conversation.toolFocus.set(sessionId, IMAGE2_TOOL_ID)
      },
    }),
  }, Image2JobNode))

  ctx.slots.inject('tool.call.imagePrompt.actions', () => ctx.slots.register({
    name: 'tool.call.imagePrompt.actions',
    id: IMAGE2_TOOL_ID,
    locale: NS,
    store: image2Store,
    inject: (sessionId: SessionId) => ({
      setFocus: () => { ctx.conversation.toolFocus.set(sessionId, IMAGE2_TOOL_ID) },
    }),
  }, Image2UsePrompt))
}
