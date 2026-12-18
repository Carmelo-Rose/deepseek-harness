/**
 * Types shared by job producers, the registry, and its consumers. The
 * client-safe projection vocabulary lives in `./view.ts`; the service
 * implementation lives in `./index.ts`.
 * @module @deepseek-ai/dsh-jobs/types
 */

import type { SessionEventMap, SessionId } from '@deepseek-ai/dsh-session/types'
import type { JobId } from './brand.ts'
import type { JobChannel, JobChunk, JobKind, JobView } from './view.ts'

export type { JobId } from './brand.ts'
export type { JobChannel, JobChunk, JobKind, JobKindMap, JobStatus, JobView } from './view.ts'

/** Tool dispatch that created a job; nested calls retain their root invocation. */
export interface JobToolCall {
  /** Exact invocation, including a PTC sub-call when applicable. */
  readonly callId: SessionEventMap['tool/call']['callId']
  /** Root model-requested invocation owning this execution. */
  readonly rootCallId: SessionEventMap['tool/call']['callId']
}

/** Durable identity and registration time of one owned job execution. */
export interface JobRegisteredData {
  /** Unique execution id accepted by job controls and retained in Session history. */
  readonly jobId: JobId
  /** Original owner; copied history does not transfer execution ownership. */
  readonly owner: SessionId
  /** Producer kind. */
  readonly kind: string
  /** Producer-supplied label. */
  readonly label: string
  /** Unix epoch milliseconds when registration committed. */
  readonly startedAt: number
  /** Creating tool invocation, when the producer was called through a tool. */
  readonly toolCall?: JobToolCall
}

/** Registry settlement, including whether the producer reported a terminal outcome. */
export interface JobSettledData extends JobRegisteredData {
  /** Unix epoch milliseconds when the registry committed the terminal record. */
  readonly finishedAt: number
  /** Recorded terminal outcome. */
  readonly status: JobOutcome['status']
  /** Source of the termination request, or producer completion. */
  readonly cause: JobSettleCause
  /** True when done fulfilled; false for rejection or forced failure. Does not certify resource release. */
  readonly producerReported: boolean
  /** Terminal reason, including a recorded kill reason when applicable. */
  readonly detail?: string
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Log-only job registration; model output collection is not required.
     * @param data - Execution identity, original owner, registration time, and creating tool call.
     */
    'job/registered': JobRegisteredData
    /**
     * Log-only terminal record, paired by the same unique jobId used for live control.
     * @param data - Registration facts plus settlement time, outcome, and producer acknowledgement.
     */
    'job/settled': JobSettledData
  }
}

/** Terminal result supplied by a producer through {@link JobHooks.done}. */
export interface JobOutcome {
  /** How the job ended: finished (`completed`), cancelled (`killed`), or broke (`failed`). */
  status: 'completed' | 'killed' | 'failed'
  /**
   * Terminal reason rendered into status lines (`exit code: 3`, `max-tokens`).
   * When the job settles `killed` after a {@link JobRegistry.kill} with a
   * reason, the registry appends that reason.
   */
  detail?: string
  /**
   * Exit code of the process the job ran, for a producer that runs one. A
   * nonzero code on a `completed` job means the command reported failure while
   * the job itself finished.
   */
  exitCode?: number
  /**
   * Final value delivered once by the model's next {@link JobRegistry.read}.
   * The output ring carries streamed output separately.
   */
  result?: string
}

/** One incremental read from a {@link JobOutputSource}. */
export interface JobSourceRead {
  /** Text captured since the requested offset (the whole retained tail when lossy). */
  text: string
  /** Whole-stream offset to resume from on the next read. */
  nextOffset: number
  /** True when the requested offset slid out of the source's retained window. */
  lossy: boolean
  /**
   * Host path of a file holding the complete stream, when the source
   * currently keeps an intact one. Reported on every read, so the registry
   * tracks it as source metadata: a later read without it withdraws the file.
   */
  spillPath?: string
}

/**
 * A pull source the registry pumps into the job's output ring — the subprocess
 * `readFrom` family. The registry owns the cadence and drains every source one
 * last time before settlement closes the ring, so a producer folds nothing
 * into its `done`.
 */
