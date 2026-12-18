import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
/** Browser attachment plugin: composer entries and independently replaceable image galleries. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerAttachmentPresentation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SlotFactoryMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-trajectory/client'
import type {} from '@deepseek-ai/dsh-client-ui-file-drag/client'
import { ComposerAttachments, ComposerAttachmentRail, type ComposerAttachmentsInjected } from './ComposerAttachments.tsx'
import { MessageImages, MessageImagesContent } from './MessageImages.tsx'

type MessageImagesInjected = SlotFactoryMap['conversation.images.content']['inject']

/** Services required by this presentation plugin. */
export const inject = ['slots', 'conversation', 'fileDrag']

/** Stable rail source for the no-session composer bar. */
const RAIL_PRESENTATION: ComposerAttachmentPresentation = { kind: 'rail' }
const ABSENT_PRESENTATION = {
  getSnapshot: (): ComposerAttachmentPresentation => RAIL_PRESENTATION,
  subscribe: () => () => {},
}

const ABSENT_ATTACHMENT_TOOL = {
  getSnapshot: (): string | null => null,
  subscribe: () => () => {},
}

/**
 * Register composer attachments and the shared gallery with its domain adapters.
 * @param ctx - client plugin context with the Slot registry.
 */
export function apply(ctx: ClientContext): void {
  ctx.slots.registerFactory({
    name: 'conversation.images.content', scope: 'root', locale: 'conversation',
    inject: (): MessageImagesInjected => ({
      fileDrag: ctx.fileDrag.actions,
    }),
  }, MessageImagesContent)
  ctx.slots.registerFactory({
    name: 'conversation.attachments.rail', scope: 'session-maybe', locale: 'conversation',
  }, ComposerAttachmentRail)
  ctx.slots.inject('conversation.input.attachments', () => ctx.slots.register({
    name: 'conversation.input.attachments',
    locale: 'conversation',
    children: {
      'conversation.input.attachments.structured': { kind: 'single', scope: 'session' },
      'conversation.input.attachments.presentation': { kind: 'chain', scope: 'session' },
    },
    inject: (sessionId: SessionId | undefined): ComposerAttachmentsInjected => ({
      readFileDrag: ctx.fileDrag.read,
      hooks: {
        presentation: sessionId === undefined
          ? ABSENT_PRESENTATION
          : ctx.conversation.attachmentPresentation.storeFor(sessionId),
        attachmentTool: sessionId === undefined ? ABSENT_ATTACHMENT_TOOL : ctx.conversation.toolFocus.storeFor(sessionId),
      },
    }),
  }, ComposerAttachments))
  ctx.slots.inject('conversation.chat.message.images', () => ctx.slots.register({
    name: 'conversation.chat.message.images', priority: 100,
  }, MessageImages))
  ctx.slots.inject('conversation.chat.user.images', () => ctx.slots.register({
    name: 'conversation.chat.user.images', priority: 100,
  }, MessageImages))
  ctx.slots.inject('conversation.trajectory.images', () => ctx.slots.register({
    name: 'conversation.trajectory.images', priority: 100,
  }, MessageImages))
  ctx.slots.inject('tool.call.images', () => ctx.slots.register({
    name: 'tool.call.images', priority: 100,
  }, MessageImages))
}
