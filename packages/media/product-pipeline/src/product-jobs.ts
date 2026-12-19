/** Durable product-set jobs and their process-local registry bridge. @module @deepseek-ai/dsh-product-pipeline/product-jobs */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { JobId } from '@deepseek-ai/dsh-jobs'
import type { ExternalJobProvider, JobEvent, JobEventListener, JobOutcome, JobSpec, JobView } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ProductPipelineJobId, ProductPipelineJobSettledEventData } from './types.ts'
import { productColorsSchema } from './colors.ts'
import { productParametersSchema } from './parameter-history.ts'
import { cloudMainCheckpointSchema, cloudMainClassificationSchema } from './cloud-main.ts'
import { comfyCheckpointSchema } from './comfyui.ts'
import { ProductJobStateFailure } from './job-state-error.ts'
import type { CloudMainClassification } from './cloud-main-source.ts'
import type { ProductJobsStore } from './job-store.ts'

export { ProductJobStateFailure } from './job-state-error.ts'

const requestSchema = z.object({
  relativePath: z.string(), workflowId: z.string(), mainBackend: z.enum(['cloud', 'comfyui']),
  range: z.enum(['main', 'sku', 'main-sku', 'images', 'all']).optional(),
  colors: productColorsSchema.optional(), onlySku: z.number().int().positive().optional(),
  redoFile: z.string().optional(), redoHash: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  parameters: productParametersSchema.optional(), onlyMain: z.array(z.string()).readonly().optional(),
  retryMain: z.boolean().optional(), onlySlots: z.array(z.string()).readonly().optional(),
}).strict()

