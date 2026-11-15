/** Direct video Remote using the same provider implementation as the model tool. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { admitEncodedImages } from '@deepseek-ai/dsh-attachment'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-file-upload'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Config, configuredVideoModels, generateVideo, resolveRequest } from './generation.ts'
import type { ResolvedConfig, VideoModelOption } from './generation.ts'
import type { CancelVideoRequest, CancelVideoResult, DirectHatRemakeRequest, DirectVideoRequest, DirectVideoResult, HatRemakeCheckpoint, OpenVideoJobs, VideoJobData, VideoJobId } from './direct-types.ts'
import { remakeHat } from './hat-remake.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    videoGeneration: VideoGenerationService
  }
}

const stateSchema = z.object({ jobs: z.array(z.object({
  jobId: z.string().min(1).transform(value => value as VideoJobId), prompt: z.string(),
  aspectRatio: z.enum(['landscape', 'portrait']), resolution: z.enum(['480p', '768p', '1080p']),
  duration: z.number().int().min(1).max(15),
  remake: z.object({ templateId: z.literal('hat-reference-v1'),
    stage: z.enum(['preparing', 'analyzing', 'references', 'generating', 'audio', 'review']),
    analysis: z.string().optional(), audio: z.enum(['original', 'none']), lipSync: z.literal('unreviewed'),
    sourceStartSeconds: z.number().nonnegative(), referencePrompt: z.string().optional(), referenceTaskId: z.string().optional(),
  }).optional(),
})).readonly() })

/**
 * Retain only jobs that have no terminal checkpoint.
 * @param state - preceding open-job state.
 * @param event - newly committed Session event.
 * @returns the complete next projection state.
 */
export function foldOpenVideoJobs(state: OpenVideoJobs, event: SessionEvent): OpenVideoJobs {
  if (event.type !== 'video/generation') return state
  const { jobId, prompt, aspectRatio, resolution, duration, status, remake } = event.data
  const jobs = state.jobs.filter(job => job.jobId !== jobId)
  return { jobs: status === 'running' ? [...jobs, { jobId, prompt, aspectRatio, resolution, duration,
    ...(remake === undefined ? {} : { remake }) }] : jobs }
}

/** Open direct-video jobs projection used by restart recovery and tests. */
export const openVideoJobsProjection = {
  key: 'openVideoJobs',
  stateVersion: 1,
  stateSchema,
  init: (): OpenVideoJobs => ({ jobs: [] }),
  apply: foldOpenVideoJobs,
} satisfies ProjectionDefinition<'openVideoJobs', OpenVideoJobs>

interface VideoRun {
  readonly sessionId: SessionId
  readonly controller: AbortController
  readonly done: Promise<void>
}

/** Shared direct-video service; jobs remain alive when the browser changes chats. */
export class VideoGenerationService extends TypertRemoteService {
  static inject = ['sessions', 'attachments', 'sessionProjections']
  static Config = Config
  private readonly runs = new Map<VideoJobId, VideoRun>()
  private accepting = true

  private assertAccepting(): void {
    if (!this.accepting) throw new Error('videoGeneration: service is disposing')
  }

  /**
   * @param ctx - Session, attachment, and projection owners.
   * @param config - validated GrsAI configuration shared with the model tool.
   */
  constructor(ctx: Context, private readonly config: ResolvedConfig) {
    super(ctx, 'videoGeneration')
    const openJobs = ctx.sessionProjections.register(openVideoJobsProjection)
    ctx.on('session/created', (session) => {
      void openJobs.then((handle) => {
        if (ctx.sessions.get(session.id) !== session) return
        for (const job of handle.stateOf(session).jobs) {
          if (!this.runs.has(job.jobId)) session.append('video/generation', { ...job, content: [], status: 'stopped', reason: 'restart' })
        }
      }, (error: unknown) => {
        ctx.logger.warn(`videoGeneration: open-job projection is unavailable: ${String(error)}`)
      })
    })
    ctx.effect(() => async () => {
      this.accepting = false
      const runs = [...this.runs.values()]
      for (const run of runs) run.controller.abort('dispose')
      await Promise.allSettled(runs.map(run => run.done))
    }, 'videoGeneration: settle live jobs on disposal')
  }

  /**
   * List configured Studio video models for client model pickers.
   * @returns ordered `{ id, label }` choices.
   */
  @Remote('models')
  models(): readonly VideoModelOption[] {
    return configuredVideoModels(this.config)
  }

