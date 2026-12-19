/** Direct video Remote using the same provider implementation as the model tool. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { admitEncodedImages } from '@deepseek-ai/dsh-attachment'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { configuredVideoModels, videoModel } from './models.ts'
import type { VideoModelCatalog, VideoModelId } from './models.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-file-upload'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-title'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Config, generateVideo, resolveRequest, videoConfigured } from './generation.ts'
import type { VideoJobDataV2, SavedVideoInput } from './direct-types.ts'
import type { ResolvedConfig } from './generation.ts'
import type { CancelVideoRequest, CancelVideoResult, DirectHatRemakeRequest, DirectVideoRequest, DirectVideoResult, HatRemakeCheckpoint, OpenVideoJobs, VideoJobData, VideoJobId } from './direct-types.ts'
import { remakeHat } from './hat-remake.ts'
import { videoDiagnostics } from './diagnostics.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    videoGeneration: VideoGenerationService
  }
}

const legacyJobSchema = z.object({
  jobId: z.string().min(1).transform(value => value as VideoJobId), prompt: z.string(),
  aspectRatio: z.enum(['landscape', 'portrait']), resolution: z.enum(['480p', '768p', '1080p']),
  duration: z.number().int().min(1).max(15),
  remake: z.object({ templateId: z.literal('hat-reference-v1'),
    stage: z.enum(['preparing', 'analyzing', 'references', 'generating', 'audio', 'review']),
    analysis: z.string().optional(), audio: z.enum(['original', 'none']), lipSync: z.literal('unreviewed'),
    sourceStartSeconds: z.number().nonnegative(), referencePrompt: z.string().optional(), referenceTaskId: z.string().optional(),
  }).optional(),
})
const attachmentIdSchema = z.string().min(1).transform(value => value as FileAttachmentRef['attachmentId'])
const fileSchema = z.object({ attachmentId: attachmentIdSchema, name: z.string(), bytes: z.number().nonnegative() })
const imageSchema = z.object({ attachmentId: attachmentIdSchema,
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  name: z.string().optional(), bytes: z.number().nonnegative(), width: z.number(), height: z.number(),
  originalDimensions: z.object({ width: z.number(), height: z.number() }).optional(),
}).transform(({ name, originalDimensions, ...image }) => ({ ...image,
  ...(name === undefined ? {} : { name }), ...(originalDimensions === undefined ? {} : { originalDimensions }),
}))
const currentJobSchema = z.object({
  jobId: z.string().min(1).transform(value => value as VideoJobId), prompt: z.string(),
  model: z.string().min(1).transform(value => value as VideoModelId),
  aspectRatio: z.enum(['16:9', '9:16', '21:9', '4:3', '1:1', '3:4']),
  resolution: z.enum(['480p', '720p', '768p', '1080p']), duration: z.number().int().min(1).max(15),
  inputMode: z.enum(['references', 'frames', 'video-reference']), seed: z.number().optional(), promptSkill: z.boolean().optional(),
  input: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('references'), images: z.array(imageSchema).readonly() }),
    z.object({ kind: z.literal('frames'), firstFrame: imageSchema, lastFrame: imageSchema }),
    z.object({ kind: z.literal('video-reference'), images: z.array(imageSchema).readonly(), video: fileSchema,
      startSeconds: z.number().nonnegative(), requireAudio: z.boolean() }),
  ]),
}).transform(({ seed, promptSkill, ...job }) => ({ ...job,
  ...(seed === undefined ? {} : { seed }), ...(promptSkill === undefined ? {} : { promptSkill }),
}))
const stateSchema = z.object({ jobs: z.array(z.union([currentJobSchema, legacyJobSchema])).readonly() })

/**
 * Retain only jobs that have no terminal checkpoint.
 * @param state - preceding open-job state.
 * @param event - newly committed Session event.
 * @returns the complete next projection state.
 */
export function foldOpenVideoJobs(state: OpenVideoJobs, event: SessionEvent): OpenVideoJobs {
  if (event.type !== 'video/generation' && event.type !== 'video/generation-v2') return state
  const data = event.data
  const jobs = state.jobs.filter(job => job.jobId !== data.jobId)
  if (data.status !== 'running') return { jobs }
  if ('model' in data) {
    const { model, jobId, prompt, aspectRatio, resolution, duration, inputMode, input, seed, promptSkill } = data
    return { jobs: [...jobs, { model, jobId, prompt, aspectRatio, resolution, duration, inputMode, input,
      ...(seed === undefined ? {} : { seed }), ...(promptSkill === undefined ? {} : { promptSkill }) }] }
  }
  const { jobId, prompt, aspectRatio, resolution, duration, remake } = data
  return { jobs: [...jobs, { jobId, prompt, aspectRatio, resolution, duration,
    ...(remake === undefined ? {} : { remake }) }] }
}

