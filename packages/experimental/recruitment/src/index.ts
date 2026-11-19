/**
 * Host domain service (`ctx.recruitment`) owning structured job rubrics,
 * multi-format resume intake, isolated evidence-verified scoring, background
 * batch execution (`ctx.jobs`), and `.xlsx` report generation.
 * @module @deepseek-ai/dsh-recruitment
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { JobHandle } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { recruitmentDomainSpec } from './domain.ts'
import {
  CandidateEntryId,
  errorMessageOf,
  RecruitmentBatchId,
  RecruitmentError,
  RecruitmentJobId,
} from './error.ts'
import {
  compileRubricFromJd,
  evaluateResumeWithModel,
  resolveScoringRoute,
  routeSupportsVision,
  transcribeResumeImages,
  type ScoringModelRoute,
} from './evaluator.ts'
import { exportRecruitmentBatchXlsx } from './excel.ts'
import {
  collectDirectoryInputs,
  collectSessionAttachmentInputs,
  parseResumeInputs,
} from './intake.ts'
import {
  buildUncheckedCandidate,
  computeCandidateAssessment,
  normalizeStructuredRubric,
  sortCandidates,
  summarizeBatchCounts,
} from './scoring.ts'
import type {
  CandidateMatchRecord,
  ParsedResumeSnapshot,
  RecruitmentBatchRecord,
  RecruitmentJobRecord,
  RecruitmentMatchOutcome,
  RecruitmentMatchRequest,
  RecruitmentReportQuery,
  StructuredRubric,
  UpsertRecruitmentJobInput,
} from './types.ts'

export { RecruitmentError } from './error.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Structured job rubrics, multi-format resume matching, and Excel screening reports. */
    recruitment: RecruitmentService
  }
}

/** Validated deployment configuration for {@link RecruitmentService}. */
export interface Config {
  /** Concurrent candidate evaluations within one batch (`1`–`16`). */
  candidateConcurrency: number
  /** Maximum candidates evaluated synchronously before delegating to `ctx.jobs`. */
  syncBatchThreshold: number
  /** Maximum deduplicated resumes admitted in a single batch. */
  maxCandidatesPerBatch: number
  /** Maximum byte size of a single raw resume document. */
  maxResumeBytes: number
  /** Minimum extracted characters per PDF page before treating the PDF as scanned. */
  pdfMinCharsPerPageForTextLayer: number
  /** Maximum pages rendered for vision OCR per scanned PDF resume. */
  maxVisionPagesPerResume: number
  /** Deterministic score threshold (`0`–`100`) for `strong_match`. */
  strongMatchThreshold: number
  /** Deterministic score threshold (`0`–`100`) for `potential`. */
  potentialMatchThreshold: number
  /** Optional explicit provider id for auxiliary scoring requests; paired with `scoringModel`. */
  scoringProvider?: string
  /** Optional explicit model id for auxiliary scoring requests. */
  scoringModel?: string
  /** Default UTF-8 byte ceiling for model-facing report queries. */
  maxReportBytes: number
}

type RecruitmentDomain = Domain<typeof recruitmentDomainSpec>

function makeJobSlug(title: string): RecruitmentJobId {
  const ascii = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 24)
  const suffix = randomUUID().slice(0, 6)
  return RecruitmentJobId(`${ascii || 'job'}-${suffix}`)
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  signal: AbortSignal,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      signal.throwIfAborted()
      const current = nextIndex
      nextIndex += 1
      const item = items[current] as T
      results[current] = await worker(item, current)
    }
  })
  await Promise.all(runners)
  return results
}

/**
 * Recruitment matching domain service registered at `ctx.recruitment`.
 */
export default class RecruitmentService extends Service {
  static readonly inject = ['storageDomain']

