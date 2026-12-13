// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { EMPTY_CHAT_SNAPSHOT, type ChatConversationViewNode, type ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import {
  countOperatorCards, createOperatorWorkspace, isOperatorSessionId, matchesOperatorFilter,
} from '../src/client/operator-workspace.ts'

function fakeChatSnapshot(entries: Array<{ kind: string; data: unknown }>): ChatSnapshot {
  const nodes: ChatConversationViewNode[] = entries.map((item, idx) => ({
    key: `${item.kind}/${idx}`,
    kind: item.kind,
    id: `n-${idx}`,
    target: 'chat',
    anchorSeq: SessionSeq(idx),
    location: { kind: 'session' },
    visibility: 'visible',
    data: item.data,
  }))
  return {
    ...EMPTY_CHAT_SNAPSHOT,
    nodes: { ...EMPTY_CHAT_SNAPSHOT.nodes, values: () => nodes },
  }
}

describe('operator workspace store', () => {
  it('recognizes operator daily Session IDs and filters card states', () => {
    expect(isOperatorSessionId(SessionId('video-remake-2026-12-08'))).toBe(true)
    expect(isOperatorSessionId(SessionId('tenant-chat-1'))).toBe(false)
    expect(isOperatorSessionId(undefined)).toBe(false)

    expect(matchesOperatorFilter('all', false)).toBe(true)
    expect(matchesOperatorFilter('all', true)).toBe(true)
    expect(matchesOperatorFilter('ready', false)).toBe(true)
    expect(matchesOperatorFilter('ready', true)).toBe(false)
    expect(matchesOperatorFilter('ready', false, false, true)).toBe(false)
    expect(matchesOperatorFilter('delivered', false)).toBe(false)
    expect(matchesOperatorFilter('delivered', true)).toBe(true)
  })

  it('derives stable card counts and resets filter when jumping to pending cards', () => {
    const store = createSnapshotStore<ChatSnapshot | undefined>(fakeChatSnapshot([
      { kind: 'video-remake-operator', data: { task: {} } },
      { kind: 'video-remake-operator', data: { task: {}, delivery: { filename: 'ok.mp4' } } },
      { kind: 'video-remake-operator', data: { task: {}, cancelled: true } },
      { kind: 'assistant', data: {} },
    ]))
    const ctx = new Context()
    Object.defineProperties(ctx, {
      uiConversation: { value: { binding: () => ({ target: () => store }) } },
    })

    const workspace = createOperatorWorkspace(ctx)
    const sid = SessionId('video-remake-2026-12-08')
    const counts = workspace.countsSource(sid)
    const firstCounts = counts.getSnapshot()
    expect(firstCounts).toEqual({ total: 3, pending: 1, delivered: 1 })
    expect(counts.getSnapshot()).toBe(firstCounts)

    expect(countOperatorCards(undefined)).toEqual({ total: 0, pending: 0, delivered: 0 })

    const filter = workspace.filterSource(sid)
    expect(filter.getSnapshot()).toBe('all')
    workspace.setFilter(sid, 'delivered')
    expect(filter.getSnapshot()).toBe('delivered')

    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0)
      return 1
    })
    try {
      workspace.jumpToPending(sid)
      expect(filter.getSnapshot()).toBe('all')
    } finally {
      raf.mockRestore()
    }
  })
})
