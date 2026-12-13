// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { createOperatorNotices } from '../src/client/operator-notices.ts'
import { pendingOperatorJobs, type OperatorRecord } from '../src/operator-record.ts'

const s1 = SessionId('video-remake-2026-12-08')
const s2 = SessionId('video-remake-2026-12-09')
const job1 = '51111111-2222-4333-8444-555555555555'
const job2 = '61111111-2222-4333-8444-555555555555'

function makeTask(jobId: string, stage: 'waiting' | 'ready'): OperatorRecord {
  return {
    jobId,
    mode: 'product',
    stage,
    workDirectory: `P:\\Baoluo\\work\\${jobId}`,
    deliveryDirectory: 'P:\\Baoluo\\deliveries',
    submittedAt: '2026-12-08T10:00:00.000Z',
    submitter: 'tester',
    notes: '',
    files: [{ role: 'source', name: 'a.mp4' }, { role: 'product', name: 'b.png' }],
  }
}

function makeDelivered(jobId: string): OperatorRecord {
  return { jobId, mode: 'product', stage: 'delivered', filename: 'final.mp4', directory: 'P:\\Baoluo\\deliveries' }
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('counts distinct undelivered jobs across waiting, ready, and delivered transitions', () => {
  expect(pendingOperatorJobs([])).toBe(0)
  expect(pendingOperatorJobs([makeTask(job1, 'waiting')])).toBe(1)
  expect(pendingOperatorJobs([makeTask(job1, 'waiting'), makeTask(job1, 'ready')])).toBe(1)
  expect(pendingOperatorJobs([makeTask(job1, 'waiting'), makeTask(job1, 'ready'), makeDelivered(job1)])).toBe(0)
  expect(pendingOperatorJobs([
    makeTask(job1, 'ready'),
    { jobId: job1, mode: 'product', stage: 'cancelled' },
  ])).toBe(0)
  expect(pendingOperatorJobs([
    makeTask(job1, 'ready'),
    makeTask(job2, 'waiting'),
    makeDelivered(job1),
  ])).toBe(1)
})

it('skips initial ready baseline, queues visible increases, and clears delivered notices', () => {
  type ListSnapshot = {
    phase: 'pending' | 'ready'
    ids: SessionId[]
    byId: Record<string, { projectionValues?: { videoRemakeOperatorJobs?: number } }>
  }
  let snapshot: ListSnapshot = { phase: 'pending', ids: [], byId: {} }
  const listeners = new Set<() => void>()
  const openSession = vi.fn()
  const ctx = new Context()
  Object.defineProperties(ctx, {
    sessions: {
      value: {
        list: {
          getSnapshot: () => snapshot,
          subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => { listeners.delete(listener) }
          },
        },
      },
    },
    uiWorkspace: { value: { openSession } },
  })

  const publish = (next: ListSnapshot): void => {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  let visibility: DocumentVisibilityState = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)

  const notices = createOperatorNotices(ctx)
  const stop = notices.start()

  // Initial pending snapshot emits nothing.
  expect(notices.state.getSnapshot()).toEqual({ pending: new Map(), total: 0, notices: [] })

  // First ready snapshot establishes baseline without queueing a toast.
  publish({
    phase: 'ready',
    ids: [s1],
    byId: { [s1]: { projectionValues: { videoRemakeOperatorJobs: 1 } } },
  })
  expect(notices.state.getSnapshot().total).toBe(1)
  expect(notices.state.getSnapshot().pending.get(s1)).toBe(1)
  expect(notices.state.getSnapshot().notices).toEqual([])

  // Increase while visible queues a toast once per session.
  publish({
    phase: 'ready',
    ids: [s1],
    byId: { [s1]: { projectionValues: { videoRemakeOperatorJobs: 2 } } },
  })
  expect(notices.state.getSnapshot().total).toBe(2)
  expect(notices.state.getSnapshot().notices).toEqual([s1])

  // Further increase for an already-queued session does not duplicate the notice.
  publish({
    phase: 'ready',
    ids: [s1],
    byId: { [s1]: { projectionValues: { videoRemakeOperatorJobs: 3 } } },
  })
  expect(notices.state.getSnapshot().total).toBe(3)
  expect(notices.state.getSnapshot().notices).toEqual([s1])

  // Reveal opens the session and dismisses the notice.
  notices.reveal(s1)
  expect(openSession).toHaveBeenCalledWith(s1)
  expect(notices.state.getSnapshot().notices).toEqual([])

  // Hidden tab counts toward pending/total without queueing a toast.
  visibility = 'hidden'
  publish({
    phase: 'ready',
    ids: [s1, s2],
    byId: {
      [s1]: { projectionValues: { videoRemakeOperatorJobs: 3 } },
      [s2]: { projectionValues: { videoRemakeOperatorJobs: 1 } },
    },
  })
  expect(notices.state.getSnapshot().total).toBe(4)
  expect(notices.state.getSnapshot().notices).toEqual([])

  // Visible increase on s2 queues s2; dropping s2 to 0 clears it.
  visibility = 'visible'
  publish({
    phase: 'ready',
    ids: [s1, s2],
    byId: {
      [s1]: { projectionValues: { videoRemakeOperatorJobs: 3 } },
      [s2]: { projectionValues: { videoRemakeOperatorJobs: 2 } },
    },
  })
  expect(notices.state.getSnapshot().notices).toEqual([s2])

  publish({
    phase: 'ready',
    ids: [s1, s2],
    byId: {
      [s1]: { projectionValues: { videoRemakeOperatorJobs: 3 } },
      [s2]: { projectionValues: { videoRemakeOperatorJobs: 0 } },
    },
  })
  expect(notices.state.getSnapshot().total).toBe(3)
  expect(notices.state.getSnapshot().pending.has(s2)).toBe(false)
  expect(notices.state.getSnapshot().notices).toEqual([])

  stop()
})