  static Config: Schema<Config> = z.object({
    candidateConcurrency: z.natural().min(1).max(16).default(3),
    syncBatchThreshold: z.natural().min(0).max(20).default(3),
    maxCandidatesPerBatch: z.natural().min(1).max(2000).default(200),
    maxResumeBytes: z.natural().min(1024).default(10 * 1024 * 1024),
    pdfMinCharsPerPageForTextLayer: z.natural().min(1).max(2000).default(60),
    maxVisionPagesPerResume: z.natural().min(1).max(20).default(6),
    strongMatchThreshold: z.number().min(1).max(100).default(75),
    potentialMatchThreshold: z.number().min(0).max(99).default(50),
    scoringProvider: z.string(),
    scoringModel: z.string(),
    maxReportBytes: z.natural().min(1024).default(32_768),
  })

  /** Resolved immutable configuration for this service instance. */
  readonly settings: Config
  private domainPromise: Promise<RecruitmentDomain> | undefined
  private openDomain: RecruitmentDomain | undefined
  private readonly lifetime = new AbortController()
  private readonly activeBatches = new Set<RecruitmentBatchId>()

  /**
   * Construct the recruitment service and bind lifecycle cleanup to its owning fiber.
   * @param ctx - Cordis context providing `storageDomain` and optional runtime services.
   * @param config - validated plugin configuration.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'recruitment')
    if (config.potentialMatchThreshold >= config.strongMatchThreshold) {
      throw new RecruitmentError(
        'RECRUITMENT_INVALID_INPUT',
        'potentialMatchThreshold must be strictly less than strongMatchThreshold.',
      )
    }
    this.settings = config
    ctx.effect(() => async () => {
      this.lifetime.abort(new Error('RecruitmentService disposed'))
      const pending = this.domainPromise
      this.domainPromise = undefined
      this.openDomain = undefined
      if (pending !== undefined) {
        try {
          const domain = await pending
          await domain.close()
        } catch {
          // Domain open failure already propagated to its caller; nothing remains to close.
        }
      }
    })
  }

  private async domain(): Promise<RecruitmentDomain> {
    this.lifetime.signal.throwIfAborted()
    if (this.openDomain !== undefined) return this.openDomain
    this.domainPromise ??= this.ctx.storageDomain.open(recruitmentDomainSpec).then(
      (opened) => {
        this.openDomain = opened
        return opened
      },
      (error: unknown) => {
        this.domainPromise = undefined
        throw new RecruitmentError(
          'RECRUITMENT_STORAGE_UNAVAILABLE',
          `Failed to open recruitment storage domain: ${errorMessageOf(error)}`,
          { cause: error },
        )
      },
    )
    return this.domainPromise
  }

  /**
   * Create or update a job requisition and its versioned structured rubric.
   * @param input - job metadata, JD prose, and optional structured rubric overrides.
   * @param options - optional calling Agent and cancellation signal.
   * @returns persisted {@link RecruitmentJobRecord}.
   */
  async upsertJob(
    input: UpsertRecruitmentJobInput,
    options: { readonly agent?: Agent | undefined; readonly signal: AbortSignal },
  ): Promise<RecruitmentJobRecord> {
    const signal = AbortSignal.any([options.signal, this.lifetime.signal])
    signal.throwIfAborted()
    const domain = await this.domain()
    const existing = input.jobId === undefined ? undefined : domain.table('jobs').get(input.jobId)
    const rawTitle = (input.title ?? existing?.title ?? '').trim()
    if (input.jobId !== undefined && existing === undefined && rawTitle.length === 0) {
      throw new RecruitmentError('RECRUITMENT_JOB_NOT_FOUND', `Job "${input.jobId}" does not exist.`)
    }
    if (rawTitle.length === 0) {
      throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', 'Job title is required when creating a job requisition.')
    }
    const department = (input.department ?? existing?.department ?? '').trim()
    const jdText = (input.jdText ?? existing?.jdText ?? '').trim()
    const jobId = existing?.id ?? input.jobId ?? makeJobSlug(rawTitle)
    const nextVersion = (existing?.rubricVersion ?? 0) + 1

    let rubric: StructuredRubric
    if (input.mustHaves !== undefined && input.mustHaves.length > 0) {
      rubric = normalizeStructuredRubric({
        knockouts: input.knockouts ?? existing?.rubric.knockouts ?? [],
        mustHaves: input.mustHaves,
        bonusItems: input.bonusItems ?? existing?.rubric.bonusItems ?? [],
        riskSignals: input.riskSignals ?? existing?.rubric.riskSignals ?? [],
      })
    } else if (existing !== undefined && (input.knockouts !== undefined || input.bonusItems !== undefined || input.riskSignals !== undefined)) {
      rubric = normalizeStructuredRubric({
        knockouts: input.knockouts ?? existing.rubric.knockouts,
        mustHaves: existing.rubric.mustHaves,
        bonusItems: input.bonusItems ?? existing.rubric.bonusItems,
        riskSignals: input.riskSignals ?? existing.rubric.riskSignals,
      })
    } else {
      if (jdText.length === 0) {
        throw new RecruitmentError(
          'RECRUITMENT_INVALID_INPUT',
          'Supply either structured mustHaves criteria or non-empty jdText to compile a job rubric.',
        )
      }
      const llm = this.ctx.get('llm')
      const route = await resolveScoringRoute(llm, {
        configuredProvider: this.settings.scoringProvider,
        configuredModel: this.settings.scoringModel,
        agent: options.agent,
        signal,
      })
      const sessions = this.ctx.get('sessions')
      const session = options.agent?.session ?? (input.sessionId === undefined ? undefined : sessions?.get(input.sessionId))
      rubric = await compileRubricFromJd({
        llm: llm!,
        route,
        jobId,
        title: rawTitle,
        department,
        jdText,
        rubricVersion: nextVersion,
        sessions,
        session,
        signal,
      })
    }

    const now = Date.now()
    const record: RecruitmentJobRecord = {
      id: jobId,
      title: rawTitle,
      department,
      jdText: jdText || rawTitle,
      rubricVersion: nextVersion,
      rubric,
      status: 'active',
      createdAtMs: existing?.createdAtMs ?? now,
      updatedAtMs: now,
    }
    await domain.table('jobs').put(jobId, record)
    return record
  }

