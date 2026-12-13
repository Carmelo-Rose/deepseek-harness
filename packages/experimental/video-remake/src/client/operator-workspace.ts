/** Session-scoped filter and live summary counts for the operator's daily task feed. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatSnapshot } from '@deepseek-ai/dsh-client-ui-chat/client'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Filter pills available in the operator workbench footer bar. */
export type OperatorFilter = 'all' | 'ready' | 'delivered'

/** Live counts of operator cards loaded in one daily Session. */
export interface OperatorCounts {
  readonly total: number
  readonly pending: number
  readonly delivered: number
}

/** Control face injected into operator task cards and the daily footer bar. */
export interface OperatorWorkspace {
  readonly countsSource: (sessionId: SessionId) => ObservableSnapshot<OperatorCounts>
  readonly filterSource: (sessionId: SessionId) => ObservableSnapshot<OperatorFilter>
  readonly setFilter: (sessionId: SessionId, filter: OperatorFilter) => void
  readonly jumpToPending: (sessionId: SessionId) => void
}

const operatorSessionPattern = /^video-remake-\d{4}-\d{2}-\d{2}$/u
const EMPTY_COUNTS: OperatorCounts = { total: 0, pending: 0, delivered: 0 }

/** Identify daily Sessions reserved for incoming Baoluo video remake tasks.
 * @param sessionId - active or listed Session identity.
 * @returns true when the Session holds the operator workbench feed.
 */
export function isOperatorSessionId(sessionId: SessionId | undefined): sessionId is SessionId {
  return sessionId !== undefined && operatorSessionPattern.test(sessionId)
}

/** Check whether a card passes the selected bottom-bar status filter.
 * @param filter - active operator filter pill.
 * @param delivered - whether the card has a settled delivery record.
 * @param rejected - whether the operator declined the task.
 * @param cancelled - whether the submitter cancelled the task.
 * @returns true when the card should stay visible.
 */
export function matchesOperatorFilter(filter: OperatorFilter, delivered: boolean, rejected = false, cancelled = false): boolean {
  if (filter === 'ready') return !delivered && !rejected && !cancelled
  if (filter === 'delivered') return delivered
  return true
}

/** Summarize total, pending, and delivered operator cards from a Chat snapshot.
 * @param snapshot - current Chat snapshot for an operator Session.
 * @returns card counts across the loaded feed.
 */
export function countOperatorCards(snapshot: ChatSnapshot | undefined): OperatorCounts {
  if (snapshot === undefined) return EMPTY_COUNTS
  let total = 0
  let pending = 0
  let delivered = 0
  for (const node of snapshot.nodes.values()) {
    if (node.kind !== 'video-remake-operator') continue
    total += 1
    const data = node.data
    if (typeof data !== 'object' || data === null) continue
    if ('delivery' in data && data.delivery !== undefined) delivered += 1
    else if (!('rejected' in data && data.rejected === true) && !('cancelled' in data && data.cancelled === true)) pending += 1
  }
  return total === 0 ? EMPTY_COUNTS : { total, pending, delivered }
}

/** Manage per-Session filter pills and live pending counts across loaded operator cards.
 * @param ctx - Client Conversation providers.
 * @returns per-Session filter stores, count sources, and scroll helper.
 */
export function createOperatorWorkspace(ctx: Context): OperatorWorkspace {
  const filters = new Map<SessionId, SnapshotStore<OperatorFilter>>()
  const counts = new Map<SessionId, ObservableSnapshot<OperatorCounts>>()

  const filterSource = (sessionId: SessionId): SnapshotStore<OperatorFilter> => {
    let store = filters.get(sessionId)
    if (store === undefined) {
      store = createSnapshotStore<OperatorFilter>('all')
      filters.set(sessionId, store)
    }
    return store
  }

  const countsSource = (sessionId: SessionId): ObservableSnapshot<OperatorCounts> => {
    const existing = counts.get(sessionId)
    if (existing !== undefined) return existing
    const chat = ctx.uiConversation.binding(sessionId).target('chat')
    let lastSnapshot = chat.getSnapshot()
    let lastCounts = countOperatorCards(lastSnapshot)
    const source: ObservableSnapshot<OperatorCounts> = {
      getSnapshot: () => {
        const current = chat.getSnapshot()
        if (current !== lastSnapshot) {
          lastSnapshot = current
          const next = countOperatorCards(current)
          if (next.total !== lastCounts.total || next.pending !== lastCounts.pending
            || next.delivered !== lastCounts.delivered) {
            lastCounts = next
          }
        }
        return lastCounts
      },
      subscribe: listener => chat.subscribe(listener),
    }
    counts.set(sessionId, source)
    return source
  }

  const setFilter = (sessionId: SessionId, filter: OperatorFilter): void => {
    filterSource(sessionId).set(filter)
  }

  const jumpToPending = (sessionId: SessionId): void => {
    setFilter(sessionId, 'all')
    window.requestAnimationFrame(() => {
      const scope = Array.from(document.querySelectorAll<HTMLElement>('[data-conversation-session]'))
        .find(element => element.dataset.conversationSession === sessionId) ?? document
      const target = scope.querySelector<HTMLElement>(
        '[data-video-remake-operator][data-pending]',
      )
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }

  return { countsSource, filterSource, setFilter, jumpToPending }
}
