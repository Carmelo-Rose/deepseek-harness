/** Browser lifecycle for the submitter's unread delivery receipts. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { z } from 'zod'

const refreshMs = 4_000
const deliveryPath = '/api/video-remake/jobs/'
const receiptSchema = z.object({
  jobId: z.uuid(),
  sessionId: z.string().regex(/^[a-z\d][a-z\d._-]{0,127}$/iu),
  seq: z.number().int().nonnegative().nullable(),
})
const inboxSchema = z.object({ jobs: z.array(receiptSchema) })

/** One delivery, indexed by its original conversation and durable card position. */
export type DeliveryReceipt = z.infer<typeof receiptSchema>

/** Shared view of unread receipts, queued short notices and the requested card location. */
export interface DeliveryNoticesSnapshot {
  readonly unread: readonly DeliveryReceipt[]
  readonly notices: readonly DeliveryReceipt[]
  readonly reveal?: DeliveryReceipt | undefined
}

interface DeliveryNotices {
  readonly state: SnapshotStore<DeliveryNoticesSnapshot>
  dismiss(this: void, jobId: string): void
  seen(this: void, sessionId: SessionId, jobId: string): Promise<void>
  reveal(this: void, job: DeliveryReceipt): void
  landed(this: void, jobId: string): void
  start(this: void): () => void
}

/** URL for the signed-in submitter's inline preview.
 * @param jobId - job identity from the durable delivery record.
 * @returns same-origin preview URL.
 */
export function previewUrl(jobId: string): string {
  return deliveryPath + encodeURIComponent(jobId) + '/preview'
}

/** Own the single receipt reader and write acknowledgements for this page.
 * @param ctx - workspace navigation and Session bindings.
 * @returns store and actions injected into the sidebar, toast, and delivery card.
 */
export function createDeliveryNotices(ctx: Context): DeliveryNotices {
  const state = createSnapshotStore<DeliveryNoticesSnapshot>({ unread: [], notices: [] })
  const lifetime = new AbortController()
  const viewing = new Set<string>()
  let initialized = false
  let reading = false
  let generation = 0
  let stopReveal: (() => void) | undefined
  const isVisible = (): boolean => document.visibilityState !== 'hidden'

  async function refresh(): Promise<void> {
    if (reading || lifetime.signal.aborted || !isVisible()) return
    reading = true
    const revision = generation
    try {
      const result = await fetch('/api/video-remake/deliveries', {
        cache: 'no-store', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(refreshMs)]),
      })
      if (!result.ok) return
      const next = inboxSchema.safeParse(await result.json())
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort while the read is in flight.
      if (!next.success || lifetime.signal.aborted || revision !== generation) return
      const previous = state.getSnapshot()
      const unread = next.data.jobs
      const ids = new Set(unread.map(job => job.jobId))
      const prior = new Set(previous.unread.map(job => job.jobId))
      const fresh = initialized && isVisible()
        ? unread.filter(job => !prior.has(job.jobId)) : []
      initialized = true
      state.set({ ...previous, unread, notices: [...previous.notices.filter(job => ids.has(job.jobId)), ...fresh] })
    } catch (error) {
      // Keep known unread receipts on temporary network failure; the next read retries.
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort during the awaited read.
      if (!lifetime.signal.aborted && !(error instanceof TypeError || error instanceof DOMException || error instanceof SyntaxError)) {
        throw error
      }
    } finally {
      reading = false
    }
  }

  const dismiss = (jobId: string): void => {
    const previous = state.getSnapshot()
    state.set({ ...previous, notices: previous.notices.filter(job => job.jobId !== jobId) })
  }

  const seen = async (sessionId: SessionId, jobId: string): Promise<void> => {
    if (viewing.has(jobId) || !state.getSnapshot().unread.some(job => job.sessionId === sessionId && job.jobId === jobId)) return
    viewing.add(jobId)
    try {
      const result = await fetch(deliveryPath + encodeURIComponent(jobId) + '/seen', {
        method: 'POST', signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(refreshMs)]),
      })
      if (!result.ok || lifetime.signal.aborted) return
      generation++
      const previous = state.getSnapshot()
      state.set({
        ...previous, unread: previous.unread.filter(job => job.jobId !== jobId),
        notices: previous.notices.filter(job => job.jobId !== jobId),
      })
    } catch (error) {
      // A later receipt refresh lets a still-visible card retry the acknowledgement.
      if (!lifetime.signal.aborted && !(error instanceof TypeError || error instanceof DOMException)) throw error
    } finally {
      viewing.delete(jobId)
    }
  }

  const reveal = (job: DeliveryReceipt): void => {
    stopReveal?.()
    const sessionId = SessionId(job.sessionId)
    ctx.uiWorkspace.openSession(sessionId)
    dismiss(job.jobId)
    state.set({ ...state.getSnapshot(), reveal: job })
    const session = ctx.sessions.binding(sessionId)?.session
    let unsubscribe: (() => void) | undefined
    const timeout = window.setTimeout(() => stopReveal?.(), 15_000)
    stopReveal = () => {
      window.clearTimeout(timeout)
      unsubscribe?.()
      stopReveal = undefined
      state.set({ ...state.getSnapshot(), reveal: undefined })
    }
    if (session === undefined || job.seq === null) return
    const seq = SessionSeq(job.seq)
    const load = (): void => {
      if (session.getSnapshot().openState !== 'open') return
      unsubscribe?.()
      unsubscribe = undefined
      void session.loadThrough(seq)
    }
    unsubscribe = session.subscribe(load)
    load()
  }

  return {
    state, dismiss, seen, reveal,
    landed: (jobId: string): void => {
      if (state.getSnapshot().reveal?.jobId === jobId) stopReveal?.()
    },
    start: (): (() => void) => {
      const refreshVisible = (): void => { void refresh() }
      const timer = window.setInterval(refreshVisible, refreshMs)
      document.addEventListener('visibilitychange', refreshVisible)
      refreshVisible()
      return () => {
        lifetime.abort()
        window.clearInterval(timer)
        document.removeEventListener('visibilitychange', refreshVisible)
        stopReveal?.()
      }
    },
  }
}
