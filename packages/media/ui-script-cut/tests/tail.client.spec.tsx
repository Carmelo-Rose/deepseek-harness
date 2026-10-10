/** Closing-reply review entry derived from the Turn's settled script_cut results. */
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ConversationMatch, ConversationStartMatch, ConversationTurnDataMap, TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TurnTailOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { GlobalStandardProps, SessionStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { MessageId, ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import { SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { Tail } from '../src/client/Tail.tsx'
import { scriptCutTurnDefinition, taskForClosing, type ScriptCutTurnData } from '../src/client/turn.ts'
import { zh } from '../src/client/locales.ts'
import type { View } from '../src/client/wire.ts'

const t = (key: string, values?: Record<string, unknown>) =>
  ((zh as Record<string, string>)[key] ?? key).replace(/\{(\w+)\}/g, (part, name: string) => String(values?.[name] ?? part))
const taskId = '0870eccc-d864-4fdd-95ef-c0b061e5386b'
afterEach(cleanup)

const unused = (): never => { throw new Error('This isolated component does not consume framework hooks') }
const standard: GlobalStandardProps & SessionStandardProps = {
  sessionId: SessionId('script-cut-tail-test'), useSession: unused, useProjection: unused,
  useConversation: unused, useInput: unused, useChat: unused, useTrajectory: unused,
  useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused,
  usePanelInfo: unused, useResource: unused, useWorkspaces: unused,
  inputActions: {
    captureInsertion: unused, insertText: unused, setDraft: unused, persistDraft: unused,
    addAttachments: unused, removeAttachment: unused, pruneAttachments: unused, submit: unused,
  },
}

const update = (event: SessionEvent): ConversationMatch => ({ event, role: 'update', location: { kind: 'unresolved' } })
const call = (seq: number, callId: string, name: string): ConversationMatch => {
  const id = ToolCallId(callId)
  return update({
    type: 'tool/call', seq: SessionSeq(seq), time: seq,
    data: { turn: 1, step: 1, callId: id, name, arguments: '{}' },
  })
}
const result = (seq: number, callId: string, meta: JsonValue, isError = false): ConversationMatch => {
  const id = ToolCallId(callId)
  return update({
    type: 'tool/result', seq: SessionSeq(seq), time: seq, surfaceOp: 'append',
    data: {
      turn: 1, step: 1, meta,
      message: {
        id: MessageId(`r-${callId}`), role: 'tool', toolCallId: id,
        source: { kind: 'tool', callId: id }, content: [], ...(isError ? { isError: true } : {}),
      },
    },
  })
}

/** Fold events through the Definition and return the Turn value it publishes. */
function fold(...matches: ConversationMatch[]): ScriptCutTurnData | undefined {
  const start: ConversationStartMatch = {
    event: { type: 'turn/start', seq: SessionSeq(0), time: 0, data: { turn: 1 } },
    role: 'start', location: { kind: 'unresolved' },
  }
  const context = { key: 'scriptCut:1', kind: 'scriptCut', id: '1', matches: [start], start, state: undefined, current: new Map() }
  let state = scriptCutTurnDefinition.start(context, start, { previous: () => undefined })
  for (const next of matches) {
    if (scriptCutTurnDefinition.match(next.event) !== null) state = scriptCutTurnDefinition.update({ ...context, state }, next)
  }
  const built = scriptCutTurnDefinition.buildLocationData?.({ ...context, state }, 'turn', null)
  if (built?.kind === 'turn') expect(built.key).toBe(scriptCutTurnDefinition.kind)
  return built?.kind === 'turn' && built.key === 'scriptCut' ? built.value : undefined
}

function owner(task: ScriptCutTurnData | undefined, seq: number): TurnTailOwnerProps {
  const values: Partial<ConversationTurnDataMap> = task === undefined ? {} : { scriptCut: task }
  const data: TurnLocation['data'] = {
    get: key => values[key],
    source: key => ({ getSnapshot: () => values[key], subscribe: () => () => {} }),
  }
  return { seq, openFile: () => {}, turn: { turn: 1, start: undefined, end: undefined, status: 'closed', steps: [], data } }
}

const trimView: View = {
  id: taskId, sourceName: 'clip.mp4', source: 'api/script-cut?asset=source', script: '', mode: 'trim', trim: {
    duration: 20, transcriptionAvailable: true, retake: 'both', retakes: [], variants: [
      { id: '去停顿', label: '去停顿', keep: 'later', video: 'api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF', download: 'api/script-cut?asset=trim-video&variant=%E5%8E%BB%E5%81%9C%E9%A1%BF&download', checkImage: '', segments: [[0, 18]], cuts: [], length: 18, rendered: 18 },
    ],
  }, stage: 'ready', error: '', jobId: null, currentVersion: 1, selectedVersion: 1, versions: [{ version: 1, createdAt: '', review: '' }], beats: [], checks: [],
  media: { cut: 'api/script-cut?asset=trim-video', voice: '', sample: '', source: 'api/script-cut?asset=source', reference: 'api/script-cut?asset=trim-video&download', report: 'api/script-cut?asset=report', edl: '' },
}

it('records the latest task named by a successful script_cut result in the Turn', () => {
  expect(fold(call(1, 'a', 'script_cut'), result(2, 'a', { taskId, action: 'create' }))).toEqual({ taskId, seq: 2 })
  expect(scriptCutTurnDefinition.match(call(3, 'b', 'write').event)).toBeNull()
  expect(fold(call(1, 'a', 'write'), result(2, 'a', { taskId }))).toBeUndefined()
  expect(fold(call(1, 'a', 'script_cut'), result(2, 'a', { taskId }, true))).toBeUndefined()
  expect(fold(call(1, 'a', 'script_cut'), result(2, 'a', { action: 'create' }))).toBeUndefined()
})

it('retains a trim task mode in the Turn when later tool results omit it', () => {
  expect(fold(
    call(1, 'a', 'script_cut'), result(2, 'a', { taskId, action: 'create', mode: 'trim' }),
    call(3, 'b', 'script_cut'), result(4, 'b', { taskId, action: 'inspect' }),
  )).toEqual({ taskId, seq: 4, mode: 'trim' })
})

it('opens the review from the closing reply of a Turn that handled a task', () => {
  const openReview = vi.fn()
  const props = { ...standard, ...owner({ taskId, seq: 2 }, 9), openReview, read: vi.fn(), pollIntervalMs: 100, t }
  render(<Tail {...props} />)
  fireEvent.click(screen.getByRole('button', { name: '打开审片' }))
  expect(openReview).toHaveBeenCalledWith(taskId)
})

it('labels the closing-reply entry for a trim task', () => {
  const task = fold(call(1, 'a', 'script_cut'), result(2, 'a', { taskId, action: 'create', mode: 'trim' }))
  const openReview = vi.fn()
  const props = { ...standard, ...owner(task, 3), openReview, read: vi.fn().mockResolvedValue(trimView), pollIntervalMs: 100, t }
  render(<Tail {...props} />)
  fireEvent.click(screen.getByRole('button', { name: '打开口播去停顿审片' }))
  expect(openReview).toHaveBeenCalledWith(taskId)
})

it('declines Turns without a task or whose task settled after the closing reply', () => {
  expect(taskForClosing(owner({ taskId, seq: 2, mode: 'trim' }, 9))).toBe(taskId)
  expect(taskForClosing(owner(undefined, 9))).toBeNull()
  expect(taskForClosing(owner({ taskId, seq: 12 }, 9))).toBeNull()
  const props = { ...standard, ...owner(undefined, 9), openReview: vi.fn(), read: vi.fn(), pollIntervalMs: 100, t }
  const { container } = render(<Tail {...props} />)
  expect(container.innerHTML).toBe('')
})

it('shows the published main video and download in the trim turn tail', async () => {
  const openReview = vi.fn()
  const props = { ...standard, ...owner({ taskId, seq: 2, mode: 'trim' }, 9), openReview, read: vi.fn().mockResolvedValue(trimView), pollIntervalMs: 100, t }
  render(<Tail {...props} />)
  const video = await screen.findByLabelText('原声成片 · 去停顿')
  expect(video.getAttribute('src')).toBe(trimView.trim?.variants[0]?.video)
  expect(screen.getByRole('link', { name: '下载视频' }).getAttribute('href')).toBe(trimView.trim?.variants[0]?.download)
})

it('does not show a video until a trim version has been published and keeps failures visible', async () => {
  const failed = { ...trimView, stage: 'failed', currentVersion: 0, selectedVersion: 0, versions: [], trim: null }
  const props = { ...standard, ...owner({ taskId, seq: 2, mode: 'trim' }, 9), openReview: vi.fn(), read: vi.fn().mockResolvedValue(failed), pollIntervalMs: 100, t }
  render(<Tail {...props} />)
  expect((await screen.findByRole('alert')).textContent).toContain('尚无已发布的视频')
  expect(document.querySelector('video')).toBeNull()
})

it('keeps a completed background review pending until the result is published', async () => {
  const reviewing = { ...trimView, stage: 'reviewing', currentVersion: 0, selectedVersion: 0, versions: [], trim: null }
  const props = { ...standard, ...owner({ taskId, seq: 2, mode: 'trim' }, 9), openReview: vi.fn(), read: vi.fn().mockResolvedValue(reviewing), pollIntervalMs: 100, t }
  render(<Tail {...props} />)
  expect((await screen.findByRole('status')).textContent).toBe('画面复核中')
  expect(document.querySelector('video')).toBeNull()
})

it('retains the previous published video while reporting a retry failure', async () => {
  const failed = { ...trimView, stage: 'failed', error: 'render failed' }
  const props = { ...standard, ...owner({ taskId, seq: 2, mode: 'trim' }, 9), openReview: vi.fn(), read: vi.fn().mockResolvedValue(failed), pollIntervalMs: 100, t }
  render(<Tail {...props} />)
  expect((await screen.findByRole('alert')).textContent).toContain('处理失败')
  expect(document.querySelector('video')?.getAttribute('src')).toBe(trimView.trim?.variants[0]?.video)
})
