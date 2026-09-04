/** Browser attachment plugin: fills conversation's composer and image slots. */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerAttachmentPresentation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-client-ui-trajectory/client'
import { ComposerAttachments } from './ComposerAttachments.tsx'
import { MessageImages } from './MessageImages.tsx'

/** Services required by this presentation plugin. */
export const inject = ['slots', 'conversation']

/** Stable rail source for the no-session composer bar. */
const RAIL_PRESENTATION: ComposerAttachmentPresentation = { kind: 'rail' }
const ABSENT_PRESENTATION = {
  getSnapshot: (): ComposerAttachmentPresentation => RAIL_PRESENTATION,
  subscribe: () => () => {},
}

/** Register attachment presentation without exporting React components as package values. */
export function apply(ctx: ClientContext): void {
  ctx.slots.inject('conversation.input.attachments', () => ctx.slots.register({
    name: 'conversation.input.attachments',
    locale: 'conversation',
    children: {
      'conversation.input.attachments.structured': { kind: 'single', scope: 'session' },
    },
    inject: (sessionId: SessionId | undefined) => ({
      hooks: {
        presentation: sessionId === undefined
          ? ABSENT_PRESENTATION
          : ctx.conversation.attachmentPresentation.storeFor(sessionId),
      },
    }),
  }, ComposerAttachments))
  ctx.slots.inject('conversation.message.images', () => ctx.slots.register({
    name: 'conversation.message.images',
    locale: 'conversation',
  }, MessageImages))
  ctx.slots.inject('conversation.trajectory.images', () => ctx.slots.register({
    name: 'conversation.trajectory.images',
    locale: 'conversation',
  }, MessageImages))
  // The tool image gallery reuses the message gallery renderer: its owner
  // carries the same images/loadImage/align share the message arm does.
  ctx.slots.inject('tool.call.images', () => ctx.slots.register({
    name: 'tool.call.images',
    locale: 'conversation',
  }, MessageImages))
}
