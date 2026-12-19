/** Primary video card renderer outside the chat's folded tool process. */
import { useCallback } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import { GenerateVideoRow } from './GenerateVideoRow.tsx'
import type { createVideoStore } from './settings.ts'
import type {} from './video-definition.ts'
import type { VideoJobId } from '@deepseek-ai/dsh-tool-generate-video/types'
import type { UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'

/** Slot-derived props of the replayable video chat node. */
export type VideoChatNodeProps = PropsRuntime<'conversation.chat.node', 'generated-video'>
  & PropsStore<ReturnType<typeof createVideoStore>> & PropsLocale<'generateVideo'>
  & InjectFace<{ activate: () => void; cancel: (jobId: VideoJobId) => Promise<void>; recordUiAction?: UiActionRecorder }>

/** Keep waiting, playback, and recovery visible when tool details are folded. */
export function VideoChatNode({
  node, inspectCall, sessionId, inputActions, actions, activate, cancel, recordUiAction, t,
}: VideoChatNodeProps) {
  const jobId = node.data.directJobId
  const cancelJob = useCallback((): Promise<void> => {
    if (jobId === undefined) return Promise.resolve()
    return cancel(jobId)
  }, [cancel, jobId])
  const inspectJob = useCallback((): void => {
    if (inspectCall !== undefined) inspectCall(node.data.block.callId)
  }, [inspectCall, node.data.block.callId])
  return <GenerateVideoRow block={node.data.block} toolName="generate_video" sessionId={sessionId}
    inputActions={inputActions} actions={actions} activate={activate} t={t}
    remake={node.data.remake}
    cancel={jobId === undefined ? undefined : cancelJob}
    inspect={jobId !== undefined || inspectCall === undefined ? undefined : inspectJob}
    recordUiAction={recordUiAction} />
}