export interface JobOutputSource {
  /** Stream label attached to every chunk this source yields. */
  channel?: JobChannel
  /**
   * Read everything captured since `fromByte` without consuming it.
   * @param fromByte - whole-stream offset to resume from (a prior read's `nextOffset`; 0 first).
   * @returns the delta text, the next offset, the lossy flag, and the spill path the source currently keeps.
   */
  read(fromByte: number): JobSourceRead
}

/** Options for one {@link JobHandle.append}. */
export interface JobAppendOptions {
  /** Stream label for the chunk; omitted for producers without distinct streams. */
  channel?: JobChannel
  /**
   * Marks that producer-side bytes between the previous chunk and this one
   * were lost, so an observer can render the discontinuity instead of a
   * silent splice.
   */
  gapBefore?: true
}

/**
 * Producer face of one registered job, handed to {@link JobSpec.run} and
 * valid for the job's whole life. All methods are synchronous. Writes staged
 * inside the starter call are retained and become visible with the
 * registration commit; after settlement — the producer's own outcome, a kill,
 * or a registry-forced teardown end — writes log and drop instead of
 * throwing, so a producer's trailing flush cannot break its own teardown path.
 */
export interface JobHandle {
  /** Stable job identity; process-local registries issue `<kind>-<short-uuid>`. */
  readonly id: JobId
  /**
   * Append one chunk to the output ring. Offsets advance by the chunk's UTF-8
   * byte length; an empty chunk is dropped without waking observers.
   * @param text - the chunk text, exactly as produced.
   * @param options - stream label and gap marker.
   */
  append(text: string, options?: JobAppendOptions): void
  /**
   * Replace the live progress line (`3/10`, the current phase). Settlement
   * clears it; the terminal reason travels in {@link JobOutcome.detail}.
   * @param line - the new progress line.
   */
  updateProgress(line: string): void
}

/** Hooks through which the runtime controls and observes producer work. */
export interface JobHooks {
  /**
   * Request termination. Must be synchronous, idempotent, and eventually settle
   * {@link done}; throws propagate. The optional reason is forwarded verbatim.
   */
  cancel(reason?: string): void
  /**
   * Resolves after the producer releases its resources, not merely when work
   * finishes. Must not reject; the runtime converts a rejection to `failed`.
   * If teardown cancellation throws, the runtime may force-fail only the
   * registry record without claiming that the work stopped.
   */
  done: Promise<JobOutcome>
}

/**
 * Producer declaration passed to {@link JobRegistry.start}. The runtime
 * preflights access and cleanup before invoking {@link run}; the producer owns
 * execution resources while the runtime owns identity, lifecycle state, and
 * the output ring.
 */
export interface JobSpec {
  /** Preallocated stable identity for an external provider; process-local jobs reject it. */
  id?: JobId
  /** Producer kind — also the id prefix (`bash`, …). */
  kind: JobKind
  /** One-line model-facing label (the command; the delegation description). */
  label: string
  /**
   * Owning session used for access control. Process-local jobs bind to its
   * current Agent lifecycle; external providers retain the Session identity
   * across Agent replacement and own cancellation and restart recovery.
   * Omitting the owner creates an unowned job, open to any caller.
   */
  owner?: SessionId
  /** Creating tool invocation, retained in the durable lifecycle records. */
  toolCall?: JobToolCall
  /**
   * Set false to suppress a process-local `dsh-tool-jobs` notice; true or
   * omission enables it. External providers keep their durable notice policy.
   */
  notifyOnCompletion?: boolean
  /** Set false to keep process-local output and the final result available for a read after the completion notice. */
  inlineCompletionOutput?: boolean
  /**
   * Optional UTF-8 byte cap for each complete model-facing completion notice or
   * output read, including controller status metadata. Independent of ring
   * retention: it bounds the consuming model surface, never observers.
   */
  outputLimitBytes?: number
  /**
   * Pull sources the registry pumps into the ring at its own cadence.
   * Producers that narrate their own progress use {@link JobHandle.append}
   * instead; a job may use both.
   */
  output?: readonly JobOutputSource[]
  /**
   * Start process-local work after preflight and synchronously return its
   * hooks. A throw leaves nothing registered; the producer must clean up
   * partially started resources. External providers may start their own
   * already-persisted execution instead of invoking this callback.
   * @param job - the issued id plus the ring append and progress writers.
   */
  run(job: JobHandle): JobHooks
}