  /**
   * List persisted job requisitions newest-updated first.
   * @param includeArchived - whether to include archived requisitions; defaults to `false`.
   * @returns ordered job requisitions.
   */
  async listJobs(includeArchived: boolean = false): Promise<RecruitmentJobRecord[]> {
    const domain = await this.domain()
    const all: RecruitmentJobRecord[] = []
    for (const [, job] of domain.table('jobs').entries()) {
      if (includeArchived || job.status === 'active') {
        all.push(job)
      }
    }
    return all.sort((left, right) => right.updatedAtMs - left.updatedAtMs)
  }

  /**
   * Read one persisted job requisition by id.
   * @param jobId - branded job identifier.
   * @returns matching {@link RecruitmentJobRecord}.
   */
  async getJob(jobId: RecruitmentJobId): Promise<RecruitmentJobRecord> {
    const domain = await this.domain()
    const job = domain.table('jobs').get(jobId)
    if (job === undefined) {
      throw new RecruitmentError('RECRUITMENT_JOB_NOT_FOUND', `Job "${jobId}" was not found.`)
    }
    return job
  }

  /**
   * Mark an existing job requisition as `archived`.
   * @param jobId - branded job identifier.
   * @returns updated {@link RecruitmentJobRecord}.
   */
  async archiveJob(jobId: RecruitmentJobId): Promise<RecruitmentJobRecord> {
    const existing = await this.getJob(jobId)
    const domain = await this.domain()
    const archived: RecruitmentJobRecord = {
      ...existing,
      status: 'archived',
      updatedAtMs: Date.now(),
    }
    await domain.table('jobs').put(jobId, archived)
    return archived
  }

