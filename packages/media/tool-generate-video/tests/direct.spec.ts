/** Direct jobs: no LLM dependency, Session ownership, cancellation, and restart recovery. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent, Inbox } from '@deepseek-ai/dsh-agent'
import { createLiveSession, MemorySessionDataService, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { FileAttachmentRef, SaveFileAttachment, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import FileUploads from '@deepseek-ai/dsh-client-file-upload'
import { createScope } from '@deepseek-ai/dsh-scope'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { type Session } from '@deepseek-ai/dsh-session'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SessionTitleService from '@deepseek-ai/dsh-session-title'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolVideo from '../src/index.ts'
import type { DirectVideoRequest, OpenVideoJobs, VideoJobId } from '../src/direct-types.ts'
import { videoModel } from '../src/models.ts'
import { openVideoJobsProjection } from '../src/direct.ts'
import { TestAttachments } from './attachments.ts'

const VIDEO = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d)
const JSON_RESPONSE = () => new Response(JSON.stringify({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] }), { headers: { 'content-type': 'application/json' } })
const PRODUCT_IMAGE = {
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4+QAAAAASUVORK5CYII=',
  mediaType: 'image/png' as const, name: 'product.png',
}

/** Attachment seam that supports real encoded admission while keeping this boundary test offline. */
class RemoteTestAttachments extends TestAttachments {
  private next = 0

  override async saveFile(input: SaveFileAttachment): Promise<FileAttachmentRef> {
    const id = ++this.next
    return { attachmentId: AttachmentId(`sha256:${String(id).padStart(2, '0').repeat(32)}`), name: input.name ?? 'file', bytes: input.data.byteLength }
  }

  override async saveImage(input: SaveImageAttachment) {
    const id = ++this.next
    return {
      attachmentId: AttachmentId(`sha256:${String(id).padStart(2, '0').repeat(32)}`),
      mediaType: input.mediaType, ...input.name === undefined ? {} : { name: input.name },
      bytes: input.data.byteLength, width: 1, height: 1,
    }
  }
}

