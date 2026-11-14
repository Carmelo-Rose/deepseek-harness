/** Closing-reply review entry derived from the Turn's settled script_cut results. */
// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ConversationMatch, ConversationStartMatch, ConversationTurnDataMap, TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TurnTailOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { GlobalStandardProps, SessionStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { MessageId, ToolCallId } from '@deepseek-ai/dsh-llm'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { Tail } from '../src/client/Tail.tsx'
import { scriptCutTurnDefinition, taskForClosing, type ScriptCutTurnData } from '../src/client/turn.ts'
import { zh } from '../src/client/locales.ts'

const t = (key: string) => (zh as Record<string, string>)[key] ?? key
const taskId = '0870eccc-d864-4fdd-95ef-c0b061e5386b'
afterEach(cleanup)

const unused = (): never => { throw new Error('This isolated component does not consume framework hooks') }
const standard: GlobalStandardProps & SessionStandardProps = {
  sessionId: SessionId('script-cut-tail-test'), useSession: unused, useProjection: unused,
  useConversation: unused, useInput: unused, useChat: unused, useTrajectory: unused,
  useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused,
  usePanelInfo: unused, useResource: unused, useWorkspaces: unused,
  inputActions: {
    captureInsertion: unused, insertText: unused, insertQuote: unused, setDraft: unused, persistDraft: unused,
    addAttachments: unused, removeAttachment: unused, pruneAttachments: unused, submit: unused,
  },
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
  useContextMenu: contextMenuHook(),
}

const update = (event: SessionEvent): ConversationMatch => ({ event, role: 'update', location: { kind: 'unresolved' } })
const call = (seq: number, callId: string, name: string): ConversationMatch => {
  const id = brandString<ToolCallId>(callId)
  return update({
    type: 'tool/call', seq: SessionSeq(seq), time: seq,
    data: { turn: 1, step: 1, callId: id, name, arguments: '{}' },
  })
}
const result = (seq: number, callId: string, meta: JsonValue, isError = false): ConversationMatch => {
  const id = brandString<ToolCallId>(callId)
  return update({
    type: 'tool/result', seq: SessionSeq(seq), time: seq, surfaceOp: 'append',
    data: {
      turn: 1, step: 1, meta,
      message: {
        id: brandString<MessageId>(`r-${callId}`), role: 'tool', toolCallId: id,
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
  const props = { ...standard, ...owner({ taskId, seq: 2 }, 9), openReview, t }
  render(<Tail {...props} />)
  fireEvent.click(screen.getByRole('button', { name: '打开审片' }))
  expect(openReview).toHaveBeenCalledWith(taskId)
})

it('omits the closing-reply entry for a trim task', () => {
  const task = fold(call(1, 'a', 'script_cut'), result(2, 'a', { taskId, action: 'create', mode: 'trim' }))
  const openReview = vi.fn()
  const props = { ...standard, ...owner(task, 3), openReview, t }
  const { container } = render(<Tail {...props} />)
  expect(container.innerHTML).toBe('')
  expect(openReview).not.toHaveBeenCalled()
})

it('declines Turns without a task or whose task settled after the closing reply', () => {
  expect(taskForClosing(owner({ taskId, seq: 2, mode: 'trim' }, 9))).toBe(taskId)
  expect(taskForClosing(owner(undefined, 9))).toBeNull()
  expect(taskForClosing(owner({ taskId, seq: 12 }, 9))).toBeNull()
  const props = { ...standard, ...owner(undefined, 9), openReview: vi.fn(), t }
  const { container } = render(<Tail {...props} />)
  expect(container.innerHTML).toBe('')
})
