import { JobId } from '@deepseek-ai/dsh-jobs'
import type {
  ExternalJobProvider, JobEvent, JobEventListener, JobId as JobIdType, JobKillOutcome, JobRead, JobSpec, JobView,
} from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap {
    'durable-test': 'durable-test'
  }
}

/** Backing state retained independently of a registry or provider subscription. */
interface StoredJob {
  view: JobView
  result?: string
  resultDelivered: boolean
  acknowledged: boolean
  removed: boolean
}

export function externalProvider() {
  const store = new Map<JobIdType, StoredJob>()
  const listeners = new Set<JobEventListener>()
  const cancelled: (string | undefined)[] = []
  let readCommit: Promise<void> = Promise.resolve()
  let killCommit: Promise<void> = Promise.resolve()
  let ackCommit: Promise<void> = Promise.resolve()
  let removeCommit: Promise<void> = Promise.resolve()
  const emit = (event: JobEvent) => { for (const listener of listeners) listener(event) }
  const record = (id: JobIdType, caller?: SessionId): StoredJob => {
    const value = store.get(id)
    if (value === undefined || value.removed) throw new Error(`unknown job ${id}`)
    if (value.view.owner !== undefined && value.view.owner !== caller) throw new Error(`job ${id} belongs to another session`)
    return value
  }
  const provider: ExternalJobProvider = {
    start(spec: JobSpec) {
      if (spec.id === undefined) throw new Error('durable job requires its persisted identity')
      const job = record(spec.id, spec.owner)
      emit({ type: 'registered', job: { ...job.view } })
      return spec.id
    },
    has: id => store.has(id) && store.get(id)?.removed === false,
    list: caller => [...store.values()]
      .filter(job => !job.removed && (job.view.owner === undefined || job.view.owner === caller))
      .map(job => ({ ...job.view })),
    get: (id, caller) => ({ ...record(id, caller).view }),
    async read(id, caller): Promise<JobRead> {
      const job = record(id, caller)
      await readCommit
      const result = job.resultDelivered ? undefined : job.result
      if (result !== undefined) job.resultDelivered = true
      return { chunks: [], lossy: false, job: { ...job.view }, ...(result === undefined ? {} : { result }) }
    },
    readAt(id, from, caller) {
      record(id, caller)
      if (!Number.isSafeInteger(from) || from < 0) throw new Error('invalid output read offset')
      return { chunks: [], next: 0, lossy: false }
    },
    async kill(id, caller, reason): Promise<JobKillOutcome> {
      const job = record(id, caller)
      if (job.view.status !== 'running' && job.view.status !== 'stopping') return 'already-finished'
      await killCommit
      cancelled.push(reason)
      job.view = { ...job.view, status: 'stopping' }
      emit({ type: 'stopping', job: { ...job.view } })
      return 'requested'
    },
    wait: async (id, _timeout, caller) => ({ ...record(id, caller).view }),
    async remove(id, caller) {
      const job = record(id, caller)
      if (job.view.status === 'running' || job.view.status === 'stopping') throw new Error('job is still live')
      await removeCommit
      job.removed = true
      emit({ type: 'removed', job: { ...job.view } })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    pendingCompletions: owner => [...store.values()]
      .filter(job => !job.removed && !job.acknowledged && job.view.owner === owner && job.view.status !== 'running' && job.view.status !== 'stopping')
      .map(job => ({ ...job.view })),
    async acknowledgeCompletion(id, owner) {
      const job = record(id, owner)
      if (job.acknowledged) return
      await ackCommit
      job.acknowledged = true
    },
  }
  const seed = (rawId: string, owner?: SessionId) => {
    const id = JobId(rawId)
    store.set(id, {
      view: { id, kind: 'durable-test', label: 'retained product', ...(owner === undefined ? {} : { owner }), status: 'running', startedAt: 1, output: { total: 0, earliest: 0 } },
      resultDelivered: false,
      acknowledged: false,
      removed: false,
    })
    return id
  }
  const settle = (id: JobIdType, owner?: SessionId, awaited = false) => {
    const job = record(id, owner)
    job.view = { ...job.view, status: 'completed', finishedAt: 2, detail: 'partial-success' }
    job.result = 'main completed; SKU failed'
    emit({ type: 'settled', job: { ...job.view }, cause: 'producer', awaited })
  }
  return {
    provider, seed, settle, cancelled, listeners,
    blockRead: (promise: Promise<void>) => { readCommit = promise },
    blockKill: (promise: Promise<void>) => { killCommit = promise },
    blockAck: (promise: Promise<void>) => { ackCommit = promise },
    blockRemove: (promise: Promise<void>) => { removeCommit = promise },
  }
}
