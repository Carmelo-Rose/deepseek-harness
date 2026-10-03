/** Direct jobs: no LLM dependency, Session ownership, cancellation, and restart recovery. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolVideo from '../src/index.ts'
import type { DirectVideoRequest, VideoJobId } from '../src/direct-types.ts'
import { TestAttachments } from './attachments.ts'

const VIDEO = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d)
const JSON_RESPONSE = () => new Response(JSON.stringify({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] }), { headers: { 'content-type': 'application/json' } })

describe('direct video jobs', () => {
  let ctx: Context
  let fiber: Awaited<ReturnType<Context['plugin']>>
  const sid = SessionId('direct-video-test')

  beforeEach(async () => {
    ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjections)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    new TestAttachments(ctx)
    fiber = await ctx.plugin(ToolVideo, { apiKey: 'test-key', baseUrl: 'https://video.example/generate', pollIntervalMs: 1 })
    await vi.waitFor(() =>{  expect(ctx.get('videoGeneration')).toBeDefined() })
  })
  afterEach(async () => {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
  })

  const request = (over: Partial<DirectVideoRequest> = {}): DirectVideoRequest => ({
    sessionId: sid, prompt: '纸飞机掠过云层', aspectRatio: 'portrait', resolution: '768p', duration: 5,
    images: [], referenceAudioUrls: [], ...over,
  })

  it('records a durable MP4 without creating an LLM turn and removes its provider on disposal', async () => {
    const session = ctx.sessions.create(sid)
    vi.stubGlobal('fetch', vi.fn(async input => String(input) === 'https://video.example/generate' ? JSON_RESPONSE() : new Response(VIDEO)))
    const result = await ctx.get('videoGeneration')!.generate(request())
    expect(result).toMatchObject({ ok: true, value: { status: 'succeeded', content: [{ type: 'file', attachment: { name: 'minimax-h3.mp4' } }] } })
    expect(session.snapshotEvents().map(event => event.type)).toEqual(['video/generation', 'video/generation'])
    expect(ctx.sessionProjections.stateOf(session, 'openVideoJobs')).toEqual({ jobs: [] })
    expect(ctx.get('llm')).toBeUndefined()
    await fiber.dispose()
    expect(ctx.get('videoGeneration')).toBeUndefined()
  })

  it('rejects unsupported inputs before vendor traffic and refuses missing Sessions', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect(await ctx.get('videoGeneration')!.generate(request())).toEqual({ ok: false, error: { code: 'session-not-found' } })
    ctx.sessions.create(sid)
    await expect(ctx.get('videoGeneration')!.generate(request({ resolution: '1080p', duration: 15 }))).rejects.toThrow('1080p duration')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('fences cancellation by Session and records the stop after network work settles', async () => {
    const session = ctx.sessions.create(sid)
    const other = ctx.sessions.create(SessionId('other-video-session'))
    let started: () => void = () => undefined
    const entered = new Promise<void>((resolve) => { started = resolve })
    vi.stubGlobal('fetch', vi.fn((_input, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => { reject(new Error('cancelled')) }, { once: true })
      started()
    })))
    const pending = ctx.get('videoGeneration')!.generate(request())
    await entered
    const jobId = ctx.sessionProjections.stateOf(session, 'openVideoJobs')!.jobs[0]!.jobId
    expect(await ctx.get('videoGeneration')!.cancel({ sessionId: other.id, jobId })).toEqual({ ok: false, error: { code: 'job-not-found' } })
    expect(await ctx.get('videoGeneration')!.cancel({ sessionId: sid, jobId })).toEqual({ ok: true, value: { stopped: true } })
    expect(await pending).toMatchObject({ ok: true, value: { status: 'stopped', reason: 'user' } })
    expect(await ctx.get('videoGeneration')!.cancel({ sessionId: sid, jobId })).toEqual({ ok: true, value: { stopped: false } })
  })

  it('records provider failures and clears the open-job projection', async () => {
    const session = ctx.sessions.create(sid)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'failed', error: 'generation rejected' }))))
    expect(await ctx.get('videoGeneration')!.generate(request())).toMatchObject({
      ok: true, value: { status: 'failed', error: 'generate_video: vendor failed: generation rejected' },
    })
    expect(session.snapshotEvents().map(event => event.type === 'video/generation' ? event.data.status : event.type))
      .toEqual(['running', 'failed'])
    expect(ctx.sessionProjections.stateOf(session, 'openVideoJobs')).toEqual({ jobs: [] })
  })

  it('waits for cancelled provider work before disposing the service', async () => {
    const session = ctx.sessions.create(sid)
    const service = ctx.get('videoGeneration')!
    let entered: () => void = () => undefined
    const started = new Promise<void>((resolve) => { entered = resolve })
    let aborted: () => void = () => undefined
    const cancelled = new Promise<void>((resolve) => { aborted = resolve })
    let release: () => void = () => undefined
    const settled = new Promise<void>((resolve) => { release = resolve })
    vi.stubGlobal('fetch', vi.fn(async (_input, init: RequestInit) => {
      init.signal?.addEventListener('abort', aborted, { once: true })
      entered()
      await settled
      throw new Error('provider work settled')
    }))
    const pending = service.generate(request())
    await started
    let disposed = false
    const disposing = fiber.dispose().then(() => { disposed = true })
    try {
      await cancelled
      expect(disposed).toBe(false)
      expect(session.snapshotEvents()).toHaveLength(1)
      await expect(service.generate(request())).rejects.toThrow('disposing')
    } finally {
      release()
      await disposing
    }
    expect(await pending).toMatchObject({ ok: true, value: { status: 'stopped', reason: 'dispose' } })
    expect(session.snapshotEvents()).toHaveLength(2)
    expect(ctx.get('videoGeneration')).toBeUndefined()
  })

  it('closes an abandoned persisted job after Session restoration without resubmitting it', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const original = ctx.sessions.create(SessionId('original-video-session'))
    original.append('video/generation', {
      jobId: 'abandoned-video' as VideoJobId, prompt: '纸飞机', aspectRatio: 'landscape', resolution: '768p', duration: 5,
      status: 'running', content: [],
    })
    const restored = ctx.sessions.create(sid, { seed: original.snapshotEvents() })
    const last = restored.snapshotEvents().at(-1)
    expect(last).toMatchObject({ type: 'video/generation', data: { jobId: 'abandoned-video', status: 'stopped', reason: 'restart' } })
    expect(fetch).not.toHaveBeenCalled()
  })
})