/** Output and post-read state returned by the consuming {@link JobRegistry.read}. */
export interface JobRead {
  /** Ring chunks appended since the model cursor, in offset order; every channel included. */
  chunks: readonly JobChunk[]
  /** True when the cursor fell below the oldest retained byte, so bytes are missing before `chunks`. */
  lossy: boolean
  /** The producer's {@link JobOutcome.result}, handed out by the first read after settlement only. */
  result?: string
  /** The job's state at read time. */
  job: JobView
}

/** Result of one non-consuming {@link JobRegistry.readAt}. */
export interface JobOutputRead {
  /** Retained chunks overlapping `[from, total)`, in offset order. */
  chunks: readonly JobChunk[]
  /**
   * Offset to resume from — the ring's current `total`. Always a chunk
   * boundary: appends land whole and trimming only advances chunk starts, and
   * consumers concatenate `chunks` under that assumption, so a provider
   * serving partial chunks would silently duplicate text.
   */
  next: number
  /** True when `from` fell below the oldest retained byte, so bytes are missing before `chunks`. */
  lossy: boolean
}

/**
 * Why a job settled: its producer finished (`producer`), a
 * {@link JobRegistry.kill} ran first (`kill`), or owner or service teardown
 * cancelled it (`teardown`) — a settlement whose owner has no reader left.
 */
export type JobSettleCause = 'producer' | 'kill' | 'teardown'

/**
 * One lifecycle or output event. Lifecycle events carry the job's projection
 * after the commit they announce; `output` carries only the id and the new
 * total, so an observer schedules a {@link JobRegistry.readAt} from its own
 * cursor and the registry never pushes payloads.
 */
export type JobEvent =
  | {
    /** Registration commit, progress line change, stopping transition, or removal from the visible set. */
    readonly type: 'registered' | 'progress' | 'stopping' | 'removed'
    readonly job: JobView
  }
  | {
    readonly type: 'settled'
    readonly job: JobView
    readonly cause: JobSettleCause
    /**
     * Whether this settlement released a live {@link JobRegistry.wait}. That
     * waiter's caller receives the terminal projection as its own result.
     * Local completion reporters may suppress its notice; an external outbox
     * still requires durable model admission. A timed-out or aborted wait
     * does not count.
     */
    readonly awaited: boolean
  }
  | {
    readonly type: 'output'
    readonly id: JobId
    /** Owning session, absent for an unowned job. */
    readonly owner?: SessionId
    /** The ring's total after the append (or at settlement, which ends the stream). */
    readonly total: number
  }

/**
 * Who a subscription hears about. `{ owner }` delivers that session's jobs
 * plus every unowned job (the set that session can see). `{ owners: 'scope' }`
 * delivers the owners composed under the subscribing context — one registry
 * serves every composition in the process, and a mount under one preset must
 * not hear another preset's agents. `{ owners: 'all' }` delivers everything.
 */
export type JobEventFilter =
  | { readonly owner: SessionId }
  | { readonly owners: 'all' | 'scope' }

/** Event callback; contained by the registry, never awaited. */
export type JobEventListener = (event: JobEvent) => void

/** The registry's event stream. */
export interface JobEvents {
  /**
   * Register an effect-scoped listener. Events are dispatched synchronously
   * after the commit they announce; a job's first event is `registered`, and
   * a `settled` event follows the release of every waiter. No listener runs
   * after service disposal.
   * @param filter - which owners' events to deliver.
   * @param listener - receives each matching event.
   * @returns disposer that unregisters the listener.
   */
  subscribe(filter: JobEventFilter, listener: JobEventListener): () => void
}

