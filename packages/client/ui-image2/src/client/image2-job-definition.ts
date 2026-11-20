import type {
  ConversationLocation, ConversationNodeContext, ConversationNodeDefinition,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type {
  Image2JobEventData, Image2JobId, Image2JobSnapshot, Image2ModelSelection,
} from '@deepseek-ai/dsh-image2-mode/types'
import { image2JobEventValueOf } from '@deepseek-ai/dsh-image2-mode/types'

/** Keyed Chat payload for one Image2 job. */
export interface Image2JobChatData {
  readonly jobId: Image2JobId
  readonly prompt: string
  readonly aspectRatio: string
  readonly variants: number
  readonly snapshot: Image2JobSnapshot
  readonly status: 'running' | 'completed'
  /**
   * True once any `image2/job-end` has been folded for this job. Stays true
   * through a later in-place `retrySlot` (which emits progress again), so
   * sibling tiles keep their re-run actions while one slot is regenerating.
   */
  readonly settledOnce: boolean
  /** The model + quality selection this job ran with; absent on events written before model choice existed. */
  readonly model?: Image2ModelSelection
  /** Source image this job edits. Absent on a joint job and on events written before each-image edits. */
  readonly sourceIndex?: number
  /** How many source images that each-image edit contained. Present with `sourceIndex`. */
  readonly sourceCount?: number
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Image2 composer-mode generation job. */
    'image2-job': Image2JobChatData
  }
}

interface Image2JobState {
  readonly prompt: string
  readonly aspectRatio: string
  readonly variants: number
  readonly snapshot: Image2JobSnapshot
  readonly ended: boolean
  /** See {@link Image2JobChatData.settledOnce}. */
  readonly settledOnce: boolean
  readonly model?: Image2ModelSelection
  readonly sourceIndex?: number
  readonly sourceCount?: number
}

function payloadOf(event: { readonly type: string; readonly data: unknown }): Image2JobEventData | undefined {
  if (
    event.type !== 'image2/job-start'
    && event.type !== 'image2/job-progress'
    && event.type !== 'image2/job-end'
  ) return undefined
  return event.data as Image2JobEventData
}

function stateOf(
  data: Image2JobEventData,
  ended: boolean,
  settledOnce: boolean,
): Image2JobState {
  const value = image2JobEventValueOf(data)
  return {
    prompt: value.prompt,
    aspectRatio: value.aspectRatio,
    variants: value.variants,
    snapshot: value.snapshot,
    ended,
    settledOnce,
    ...value.model === undefined ? {} : { model: value.model },
    ...value.sourceIndex === undefined ? {} : { sourceIndex: value.sourceIndex },
    ...value.sourceCount === undefined ? {} : { sourceCount: value.sourceCount },
  }
}

function locationOf(context: ConversationNodeContext): ConversationLocation {
  return context.start?.location ?? context.matches[0]?.location ?? { kind: 'unresolved' }
}

function fallbackState(context: ConversationNodeContext<Image2JobState>): Image2JobState | undefined {
  const last = context.matches.at(-1)
  if (last === undefined) return undefined
  const data = payloadOf(last.event)
  if (data === undefined) return undefined
  const settledOnce = context.matches.some(match => match.event.type === 'image2/job-end')
  return stateOf(data, last.event.type === 'image2/job-end', settledOnce)
}

function viewData(jobId: Image2JobId, state: Image2JobState): Image2JobChatData {
  return {
    jobId,
    prompt: state.prompt,
    aspectRatio: state.aspectRatio,
    variants: state.variants,
    snapshot: state.snapshot,
    status: state.ended ? 'completed' : 'running',
    settledOnce: state.settledOnce,
    ...state.model === undefined ? {} : { model: state.model },
    ...state.sourceIndex === undefined ? {} : { sourceIndex: state.sourceIndex },
    ...state.sourceCount === undefined ? {} : { sourceCount: state.sourceCount },
  }
}

/** Image2 job Conversation Node: whole-snapshot checkpoints, progress on animation frames. */
export const image2JobDefinition: ConversationNodeDefinition<Image2JobState> = {
  kind: 'image2-job',
  target: 'chat',
  match: (event) => {
    const data = payloadOf(event)
    if (data === undefined) return null
    const role = event.type === 'image2/job-start' ? 'start' : 'update'
    return { id: String(data.jobId), role }
  },
  publication: match => match.event.type === 'image2/job-progress' ? 'animation-frame' : 'immediate',
  start: (_context, match) => {
    const data = payloadOf(match.event)
    if (data === undefined) {
      throw new Error('image2-job: start match is not an image2/job event')
    }
    return stateOf(data, false, false)
  },
  update: (_context, match) => {
    const data = payloadOf(match.event)
    if (data === undefined) return _context.state
    const ended = match.event.type === 'image2/job-end'
    const settledOnce = _context.state.settledOnce || ended
    return stateOf(data, ended, settledOnce)
  },
  buildViewNode: (context): ChatConversationViewNode | null => {
    const state = context.state ?? fallbackState(context)
    if (state === undefined) return null
    const first = context.start ?? context.matches[0]
    if (first === undefined) return null
    const jobId = payloadOf(first.event)?.jobId
    if (jobId === undefined) return null
    return {
      key: context.key,
      kind: 'image2-job',
      id: context.id,
      target: 'chat',
      anchorSeq: first.event.seq,
      location: locationOf(context),
      visibility: 'visible',
      data: viewData(jobId, state),
    }
  },
}