  /**
   * Score one or more resumes against a job rubric synchronously or via `ctx.jobs`.
   * @param request - target job, exclusive resume source, and optional background preference.
   * @param options - calling Agent (when invoked from a Session) and cancellation signal.
   * @returns completed batch or background handle.
   */
  async matchBatch(
    request: RecruitmentMatchRequest,
    options: { readonly agent?: Agent | undefined; readonly signal: AbortSignal },
  ): Promise<RecruitmentMatchOutcome> {
    const signal = AbortSignal.any([options.signal, this.lifetime.signal])
    signal.throwIfAborted()
    const job = await this.getJob(request.jobId)
    const domain = await this.domain()

    const llm = this.ctx.get('llm')
    const route = await resolveScoringRoute(llm, {
      configuredProvider: this.settings.scoringProvider,
      configuredModel: this.settings.scoringModel,
      agent: options.agent,
      signal,
    })

    const batchId = RecruitmentBatchId(`batch-${randomUUID().slice(0, 8)}`)
    const { resumes, duplicateFiles } = await this.prepareResumes(request, job, batchId, route, options.agent, signal)

    const now = Date.now()
    const initialBatch: RecruitmentBatchRecord = {
      id: batchId,
      sessionId: options.agent?.session.id,
      jobId: job.id,
      jobTitle: job.title,
      department: job.department,
      rubricVersion: job.rubricVersion,
      rubricSnapshot: job.rubric,
      state: 'running',
      counts: summarizeBatchCounts(resumes.length, [], duplicateFiles.length),
      candidates: [],
      duplicateFiles,
      createdAtMs: now,
      updatedAtMs: now,
    }
    await domain.table('batches').put(batchId, initialBatch)

    const shouldBackground = request.runInBackground === true || resumes.length > this.settings.syncBatchThreshold
    const jobsService = this.ctx.get('jobs')
    if (shouldBackground && jobsService !== undefined) {
      return this.launchBackgroundBatch(jobsService, domain, initialBatch, job, resumes, route, options.agent)
    }

    this.activeBatches.add(batchId)
    try {
      const completed = await this.executeBatchScoring({
        domain,
        batch: initialBatch,
        job,
        resumes,
        route,
        agent: options.agent,
        signal,
      })
      return { mode: 'completed', batch: completed }
    } catch (error) {
      await this.recordFailedBatch(domain, initialBatch, signal.aborted, errorMessageOf(error))
      throw error
    } finally {
      this.activeBatches.delete(batchId)
    }
  }

  private async launchBackgroundBatch(
    jobsService: import('@deepseek-ai/dsh-jobs').JobRegistry,
    domain: RecruitmentDomain,
    initialBatch: RecruitmentBatchRecord,
    job: RecruitmentJobRecord,
    resumes: readonly ParsedResumeSnapshot[],
    route: ScoringModelRoute,
    agent: Agent | undefined,
  ): Promise<RecruitmentMatchOutcome> {
    const batchId = initialBatch.id
    const taskController = new AbortController()
    const taskSignal = AbortSignal.any([taskController.signal, this.lifetime.signal])
    this.activeBatches.add(batchId)
    const registeredOwner = agent !== undefined && this.ctx.get('agents')?.get(agent.session.id) !== undefined
      ? agent.session.id
      : undefined

    const bgJobId = jobsService.start({
      kind: 'recruitment-match',
      label: `recruitment-match ${job.title} (${String(resumes.length)} resumes)`,
      ...(registeredOwner === undefined ? {} : { owner: registeredOwner }),
      run: (handle: JobHandle) => {
        handle.updateProgress(`0/${String(resumes.length)}`)
        const done = this.executeBatchScoring({
          domain,
          batch: initialBatch,
          job,
          resumes,
          route,
          agent,
          signal: taskSignal,
          onProgress: (processed, total) => {
            handle.updateProgress(`${String(processed)}/${String(total)}`)
          },
        }).then(
          (completed) => {
            this.activeBatches.delete(batchId)
            const line = `招聘初筛完成：${completed.jobTitle}（v${String(completed.rubricVersion)}），共 ${String(completed.counts.total)} 人：`
              + `推荐面试 ${String(completed.counts.strongMatch)} 人，待定复核 ${String(completed.counts.potential)} 人，`
              + `待核验 ${String(completed.counts.unchecked)} 人，不匹配 ${String(completed.counts.mismatch)} 人。batchId=${completed.id}`
            handle.append(`${line}\n`)
            return { status: 'completed' as const, result: line }
          },
          async (error: unknown) => {
            this.activeBatches.delete(batchId)
            const cancelled = taskSignal.aborted
            const message = errorMessageOf(error)
            await this.recordFailedBatch(domain, initialBatch, cancelled, message)
            return { status: cancelled ? ('killed' as const) : ('failed' as const), detail: message }
          },
        )
        return {
          cancel: (reason?: string) => {
            taskController.abort(new Error(reason ?? 'Cancelled background recruitment batch'))
          },
          done,
        }
      },
    })

    await domain.table('batches').put(batchId, {
      ...initialBatch,
      backgroundJobId: bgJobId,
    })
    return {
      mode: 'background',
      batchId,
      jobId: bgJobId,
      candidateCount: resumes.length,
      jobTitle: job.title,
      rubricVersion: job.rubricVersion,
    }
  }