describe('direct video jobs', () => {
  let ctx: Context
  let fiber: Awaited<ReturnType<Context['plugin']>>
  let home: string
  const sid = SessionId('direct-video-test')

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-video-direct-'))
    vi.stubEnv('DSH_HOME', home)
    ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjections)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    new RemoteTestAttachments(ctx)
    ctx.provide('commands', { registerFileReceiptResolver: () => () => undefined } as never)
    ctx.provide('connection', { fetch: { register: () => () => undefined } } as never)
    new FileUploads(ctx)
    fiber = await ctx.plugin(ToolVideo, { apiKey: 'test-key', baseUrl: 'https://video.example/generate', pollIntervalMs: 1 })
    await vi.waitFor(() =>{  expect(ctx.get('videoGeneration')).toBeDefined() })
  })
  afterEach(async () => {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(home, { recursive: true, force: true })
  })

  const request = (over: Partial<DirectVideoRequest> = {}): DirectVideoRequest => ({
    sessionId: sid, model: videoModel('minimax-h3').id, prompt: '纸飞机掠过云层', aspectRatio: '9:16', resolution: '768p', duration: 5,
    input: { kind: 'references', images: [], audioUrls: [] }, ...over,
  })

  async function receivingAgent(id: string): Promise<{ agent: Agent; dispose: () => Promise<void> }> {
    const session = await createLiveSession(ctx, { id: SessionId(id) })
    const scopeRef: { value?: ReturnType<typeof createScope> } = {}
    const inbox: Inbox = {
      nextTurn: [], nextStep: [], clear: () => {}, append: () => {}, prepend: () => {},
      replace: () => false, remove: () => false, splice: () => [],
    }
    const agent: Agent = {
      id: session.id,
      options: {},
      model: unsupportedModel(),
      session,
      inbox,
      status: 'idle',
      get ctx() {
        if (scopeRef.value === undefined) throw new Error('Agent scope is not initialized')
        return scopeRef.value.ctx
      },
      cancel: () => {},
      whenIdle: () => Promise.resolve(),
      runMaintenance: task => task(new AbortController().signal),
      send: () => {},
      wakePending: () => {},
      followup: () => {},
      steer: () => {},
      inject: () => {},
    }
    scopeRef.value = createScope(ctx, agent)
    const unregister = ctx.agents.enter(agent)
    await ctx.agents.announce(agent, 'startup')
    return {
      agent,
      dispose: async () => {
        unregister()
        await scopeRef.value?.dispose()
      },
    }
  }

  async function openJobsOf(session: Session): Promise<OpenVideoJobs> {
    const handle = await ctx.sessionProjections.register(openVideoJobsProjection)
    try {
      return handle.stateOf(session)
    } finally {
      await handle.dispose()
    }
  }

  it('records a durable MP4 without creating an LLM turn and removes its provider on disposal', async () => {
    const session = await createLiveSession(ctx, { id: sid })
    vi.stubGlobal('fetch', vi.fn(async input => String(input) === 'https://video.example/generate' ? JSON_RESPONSE() : new Response(VIDEO)))
    const result = await ctx.get('videoGeneration')!.generate(request())
    expect(result).toMatchObject({ ok: true, value: { status: 'succeeded', content: [{ type: 'file', attachment: { name: 'minimax-h3.mp4' } }] } })
    expect(session.snapshotEvents().map(event => event.type)).toEqual(['video/generation-v2', 'video/generation-v2'])
    expect(await openJobsOf(session)).toEqual({ jobs: [] })
    expect(ctx.get('llm')).toBeUndefined()
    await fiber.dispose()
    expect(ctx.get('videoGeneration')).toBeUndefined()
  })

  it('rejects unsupported inputs before vendor traffic and refuses missing Sessions', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect(await ctx.get('videoGeneration')!.generate(request())).toEqual({ ok: false, error: { code: 'session-not-found' } })
    await createLiveSession(ctx, { id: sid })
    await expect(ctx.get('videoGeneration')!.generate(request({ resolution: '1080p', duration: 15 }))).rejects.toThrow('1080p duration')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('titles the first accepted video job and preserves earlier dates and user titles', async () => {
    await ctx.plugin(SessionTitleService, { fallbackMaxWords: 5, fallbackMaxBytes: 40, maxTitleBytes: 80 })
    vi.stubGlobal('fetch', vi.fn(async input => String(input) === 'https://video.example/generate' ? JSON_RESPONSE() : new Response(VIDEO)))
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 8, 11, 12))
      const session = await createLiveSession(ctx, { id: sid })
      await expect(ctx.get('videoGeneration')!.generate(request({ resolution: '1080p', duration: 15 }))).rejects.toThrow('1080p duration')
      expect(ctx.sessionTitle.get(session)).toBeUndefined()
      await ctx.get('videoGeneration')!.generate(request())
      const first = ctx.sessionTitle.get(session)
      expect(first).toMatchObject({ title: '视频生成 - 0911', source: { kind: 'user' } })

      vi.setSystemTime(new Date(2026, 8, 12, 12))
      await ctx.get('videoGeneration')!.generate(request())
      expect(ctx.sessionTitle.get(session)).toEqual(first)

      const named = await createLiveSession(ctx, { id: SessionId('named-video-session') })
      const custom = ctx.sessionTitle.rename(named, '已定标题')
      await ctx.get('videoGeneration')!.generate(request({ sessionId: named.id }))
      expect(ctx.sessionTitle.get(named)).toEqual(custom)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fences cancellation by Session and records the stop after network work settles', async () => {
    const session = await createLiveSession(ctx, { id: sid })
    const other = await createLiveSession(ctx, { id: SessionId('other-video-session') })
    let started: () => void = () => undefined
    const entered = new Promise<void>((resolve) => { started = resolve })
    vi.stubGlobal('fetch', vi.fn((_input, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => { reject(new Error('cancelled')) }, { once: true })
      started()
    })))
    const pending = ctx.get('videoGeneration')!.generate(request())
    await entered
    const jobId = (await openJobsOf(session)).jobs[0]!.jobId
    expect(await ctx.get('videoGeneration')!.cancel({ sessionId: other.id, jobId })).toEqual({ ok: false, error: { code: 'job-not-found' } })
    expect(await ctx.get('videoGeneration')!.cancel({ sessionId: sid, jobId })).toEqual({ ok: true, value: { stopped: true } })
    expect(await pending).toMatchObject({ ok: true, value: { status: 'stopped', reason: 'user' } })
    expect(await ctx.get('videoGeneration')!.cancel({ sessionId: sid, jobId })).toEqual({ ok: true, value: { stopped: false } })
  })

  it('keeps the transport cause on a failed direct checkpoint', async () => {
    await createLiveSession(ctx, { id: sid })
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
    }))
    expect(await ctx.get('videoGeneration')!.generate(request())).toMatchObject({
      ok: true, value: { status: 'failed', error: expect.stringContaining('ECONNREFUSED') as string },
    })
  })

  it('ends an unconfirmed submission without a second POST and records its stage', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideo, { apiKey: 'test-key', baseUrl: 'https://video.example/generate', submissionTimeoutMs: 47 })
    await createLiveSession(ctx, { id: sid })
    const submitTimeout = new AbortController()
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal)
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 47 ? submitTimeout.signal : originalTimeout(ms))
    let entered: () => void = () => undefined
    const started = new Promise<void>((resolve) => { entered = resolve })
    const fetchMock = vi.fn((_input: string | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
      entered()
    }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const pending = ctx.get('videoGeneration')!.generate(request())
      await started
      submitTimeout.abort(new DOMException('expired', 'TimeoutError'))
      expect(await pending).toMatchObject({ ok: true, value: { status: 'stopped', reason: 'timeout' } })
      expect(fetchMock).toHaveBeenCalledOnce()
      const logs = await readFile(join(home, 'storages', 'video_generation_diagnostics.jsonl'), 'utf8')
      expect(logs).toContain('"stage":"submitting"')
      expect(logs).toContain('VIDEO_SUBMISSION_TIMEOUT')
      expect(logs).toContain(sid)
      expect(logs).not.toContain('test-key')
      expect(logs).not.toContain('纸飞机')
    } finally {
      timeout.mockRestore()
    }
  })

  it('records the vendor task ID before querying the result', async () => {
    await createLiveSession(ctx, { id: sid })
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === 'https://video.example/generate') return Response.json({ id: 'vendor-task-123', status: 'running' })
      if (url.includes('/v1/api/result')) {
        expect(await readFile(join(home, 'storages', 'video_generation_diagnostics.jsonl'), 'utf8')).toContain('"vendorTaskId":"vendor-task-123"')
        return JSON_RESPONSE()
      }
      return new Response(VIDEO)
    }))
    expect(await ctx.get('videoGeneration')!.generate(request())).toMatchObject({ ok: true, value: { status: 'succeeded' } })
    const logs = await readFile(join(home, 'storages', 'video_generation_diagnostics.jsonl'), 'utf8')
    expect(logs).toContain('"stage":"downloading"')
    expect(logs).toContain('"stage":"completed"')
  })

  it('keeps a result timeout stopped while retaining the vendor ID in backend diagnostics', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideo, {
      apiKey: 'test-key', baseUrl: 'https://video.example/generate', timeoutMs: 30, pollIntervalMs: 1,
    })
    await createLiveSession(ctx, { id: sid })
    const timer = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input) === 'https://video.example/generate') return Response.json({ id: 'vendor-timeout-id', status: 'running' })
      clock.mockReturnValue(1030)
      return Response.json({ status: 'running' })
    }))
    try {
      const result = await ctx.get('videoGeneration')!.generate(request())
      expect(result).toMatchObject({ ok: true, value: { status: 'stopped', reason: 'timeout' } })
      expect(JSON.stringify(result)).not.toContain('vendor-timeout-id')
      const logs = await readFile(join(home, 'storages', 'video_generation_diagnostics.jsonl'), 'utf8')
      expect(logs).toContain('vendor-timeout-id')
      expect(logs).toContain('VIDEO_RESULT_TIMEOUT')
    } finally {
      clock.mockRestore()
      timeout.mockRestore()
    }
  })

  it('keeps concurrent job diagnostics as complete, independently identifiable records', async () => {
    await createLiveSession(ctx, { id: sid })
    const other = await createLiveSession(ctx, { id: SessionId('second-video-session') })
    vi.stubGlobal('fetch', vi.fn(async input => String(input) === 'https://video.example/generate'
      ? JSON_RESPONSE() : new Response(VIDEO)))

    const [first, second] = await Promise.all([
      ctx.get('videoGeneration')!.generate(request()),
      ctx.get('videoGeneration')!.generate(request({ sessionId: other.id })),
    ])

    expect(first).toMatchObject({ ok: true, value: { status: 'succeeded' } })
    expect(second).toMatchObject({ ok: true, value: { status: 'succeeded' } })
    const text = await readFile(join(home, 'storages', 'video_generation_diagnostics.jsonl'), 'utf8')
    const records = text.trimEnd().split('\n').map(line => JSON.parse(line) as { sessionId: string; stage: string })
    expect(records.filter(record => record.stage === 'completed').map(record => record.sessionId).sort())
      .toEqual([sid, other.id].sort())
  })

  it('reports an unavailable diagnostics file without abandoning a provider result', async () => {
    await createLiveSession(ctx, { id: sid })
    await writeFile(join(home, 'storages'), 'not a directory')
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    vi.stubGlobal('fetch', vi.fn(async input => String(input) === 'https://video.example/generate'
      ? JSON_RESPONSE() : new Response(VIDEO)))
    try {
      expect(await ctx.get('videoGeneration')!.generate(request())).toMatchObject({ ok: true, value: { status: 'succeeded' } })
      expect(stderr).toHaveBeenCalledWith('videoGeneration: diagnostic output unavailable\n')
    } finally {
      stderr.mockRestore()
    }
  })

  it('keeps the provider result if both diagnostic outputs fail', async () => {
    await createLiveSession(ctx, { id: sid })
    await writeFile(join(home, 'storages'), 'not a directory')
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => { throw new Error('closed stderr') })
    const warning = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => { throw new Error('closed logger') })
    vi.stubGlobal('fetch', vi.fn(async input => String(input) === 'https://video.example/generate'
      ? JSON_RESPONSE() : new Response(VIDEO)))
    try {
      expect(await ctx.get('videoGeneration')!.generate(request())).toMatchObject({ ok: true, value: { status: 'succeeded' } })
      expect(warning).toHaveBeenCalled()
    } finally {
      warning.mockRestore()
      stderr.mockRestore()
    }
  })

  it('keeps the accepted job when its result is temporarily missing or unreachable', async () => {
    const session = await createLiveSession(ctx, { id: sid })
    const requests: string[] = []
    let polls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input)
      requests.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`)
      if (url.pathname === '/generate') return Response.json({ id: 'accepted-job', status: 'running' })
      if (url.pathname === '/v1/api/result') {
        polls += 1
        if (polls === 1) return Response.json({ error: 'result not exist, valid for 2 hours' }, { status: 404 })
        if (polls === 2) throw new TypeError('fetch failed', { cause: Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }) })
        return JSON_RESPONSE()
      }
      return new Response(VIDEO)
    }))

    expect(await ctx.get('videoGeneration')!.generate(request())).toMatchObject({
      ok: true, value: { status: 'succeeded', output: { name: 'minimax-h3.mp4' } },
    })
    expect(requests).toEqual([
      'POST /generate', 'GET /v1/api/result?id=accepted-job', 'GET /v1/api/result?id=accepted-job',
      'GET /v1/api/result?id=accepted-job', 'GET /video.mp4',
    ])
    expect(session.snapshotEvents().flatMap(event => event.type === 'video/generation-v2' ? [event.data.status] : [])).toEqual(['running', 'succeeded'])
  })

  it('records provider failures and clears the open-job projection', async () => {
    const session = await createLiveSession(ctx, { id: sid })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'failed', error: 'generation rejected' }))))
    expect(await ctx.get('videoGeneration')!.generate(request())).toMatchObject({
      ok: true, value: { status: 'failed', error: 'generate_video: vendor failed: generation rejected' },
    })
    expect(session.snapshotEvents().map(event => event.type === 'video/generation-v2' ? event.data.status : event.type))
      .toEqual(['running', 'failed'])
    expect(await openJobsOf(session)).toEqual({ jobs: [] })
  })

  it('records a vendor connection reset without copying the vendor URL into diagnostics', async () => {
    await createLiveSession(ctx, { id: sid })
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input) === 'https://video.example/generate') return Response.json({ id: 'vendor-failed-id', status: 'running' })
      return Response.json({ status: 'failed', error: 'Get https://private.example/file?token=secret: connection reset by peer' })
    }))
    expect(await ctx.get('videoGeneration')!.generate(request())).toMatchObject({ ok: true, value: { status: 'failed' } })
    const logs = await readFile(join(home, 'storages', 'video_generation_diagnostics.jsonl'), 'utf8')
    expect(logs).toContain('"vendorStatus":"failed"')
    expect(logs).toContain('"vendorErrorCategory":"connection-reset"')
    expect(logs).not.toContain('private.example')
    expect(logs).not.toContain('token=secret')
  })

  it('waits for cancelled provider work before disposing the service', async () => {
    const session = await createLiveSession(ctx, { id: sid })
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

  it('closes an abandoned persisted job after Session restoration without resubmitting it', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const original = await createLiveSession(ctx, { id: SessionId('original-video-session') })
    original.append('video/generation', {
      jobId: 'abandoned-video' as VideoJobId, prompt: '纸飞机', aspectRatio: 'landscape', resolution: '768p', duration: 5,
      status: 'running', content: [],
    })
    const restored = await createLiveSession(ctx, { id: sid, seed: original.snapshotEvents() })
    await vi.waitFor(() => {
      const closing = restored.snapshotEvents().filter(event => event.type === 'video/generation').at(-1)
      expect(closing).toMatchObject({ type: 'video/generation', data: { jobId: 'abandoned-video', status: 'stopped', reason: 'restart' } })
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('publishes enabled model capabilities without credentials', () => {
    const catalog = ctx.get('videoGeneration')!.models()
    expect(catalog.models.map(model => model.id)).toEqual(['minimax-h3', 'wan-3.0'])
    expect(catalog.configured).toBe(true)
    expect(JSON.stringify(catalog)).not.toContain('test-key')
  })

  it('admits a Wan reference receipt only for its owning Session and records a separate output', async () => {
    const owner = await receivingAgent('wan-upload-owner')
    const other = await receivingAgent('wan-upload-other')
    try {
      const uploaded = await ctx.get('fileUploads')!.upload(owner.agent, {
        data: Buffer.from(VIDEO).toString('base64'), name: 'reference.mp4',
      }, new AbortController().signal)
      const fetch = vi.fn(async input => String(input) === 'https://video.example/generate' ? JSON_RESPONSE() : new Response(VIDEO))
      vi.stubGlobal('fetch', fetch)
      const input = { kind: 'video-reference' as const, images: [], videoReceiptId: uploaded.receiptId, startSeconds: 0, requireAudio: false }
      await expect(ctx.get('videoGeneration')!.generate(request({ sessionId: other.agent.session.id,
        model: videoModel('wan-3.0').id, resolution: '720p', input }))).rejects.toThrow('not uploaded for this Session')
      expect(fetch).not.toHaveBeenCalled()
      vi.spyOn(ctx.attachments, 'readFileStream').mockImplementation(async function* () { yield VIDEO })
      const result = await ctx.get('videoGeneration')!.generate(request({ sessionId: owner.agent.session.id,
        model: videoModel('wan-3.0').id, resolution: '720p', duration: 15, input }))
      expect(result).toMatchObject({ ok: true, value: { model: 'wan-3.0', status: 'succeeded',
        input: { kind: 'video-reference', video: { name: 'reference.mp4' } }, output: { name: 'wan-3.0.mp4' } } })
    } finally { await other.dispose(); await owner.dispose() }
  })

  it('closes abandoned multi-model jobs without resubmission', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const original = await createLiveSession(ctx, { id: SessionId('original-wan-session') })
    original.append('video/generation-v2', {
      model: videoModel('wan-3.0').id, jobId: 'abandoned-wan' as VideoJobId,
      prompt: '商品', aspectRatio: '1:1', resolution: '1080p', duration: 15,
      inputMode: 'references', input: { kind: 'references', images: [] }, status: 'running', content: [],
    })
    const restored = await createLiveSession(ctx, { id: sid, seed: original.snapshotEvents() })
    await vi.waitFor(() => {
      expect(restored.snapshotEvents().filter(event => event.type === 'video/generation-v2').at(-1)?.data)
        .toMatchObject({ model: 'wan-3.0', status: 'stopped', reason: 'restart', duration: 15 })
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('accepts only the receiving Agent session’s staged FileUploads receipt', async () => {
    const owner = await receivingAgent('remake-upload-owner')
    const other = await receivingAgent('remake-upload-other')
    const uploads = ctx.get('fileUploads')!
    const staged = await uploads.upload(owner.agent, { data: 'AAAA', name: 'source.mp4' }, new AbortController().signal)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    await expect(ctx.get('videoGeneration')!.remake(other.agent, {
      productImage: PRODUCT_IMAGE,
      sourceReceiptId: staged.receiptId,
      notes: '保持帽檐细节',
      startSeconds: 0,
    })).rejects.toThrow('hat-remake: source video was not uploaded for this Session')

    expect(uploads.resolve(owner.agent, staged.receiptId)).toEqual({ type: 'file', attachment: staged.file })
    expect(other.agent.session.snapshotEvents()).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    await owner.dispose()
    await other.dispose()
  })

  it('durably records legal remake inputs and failure metadata without vendor traffic', async () => {
    const receiving = await receivingAgent('remake-upload-receiver')
    const uploads = ctx.get('fileUploads')!
    const staged = await uploads.upload(receiving.agent, { data: 'AAAA', name: 'source.mp4' }, new AbortController().signal)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    const result = await ctx.get('videoGeneration')!.remake(receiving.agent, {
      productImage: PRODUCT_IMAGE,
      sourceReceiptId: staged.receiptId,
      notes: '保持帽檐细节',
      startSeconds: 2.5,
    })

    expect(result).toMatchObject({
      ok: true,
      value: {
        prompt: '保持帽檐细节', status: 'failed',
        error: 'hat-remake: filesystem, subprocess, video-analysis, and image-generation services are required',
        remake: { templateId: 'hat-reference-v1', stage: 'preparing', sourceStartSeconds: 2.5, lipSync: 'unreviewed' },
        content: [
          { type: 'image', attachment: { mediaType: 'image/png', name: 'product.png' } },
          { type: 'file', attachment: staged.file },
        ],
      },
    })
    const events = receiving.agent.session.snapshotEvents().filter(event => event.type === 'video/generation')
    expect(events.map(event => event.type === 'video/generation' ? event.data.status : undefined)).toEqual(['running', 'failed'])
    expect(events[0]).toMatchObject({ type: 'video/generation', data: { status: 'running', prompt: '保持帽檐细节', remake: { stage: 'preparing', sourceStartSeconds: 2.5 } } })
    expect(events[1]).toMatchObject({
      type: 'video/generation',
      data: {
        status: 'failed',
        content: [
          { type: 'image', attachment: { mediaType: 'image/png', name: 'product.png' } },
          { type: 'file', attachment: staged.file },
        ],
        remake: { stage: 'preparing', sourceStartSeconds: 2.5 },
      },
    })
    expect(await openJobsOf(receiving.agent.session)).toEqual({ jobs: [] })
    expect(fetch).not.toHaveBeenCalled()
    await receiving.dispose()
  })

  it('preserves hat-remake checkpoint metadata when closing an abandoned job after restore', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const original = await createLiveSession(ctx, { id: SessionId('remake-restart-original') })
    const metadata = {
      templateId: 'hat-reference-v1' as const,
      stage: 'references' as const,
      analysis: '帽子在后半段出现',
      referencePrompt: '将白色帽子自然替换为产品图中的黑色帽子',
      audio: 'original' as const,
      lipSync: 'unreviewed' as const,
      sourceStartSeconds: 8,
    }
    original.append('video/generation', {
      jobId: 'abandoned-hat-remake' as VideoJobId, prompt: '保持帽型', aspectRatio: 'portrait', resolution: '480p', duration: 10,
      content: [{ type: 'image', attachment: { attachmentId: 'product' as never, mediaType: 'image/png', bytes: 3, width: 1, height: 1 } },
        { type: 'file', attachment: { attachmentId: 'source' as never, name: 'source.mp4', bytes: 12 } }],
      remake: metadata, status: 'running',
    })

    const restored = await createLiveSession(ctx, { id: SessionId('remake-restart-restored'), seed: original.snapshotEvents() })
    await vi.waitFor(() => {
      const closing = restored.snapshotEvents().filter(event => event.type === 'video/generation').at(-1)
      expect(closing).toMatchObject({
        type: 'video/generation',
        data: { jobId: 'abandoned-hat-remake', prompt: '保持帽型', status: 'stopped', reason: 'restart', remake: metadata },
      })
    })
    expect(fetch).not.toHaveBeenCalled()
  })
})