const cloudConfigSchema = z.object({
  model: z.string(), promptVersion: z.string(), prompt: z.string(), concurrency: z.number().int().positive(),
  imageSize: z.enum(['1K', '2K', '4K']).optional(),
  quality: z.enum(['auto', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
  outputSize: z.number().int().positive().optional(),
  failedTaskRetries: z.number().int().nonnegative().optional(),
  failedTaskRetryDelayMs: z.number().int().nonnegative().optional(),
  referenceMaxEdge: z.number().int().positive(), referenceJpegQuality: z.number().int().min(1).max(100),
  sourceVisionMaxTokens: z.number().int().positive(), classificationVersion: z.string(),
  skuVisionMaxTokens: z.number().int().positive().optional(), skuVisionMaxImages: z.number().int().positive().optional(),
  classifier: z.object({ enabled: z.boolean(), baseUrl: z.string(), model: z.string(), apiKeyEnv: z.string(),
    minConfidence: z.number(), timeoutMs: z.number().int().positive(), disableThinking: z.boolean().optional() }).strict(),
}).strict()

const settledSchema = z.object({
  hasColors: z.boolean().optional(),
  jobId: z.string().transform(value => value as ProductPipelineJobId), relativePath: z.string(),
  overall: z.enum(['succeeded', 'partial-success', 'failed', 'cancelled']), mainBackend: z.enum(['cloud', 'comfyui']),
  branches: z.array(z.object({ branch: z.enum(['main', 'sku', 'images']),
    status: z.enum(['succeeded', 'failed', 'not-selected']), failedSources: z.array(z.string()).readonly() }).strict()).readonly(),
  publishedFiles: z.array(z.string()).readonly(), error: z.string().nullable(),
  main: z.object({
    planned: z.number().int().nonnegative(), completed: z.number().int().nonnegative(),
    failed: z.array(z.object({
      stem: z.string(), name: z.string(), attempts: z.number().int().nonnegative().nullable(),
      reasonCode: z.enum(['source-changed', 'selection-required', 'detail-source', 'submission-outcome-unknown', 'generation-failed', 'checkpoint-invalid']),
      reason: z.string(), retryable: z.boolean(),
    }).strict()).readonly(),
  }).strict().optional(),
}).strict()

const mainPlanSchema = z.object({
  eligible: z.number().int().nonnegative(), pending: z.number().int().nonnegative(), model: z.string(),
  sourceStems: z.array(z.string()).readonly(),
}).strict().superRefine((plan, context) => {
  if (plan.pending > plan.eligible || plan.sourceStems.length !== plan.eligible) {
    context.addIssue({ code: 'custom', message: 'cloud main plan counts must match its eligible source list' })
  }
})

const publicationSchema = z.object({
  branch: z.enum(['main', 'sku', 'images']), path: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/u),
}).strict().superRefine((receipt, context) => {
  let directory = 'images'
  if (receipt.branch === 'main') directory = '主图'
  else if (receipt.branch === 'sku') directory = 'SKU'
  const file = receipt.path.slice(directory.length + 1)
  if (!receipt.path.startsWith(directory + '/') || file === '.' || file === '..' || !/^[^/\\\0]+$/u.test(file)) {
    context.addIssue({ code: 'custom', message: 'published path must identify one file in its branch directory' })
  }
})

/** Validation of the authoritative job, result acknowledgement, and completion outbox. */
export const productJobRecordSchema = z.object({
  id: z.string().regex(/^product-set-[0-9a-f-]+$/u).transform(value => JobId(value)),
  owner: z.string().transform(value => value as SessionId), tenant: z.string(),
  sourceRoot: z.string(), detailRoot: z.string(), request: requestSchema, cloudConfig: cloudConfigSchema,
  sourceManifest: z.array(z.object({ stem: z.string(), name: z.string(), hash: z.string() }).strict()),
  stagingRoot: z.string(), startedAt: z.number().int(), deadline: z.number().int(),
  status: z.enum(['running', 'stopping', 'completed', 'killed', 'failed']),
  finishedAt: z.number().int().optional(), detail: z.string().optional(), result: z.string().optional(),
  read: z.boolean(), noticeAck: z.boolean(), removed: z.boolean(), settledLogged: z.boolean(),
  cleaned: z.boolean().optional(),
  ready: z.boolean(),
  settled: settledSchema.optional(), cloud: z.record(z.string(), cloudMainCheckpointSchema),
  comfy: z.record(z.string(), comfyCheckpointSchema),
  plan: mainPlanSchema.optional(),
  published: z.array(publicationSchema).readonly(),
}).strict().superRefine((record, context) => {
  if (!record.ready && (Object.keys(record.cloud).length > 0 || Object.keys(record.comfy).length > 0 || record.published.length > 0)) {
    context.addIssue({ code: 'custom', message: 'inactive admission cannot contain submitted work or publication receipts' })
  }
})

/** Frozen request and recoverable per-slot execution state. */
export type ProductJobRecord = z.infer<typeof productJobRecordSchema>

/** Product-owned storage; other background job kinds retain their local provider. */
export const productJobsDomain = defineDomain({
  name: 'product_jobs', version: 1,
  tables: { jobs: domainTable(productJobRecordSchema), classifications: domainTable(cloudMainClassificationSchema) },
})

/** Terminal producer result and independently interpretable Session event. */
export interface ProductJobCompletion {
  readonly outcome: JobOutcome
  readonly settled: ProductPipelineJobSettledEventData
}

/** Callbacks owned by the product executor and original Session recorder. */
export interface ProductJobExecutor {
  /**
   * Read the initialized durable Workspace archive set before admission or execution.
   * @param owner - original owning Session.
   * @returns whether the owner is archived; unavailable authoritative state must throw.
   */
  ownerArchived(owner: SessionId): boolean
  /**
   * Verify retained publication receipts against their current destination bytes.
   * @param record - cancelled task retaining any previously published files.
   * @returns paths whose stored hashes match; read failures must stop settlement and cleanup.
   */
  publishedFiles(record: ProductJobRecord): Promise<readonly string[]>
  /**
   * Run or collect frozen work, retaining vendor checkpoints before subsequent effects.
   * @param record - admitted job and its last committed execution state.
   * @param signal - user cancellation or backend suspension; suspension preserves recovery state.
   * @returns independently classified terminal outcome and branch settlement.
   */
  run(record: ProductJobRecord, signal: AbortSignal): Promise<ProductJobCompletion>
  /**
   * Append and flush the original Session settlement idempotently by jobId.
   * @param record - terminal job whose Session acknowledgement is pending.
   * @returns true once the Session event is durable, false when its owner is unavailable.
   */
  recordSettlement(record: ProductJobRecord): Promise<boolean>
  /**
   * Remove owned staging after terminal metadata commits; safe to repeat after restart.
   * @param record - terminal record identifying its exclusively owned staging directory.
   * @returns after staging removal; a rejection preserves the terminal result and reports cleanup failure.
   */
  cleanup?(record: ProductJobRecord): Promise<void>
}

interface ProductJobWaiter {
  finish(job: JobView): void
  reject(reason: Error): void
}

function terminal(status: ProductJobRecord['status']): boolean {
  return status !== 'running' && status !== 'stopping'
}

function samePlan(before: ProductJobRecord['plan'], after: ProductJobRecord['plan']): boolean {
  if (before === after) return true
  if (before === undefined || after === undefined) return false
  return before.eligible === after.eligible && before.pending === after.pending && before.model === after.model
    && before.sourceStems.length === after.sourceStems.length
    && before.sourceStems.every((stem, index) => stem === after.sourceStems[index])
}

function view(record: ProductJobRecord): JobView {
  const progress = record.status === 'running' && record.plan !== undefined
    ? `云端主图：${record.plan.model}；计划${record.plan.eligible}张，本次新提交${record.plan.pending}张（按实际成功张数计量）`
    : undefined
  return { id: record.id, kind: 'product-set', label: 'product-set ' + record.request.relativePath,
    owner: record.owner, status: record.status, startedAt: record.startedAt,
    ...(record.finishedAt === undefined ? {} : { finishedAt: record.finishedAt }),
    ...(record.detail === undefined ? {} : { detail: record.detail }),
    ...(progress === undefined ? {} : { progress }), output: { total: 0, earliest: 0 } }
}

/** Persistent provider with one active executor per exclusively opened domain. */
export class ProductJobs implements ExternalJobProvider {
  private readonly listeners = new Set<JobEventListener>()
  private readonly live = new Map<JobId, { controller: AbortController; done: Promise<void> }>()
  private readonly stateFailures = new Map<JobId, ProductJobStateFailure>()
  private readonly waiters = new Map<JobId, Set<ProductJobWaiter>>()
  private readonly settlementFlushes = new Map<JobId, Promise<void>>()
  private readonly cleanupRuns = new Map<JobId, Promise<void>>()
  private readonly restoreRuns = new Set<Promise<void>>()
  private readonly pendingWrites = new Set<Promise<unknown>>()
  private closed = false
  private writesPaused = false
  private closing?: Promise<void>

  /**
   * @param ctx - effect owner and diagnostic logger.
   * @param domain - exclusively opened authoritative storage.
   * @param executor - vendor execution and owner Session event recording.
   * @param notifyOnSuccess - whether succeeded settlements enter the completion outbox; path-delivery
   * deployments deliver success through the Session result card instead.
   */
  constructor(private readonly ctx: Context, readonly store: ProductJobsStore,
    private readonly executor: ProductJobExecutor, private readonly notifyOnSuccess: boolean) {}

  /**
   * Allocate and durably admit a frozen job before returning its public identity.
   * @param record - resolved inputs without provider lifecycle fields.
   * @returns committed job record.
   */
  async admit(record: Omit<ProductJobRecord, 'id' | 'status' | 'read' | 'noticeAck' | 'removed' | 'settledLogged' | 'ready' | 'published' | 'cloud' | 'comfy'>): Promise<ProductJobRecord> {
    if (this.closed) throw /* plain-error: admit throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job storage is closing')
    this.assertOwnerActive(record.owner)
    const next: ProductJobRecord = { ...record, id: JobId('product-set-' + randomUUID()), status: 'running',
      read: false, noticeAck: false, removed: false, settledLogged: false, cleaned: false,
      ready: false, published: [], cloud: {}, comfy: {} }
    await this.write(() => this.store.jobs.put(next.id, next))
    return next
  }

  /**
   * Recover admitted work and pending settlement events without issuing new identities.
   * @returns fulfillment after every existing record is scheduled or replayed.
   */
  restore(): Promise<void> {
    if (this.closed) return Promise.reject(new DOMException('product backend suspended', 'ProductPipelineSuspended'))
    this.stateFailures.clear()
    const pending = this.runRestore().finally(() => { this.restoreRuns.delete(pending) })
    this.restoreRuns.add(pending)
    return pending
  }

  /**
   * Announce retained jobs to a replacement registry and replay pending Session settlements.
   * @returns after terminal settlements are flushed; admission and executor state stay unchanged.
   */
  async reconnect(): Promise<void> {
    if (this.closed) throw new DOMException('product backend suspended', 'ProductPipelineSuspended')
    for (const [, record] of this.store.recoveryEntries(this.notifyOnSuccess)) {
      if (record.removed) continue
      if (terminal(record.status) && record.settledLogged && record.cleaned === true
        && (record.noticeAck || (!this.notifyOnSuccess && record.settled?.overall === 'succeeded'))) continue
      this.emit({ type: 'registered', job: this.jobView(record) })
      if (terminal(record.status)) await this.flushSettlement(record.id)
    }
  }

  private async runRestore(): Promise<void> {
    for (const [, record] of this.store.recoveryEntries(this.notifyOnSuccess)) {
      if (this.closed) return
      if (record.removed) continue
      if (terminal(record.status) && record.settledLogged && record.cleaned === true
        && (record.noticeAck || (!this.notifyOnSuccess && record.settled?.overall === 'succeeded'))) continue
      this.emit({ type: 'registered', job: view(record) })
      if (!terminal(record.status) && (record.ready || this.executor.ownerArchived(record.owner))) this.launch(record)
      else if (!terminal(record.status)) {
        try {
          await this.settleUnsubmitted(record.id, 'failed')
        } catch (error: unknown) {
          this.recordStateFailure(record, error)
        }
      }
      else {
        await this.cleanup(record)
        await this.flushSettlement(record.id)
      }
    }
  }

  /**
   * Persist one read-modify-write on the domain's serial commit chain.
   * @param id - admitted task.
   * @param update - pure update of its latest record.
   * @returns the committed record after announcing any changed cloud plan.
   */
  async update(id: JobId, update: (record: ProductJobRecord) => ProductJobRecord): Promise<ProductJobRecord> {
    let previousPlan: ProductJobRecord['plan']
    const next = await this.write(() => this.store.jobs.update(id, (current) => {
      previousPlan = current.plan
      return update(current)
    }))
    if (!samePlan(previousPlan, next.plan)) this.emit({ type: 'progress', job: view(next) })
    return next
  }

  /**
   * Read a committed execution record.
   * @param id - task identity.
   * @returns record or undefined.
   */
  record(id: JobId): ProductJobRecord | undefined { return this.store.jobs.get(id) }

  /** Pause writes and wait for every accepted job-record commit to finish. */
  async pauseWrites(): Promise<void> {
    this.writesPaused = true
    await Promise.all([...this.pendingWrites])
  }

  /** Reopen the old writer after a failed cutover. */
  resumeWrites(): void { this.writesPaused = false }

  /**
   * Report whether any product task is running or stopping.
   * @returns whether any product task is running or stopping.
   */
  hasActiveJobs(): boolean {
    return [...this.store.recoveryEntries(false)].some(([, record]) => !record.removed && !terminal(record.status))
  }

  /**
   * Read one cached source classification.
   * @param key - Source classification key.
   * @returns The cached classification, or undefined when absent.
   */
  classification(key: string): CloudMainClassification | undefined {
    return this.store.classifications.get(key)
  }

  /**
   * Save one source classification durably through the task write barrier.
   * @param key - Source classification key.
   * @param value - Classification to persist.
   */
  saveClassification(key: string, value: CloudMainClassification): Promise<void> {
    return this.write(() => this.store.classifications.put(key, value))
  }

  start(spec: JobSpec): JobId {
    if (spec.id === undefined) throw /* plain-error: start throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: start through productPipeline.start to persist inputs first')
    const record = this.access(spec.id, spec.owner)
    this.assertOwnerActive(record.owner)
    this.assertExecutionState(record.id)
    if (terminal(record.status)) throw /* plain-error: start throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cannot restart a terminal logical job')
    this.emit({ type: 'registered', job: view(record) })
    this.launch(record)
    return record.id
  }

  /**
   * Commit permission to execute after Session input and registry preflight succeed.
   * @param id - durably admitted logical job.
   * @param caller - original owning Session.
   * @returns after activation commits and execution is scheduled; duplicate activation never starts another executor.
   * @throws storage failures preserve the last committed ready state; the caller must report the stable id and unknown admission outcome.
   */
  async activate(id: JobId, caller: SessionId): Promise<void> {
    const record = this.access(id, caller)
    this.assertOwnerActive(record.owner)
    if (terminal(record.status)) {
      if (record.ready) return
      throw /* plain-error: activate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: admission already ended without submission')
    }
    const next = await this.update(id, (current) => {
      this.assertOwnerActive(current.owner)
      if (terminal(current.status)) {
        if (current.ready) return current
        throw /* plain-error: activate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: admission already ended without submission')
      }
      return current.ready ? current : { ...current, ready: true }
    })
    if (!terminal(next.status)) this.launch(next)
  }
  has(id: JobId): boolean { return this.store.jobs.get(id) !== undefined }
  list(caller?: SessionId): JobView[] {
    return [...this.store.ownerEntries(String(caller))].flatMap(([, record]) =>
      record.removed || record.owner !== caller ? [] : [this.jobView(record)])
  }
  get(id: JobId, caller?: SessionId): JobView { return this.jobView(this.access(id, caller)) }
  async read(id: JobId, caller?: SessionId) {
    const record = this.access(id, caller)
    this.assertExecutionState(id)
    if (!terminal(record.status)) return { chunks: [], lossy: false, job: view(record) }
    const next = record.read ? record : await this.update(id, current => current.read ? current : { ...current, read: true })
    // The read marker can commit before the tool result reaches the Session.
    // Retain the final result on every read so a restarted caller can collect it again.
    return { chunks: [], lossy: false, job: view(next), ...(next.result === undefined ? {} : { result: next.result }) }
  }
  readAt(id: JobId, from: number, caller?: SessionId) {
    this.access(id, caller)
    this.assertExecutionState(id)
    if (!Number.isSafeInteger(from) || from < 0) throw /* plain-error: readAt throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid job output offset')
    return { chunks: [], next: 0, lossy: false }
  }
  async kill(id: JobId, caller?: SessionId, reason?: string) {
    const record = this.access(id, caller)
    if (terminal(record.status)) return 'already-finished' as const
    this.live.get(id)?.controller.abort(new DOMException('product job cancelled', 'AbortError'))
    if (!record.ready) {
      const cancelled = await this.settleUnsubmitted(id, 'killed', reason)
      if (cancelled) return 'requested' as const
    }
    const next = await this.update(id, (current) => {
      if (terminal(current.status)) return current
      return { ...current, status: 'stopping', ...(reason === undefined ? {} : { detail: reason }) }
    })
    if (terminal(next.status)) return 'already-finished' as const
    this.emit({ type: 'stopping', job: view(next) })
    this.stateFailures.delete(id)
    if (!this.live.has(id)) this.launch(next)
    return 'requested' as const
  }
  async wait(id: JobId, timeoutMs: number, caller?: SessionId, signal?: AbortSignal): Promise<JobView> {
    const record = this.access(id, caller)
    this.assertExecutionState(id)
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw /* plain-error: wait throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid wait budget')
    if (terminal(record.status)) return view(record)
    signal?.throwIfAborted()
    return await new Promise<JobView>((resolve, reject) => {
      const listeners = this.waiters.get(id) ?? new Set<ProductJobWaiter>()
      const cleanup = (): void => {
        clearTimeout(timer)
        listeners.delete(waiter)
        if (listeners.size === 0 && this.waiters.get(id) === listeners) this.waiters.delete(id)
        signal?.removeEventListener('abort', abort)
      }
      const waiter: ProductJobWaiter = {
        finish: (job) => { cleanup(); resolve(job) },
        reject: (reason) => { cleanup(); reject(reason) },
      }
      const abort = (): void => {
        const reason: unknown = signal?.reason
        waiter.reject(reason instanceof Error ? reason : new DOMException('product job wait aborted', 'AbortError'))
      }
      const timer = setTimeout(() => { waiter.finish(this.get(id, caller)) }, timeoutMs)
      listeners.add(waiter)
      this.waiters.set(id, listeners)
      signal?.addEventListener('abort', abort, { once: true })
    })
  }
  async remove(id: JobId, caller?: SessionId): Promise<void> {
    const record = this.access(id, caller)
    if (!terminal(record.status)) throw /* plain-error: remove throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cannot remove a running job')
    const next = await this.update(id, current => ({ ...current, removed: true, noticeAck: true }))
    this.emit({ type: 'removed', job: view(next) })
  }
  subscribe(listener: JobEventListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  pendingCompletions(owner: SessionId): readonly JobView[] {
    return [...this.store.ownerEntries(String(owner))].flatMap(([, record]) =>
      record.owner === owner && !record.noticeAck && !record.removed && terminal(record.status)
      && (this.notifyOnSuccess || record.settled?.overall !== 'succeeded') ? [view(record)] : [])
  }
  async acknowledgeCompletion(id: JobId, owner: SessionId): Promise<void> {
    this.access(id, owner)
    await this.update(id, current => ({ ...current, noticeAck: true }))
  }

  /**
   * Replay an unrecorded branch settlement when its owner Session loads.
   * @param id - terminal job identity.
   * @returns after the event and acknowledgement commit, or retained pending state when the owner or storage is unavailable.
   */
  flushSettlement(id: JobId): Promise<void> {
    if (this.closed) return Promise.resolve()
    const inFlight = this.settlementFlushes.get(id)
    if (inFlight !== undefined) return inFlight
    const pending = this.runSettlementFlush(id).finally(() => { this.settlementFlushes.delete(id) })
    this.settlementFlushes.set(id, pending)
    return pending
  }

  private async runSettlementFlush(id: JobId): Promise<void> {
    const record = this.record(id)
    if (record === undefined || record.settled === undefined || record.settledLogged) return
    try {
      if (await this.executor.recordSettlement(record)) await this.update(id, current => ({ ...current, settledLogged: true }))
    } catch (error: unknown) {
      this.reportFailure(`Product job ${id} is durably terminal; its Session settlement remains unacknowledged. Reload the owner Session after repairing the reported failure.`, error)
    }
  }

  /**
   * Suspend executions, drain their writes and close storage without recording user cancellation.
   * @returns fulfillment after no executor or write remains.
   */
  close(): Promise<void> {
    this.closing ??= this.runClose()
    return this.closing
  }

  /** Detach an idle provider while keeping its store open for migration or rollback. */
  async detach(): Promise<void> {
    if (this.closed) return
    if (this.live.size > 0) throw /* plain-error: detach throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cannot detach a provider with active tasks')
    this.closed = true
    this.listeners.clear()
    await Promise.all([...this.pendingWrites])
  }

  private write<T>(run: () => Promise<T>): Promise<T> {
    if (this.writesPaused) {
      return Promise.reject(new DOMException('product job storage is switching; retry the operation', 'ProductPipelineSuspended'))
    }
    const pending = run()
    this.pendingWrites.add(pending)
    void pending.finally(() => { this.pendingWrites.delete(pending) }).catch(() => {})
    return pending
  }

  private async runClose(): Promise<void> {
    this.closed = true
    this.listeners.clear()
    const suspended = new DOMException('product backend suspended; recover the same job after restart', 'ProductPipelineSuspended')
    for (const id of [...this.waiters.keys()]) this.rejectWaiters(id, suspended)
    for (const live of this.live.values()) live.controller.abort(suspended)
    await Promise.all([...this.restoreRuns])
    await Promise.all([...this.live.values()].map(live => live.done))
    await Promise.all([...this.settlementFlushes.values()])
    await Promise.all([...this.cleanupRuns.values()])
    await Promise.all([...this.pendingWrites])
    await this.store.close()
  }

  private access(id: JobId, caller: SessionId | undefined): ProductJobRecord {
    if (this.closed) throw new DOMException('product backend suspended', 'ProductPipelineSuspended')
    const record = this.record(id)
    if (record === undefined || record.removed || record.owner !== caller) throw /* plain-error: access throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: unknown or inaccessible job')
    return record
  }

  private jobView(record: ProductJobRecord): JobView {
    const failure = this.stateFailures.get(record.id)
    return failure === undefined ? view(record) : { ...view(record), detail: failure.code,
      progress: '任务执行已停止，持久状态尚未确认。请修复日志中的存储或计量异常后重启后台，恢复同一任务；不要重复提交。' }
  }

  private assertExecutionState(id: JobId): void {
    const failure = this.stateFailures.get(id)
    if (failure !== undefined) throw failure
  }

  private assertOwnerActive(owner: SessionId): void {
    if (this.executor.ownerArchived(owner)) throw new DOMException('product job owner is archived', 'AbortError')
  }
  private emit(event: JobEvent): void {
    for (const listener of [...this.listeners]) {
      try { listener(event) } catch (error: unknown) { this.reportFailure('Product job observer failed; other observers remain active.', error) }
    }
  }
  private launch(record: ProductJobRecord): void {
    if (this.closed || this.live.has(record.id)) return
    const archived = this.executor.ownerArchived(record.owner)
    if (!record.ready && !archived) return
    const controller = new AbortController()
    if (record.status === 'stopping' || archived) controller.abort(new DOMException('product job cancelled', 'AbortError'))
    const done = this.execute(record, controller, archived).finally(() => { this.live.delete(record.id) })
    this.live.set(record.id, { controller, done })
  }
  private async execute(record: ProductJobRecord, controller: AbortController, archived: boolean): Promise<void> {
    try {
      const completed = archived ? await this.archivedCompletion(record) : await this.executor.run(record, controller.signal)
      if (this.closed) return
      const next = await this.update(record.id, current => ({ ...current, status: completed.outcome.status,
        noticeAck: current.noticeAck || (completed.outcome.status === 'killed' && (archived || this.executor.ownerArchived(current.owner))),
        finishedAt: Date.now(), ...(completed.outcome.detail === undefined ? {} : { detail: completed.outcome.detail }),
        ...(completed.outcome.result === undefined ? {} : { result: completed.outcome.result }), settled: completed.settled }))
      this.stateFailures.delete(record.id)
      await this.cleanup(next)
      const projected = view(next)
      const awaited = this.finishWaiters(record.id, projected)
      this.emit({ type: 'settled', job: projected, cause: next.status === 'killed' ? 'kill' : 'producer', awaited })
      await this.flushSettlement(record.id)
    } catch (error: unknown) {
      if (this.closed) return
      this.recordStateFailure(record, error)
    }
  }

  private async archivedCompletion(record: ProductJobRecord): Promise<ProductJobCompletion> {
    const publishedFiles = await this.executor.publishedFiles(record)
    const range = record.request.range ?? 'all'
    const targetedMain = record.request.retryMain === true || (record.request.onlyMain?.length ?? 0) > 0
    const targetedSlots = (record.request.onlySlots?.length ?? 0) > 0
    const selected = (branch: 'main' | 'sku' | 'images'): boolean => {
      if (branch === 'main') return range !== 'sku' && range !== 'images' && (!targetedSlots || targetedMain)
      if (branch === 'sku') return range !== 'main' && range !== 'images' && !targetedMain && !targetedSlots
      return (range === 'images' || range === 'all') && (!targetedMain || targetedSlots)
    }
    return {
      outcome: { status: 'killed', detail: 'session-archived', result: record.request.relativePath + ' 会话已归档，商品任务已取消，已完成成品保留。' },
      settled: {
        jobId: String(record.id) as ProductPipelineJobId, relativePath: record.request.relativePath,
        ...(record.request.colors ? { hasColors: true } : {}),
        overall: 'cancelled', mainBackend: record.request.mainBackend,
        branches: (['main', 'sku', 'images'] as const).map(branch => ({ branch,
          status: selected(branch) ? 'failed' : 'not-selected', failedSources: [] })),
        publishedFiles, error: null,
      },
    }
  }

  private async settleUnsubmitted(id: JobId, status: 'failed' | 'killed', reason?: string): Promise<boolean> {
    const admission = { committed: false }
    const next = await this.update(id, (current) => {
      if (current.ready || terminal(current.status)) return current
      admission.committed = true
      const message = status === 'killed'
        ? '商品任务在提交生图请求前已取消，未产生新的生图请求。'
        : '商品任务在准入完成前中断，未提交生图请求；请重新提交任务。'
      return { ...current, status, finishedAt: Date.now(),
        detail: status === 'killed' ? reason ?? 'cancelled-before-submission' : 'admission-interrupted', result: message,
        settled: {
          jobId: String(current.id) as ProductPipelineJobId, relativePath: current.request.relativePath,
          ...(current.request.colors ? { hasColors: true } : {}),
          overall: status === 'killed' ? 'cancelled' : 'failed', mainBackend: current.request.mainBackend,
          branches: (['main', 'sku', 'images'] as const).map(branch => ({ branch, status: 'not-selected', failedSources: [] })),
          publishedFiles: [], error: status === 'killed' ? null : 'admission-interrupted',
        } }
    })
    if (admission.committed) {
      await this.cleanup(next)
      const projected = view(next)
      const awaited = this.finishWaiters(id, projected)
      this.emit({ type: 'settled', job: projected, cause: status === 'killed' ? 'kill' : 'producer', awaited })
      await this.flushSettlement(id)
      return true
    }
    if (next.ready && !terminal(next.status)) this.launch(next)
    return false
  }

  private finishWaiters(id: JobId, job: JobView): boolean {
    const listeners = this.waiters.get(id)
    if (listeners === undefined) return false
    const awaited = listeners.size > 0
    this.waiters.delete(id)
    for (const waiter of [...listeners]) waiter.finish(job)
    return awaited
  }

  private rejectWaiters(id: JobId, reason: Error): void {
    const listeners = this.waiters.get(id)
    if (listeners === undefined) return
    this.waiters.delete(id)
    for (const waiter of [...listeners]) waiter.reject(reason)
  }

  private recordStateFailure(record: ProductJobRecord, error: unknown): void {
    const failure = new ProductJobStateFailure(record.id, error)
    this.stateFailures.set(record.id, failure)
    this.rejectWaiters(record.id, failure)
    this.emit({ type: 'progress', job: this.jobView(this.record(record.id) ?? record) })
    this.reportFailure(failure.message, error)
  }

  private cleanup(record: ProductJobRecord): Promise<void> {
    if (this.executor.cleanup === undefined || record.cleaned === true) return Promise.resolve()
    const cleanup = this.executor.cleanup.bind(this.executor)
    const inFlight = this.cleanupRuns.get(record.id)
    if (inFlight !== undefined) return inFlight
    const pending = Promise.resolve().then(async () => {
      await cleanup(record)
      await this.update(record.id, current => current.cleaned === true ? current : { ...current, cleaned: true })
    }).catch((error: unknown) => {
      this.reportFailure(`Product job ${record.id} is durably terminal, but staging cleanup failed. Its published output remains valid; repair storage and restart the backend to retry cleanup.`, error)
    }).finally(() => { this.cleanupRuns.delete(record.id) })
    this.cleanupRuns.set(record.id, pending)
    return pending
  }

  private reportFailure(message: string, cause: unknown): void {
    try {
      this.ctx.logger('productPipeline').error(message, cause)
    } catch (_loggingError: unknown) {
      // A reporter cannot change an already committed result or interrupt resource cleanup.
      try {
        console.error(message)
      } catch (_fallbackError: unknown) {
        // Both diagnostic transports failed; retain the durable record and continue its owned teardown.
      }
    }
  }
}