  private async recordFailedBatch(
    domain: RecruitmentDomain,
    fallback: RecruitmentBatchRecord,
    cancelled: boolean,
    message: string,
  ): Promise<void> {
    const latest = domain.table('batches').get(fallback.id)!
    try {
      await domain.table('batches').put(fallback.id, {
        ...latest,
        state: cancelled ? 'cancelled' : 'failed',
        updatedAtMs: Date.now(),
        errorMessage: message,
      })
    } catch {
      /* v8 ignore next -- domain may already be closed if service disposal raced background settlement */
    }
  }

  private async prepareResumes(
    request: RecruitmentMatchRequest,
    job: RecruitmentJobRecord,
    batchId: RecruitmentBatchId,
    route: ScoringModelRoute,
    agent: Agent | undefined,
    signal: AbortSignal,
  ): Promise<{ readonly resumes: readonly ParsedResumeSnapshot[]; readonly duplicateFiles: readonly string[] }> {
    const source = request.source
    if (source.kind === 'batch') {
      const prior = await this.getBatch(source.sourceBatchId, agent?.session.id)
      if (prior.candidates.length === 0) {
        throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', `Batch "${source.sourceBatchId}" contains no saved candidate resumes to re-score.`)
      }
      return {
        resumes: prior.candidates.map(item => item.resume),
        duplicateFiles: prior.duplicateFiles,
      }
    }

    const llm = this.ctx.get('llm')!
    const sessions = this.ctx.get('sessions')
    const attachments = this.ctx.get('attachments')
    const officeKit = this.ctx.get('officeKit')
    const visionSupported = await routeSupportsVision(llm, route, signal)

    const visionTranscribe = visionSupported
      ? (images: readonly ImageAttachmentRef[], fileName: string, callSignal: AbortSignal) =>
        transcribeResumeImages({
          llm,
          route,
          images,
          fileName,
          jobId: job.id,
          batchId,
          rubricVersion: job.rubricVersion,
          sessions,
          session: agent?.session,
          signal: callSignal,
        })
      : undefined

    const limits = {
      maxResumeBytes: this.settings.maxResumeBytes,
      maxCandidatesPerBatch: this.settings.maxCandidatesPerBatch,
      pdfMinCharsPerPageForTextLayer: this.settings.pdfMinCharsPerPageForTextLayer,
      maxVisionPagesPerResume: this.settings.maxVisionPagesPerResume,
    }

    const deps = {
      fs: this.ctx.get('fs'),
      attachments,
      officeKit,
      visionTranscribe,
      ownerId: agent?.session.id ?? 'recruitment',
    }

    if (source.kind === 'attachments') {
      if (agent === undefined || attachments === undefined) {
        throw new RecruitmentError(
          'RECRUITMENT_INVALID_INPUT',
          'Evaluating Session attachmentIds requires an active Agent Session and mounted attachment store.',
        )
      }
      const rawInputs = await collectSessionAttachmentInputs(
        agent.session,
        attachments,
        source.attachmentIds,
        this.settings.maxResumeBytes,
        signal,
      )
      return parseResumeInputs(rawInputs, limits, deps, signal)
    }

    const fs = this.ctx.get('fs')
    if (fs === undefined) {
      throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', 'Evaluating a workspace directory requires a mounted filesystem service.')
    }
    const cwd = await this.resolveAgentCwd(agent, signal)
    const rawInputs = await collectDirectoryInputs(fs, source.directoryPath, cwd, this.settings.maxResumeBytes, signal)
    return parseResumeInputs(rawInputs, limits, deps, signal)
  }

