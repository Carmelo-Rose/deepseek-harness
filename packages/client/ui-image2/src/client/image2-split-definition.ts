import type {
  ConversationLocation, ConversationNodeContext, ConversationNodeDefinition,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-image2-mode/types'
import type { Image2SplitEventData, Image2SplitId } from '@deepseek-ai/dsh-image2-mode/types'

/** Keyed Chat payload for one committed panel split. */
export interface Image2SplitChatData {
  readonly splitId: Image2SplitId
  /** The collage the panels came out of. */
  readonly source: ImageAttachmentRef
  /** Committed panels in cut order. */
  readonly panels: readonly ImageAttachmentRef[]
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Panels cut out of one generated collage. */
    'image2-split': Image2SplitChatData
  }
}

/** A split is one settled fact, so its State is the event payload itself. */
type Image2SplitState = Image2SplitEventData

function payloadOf(event: { readonly type: string; readonly data: unknown }): Image2SplitEventData | undefined {
  if (event.type !== 'image2/split') return undefined
  return event.data as Image2SplitEventData
}

function locationOf(context: ConversationNodeContext): ConversationLocation {
  return context.start?.location ?? context.matches[0]?.location ?? { kind: 'unresolved' }
}

/**
 * Split Conversation Node: one event, one card. The panels are attachments the
 * moment the Host commits them, so this Node only has to name the log entry
 * that owns them — reopening the Session rebuilds the same card from the same
 * event rather than from anything the browser kept.
 */
export const image2SplitDefinition: ConversationNodeDefinition<Image2SplitState> = {
  kind: 'image2-split',
  target: 'chat',
  match: (event) => {
    const data = payloadOf(event)
    if (data === undefined) return null
    return { id: String(data.splitId), role: 'start' }
  },
  start: (_context, match) => {
    const data = payloadOf(match.event)
    if (data === undefined) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2-split: start match is not an image2/split event')
    }
    return data
  },
  // A split never changes: the Host writes one event once it has committed
  // every panel, so there is no later match to fold in.
  update: context => context.state,
  buildViewNode: (context): ChatConversationViewNode | null => {
    const first = context.start ?? context.matches[0]
    if (first === undefined) return null
    const state = context.state ?? payloadOf(first.event)
    if (state === undefined) return null
    return {
      key: context.key,
      kind: 'image2-split',
      id: context.id,
      target: 'chat',
      anchorSeq: first.event.seq,
      location: locationOf(context),
      visibility: 'visible',
      data: {
        splitId: state.splitId,
        source: state.source,
        panels: state.panels,
      },
    }
  },
}
