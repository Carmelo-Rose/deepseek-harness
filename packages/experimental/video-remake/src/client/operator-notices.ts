/** Browser lifecycle for the operator's pending video remake tasks. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '../operator-record.ts'

/** Shared view of pending operator daily Sessions and queued new-task notices. */
export interface OperatorNoticesSnapshot {
  readonly pending: ReadonlyMap<SessionId, number>
  readonly total: number
  readonly notices: readonly SessionId[]
}

/** Controller for tracking pending operator jobs and surfacing new-task toasts. */
export interface OperatorNotices {
  readonly state: SnapshotStore<OperatorNoticesSnapshot>
  dismiss(this: void, sessionId: SessionId): void
  reveal(this: void, sessionId: SessionId): void
  start(this: void): () => void
}

function samePending(left: ReadonlyMap<SessionId, number>, right: ReadonlyMap<SessionId, number>): boolean {
  if (left.size !== right.size) return false
  for (const [id, count] of left) {
    if (right.get(id) !== count) return false
  }
  return true
}

/**
 * Derive pending task counts per daily Session from the Host-synced Session list.
 * @param ctx - workspace navigation and Session list bindings.
 * @returns store and actions injected into the sidebar tag, toast, and tab badge.
 */
export function createOperatorNotices(ctx: Context): OperatorNotices {
  const state = createSnapshotStore<OperatorNoticesSnapshot>({ pending: new Map(), total: 0, notices: [] })
  let initialized = false

  const sync = (): void => {
    const list = ctx.sessions.list.getSnapshot()
    const pending = new Map<SessionId, number>()
    let total = 0
    for (const id of list.ids) {
      const count = list.byId[id]?.projectionValues?.videoRemakeOperatorJobs
      if (count !== undefined && count > 0) {
        pending.set(id, count)
        total += count
      }
    }
    const previous = state.getSnapshot()
    const isReady = list.phase === 'ready'
    const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden'
    const existingNotices = previous.notices.filter(id => pending.has(id))
    const fresh: SessionId[] = []
    if (isReady && initialized && visible) {
      for (const [id, count] of pending) {
        const prior = previous.pending.get(id) ?? 0
        if (count > prior && !existingNotices.includes(id)) fresh.push(id)
      }
    }
    if (isReady) initialized = true
    if (samePending(previous.pending, pending) && previous.total === total
      && fresh.length === 0 && existingNotices.length === previous.notices.length) {
      return
    }
    state.set({ pending, total, notices: [...existingNotices, ...fresh] })
  }

  const dismiss = (sessionId: SessionId): void => {
    const previous = state.getSnapshot()
    const notices = previous.notices.filter(id => id !== sessionId)
    if (notices.length !== previous.notices.length) state.set({ ...previous, notices })
  }

  const reveal = (sessionId: SessionId): void => {
    ctx.uiWorkspace.openSession(sessionId)
    dismiss(sessionId)
  }

  return {
    state,
    dismiss,
    reveal,
    start: (): (() => void) => {
      const unsubscribe = ctx.sessions.list.subscribe(sync)
      sync()
      return unsubscribe
    },
  }
}