  private async resolveAgentCwd(agent: Agent | undefined, signal: AbortSignal): Promise<string | undefined> {
    if (agent === undefined) return undefined
    return this.ctx.get('workingDirectory')?.ensure(agent, signal)
  }

  private async executeBatchScoring(params: {
    readonly domain: RecruitmentDomain
    readonly batch: RecruitmentBatchRecord
    readonly job: RecruitmentJobRecord
    readonly resumes: readonly ParsedResumeSnapshot[]
    readonly route: ScoringModelRoute
    readonly agent: Agent | undefined
    readonly signal: AbortSignal
    readonly onProgress?: ((processed: number, total: number) => void) | undefined
  }): Promise<RecruitmentBatchRecord> {
    const { domain, batch, job, resumes, route, agent, signal, onProgress } = params
    const llm = this.ctx.get('llm')!
    const sessions = this.ctx.get('sessions')
    const thresholds = {
      strongMatchThreshold: this.settings.strongMatchThreshold,
      potentialMatchThreshold: this.settings.potentialMatchThreshold,
    }

    const partial: CandidateMatchRecord[] = []
    let completedCount = 0

    await runWithConcurrency(
      resumes,
      this.settings.candidateConcurrency,
      signal,
      async (resume, index) => {
        const candidateId = CandidateEntryId(`cand-${String(index + 1).padStart(3, '0')}`)
        let record: CandidateMatchRecord
        if (resume.uncheckedReason !== undefined) {
          record = buildUncheckedCandidate(candidateId, resume)
        } else {
          try {
            const raw = await evaluateResumeWithModel({
              llm,
              route,
              job,
              batchId: batch.id,
              candidateId,
              resume,
              sessions,
              session: agent?.session,
              signal,
            })
            record = computeCandidateAssessment({
              candidateId,
              resume,
              rubric: job.rubric,
              raw,
              thresholds,
            })
          } catch (error) {
            signal.throwIfAborted()
            const detail = `候选人评估调用失败：${errorMessageOf(error)}`
            record = buildUncheckedCandidate(candidateId, {
              ...resume,
              uncheckedReason: 'model_evaluation_failed',
              uncheckedDetail: detail,
            })
          }
        }
        partial.push(record)
        completedCount += 1
        onProgress?.(completedCount, resumes.length)
        const rankedSoFar = sortCandidates(partial)
        const current = domain.table('batches').get(batch.id)!
        await domain.table('batches').put(batch.id, {
          ...current,
          candidates: rankedSoFar,
          counts: summarizeBatchCounts(resumes.length, rankedSoFar, batch.duplicateFiles.length),
          updatedAtMs: Date.now(),
        })
        return record
      },
    )

    const ranked = sortCandidates(partial)
    const current = domain.table('batches').get(batch.id)!
    const finished: RecruitmentBatchRecord = {
      ...current,
      state: 'completed',
      candidates: ranked,
      counts: summarizeBatchCounts(resumes.length, ranked, batch.duplicateFiles.length),
      updatedAtMs: Date.now(),
    }
    await domain.table('batches').put(batch.id, finished)
    return finished
  }

  private reconcileBatchState(batch: RecruitmentBatchRecord): RecruitmentBatchRecord {
    if (batch.state === 'running' && !this.activeBatches.has(batch.id)) {
      return { ...batch, state: 'interrupted' }
    }
    return batch
  }

