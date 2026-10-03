/** Direct video Remote using the same provider implementation as the model tool. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { admitEncodedImages } from '@deepseek-ai/dsh-attachment'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-projection'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Config, generateVideo, resolveRequest } from './generation.ts'
import type { ResolvedConfig } from './generation.ts'
import type { CancelVideoRequest, CancelVideoResult, DirectVideoRequest, DirectVideoResult, OpenVideoJobs, VideoJobData, VideoJobId } from './direct-types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    videoGeneration: VideoGenerationService
  }
}

const stateSchema = z.object({ jobs: z.array(z.object({
  jobId: z.string().min(1).transform(value => value as VideoJobId), prompt: z.string(),
  aspectRatio: z.enum(['landscape', 'portrait']), resolution: z.enum(['480p', '768p', '1080p']),
  duration: z.number().int().min(1).max(15),
})).readonly() })

/**
 * Retain only jobs that have no terminal checkpoint.
 * @param state - preceding open-job state.
 * @param event - newly committed Session event.
 * @returns the complete next projection state.
 */
export function foldOpenVideoJobs(state: OpenVideoJobs, event: SessionEvent): OpenVideoJobs {
  if (event.type !== 'video/generation') return state
  const { jobId, prompt, aspectRatio, resolution, duration, status } = event.data
  const jobs = state.jobs.filter(job => job.jobId !== jobId)
  return { jobs: status === 'running' ? [...jobs, { jobId, prompt, aspectRatio, resolution, duration }] : jobs }
}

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
    ctx.sessionProjections.register({
      key: 'openVideoJobs', stateVersion: 1, stateSchema,
      init: (): OpenVideoJobs => ({ jobs: [] }), apply: foldOpenVideoJobs,
    })
    ctx.on('session/created', (session) => {
      const open = ctx.sessionProjections.stateOf(session, 'openVideoJobs')
      if (open === undefined) throw new Error('videoGeneration: open-job projection is unavailable')
      for (const job of open.jobs) {
        if (!this.runs.has(job.jobId)) session.append('video/generation', { ...job, content: [], status: 'stopped', reason: 'restart' })
      }
    })
    ctx.effect(() => async () => {
      this.accepting = false
      const runs = [...this.runs.values()]
      for (const run of runs) run.controller.abort('dispose')
      await Promise.allSettled(runs.map(run => run.done))
    }, 'videoGeneration: settle live jobs on disposal')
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