/** Outcome of a cancellation request, after its authoritative state is committed. */
export type JobKillOutcome = 'requested' | 'already-finished'

/**
 * Domain-owned durable jobs exposed through the shared registry. The provider
 * owns stable identities, persisted projections, restart recovery, output,
 * and its completion outbox. Every operation must enforce the caller's owner
 * access. Disposing the registration detaches routing without cancelling work.
 */
export interface ExternalJobProvider {
  /**
   * Register an already-persisted execution without losing its stable identity.
   * @param spec - identity, owner, and execution declaration.
   * @returns the stable job identity.
   */
  start(spec: JobSpec): JobId
  /**
   * Test routing ownership without exposing the job's data.
   * @param id - candidate identity.
   * @returns whether this provider owns the identity, including retained terminal jobs.
   */
  has(id: JobId): boolean
  /**
   * List caller-owned and unowned jobs as fresh projections.
   * @param caller - reading Session; omission sees only unowned jobs.
   * @returns the visible jobs.
   */
  list(caller?: SessionId): JobView[]
  /**
   * Read one current projection without consuming output.
   * @param id - job identity.
   * @param caller - reading Session.
   * @returns the current projection; unknown or foreign jobs throw.
   */
  get(id: JobId, caller?: SessionId): JobView
  /**
   * Consume unread output and the terminal result once. Persist the cursor and
   * result-read state before fulfilling; a failed commit must not consume them.
   * Reading does not acknowledge the completion outbox.
   * @param id - job identity.
   * @param caller - reading Session.
   * @returns output and post-read state after the consuming cursor commits.
   */
  read(id: JobId, caller?: SessionId): JobRead | Promise<JobRead>
  /**
   * Read output without changing its consuming cursor or completion outbox.
   * @param id - job identity.
   * @param from - non-negative absolute byte offset.
   * @param caller - reading Session.
   * @returns retained chunks and the next offset.
   */
  readAt(id: JobId, from: number, caller?: SessionId): JobOutputRead
  /**
   * Persist cancellation before fulfilling. Agent or host unload alone does not cancel.
   * @param id - job identity.
   * @param caller - cancelling Session.
   * @param reason - explicit cancellation reason.
   * @returns whether live cancellation was requested or the job was terminal.
   */
  kill(id: JobId, caller?: SessionId, reason?: string): JobKillOutcome | Promise<JobKillOutcome>
  /**
   * Wait for settlement or a finite timeout without cancelling work.
   * @param id - job identity.
   * @param timeoutMs - positive finite wait bound.
   * @param caller - waiting Session.
   * @param signal - aborts only this wait.
   * @returns the current projection at settlement or timeout.
   */
  wait(id: JobId, timeoutMs: number, caller?: SessionId, signal?: AbortSignal): Promise<JobView>
  /**
   * Remove a terminal record collected before its identity was handed to a model.
   * @param id - job identity.
   * @param caller - collecting Session.
   * @returns fulfillment after a persisted removal commits; the provider may retain result history.
   */
  remove(id: JobId, caller?: SessionId): void | Promise<void>
  /**
   * Subscribe to committed lifecycle and output events. Restored records may
   * announce `registered`; settlement follows released waiters and reports `awaited`.
   * @param listener - receives each committed event.
   * @returns a synchronous subscription disposer.
   */
  subscribe(listener: JobEventListener): () => void
  /**
   * Read terminal completions not yet durably acknowledged by their owner.
   * @param owner - destination Session.
   * @returns fresh terminal projections belonging only to that Session.
   */
  pendingCompletions(owner: SessionId): readonly JobView[]
  /**
   * Persist idempotent completion acknowledgement after a stable notice enters
   * the owner Session's model-visible history and its durability checkpoint succeeds.
   * Reading, waiting and requesting cancellation alone do not confirm delivery.
   * @param id - job identity whose stable notice was durably admitted.
   * @param owner - destination Session checked against the job owner.
   * @returns fulfillment after the acknowledgement commits.
   */
  acknowledgeCompletion(id: JobId, owner: SessionId): void | Promise<void>
}