  /**
   * List recent screening batches visible to the calling Session, newest first.
   * @param sessionId - optional Session filter; when supplied, returns batches owned by `sessionId` or Session-less batches.
   * @param limit - maximum batches returned.
   * @returns ordered batch records.
   */
  async listBatches(sessionId?: SessionId, limit: number = 20): Promise<RecruitmentBatchRecord[]> {
    const domain = await this.domain()
    const batches: RecruitmentBatchRecord[] = []
    for (const [, record] of domain.table('batches').entries()) {
      if (sessionId === undefined || record.sessionId === undefined || record.sessionId === sessionId) {
        batches.push(this.reconcileBatchState(record))
      }
    }
    return batches
      .sort((left, right) => right.updatedAtMs - left.updatedAtMs)
      .slice(0, Math.max(1, limit))
  }

  /**
   * Read one screening batch and enforce Session ownership when `sessionId` is present.
   * @param batchId - target batch identifier.
   * @param sessionId - calling Session identifier for ownership verification.
   * @returns reconciled {@link RecruitmentBatchRecord}.
   */
  async getBatch(
    batchId: RecruitmentBatchId,
    sessionId?: SessionId,
  ): Promise<RecruitmentBatchRecord> {
    const domain = await this.domain()
    const record = domain.table('batches').get(batchId)
    if (record === undefined || (sessionId !== undefined && record.sessionId !== undefined && record.sessionId !== sessionId)) {
      throw new RecruitmentError('RECRUITMENT_BATCH_NOT_FOUND', `Screening batch "${batchId}" was not found.`)
    }
    return this.reconcileBatchState(record)
  }

  /**
   * Filter candidates within a persisted screening batch by tier, minimum score, or candidate id.
   * @param query - batch id and optional candidate filters.
   * @param sessionId - optional calling Session id for ownership verification.
   * @returns matching batch metadata and filtered ranked candidates.
   */
  async queryReport(
    query: RecruitmentReportQuery,
    sessionId?: SessionId,
  ): Promise<{ readonly batch: RecruitmentBatchRecord; readonly candidates: readonly CandidateMatchRecord[] }> {
    const batch = await this.getBatch(query.batchId, sessionId)
    if (query.candidateId !== undefined) {
      const target = batch.candidates.find(item => item.candidateId === query.candidateId)
      if (target === undefined) {
        throw new RecruitmentError(
          'RECRUITMENT_CANDIDATE_NOT_FOUND',
          `Candidate "${query.candidateId}" does not exist in batch "${query.batchId}".`,
        )
      }
      return { batch, candidates: [target] }
    }
    const filtered = batch.candidates.filter((candidate) => {
      if (query.tier !== undefined && candidate.tier !== query.tier) return false
      if (query.minScore !== undefined) {
        if (candidate.totalScore === null) return query.tier === 'unchecked'
        if (candidate.totalScore < query.minScore) return false
      }
      return true
    })
    return { batch, candidates: filtered }
  }

  /**
   * Export a screening batch as a two-sheet `.xlsx` file inside the Session workspace.
   * @param params - batch id, optional relative output path, calling Agent, and cancellation signal.
   * @returns workspace path and byte size of the generated `.xlsx` workbook.
   */
  async exportBatchXlsx(params: {
    readonly batchId: RecruitmentBatchId
    readonly outputPath?: string | undefined
    readonly agent?: Agent | undefined
    readonly signal: AbortSignal
  }): Promise<{ readonly path: string; readonly bytes: number; readonly batch: RecruitmentBatchRecord }> {
    const signal = AbortSignal.any([params.signal, this.lifetime.signal])
    signal.throwIfAborted()
    const batch = await this.getBatch(params.batchId, params.agent?.session.id)
    const fs = this.ctx.get('fs')
    if (fs === undefined) {
      throw new RecruitmentError('RECRUITMENT_EXPORT_FAILED', 'Exporting an Excel report requires a mounted filesystem service.')
    }
    const cwd = await this.resolveAgentCwd(params.agent, signal)
    const exported = await exportRecruitmentBatchXlsx({
      fs,
      cwd,
      batch,
      outputPath: params.outputPath,
      signal,
    })
    return { ...exported, batch }
  }
}