  /**
   * Generate directly without an LLM turn, logging status and the durable output.
   * @param request - selected settings, reference uploads, and destination Session.
   * @returns terminal job data, or a missing-Session refusal.
   */
  @Remote('generate')
  async generate(request: DirectVideoRequest): Promise<DirectVideoResult> {
    this.assertAccepting()
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return { ok: false, error: { code: 'session-not-found' } }
    const args = { ...request, referenceAudioUrls: [...request.referenceAudioUrls] }
    const resolved = resolveRequest(args)
    if (request.images.length > 9) throw new Error('videoGeneration: at most 9 reference images are supported')
    const refs = await admitEncodedImages(this.ctx.attachments, request.images)
    this.assertAccepting()
    const jobId = randomUUID() as VideoJobId
    const settings = {
      jobId, prompt: resolved.prompt, aspectRatio: resolved.aspectRatio,
      resolution: resolved.resolution, duration: resolved.duration,
    }
    const content = refs.map(attachment => ({ type: 'image' as const, attachment }))
    const controller = new AbortController()
    const timeout = AbortSignal.timeout(this.config.timeoutMs)
    const signal = AbortSignal.any([controller.signal, timeout])
    let complete: () => void = () => undefined
    const done = new Promise<void>((resolve) => { complete = resolve })
    this.runs.set(jobId, { sessionId: request.sessionId, controller, done })
    try {
      session.append('video/generation', { ...settings, content, status: 'running' })
      let checkpoint: VideoJobData
      try {
        const result = await generateVideo(this.ctx, this.config, args, refs, signal)
        checkpoint = { ...settings, status: 'succeeded', content: [...content, { type: 'file', attachment: result.video }] }
      } catch (error) {
        checkpoint = signal.aborted
          ? { ...settings, content, status: 'stopped', reason: timeout.aborted ? 'timeout' : controller.signal.reason === 'dispose' ? 'dispose' : 'user' }
          : { ...settings, content, status: 'failed', error: error instanceof Error ? error.message : String(error) }
      }
      session.append('video/generation', checkpoint)
      return { ok: true, value: checkpoint }
    } finally {
      this.runs.delete(jobId)
      complete()
    }
  }

  /**
   * Run the hat-reference template with an upload owned by the receiving Agent.
   * The preview preserves original audio; lip sync and visual consistency need human review.
   * @param agent - ordinary Agent selected by the Remote's Session scope.
   * @param request - product image, staged source-video receipt, and optional notes.
   * @returns the terminal durable preview checkpoint; failures never resubmit automatically.
   */
  @Remote('remake')
  async remake(agent: Agent, request: DirectHatRemakeRequest): Promise<DirectVideoResult> {
    this.assertAccepting()
    if (!Number.isFinite(request.startSeconds) || request.startSeconds < 0 || request.notes.length > 2000) {
      throw new Error('hat-remake: start must be finite and nonnegative; notes must not exceed 2000 characters')
    }
    const uploads = this.ctx.get('fileUploads')
    if (uploads === undefined) throw new Error('hat-remake: file-upload service is required')
    const staged = uploads.resolve(agent, request.sourceReceiptId)
    if (staged === undefined) throw new Error('hat-remake: source video was not uploaded for this Session')
    if (staged.type !== 'file') throw new Error('hat-remake: the source upload must be a video file')
    const source = staged.attachment
    const session = agent.session
    if (this.ctx.sessions.get(session.id) !== session) return { ok: false, error: { code: 'session-not-found' } }
    const [product] = await admitEncodedImages(this.ctx.attachments, [request.productImage])
    if (product === undefined) throw new Error('hat-remake: product image is required')
    this.assertAccepting()
    const jobId = randomUUID() as VideoJobId
    let settings = { jobId, prompt: request.notes, aspectRatio: 'portrait' as 'portrait' | 'landscape', resolution: '480p' as const, duration: 10 }
    const inputs = [{ type: 'image' as const, attachment: product }, { type: 'file' as const, attachment: source }]
    let content: VideoJobData['content'] = inputs
    let remake: HatRemakeCheckpoint = { templateId: 'hat-reference-v1', stage: 'preparing', audio: 'none', lipSync: 'unreviewed', sourceStartSeconds: request.startSeconds }
    const controller = new AbortController()
    const timeout = AbortSignal.timeout(this.config.timeoutMs)
    const signal = AbortSignal.any([controller.signal, timeout])
    let complete: () => void = () => undefined
    const done = new Promise<void>((resolve) => { complete = resolve })
    this.runs.set(jobId, { sessionId: session.id, controller, done })
    try {
      session.append('video/generation', { ...settings, content, remake, status: 'running' })
      let terminal: VideoJobData
      try {
        const video = await remakeHat(this.ctx, this.config,
          { source, product, notes: request.notes, startSeconds: request.startSeconds }, signal, (value) => {
            remake = value.remake
            settings = { ...settings, ...(value.prompt === undefined ? {} : { prompt: value.prompt }),
              ...(value.aspectRatio === undefined ? {} : { aspectRatio: value.aspectRatio }) }
            if (value.references !== undefined) content = [...inputs, ...value.references.map(attachment => ({ type: 'image' as const, attachment }))]
            session.append('video/generation', { ...settings, content, remake, status: 'running' })
          })
        terminal = { ...settings, content: [...content, { type: 'file', attachment: video }], remake, status: 'succeeded' }
      } catch (error) {
        terminal = signal.aborted
          ? { ...settings, content, remake, status: 'stopped', reason: timeout.aborted ? 'timeout' : controller.signal.reason === 'dispose' ? 'dispose' : 'user' }
          : { ...settings, content, remake, status: 'failed', error: error instanceof Error ? error.message : String(error) }
      }
      session.append('video/generation', terminal)
      return { ok: true, value: terminal }
    } finally {
      this.runs.delete(jobId)
      complete()
    }
  }

  /**
   * Stop local waiting and download without cancelling the provider's task.
   * @param request - job and owning Session identities.
   * @returns whether the live run accepted the stop, or an ownership refusal.
   */
  @Remote('cancel')
  cancel(request: CancelVideoRequest): Promise<CancelVideoResult> {
    const run = this.runs.get(request.jobId)
    if (run === undefined) return Promise.resolve({ ok: true, value: { stopped: false } })
    if (run.sessionId !== request.sessionId) return Promise.resolve({ ok: false, error: { code: 'job-not-found' } })
    run.controller.abort('user')
    return Promise.resolve({ ok: true, value: { stopped: true } })
  }
}
