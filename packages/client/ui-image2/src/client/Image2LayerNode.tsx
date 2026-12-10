/** Rebuilds committed Image2 layers as one conversation result. */
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2LayerSplit } from '@deepseek-ai/dsh-image2-mode/types'
import { Image2LayerResult } from './Image2Layers.tsx'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Source and ordered layers of a completed semantic split. */
    'image2-layers': Image2LayerSplit
  }
}

function layersOf(event: { readonly type: string; readonly data: unknown }): Image2LayerSplit | undefined {
  return event.type === 'image2/layers' ? event.data as Image2LayerSplit : undefined
}

/** A committed layer stack is one conversation node keyed by its split id. */
export const image2LayersDefinition: ConversationNodeDefinition<Image2LayerSplit> = {
  kind: 'image2-layers',
  target: 'chat',
  match: event => {
    const stack = layersOf(event)
    return stack === undefined ? null : { id: String(stack.splitId), role: 'start' }
  },
  start: (_context, match) => {
    const stack = layersOf(match.event)
    if (stack === undefined) throw new Error('image2-layers: missing layer result')
    return stack
  },
  update: context => context.state,
  buildViewNode: context => {
    const first = context.start
    const stack = context.state
    if (first === undefined || stack === undefined) return null
    return {
      key: context.key,
      kind: 'image2-layers',
      id: context.id,
      target: 'chat',
      anchorSeq: first.event.seq,
      location: first.location ?? { kind: 'unresolved' },
      visibility: 'visible',
      data: stack,
    }
  },
}

type LayerNodeProps = PropsRuntime<'conversation.chat.node', 'image2-layers'> & PropsLocale<'image2'> & InjectFace<{
  readonly loadImage: (image: ImageAttachmentRef, variant: ImageDisplayVariant) => Promise<string>
}>

/**
 * Render one durable Image2 layer result in its owning conversation.
 * @param props - committed stack, scoped image resolver, and locale.
 * @returns the layer result card.
 */
export function Image2LayerNode({ node, loadImage, t }: LayerNodeProps) {
  return <Image2LayerResult stack={node.data} loadImage={loadImage} t={t} />
}