/** Whether the provider failure is one of the recoverable timeout codes. */
function providerTimedOut(error: unknown): boolean {
  return error instanceof HarnessError
    && ['VIDEO_SUBMISSION_TIMEOUT', 'VIDEO_RESULT_TIMEOUT', 'VIDEO_RESULT_UNAVAILABLE'].includes(error.code)
}

/** Map a generation failure and the abort sources to the diagnostics disposition. */
function failureDisposition(timedOut: boolean, timeout: AbortSignal, controller: AbortController): 'timeout' | 'dispose' | 'cancelled' | 'failed' {
  if (timeout.aborted || timedOut) return 'timeout'
  if (!controller.signal.aborted) return 'failed'
  return controller.signal.reason === 'dispose' ? 'dispose' : 'cancelled'
}

/** Map an aborted run to its durable stopped reason. */
function stopReason(timedOut: boolean, timeout: AbortSignal, controller: AbortController): 'timeout' | 'dispose' | 'user' {
  if (timeout.aborted || timedOut) return 'timeout'
  return controller.signal.reason === 'dispose' ? 'dispose' : 'user'
}

/** Open direct-video jobs projection used by restart recovery and tests. */
export const openVideoJobsProjection = {
  key: 'openVideoJobs',
  stateVersion: 2,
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
  static inject = ['sessions', 'attachments', 'sessionProjections', 'agents']
  static Config = Config
  private readonly runs = new Map<VideoJobId, VideoRun>()
  private accepting = true

  private assertAccepting(): void {
    if (!this.accepting) throw /* plain-error: assertAccepting throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('videoGeneration: service is disposing')
  }

  private titleSessionIfUntitled(session: Session): void {
    const titles = this.ctx.get('sessionTitle')
    if (titles !== undefined && titles.get(session) === undefined) {
      const date = new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' }).replace('/', '')
      titles.rename(session, `视频生成 - ${date}`)
    }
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
          if (this.runs.has(job.jobId)) continue
          if ('model' in job) session.append('video/generation-v2', { ...job, content: [], status: 'stopped', reason: 'restart' })
          else session.append('video/generation', { ...job, content: [], status: 'stopped', reason: 'restart' })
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
   * Read enabled model capabilities without exposing credentials.
   * @returns the configured catalog and credential availability.
   */
  @Remote('models')
  models(): VideoModelCatalog {
    const models = configuredVideoModels(this.config)
    return { models, defaultModel: videoModel(this.config.model).id, configured: videoConfigured(this.config) }
  }

  /**
   * Generate directly without an LLM turn, logging status and the durable output.
   * @param request - selected settings, reference uploads, and destination Session.
   * @returns terminal job data, or a missing-Session refusal.
   */
  @Remote({ resources: { session: request => request.sessionId } })
  async generate(request: DirectVideoRequest): Promise<DirectVideoResult> {
    this.assertAccepting()
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return { ok: false, error: { code: 'session-not-found' } }
    const material = request.input
    const args = { ...request, inputMode: material.kind,
      referenceAudioUrls: material.kind === 'references' ? [...material.audioUrls] : [],
      ...(material.kind === 'video-reference' ? { startSeconds: material.startSeconds, requireAudio: material.requireAudio } : {}),
    }
    const resolved = resolveRequest(args, this.config)
    const encoded = material.kind === 'frames' ? [material.firstFrame, material.lastFrame] : material.images
    const model = videoModel(resolved.model)
    if (encoded.length > (material.kind === 'frames' ? 2 : model.maxImages)) throw /* plain-error: generate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('videoGeneration: too many reference images')
    let sourceVideo: FileAttachmentRef | undefined
    if (material.kind === 'video-reference') {
      if (typeof material.requireAudio !== 'boolean') throw /* plain-error: generate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('videoGeneration: requireAudio must be a boolean')
      const agent = this.ctx.agents.get(session.id)
      const uploads = this.ctx.get('fileUploads')
      const source = agent?.session === session ? uploads?.resolve(agent, material.videoReceiptId) : undefined
      if (source?.type !== 'file') throw /* plain-error: generate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('videoGeneration: reference video was not uploaded for this Session')
      if (!/\.mp4$/iu.test(source.attachment.name) || source.attachment.bytes > this.config.maxReferenceVideoBytes) {
        throw /* plain-error: generate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('videoGeneration: reference must be an MP4 within the configured byte limit')
      }
      sourceVideo = source.attachment
    }
    const refs = await admitEncodedImages(this.ctx.attachments, encoded)
    this.assertAccepting()
    if (this.ctx.sessions.get(session.id) !== session) return { ok: false, error: { code: 'session-not-found' } }
    let input: SavedVideoInput
    if (material.kind === 'frames') {
      const [firstFrame, lastFrame] = refs
      if (firstFrame === undefined || lastFrame === undefined) {
        throw /* plain-error: generate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('videoGeneration: both firstFrame and lastFrame are required')
      }
      input = { kind: 'frames', firstFrame, lastFrame }
    } else if (material.kind === 'video-reference') {
      if (sourceVideo === undefined) {
        throw /* plain-error: generate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('videoGeneration: reference video was not uploaded for this Session')
      }
      input = { kind: 'video-reference', images: refs, video: sourceVideo, startSeconds: material.startSeconds, requireAudio: material.requireAudio }
    } else {
      input = { kind: 'references', images: refs }
    }
    const jobId = randomUUID() as VideoJobId
    const settings = {
      jobId, model: resolved.model, prompt: resolved.prompt, aspectRatio: resolved.aspectRatio,
      resolution: resolved.resolution, duration: resolved.duration, inputMode: material.kind, input,
      ...(resolved.seed === undefined ? {} : { seed: resolved.seed }),
      ...(resolved.promptSkill === undefined ? {} : { promptSkill: resolved.promptSkill }),
    }
    const content: VideoJobDataV2['content'] = [
      ...refs.map(attachment => ({ type: 'image' as const, attachment })),
      ...(sourceVideo === undefined ? [] : [{ type: 'file' as const, attachment: sourceVideo }]),
    ]
    const controller = new AbortController()
    const timeout = AbortSignal.timeout(this.config.timeoutMs + (this.config.replyType === 'async' ? this.config.submissionTimeoutMs : 0))
    const signal = AbortSignal.any([controller.signal, timeout])
    const diagnostics = videoDiagnostics(this.ctx, { sessionId: session.id, jobId, model: resolved.model })
    let complete: () => void = () => undefined
    const done = new Promise<void>((resolve) => { complete = resolve })
    this.runs.set(jobId, { sessionId: request.sessionId, controller, done })
    try {
      this.titleSessionIfUntitled(session)
      session.append('video/generation-v2', { ...settings, content, status: 'running' })
      let checkpoint: VideoJobDataV2
      try {
        const result = await generateVideo(this.ctx, this.config, args, refs, signal, sourceVideo, diagnostics.trace)
        checkpoint = { ...settings, status: 'succeeded', output: result.video, content: [...content, { type: 'file', attachment: result.video }] }
      } catch (error) {
        const timedOut = providerTimedOut(error)
        await diagnostics.fail(error, failureDisposition(timedOut, timeout, controller))
        if (signal.aborted || timedOut) {
          checkpoint = { ...settings, content, status: 'stopped', reason: stopReason(timedOut, timeout, controller) }
        } else {
          checkpoint = { ...settings, content, status: 'failed', error: error instanceof Error ? error.message : String(error) }
        }
      }
      session.append('video/generation-v2', checkpoint)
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
      throw /* plain-error: remake throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: start must be finite and nonnegative; notes must not exceed 2000 characters')
    }
    const uploads = this.ctx.get('fileUploads')
    if (uploads === undefined) throw /* plain-error: remake throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: file-upload service is required')
    const staged = uploads.resolve(agent, request.sourceReceiptId)
    if (staged === undefined) throw /* plain-error: remake throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: source video was not uploaded for this Session')
    if (staged.type !== 'file') throw /* plain-error: remake throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: the source upload must be a video file')
    const source = staged.attachment
    const session = agent.session
    if (this.ctx.sessions.get(session.id) !== session) return { ok: false, error: { code: 'session-not-found' } }
    const [product] = await admitEncodedImages(this.ctx.attachments, [request.productImage])
    if (product === undefined) throw /* plain-error: remake throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: product image is required')
    this.assertAccepting()
    const jobId = randomUUID() as VideoJobId
    let settings = { jobId, prompt: request.notes, aspectRatio: 'portrait' as 'portrait' | 'landscape', resolution: '480p' as const, duration: 10 }
    const diagnostics = videoDiagnostics(this.ctx, { sessionId: session.id, jobId, model: 'minimax-h3' })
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
      this.titleSessionIfUntitled(session)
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
          }, diagnostics.trace)
        terminal = { ...settings, content: [...content, { type: 'file', attachment: video }], remake, status: 'succeeded' }
      } catch (error) {
        const timedOut = providerTimedOut(error)
        await diagnostics.fail(error, failureDisposition(timedOut, timeout, controller))
        if (signal.aborted || timedOut) {
          terminal = { ...settings, content, remake, status: 'stopped', reason: stopReason(timedOut, timeout, controller) }
        } else {
          terminal = { ...settings, content, remake, status: 'failed', error: error instanceof Error ? error.message : String(error) }
        }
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
  @Remote({ resources: { session: request => request.sessionId } })
  cancel(request: CancelVideoRequest): Promise<CancelVideoResult> {
    const run = this.runs.get(request.jobId)
    if (run === undefined) return Promise.resolve({ ok: true, value: { stopped: false } })
    if (run.sessionId !== request.sessionId) return Promise.resolve({ ok: false, error: { code: 'job-not-found' } })
    run.controller.abort('user')
    return Promise.resolve({ ok: true, value: { stopped: true } })
  }
}
