/** Incremental chat projection of the durable generate_video call and result. */
import type { ConversationNodeDefinition, ToolCallBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatConversationViewNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/types'
import type { HatRemakeCheckpoint, VideoJobData, VideoJobDataV2, VideoJobId } from '@deepseek-ai/dsh-tool-generate-video/types'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'

/** Video card state reconstructed from one call's logged events. */
export interface VideoChatData {
  block: ToolCallBlock
  directJobId?: VideoJobId
  remake?: HatRemakeCheckpoint
}

function directData(data: VideoJobData | VideoJobDataV2, seq: SessionSeq, time: number): VideoChatData {
  const remake = 'remake' in data ? data.remake : undefined
  const modelSettings = (() => {
    if (!('model' in data)) return {}
    return { model: data.model, inputMode: data.inputMode,
      ...(data.input.kind === 'video-reference' ? { startSeconds: data.input.startSeconds, requireAudio: data.input.requireAudio } : {}),
      ...(data.seed === undefined ? {} : { seed: data.seed }),
      ...(data.promptSkill === undefined ? {} : { promptSkill: data.promptSkill }) }
  })()
  const argsRaw = JSON.stringify({
    prompt: data.prompt, aspectRatio: data.aspectRatio, resolution: data.resolution, duration: data.duration, ...modelSettings,
    ...(remake === undefined ? {} : { templateId: remake.templateId }),
  })
  const args = PartialArguments.fromText(argsRaw)
  if (data.status === 'running') return {
    directJobId: data.jobId,
    ...(remake === undefined ? {} : { remake }),
    block: { phase: 'start', callId: data.jobId, name: 'generate_video', argsRaw, args, turn: 0, step: 0, time, subCalls: [] },
  }
  const files = data.content.flatMap(block => block.type === 'file' ? [block.attachment] : [])
  const resultFiles = (() => {
    if ('model' in data) return data.status === 'succeeded' ? [data.output] : []
    return remake === undefined ? files : files.slice(-1)
  })()
  const errorPart = (() => {
    if (data.status === 'stopped') return { error: { name: 'VideoStopped', code: 'interrupted' } }
    if (data.status === 'failed') return { error: { name: 'VideoFailed', code: 'video-failed', reason: data.error } }
    return {}
  })()
  return {
    directJobId: data.jobId,
    ...(remake === undefined ? {} : { remake }),
    block: {
      kind: 'tool-result', seq, time, callId: data.jobId, callTime: null,
      name: 'generate_video', args, call: { name: 'generate_video', argsRaw }, content: [], isError: data.status !== 'succeeded',
      meta: { aspectRatio: data.aspectRatio, resolution: data.resolution, duration: data.duration, ...modelSettings,
        ...(remake === undefined ? {} : { remake }), files: resultFiles },
      ...errorPart,
      subCalls: [],
    },
  }
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Video generation status and durable playback outside folded tool details. */
    'generated-video': VideoChatData
  }
}

/** One video call's chat card; unrelated results never initialize a card. */
export const videoDefinition: ConversationNodeDefinition<VideoChatData> = {
  kind: 'generated-video', target: 'chat',
  match: (event) => {
    if (event.type === 'video/generation' || event.type === 'video/generation-v2') return { id: `direct:${event.data.jobId}`, role: 'start' }
    if (event.type === 'tool/call' && event.data.name === 'generate_video') {
      return { id: String(event.data.callId), role: 'start' }
    }
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) {
      return { id: String(event.data.message.source.callId), role: 'update' }
    }
    return null
  },
  start: (_context, match) => {
    if (match.event.type === 'video/generation' || match.event.type === 'video/generation-v2') return directData(match.event.data, match.event.seq, match.event.time)
    if (match.event.type !== 'tool/call') throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('generated-video: start requires a video tool call')
    const { callId, name, arguments: argsRaw, turn, step } = match.event.data
    return { block: {
      phase: 'start', callId: String(callId), name, argsRaw, args: PartialArguments.fromText(argsRaw),
      turn, step, time: match.event.time, subCalls: [],
    } }
  },
  update: (context, match) => {
    if (match.event.type === 'video/generation' || match.event.type === 'video/generation-v2') return directData(match.event.data, match.event.seq, match.event.time)
    if (match.event.type !== 'tool/result') return context.state
    const { message, meta, error } = match.event.data
    const previous = context.state.block
    if ('kind' in previous) return context.state
    return { block: {
      kind: 'tool-result', seq: match.event.seq, time: match.event.time,
      callId: String(message.source.callId), callTime: previous.time,
      name: previous.name, args: previous.args,
      call: { name: previous.name, argsRaw: previous.phase === 'start' ? previous.argsRaw : '' },
      content: message.content, isError: message.isError === true, meta,
      ...(error === undefined ? {} : { error }), subCalls: [],
    } }
  },
  buildViewNode: (context): ChatConversationViewNode | null => {
    if (context.state === undefined || context.start === undefined) return null
    return {
      key: context.key, kind: 'generated-video', id: context.id, target: 'chat',
      // Playback remains actionable after the originating Turn's process folds.
      anchorSeq: context.start.event.seq, location: { kind: 'session' },
      visibility: 'visible', data: context.state,
    }
  },
}
