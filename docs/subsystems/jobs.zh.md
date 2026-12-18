# 后台任务运行时

[English](jobs.md) | 中文

长时间运行的生产方、`ctx.jobs` 与任务控制命令共用的类型。[运行时 reference](../../packages/jobs/jobs/README.zh.md)负责该 seam 约定；本页记录 [`packages/jobs/jobs/src/types.ts`](../../packages/jobs/jobs/src/types.ts) 与客户端安全叶子 [`view.ts`](../../packages/jobs/jobs/src/view.ts) 中的确切字段与变体。

## ID 与状态

`JobId` 是[品牌化 id](core.zh.md#branded-ids)：进程本地任务使用 `<kind>-<short-uuid>`，kind 后是 UUID 的 16 位小写十六进制字符；外部提供方拥有跨重启保留的稳定标识。访问控制依赖拥有者授权，而非 id 的保密性。`JobKind` 派生自可合并扩展的 map；注册表将各个 kind 视为不透明的 id 命名空间。

```ts type-equiv
/**
 * Producer-defined job kinds. Plugins extend this map by declaration merging;
 * the registry treats every value as an opaque id namespace.
 */
interface JobKindMap {
  bash: 'bash'
}
```

`JobStatus` 为 `'running' | 'stopping' | 'completed' | 'killed' | 'failed'`；生产方特有的事实在运行期间归入 `JobView.progress`，结算后归入 `JobView.detail`。

<a id="session-lifecycle-records"></a>

## Session 生命周期记录

有所有者的 job 在原始所有者 Session 中发布 `job/registered` 与 `job/settled`。全局唯一的 `jobId` 同时配对这两条记录并控制运行中的 job。SDK 通过 `session.event` 转发这些仅日志记录，不依赖输出读取。时间戳描述注册表提交时刻，不是 CPU 时间或精确的 OS 进程边界；缺少结算时保持不完整。`producerReported` 表示生产方通过兑现 `done` 报告了终态；强制销毁或 promise 拒绝时为 false，不独立确认资源已释放。

`job/settled` 可能出现在 `turn/end` 之后。SDK run 结果只覆盖自身观测窗口；需要较晚结算的消费方应保留 Session 订阅或读取持久化历史。轮次完成不表示所有有主 job 都已停止。

应用销毁可能在有主 job 的最后一条结算写入存储前停止 Session 事件路由或关闭写句柄。正常的一次性运行结束、信号关停和进程硬退出都可能出现这种情况。即使运行期注册表报告了终止，缺少 `job/settled` 的区间仍不完整；消费方不得虚构结束时间戳。

```ts type-equiv
/** Durable identity and registration time of one owned job execution. */
interface JobRegisteredData {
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
```

```ts type-equiv
/** Registry settlement, including whether the producer reported a terminal outcome. */
interface JobSettledData extends JobRegisteredData {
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
```

## 生产方约定

`JobSpec` 声明身份、拥有者会话、可选的拉取式 `output` 源与进程本地启动器。本地运行时在完成预检后携带该 job 的 `JobHandle` 调用 `run()`，随后提交注册，不再执行可能失败的步骤。外部提供方可以接受预分配 `id`，并执行其持久声明，而不调用回调。生产方拥有执行资源；注册表把身份、访问、生命周期状态与输出操作路由到提供方。

```ts type-equiv
/** Tool dispatch that created a job; nested calls retain their root invocation. */
interface JobToolCall {
  /** Exact invocation, including a PTC sub-call when applicable. */
  readonly callId: SessionEventMap['tool/call']['callId']
  /** Root model-requested invocation owning this execution. */
  readonly rootCallId: SessionEventMap['tool/call']['callId']
}
```

```ts type-equiv
/**
 * Producer declaration passed to {@link JobRegistry.start}. The runtime
 * preflights access and cleanup before invoking {@link run}; the producer owns
 * execution resources while the runtime owns identity, lifecycle state, and
 * the output ring.
 */
interface JobSpec {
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
```

```ts type-equiv
/**
 * Producer face of one registered job, handed to {@link JobSpec.run} and
 * valid for the job's whole life. All methods are synchronous. Writes staged
 * inside the starter call are retained and become visible with the
 * registration commit; after settlement — the producer's own outcome, a kill,
 * or a registry-forced teardown end — writes log and drop instead of
 * throwing, so a producer's trailing flush cannot break its own teardown path.
 */
interface JobHandle {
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
```

`JobHooks.done` 在生产方释放资源后兑现。生产方可以通过 `JobOutcome.result` 返回终值。模型在结算后第一次读取时收到该值，后续读取不再返回它。

```ts type-equiv
/** Hooks through which the runtime controls and observes producer work. */
interface JobHooks {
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
```

```ts type-equiv
/** Terminal result supplied by a producer through {@link JobHooks.done}. */
interface JobOutcome {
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
```

拉取源把一个非消耗的偏移读取器——子进程的 `readFrom` 家族——交给注册表。注册表按自己的节奏（`dsh-jobs-local` 的 `pumpPollMs`）泵送每个源，并在结算封环之前再排干一次，因此生产方不需要把任何东西折进 `done`。

```ts type-equiv
/**
 * A pull source the registry pumps into the job's output ring — the subprocess
 * `readFrom` family. The registry owns the cadence and drains every source one
 * last time before settlement closes the ring, so a producer folds nothing
 * into its `done`.
 */
interface JobOutputSource {
  /** Stream label attached to every chunk this source yields. */
  channel?: JobChannel
  /**
   * Read everything captured since `fromByte` without consuming it.
   * @param fromByte - whole-stream offset to resume from (a prior read's `nextOffset`; 0 first).
   * @returns the delta text, the next offset, the lossy flag, and the spill path the source currently keeps.
   */
  read(fromByte: number): JobSourceRead
}
```

```ts type-equiv
/** One incremental read from a {@link JobOutputSource}. */
interface JobSourceRead {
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
```

## 输出环

每个 job 拥有一个有界的环。拉取源被泵入其中，`JobHandle.append` 的推送整块落地；模型通过注册表保管的游标（`JobRegistry.read`）消耗该环，任意数量的观察者按绝对字节偏移读取它（`JobRegistry.readAt`），二者互不干扰。`JobChannel` 标记 `stdout`、`stderr` 与 `log`；`log` 是只到达观察者、从不进入模型消耗式读取的生产方叙述。结算即封流并把保留量裁剪到结算上限——环没有独立的生命周期。拉取源保留的 spill 文件是 job 元数据（`JobView.output.spillPaths`，每次泵读取都会刷新），不是逐块元数据，所以环淘汰了字节之后、甚至缺口 chunk 本身也被淘汰之后，模型的丢失输出提示仍能点名该文件。浏览器通过 [`dsh-api-job-controller`](../../packages/api/job-controller/README.zh.md) 的 Remote 流 `job.list` 与 `job.follow` 触达名册与环，其帧列于下文的 Cordis API 一节。

```ts type-equiv
/** One chunk of a job's output ring: absolute offset, text, channel, and loss marker. */
interface JobChunk {
  /** Absolute offset of the chunk's first byte; offsets never move once assigned. */
  readonly at: number
  /** Chunk text exactly as appended (possibly tail-trimmed by retention). */
  readonly text: string
  /** Stream label, when the producer supplied one. */
  readonly channel?: JobChannel
  /** Bytes immediately before this chunk were lost, at the producer or to retention. */
  readonly gapBefore?: true
}
```

```ts type-equiv
/** Result of one non-consuming {@link JobRegistry.readAt}. */
interface JobOutputRead {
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
```

## 消费方视图

`JobView` 是每个读者都消费的唯一投影：模型工具、浏览器名册与观测流。`owner` 携带划定访问边界的会话 id；进程本地任务把清理绑定到当前存活的 `Agent`，外部提供方则在实例替换后保留该会话标识。`progress` 是生产方的实时行，结算时清除；`detail` 是终态原因，合并了记录下来的 kill 原因。

```ts type-equiv
/**
 * Read-only projection of one job — a fresh object per call, never live
 * registry state. The model tools, the browser roster, and the observation
 * stream all consume this one shape.
 */
interface JobView {
  /** Stable job identity; process-local registries issue `<kind>-<short-uuid>`. */
  readonly id: JobId
  /**
   * The producer kind the job was registered with: a Host-registered
   * `JobKind`, carried as an open string because a browser bundle or a Remote
   * codec sees only the `JobKindMap` merges its own program compiles.
   */
  readonly kind: string
  /** The producer-supplied one-line label. */
  readonly label: string
  /** Owning session; absent for an unowned job, which every caller can see. */
  readonly owner?: SessionId
  /**
   * Process-local notice policy copied from the spec; false suppresses and
   * omission enables. External jobs use their provider outbox.
   */
  readonly notifyOnCompletion?: boolean
  /** False leaves output and the final result for a read instead of carrying them in a completion notice. */
  readonly inlineCompletionOutput?: boolean
  /** Producer-owned cap for complete model-facing notices and reads, in UTF-8 bytes. */
  readonly outputLimitBytes?: number
  /** Current lifecycle state. */
  readonly status: JobStatus
  /** The producer's live progress line (`3/10`, the current phase); cleared at settlement. */
  readonly progress?: string
  /** Terminal reason (`exit code: 3`); a recorded kill reason is merged in. */
  readonly detail?: string
  /** Exit code of the process the job ran, once settled, for a producer that reports one. */
  readonly exitCode?: number
  /** Epoch ms when the job was registered. */
  readonly startedAt: number
  /** Epoch ms when the job settled; absent while live. */
  readonly finishedAt?: number
  /**
   * The output ring's absolute coordinates and the complete-stream files
   * behind it. `total` is the offset the next chunk starts at (0 while
   * nothing was written); `earliest` is the oldest retained byte, greater
   * than zero exactly when retention dropped the head. `spillPaths` lists the
   * spill files the job's pull sources currently keep, in source order and
   * deduplicated, and is absent while no source keeps one: it outlives any
   * chunk, so a reader below `earliest` can still name where the bytes went.
   */
  readonly output: { readonly total: number; readonly earliest: number; readonly spillPaths?: readonly string[] }
}
```

`JobRegistry` 的 `list`、`get`、`read`、`readAt`、`kill` 和 `wait` 各自接收调用方的 `SessionId`；省略调用方时仅可访问无主 job，传入会话时还可访问该会话拥有的 job。

```ts type-equiv
/** Output and post-read state returned by the consuming {@link JobRegistry.read}. */
interface JobRead {
  /** Ring chunks appended since the model cursor, in offset order; every channel included. */
  chunks: readonly JobChunk[]
  /** True when the cursor fell below the oldest retained byte, so bytes are missing before `chunks`. */
  lossy: boolean
  /** The producer's {@link JobOutcome.result}, handed out by the first read after settlement only. */
  result?: string
  /** The job's state at read time. */
  job: JobView
}
```

## 事件

注册表通过一条带过滤的流宣布每次提交。生命周期事件携带其所宣布的提交之后的投影；`settled` 标出原因，完成播报方据此跳过 teardown；`output` 只携带 id 与新的 total，观察者从自己的游标读取，注册表从不推送负载。

```ts type-equiv
/**
 * One lifecycle or output event. Lifecycle events carry the job's projection
 * after the commit they announce; `output` carries only the id and the new
 * total, so an observer schedules a {@link JobRegistry.readAt} from its own
 * cursor and the registry never pushes payloads.
 */
type JobEvent =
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
```

```ts type-equiv
/**
 * Who a subscription hears about. `{ owner }` delivers that session's jobs
 * plus every unowned job (the set that session can see). `{ owners: 'scope' }`
 * delivers the owners composed under the subscribing context — one registry
 * serves every composition in the process, and a mount under one preset must
 * not hear another preset's agents. `{ owners: 'all' }` delivers everything.
 */
type JobEventFilter =
  | { readonly owner: SessionId }
  | { readonly owners: 'all' | 'scope' }
```

## 外部提供方

`registerExternalProvider` 按 kind 附加领域拥有的持久后端。提供方拥有稳定标识、恢复、输出读取确认、取消与完成 outbox；临时卸载 Agent 或注册不会取消任务。共享注册表继续执行按 Session 的访问控制、控制器准入与事件路由。`read`、`kill` 与 `remove` 可异步提交，调用方必须等待；`list`、`get`、`readAt` 保持同步，且观察不确认完成通知。

```ts type-equiv
/** Outcome of a cancellation request, after its authoritative state is committed. */
type JobKillOutcome = 'requested' | 'already-finished'
```

```ts type-equiv
/**
 * Domain-owned durable jobs exposed through the shared registry. The provider
 * owns stable identities, persisted projections, restart recovery, output,
 * and its completion outbox. Every operation must enforce the caller's owner
 * access. Disposing the registration detaches routing without cancelling work.
 */
interface ExternalJobProvider {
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
```

## 服务行为

抽象的 [`JobRegistry`](../../packages/jobs/jobs/src/index.ts) Service Definition 规定了原子化的 `start`、各自接收调用方的 `list`、`get`、消耗式 `read`、非消耗的 `readAt`、`kill` 与有界的 `wait`、带过滤的 `events` 流，以及 `attachController`；[`LocalJobRegistry`](../../packages/jobs/jobs-local/src/index.ts) 是进程本地的 Service Provider，并路由已注册的外部 kind。授权比较拥有者会话；本地拥有者清理与准入使用 job 启动时登记在该拥有者会话下的活体 `Agent`。本地提供方的正安全整数配置 `maxConcurrentJobsPerOwner` 默认为 `10`，按精确拥有者统计 `running` 加 `stopping` 记录，无主任务共享一个桶；生产方的终态结算释放容量；`retainBytes`（默认 262144）与 `settledRetainBytes`（默认 16384）约束每个环的运行期与结算后保留量，`pumpPollMs`（默认 150）是拉取节奏。参见 [`dsh-jobs`](../../packages/jobs/jobs/README.zh.md) 了解 Service Definition 约定，[`dsh-jobs-local`](../../packages/jobs/jobs-local/README.zh.md) 了解注册表生命周期与准入策略，[`dsh-tool-jobs`](../../packages/jobs/tool-jobs/README.zh.md) 了解面向模型的 Consumer。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxjobcontroller--jobcontroller"></a>

### `ctx.jobController` — `JobController`

Host service backing the generated `ctx.remote.job` namespace.

```ts cordis-catalog
/**
 * Stream the jobs one session can see — its own plus every unowned job —
 * as whole-set frames: one on open, then one after each coalesced burst of
 * lifecycle commits. The stream has no natural end; the carrier closes it.
 *
 * The Gateway names this call's Session resource from `request.sessionId`
 * through the session controller's resolver; no explicit reader is needed.
 * @param request - the session whose visible set to mirror.
 * @param signal - cancellation owned by the Remote stream carrier.
 * @returns the roster frames.
 */
@Remote({ mode: 'stream' }) list(request: JobListRequest, signal: AbortSignal): AsyncIterable<JobListFrame>

/**
 * Stream one job's retained output from an absolute byte offset, then its
 * terminal projection once settled and drained. Non-consuming: the
 * model-facing cursor and notice state never observe these reads. The
 * request's session is the fenced read's caller; the registry rejects a
 * job the session cannot see and an unknown job.
 * @param request - target job, owning session, and optional resume offset.
 * @param signal - cancellation owned by the Remote stream carrier.
 * @returns anchor, coalesced output frames, and the terminal status.
 */
@Remote({ mode: 'stream' }) follow(request: JobFollowRequest, signal: AbortSignal): AsyncIterable<JobFollowFrame>

/**
 * Kill one background job on a human's behalf. The request's session is
 * the fenced read's caller, so the job must be one that session can see:
 * the registry's owner fence is the only access rule, and a child session's
 * own jobs are killable from its list like any other. The kill records
 * `cancelled by the user` as its reason; it is not one the model requested,
 * so the owning agent still receives the completion notice, and a shell
 * tool waiting on that job reads the reason in its own result.
 * @param request - Session whose job list carries the job, and the job id.
 * @returns the registry's admission of the kill request.
 */
@Remote('kill') async kill(request: JobKillRequest): Promise<JobKillValue>
```

Source: [`packages/api/job-controller/src/index.ts`](../../packages/api/job-controller/src/index.ts)

<a id="ctxjobs--jobregistry-abstract-seam"></a>

### `ctx.jobs` — `JobRegistry` (abstract seam)

Abstract background job registry. Subclass, implement the abstract members, and load the subclass as a plugin — it registers as `ctx.jobs` (one implementation per context; loading a second throws, which is cordis' standard duplicate-service behavior).

Implementations must honor these semantics:

- Process-local registrations outlive producer and controller fibers. Owner and service disposal cancel local work and await compliant producers; a throwing teardown cancel force-fails only the record. Such settlements announce `cause: 'teardown'`, because a job whose owner is being destroyed has no reader left. External providers retain their own durable records; detaching their registration never implies cancellation.
- Owned-job access is fenced by the owner's session id. Ids are predictable, so authorization — not secrecy — is the boundary.
- Settlement is first-wins: one terminal record, released waiters, then one round of contained event delivery, even against a late producer outcome. The `settled` event follows every released waiter and reports whether it released one (`awaited`), so a completion reporter can skip settlements a waiting caller already collected.
- A settled record stays listed until its owner's disposal, service disposal, or an explicit remove by a caller that collected the terminal state itself and never handed the id out.
- start refuses work while no attached job controller serves the spec's owner, so a producer cannot start work that owner cannot collect or stop. One registry serves every composition in the process, so this question — and event delivery under `{ owners: 'scope' }` — is owner-relative rather than process-wide: registrations made from an unscoped context serve every owner, and registrations made under an agent composition's scope serve exactly the agents composed under it.
- Every job owns one output ring. Pull sources named by the spec are pumped by the registry and drained once more before settlement; pushed appends land whole. The model's consuming cursor and observers' absolute offsets read the same bytes and never disturb each other.
- Ring retention is bounded. Appends past the live cap drop the oldest retained bytes; a reader below the retained window gets a lossy read, never an error. Settlement trims retention to the settled cap and ends the stream; the ring has no separate lifecycle.

```ts cordis-catalog
/**
 * Preflight access, validation, owner cleanup, and implementation-owned
 * admission before starting and atomically registering work. Any preflight
 * rejection leaves no job id or execution resource. A throwing starter
 * leaves nothing registered; after it returns, registration cannot fail.
 * @param spec - job identity, owner, output sources, and synchronous starter.
 * @returns the local `<kind>-<short-uuid>` id or the external provider's stable identity.
 */
abstract start(spec: JobSpec): JobId

/**
 * List caller-owned and unowned jobs in registration order.
 * @param caller - reading session; omission sees only unowned jobs.
 * @returns fresh projections.
 */
abstract list(caller?: SessionId): JobView[]

/**
 * Project one job without changing its cursor. Throws for an unknown or
 * foreign job.
 * @param id - job to look up.
 * @param caller - reading session checked against the owner.
 * @returns a fresh projection.
 */
abstract get(id: JobId, caller?: SessionId): JobView

/**
 * Consume the ring from the model cursor and advance it to the current
 * total. After settlement the first read also carries the producer's
 * result. External providers fulfill only after the consuming cursor and
 * result acknowledgement persist; failed acknowledgement consumes neither.
 * Throws or rejects for an unknown or foreign job.
 * @param id - job to read.
 * @param caller - reading session checked against the owner.
 * @returns the chunks since the cursor, the lossy flag, the result once, and the post-read projection.
 */
abstract read(id: JobId, caller?: SessionId): JobRead | Promise<JobRead>

/**
 * Read retained ring output without moving the model cursor. Resume with
 * a previous read's `next`; an offset inside a retained chunk returns the
 * whole chunk (its `at` may precede `from`). Throws for a negative or
 * non-integer offset, or an unknown or foreign job.
 * @param id - job to read.
 * @param from - absolute byte offset to read from (0 for the retained head).
 * @param caller - reading session checked against the owner.
 * @returns retained chunks overlapping `[from, total)`, the resume offset, and the lossy flag.
 */
abstract readAt(id: JobId, from: number, caller?: SessionId): JobOutputRead

/**
 * Request cancellation, then mark the job stopping. A producer throw
 * propagates without changing job state. A supplied reason is merged into
 * terminal `detail` when the job settles `killed`. Throws for an unknown
 * or foreign job.
 * @param id - job to cancel.
 * @param caller - killing session checked against the owner.
 * @param reason - cancellation reason forwarded verbatim to the producer.
 * @returns `requested` for live work, otherwise `already-finished`; external cancellation fulfills after persistence commits.
 */
abstract kill(id: JobId, caller?: SessionId, reason?: string): JobKillOutcome | Promise<JobKillOutcome>

/**
 * Wait for settlement or timeout without cancelling the job. Caller abort
 * rejects only while the job is live; after settlement the terminal
 * projection wins. Rejects for an invalid timeout or an unknown or foreign
 * job.
 * @param id - job to wait for.
 * @param timeoutMs - positive finite wait bound in milliseconds.
 * @param caller - waiting session checked against the owner.
 * @param signal - optional cancellation of the wait itself.
 * @returns projection at settlement or timeout.
 */
abstract wait(id: JobId, timeoutMs: number, caller?: SessionId, signal?: AbortSignal): Promise<JobView>

/**
 * Drop one settled job's record from the visible set and announce
 * `removed`. For a caller that collected the terminal state through its own
 * {@link wait} and never handed the id to the model, such as a shell tool's
 * foreground call. Throws for a job that is still live, unknown, or foreign.
 * @param id - settled job to drop.
 * @param caller - removing session checked against the owner.
 * @returns fulfillment after an external provider's removal commits; local removal is synchronous.
 */
abstract remove(id: JobId, caller?: SessionId): void | Promise<void>

/**
 * Attach an effect-scoped controller that can read and stop jobs. It serves the
 * owners its registering context's scope covers, and {@link start} refuses an
 * owner no attached controller serves.
 * @param name - diagnostic label; duplicate names remain independent.
 * @returns disposer that detaches this controller.
 */
abstract attachController(name: string): () => void

/**
 * Route one kind through a domain-owned provider as an effect of the calling
 * context. Duplicate kinds fail before registration. Disposal detaches the
 * provider and its event subscription without cancelling durable work.
 * @param kind - producer kind routed to the provider.
 * @param provider - stable jobs, restart recovery, and completion outbox owner.
 * @returns disposer that removes only this registration.
 */
abstract registerExternalProvider(kind: JobKind, provider: ExternalJobProvider): () => void

/**
 * Determine whether an attached external provider owns a visible identity.
 * @param id - candidate job identity.
 * @returns whether it is routed to an external provider.
 */
abstract isExternal(id: JobId): boolean

/**
 * Read pending durable notices for an owner served by the calling scope.
 * @param owner - destination Session.
 * @returns terminal projections not yet acknowledged; no output is consumed.
 */
abstract pendingCompletions(owner: SessionId): readonly JobView[]

/**
 * Persist an external job's completion acknowledgement after its stable notice
 * enters model history and the Session durability checkpoint succeeds.
 * Process-local jobs leave this operation without effects.
 * @param id - job whose stable notice was durably admitted.
 * @param owner - notified Session checked against the job owner.
 * @returns fulfillment after durable acknowledgement commits.
 */
abstract acknowledgeCompletion(id: JobId, owner: SessionId): void | Promise<void>
```

Types: [SessionId](core.zh.md)

Source: [`packages/jobs/jobs/src/index.ts`](../../packages/jobs/jobs/src/index.ts)
<!-- END GENERATED cordis-surface -->
