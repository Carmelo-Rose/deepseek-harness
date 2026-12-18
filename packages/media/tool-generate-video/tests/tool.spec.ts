import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { TestAttachments } from './attachments.ts'
import { ToolCallId, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Message } from '@deepseek-ai/dsh-llm'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolGenerateVideo from '@deepseek-ai/dsh-tool-generate-video'

const VIDEO = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d)
const GENERATE_URL = 'https://video.example/generate'
const RESULT_URL = 'https://video.example/result'
let callCounter = 0

const json = (value: unknown): Response => new Response(JSON.stringify(value), {
  status: 200,
  headers: { 'content-type': 'application/json' },
})

describe('generate_video', () => {
  let ctx: Context
  let fiber: Awaited<ReturnType<Context['plugin']>>
  let attachments: TestAttachments
  let home: string

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'dsh-video-tool-'))
    vi.stubEnv('DSH_HOME', home)
    ctx = new Context()
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjections)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolRegistry)
    attachments = new TestAttachments(ctx)
    fiber = await ctx.plugin(ToolGenerateVideo, {
      apiKey: 'test-key',
      baseUrl: GENERATE_URL,
      resultUrl: RESULT_URL,
      pollIntervalMs: 1,
    })
  })

  afterEach(async () => {
    await fiber.dispose()
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(home, { recursive: true, force: true })
  })

  const call = (args: unknown, messages?: readonly Message[]) => executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId(`video-${++callCounter}`),
    name: 'generate_video',
    arguments: args,
    ...(messages === undefined ? {} : {
      agent: { session: { deriveMessages: () => messages } } as NonNullable<Parameters<typeof ctx.tools.execute>[0]['agent']>,
    }),
  })

  it('registers and unregisters the tool with its owning fiber', async () => {
    expect(ctx.tools.getAll().map(schema => schema.name)).toContain('generate_video')
    await fiber.dispose()
    expect(ctx.tools.getAll().map(schema => schema.name)).not.toContain('generate_video')
    fiber = await ctx.plugin(ToolGenerateVideo, { apiKey: 'test-key' })
  })

  it('keeps the videoGeneration Remote without registering the model tool when registerTool is false', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolGenerateVideo, {
      apiKey: 'test-key',
      baseUrl: GENERATE_URL,
      resultUrl: RESULT_URL,
      registerTool: false,
    })
    expect(ctx.tools.getAll().map(schema => schema.name)).not.toContain('generate_video')
  })

  it('submits defaults, persists the returned MP4, and exposes durable presentation metadata', async () => {
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] })
      : new Response(VIDEO, { headers: { 'content-type': 'video/mp4' } }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await call({ prompt: '一只纸飞机穿过云层' })

    expect(result.isError).toBe(false)
    if (result.isError) throw new Error('expected success')
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      prompt: '一只纸飞机穿过云层',
      aspectRatio: 'portrait',
      resolution: '768p',
      duration: 5,
      model: 'minimax-h3',
      promptSkill: true,
      replyType: 'async',
    })
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer test-key' })
    expect(attachments.saved).toEqual(VIDEO)
    expect(result.value).toMatchObject({
      prompt: '一只纸飞机穿过云层',
      model: 'minimax-h3', inputMode: 'references', promptSkill: true,
      aspectRatio: '9:16',
      resolution: '768p',
      duration: 5,
      video: { attachmentId: 'video-id', name: 'minimax-h3.mp4', bytes: VIDEO.byteLength },
    })
    expect(result.meta).toEqual({
      model: 'minimax-h3', prompt: '一只纸飞机穿过云层', inputMode: 'references', promptSkill: true,
      aspectRatio: '9:16',
      resolution: '768p',
      duration: 5,
      files: [{ attachmentId: 'video-id', name: 'minimax-h3.mp4', bytes: VIDEO.byteLength }],
    })
  })

  it('polls an asynchronous job until it succeeds', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === GENERATE_URL) return json({ id: 'job-1', status: 'running' })
      if (url === `${RESULT_URL}?id=job-1`) return json({ status: 'succeeded', results: [{ url: 'https://cdn.example/final.mp4' }] })
      return new Response(VIDEO)
    })
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ prompt: '海边日落', aspectRatio: '9:16', duration: 8 })).isError).toBe(false)
    expect(fetchMock.mock.calls.map(entry => String(entry[0]))).toEqual([
      GENERATE_URL,
      `${RESULT_URL}?id=job-1`,
      'https://cdn.example/final.mp4',
    ])
  })

  it('retries one connection failure before submission and completes the original request', async () => {
    let submissions = 0
    const fetchMock = vi.fn(async (input: string | URL) => {
      if (String(input) === GENERATE_URL) {
        submissions += 1
        if (submissions === 1) throw new TypeError('fetch failed', {
          cause: Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' }),
        })
        return json({ id: 'accepted-job', status: 'running' })
      }
      if (String(input) === `${RESULT_URL}?id=accepted-job`) return json({ results: [{ url: 'https://cdn.example/video.mp4' }] })
      return new Response(VIDEO)
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await call({ prompt: '海边日落' })

    expect(result.isError).toBe(false)
    expect(submissions).toBe(2)
    expect(attachments.saved).toEqual(VIDEO)
  })

  it('rejects unsupported 1080p duration before vendor I/O', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '长镜头', resolution: '1080p', duration: 11 })
    expect(result.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'text', text: expect.stringContaining('1080p duration') as string }),
    ]))
  })

  it('rejects non-MP4 downloads without publishing an attachment', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input) === GENERATE_URL
      ? json({ results: [{ url: 'https://cdn.example/not-video' }] })
      : new Response('not an mp4')))
    const result = await call({ prompt: '错误下载' })
    expect(result.isError).toBe(true)
    expect(attachments.saved).toBeUndefined()
  })

  it.each([
    [null, 'JSON object'],
    [{ id: 42 }, 'invalid task or result fields'],
    [{ results: [{ url: false }] }, 'invalid task or result fields'],
    [{ status: 'violation', id: 'refused', error: 'content rejected' }, 'vendor violation'],
    [{ status: 'succeeded', id: 'complete' }, 'no downloadable video URL'],
  ])('settles unusable vendor responses without polling', async (response, error) => {
    const fetchMock = vi.fn(async () => json(response))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '纸飞机' })
    expect(result.isError).toBe(true)
    expect(result.content.some(block => block.type === 'text' && block.text.includes(error))).toBe(true)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(attachments.saved).toBeUndefined()
  })

  it.each([
    [Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }), 'VIDEO_VENDOR_UNAVAILABLE', ['unreachable before acceptance', 'ECONNREFUSED']],
    [new Error('socket hang up'), 'VIDEO_SUBMISSION_OUTCOME_UNKNOWN', ['submission outcome is unknown', 'socket hang up']],
    [new AggregateError([
      Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
    ], 'all addresses failed'), 'VIDEO_VENDOR_UNAVAILABLE', ['unreachable before acceptance', 'ECONNREFUSED']],
  ] as const)('separates unreachable providers from unknown submit outcomes', async (cause, code, parts) => {
    const fetchMock = vi.fn(async () => { throw new TypeError('fetch failed', { cause }) })
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '纸飞机' })
    expect(result).toMatchObject({ isError: true, error: { info: { name: 'HarnessError', code } } })
    for (const text of parts) {
      expect(result.content.some(block => block.type === 'text' && block.text.includes(text))).toBe(true)
    }
    expect(fetchMock).toHaveBeenCalledTimes(code === 'VIDEO_VENDOR_UNAVAILABLE' ? 2 : 1)
    expect(attachments.saved).toBeUndefined()
  })

  it('treats an interrupted submit response body as an unknown outcome', async () => {
    const fetchMock = vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        const cause = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' })
        controller.error(new TypeError('terminated', { cause }))
      },
    })))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '纸飞机' })
    expect(result).toMatchObject({
      isError: true, error: { info: { name: 'HarnessError', code: 'VIDEO_SUBMISSION_OUTCOME_UNKNOWN' } },
    })
    for (const text of ['submission outcome is unknown', 'connection reset']) {
      expect(result.content.some(block => block.type === 'text' && block.text.includes(text))).toBe(true)
    }
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(attachments.saved).toBeUndefined()
  })

  it('does not follow a submission redirect or issue another POST', async () => {
    let submissions = 0
    let redirected = 0
    const server = createServer((req, res) => {
      req.resume()
      if (req.url === '/generate') {
        submissions += 1
        res.writeHead(307, { location: '/redirected' }).end()
      } else {
        redirected += 1
        res.writeHead(500).end()
      }
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    try {
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('fixture did not receive a port')
      await fiber.dispose()
      fiber = await ctx.plugin(ToolGenerateVideo, {
        apiKey: 'test-key', baseUrl: `http://127.0.0.1:${String(address.port)}/generate`, resultUrl: RESULT_URL,
      })
      const result = await call({ prompt: '纸飞机' })
      expect(result).toMatchObject({
        isError: true, error: { info: { name: 'HarnessError', code: 'VIDEO_SUBMISSION_OUTCOME_UNKNOWN' } },
      })
      expect(submissions).toBe(1)
      expect(redirected).toBe(0)
      expect(attachments.saved).toBeUndefined()
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error)
          else resolve()
        })
        server.closeAllConnections()
      })
    }
  })

  it.each([false, true])('attempts to cancel a redirect response and preserves the unknown outcome: %s', async (cleanupFails) => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true
        if (cleanupFails) throw new Error('cleanup failed')
      },
    })
    const fetchMock = vi.fn(async () => new Response(body, { status: 307, headers: { location: '/redirected' } }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await call({ prompt: '纸飞机' })

    expect(result).toMatchObject({
      isError: true, error: { info: { name: 'HarnessError', code: 'VIDEO_SUBMISSION_OUTCOME_UNKNOWN' } },
    })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(cancelled).toBe(true)
  })

  it('does not resubmit when the submission response body times out', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolGenerateVideo, {
      apiKey: 'test-key', baseUrl: GENERATE_URL, resultUrl: RESULT_URL, submissionTimeoutMs: 47,
    })
    const submitTimeout = new AbortController()
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal)
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 47 ? submitTimeout.signal : originalTimeout(ms))
    let entered: () => void = () => undefined
    const started = new Promise<void>((resolve) => { entered = resolve })
    const fetchMock = vi.fn(async (_input: string | URL, init?: RequestInit) => new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener('abort', () => { controller.error(init.signal?.reason) }, { once: true })
        entered()
      },
    })))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const pending = call({ prompt: '海边日落' })
      await started
      submitTimeout.abort(new DOMException('expired', 'TimeoutError'))
      expect(await pending).toMatchObject({
        isError: true, error: { info: { name: 'HarnessError', code: 'VIDEO_SUBMISSION_TIMEOUT' } },
      })
      expect(fetchMock).toHaveBeenCalledOnce()
      expect(attachments.saved).toBeUndefined()
    } finally {
      timeout.mockRestore()
    }
  })

  it('keeps the full response budget for synchronous vendor requests', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolGenerateVideo, {
      apiKey: 'test-key', baseUrl: GENERATE_URL, resultUrl: RESULT_URL,
      replyType: 'json', timeoutMs: 3000, submissionTimeoutMs: 47,
    })
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => String(input) === GENERATE_URL
      ? json({ results: [{ url: 'https://cdn.example/video.mp4' }] }) : new Response(VIDEO)))
    try {
      expect((await call({ prompt: '海边日落' })).isError).toBe(false)
      expect(timeout).not.toHaveBeenCalledWith(47)
    } finally {
      timeout.mockRestore()
    }
  })

  it('retries interrupted result requests and response bodies', async () => {
    let polls = 0
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === GENERATE_URL) return json({ id: 'job-1', status: 'running' })
      if (url === `${RESULT_URL}?id=job-1`) {
        polls += 1
        if (polls === 1) {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }) })
        }
        if (polls === 2) {
          return new Response(new ReadableStream({
            start(controller) {
              const cause = Object.assign(new Error('socket closed while reading'), { code: 'UND_ERR_SOCKET' })
              controller.error(new TypeError('terminated', { cause }))
            },
          }))
        }
        return json({ status: 'succeeded', results: [{ url: 'https://cdn.example/final.mp4' }] })
      }
      return new Response(VIDEO)
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '海边日落' })
    expect(result.isError).toBe(false)
    expect(polls).toBe(3)
    expect(attachments.saved).toEqual(VIDEO)
  })

  it.each([
    ['VIDEO_RESULT_UNAVAILABLE', 'could not read the vendor result', () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }) })
    }],
    ['VIDEO_RESULT_TIMEOUT', 'timed out waiting', () => json({ status: 'running' })],
  ] as const)('reports %s when the polling budget expires', async (code, detail, poll) => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolGenerateVideo, {
      apiKey: 'test-key', baseUrl: GENERATE_URL, resultUrl: RESULT_URL, pollIntervalMs: 1, timeoutMs: 30,
    })
    const time = vi.spyOn(Date, 'now').mockReturnValue(1000)
    try {
      const fetchMock = vi.fn(async (input: string | URL) => {
        if (String(input) === GENERATE_URL) return json({ id: 'job-1', status: 'running' })
        time.mockReturnValue(1030)
        return poll()
      })
      vi.stubGlobal('fetch', fetchMock)
      const result = await call({ prompt: '海边日落' })
      expect(result).toMatchObject({ isError: true, error: { info: { name: 'HarnessError', code } } })
      const message = result.content.map(block => block.type === 'text' ? block.text : '').join('\n')
      expect(message).not.toContain('job-1')
      expect(message).toContain(detail)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(attachments.saved).toBeUndefined()
    } finally {
      time.mockRestore()
    }
  })

  it('stops when the poll wait exhausts the remaining budget', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolGenerateVideo, {
      apiKey: 'test-key', baseUrl: GENERATE_URL, resultUrl: RESULT_URL, pollIntervalMs: 1, timeoutMs: 30,
    })
    let submitted = false
    let clockCalls = 0
    const time = vi.spyOn(Date, 'now').mockImplementation(() => {
      if (!submitted) return 1000
      clockCalls += 1
      return clockCalls <= 2 ? 1000 : 1030
    })
    try {
      const fetchMock = vi.fn(async (input: string | URL) => {
        if (String(input) !== GENERATE_URL) throw new Error('result polling must not run after the budget expires')
        submitted = true
        return json({ id: 'job-1', status: 'running' })
      })
      vi.stubGlobal('fetch', fetchMock)
      const result = await call({ prompt: '海边日落' })
      expect(result).toMatchObject({
        isError: true, error: { info: { name: 'HarnessError', code: 'VIDEO_RESULT_TIMEOUT' } },
      })
      const message = result.content.map(block => block.type === 'text' ? block.text : '').join('\n')
      expect(message).not.toContain('job-1')
      expect(fetchMock).toHaveBeenCalledOnce()
      expect(attachments.saved).toBeUndefined()
    } finally {
      time.mockRestore()
    }
  })

  it('does not retry a result read that is not a dropped connection', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      if (String(input) === GENERATE_URL) return json({ id: 'job-1', status: 'running' })
      throw new TypeError('poll exploded')
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '海边日落' })
    expect(result.isError).toBe(true)
    expect(result.content.some(block => block.type === 'text' && block.text.includes('poll exploded'))).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    [200, { status: 'failed', error: 'generation rejected' }, 'vendor failed'],
    [404, { error: 'unknown route' }, 'vendor HTTP 404'],
    [401, { error: 'invalid API key' }, 'vendor HTTP 401'],
  ] as const)('ends polling on a terminal response with HTTP %s', async (status, body, detail) => {
    const fetchMock = vi.fn(async (input: string | URL) => String(input) === GENERATE_URL
      ? json({ id: 'job-1', status: 'running' })
      : Response.json(body, { status }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ prompt: '海边日落' })
    expect(result.isError).toBe(true)
    expect(result.content.some(block => block.type === 'text' && block.text.includes(detail))).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries one dropped MP4 download and then stores the video', async () => {
    let downloads = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input) === GENERATE_URL) return json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] })
      downloads += 1
      if (downloads === 1) throw new TypeError('fetch failed', { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) })
      return new Response(VIDEO)
    }))
    const result = await call({ prompt: '纸飞机' })
    expect(result.isError).toBe(false)
    expect(downloads).toBe(2)
    expect(attachments.saved).toEqual(VIDEO)
  })

  it('stops after three dropped MP4 downloads and keeps the transport cause', async () => {
    let downloads = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input) === GENERATE_URL) return json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] })
      downloads += 1
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNRESET'), { code: 'ECONNRESET' }) })
    }))
    const result = await call({ prompt: '纸飞机' })
    expect(result).toMatchObject({ isError: true, error: { info: { name: 'HarnessError', code: 'VIDEO_DOWNLOAD_FAILED' } } })
    expect(downloads).toBe(3)
    expect(result.content.some(block => block.type === 'text' && block.text.includes('ECONNRESET'))).toBe(true)
    expect(attachments.saved).toBeUndefined()
  })

  it('does not retry a download failure that is not a dropped connection', async () => {
    let downloads = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input) === GENERATE_URL) return json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] })
      downloads += 1
      throw new Error('cdn exploded')
    }))
    const result = await call({ prompt: '纸飞机' })
    expect(result.isError).toBe(true)
    expect(downloads).toBe(1)
    expect(result.content.some(block => block.type === 'text' && block.text.includes('cdn exploded'))).toBe(true)
  })

  it.each([3, 15])('submits Wan at %s seconds with its own ratio and resolution', async (duration) => {
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] }) : new Response(VIDEO))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ model: 'wan-3.0', prompt: '商品展示', aspectRatio: '1:1', resolution: '1080p', duration })
    expect(result.isError).toBe(false)
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      model: 'wan-3.0', prompt: '商品展示', aspectRatio: '1:1', resolution: '1080p', duration, replyType: 'async',
    })
  })

  it.each([
    { duration: 2 }, { duration: 16 }, { resolution: '768p' }, { promptSkill: true },
    { referenceImageUrls: Array.from({ length: 11 }, () => 'https://example.com/image.png') },
    { referenceAudioUrls: Array.from({ length: 6 }, () => 'https://example.com/audio.mp3') },
  ])('rejects unsupported Wan settings before submitting: %j', async (options) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ model: 'wan-3.0', prompt: '商品展示', ...options })).isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends a Session-visible reference MP4 with image references and explicit audio policy', async () => {
    const source = { attachmentId: AttachmentId('reference-video'), name: 'source.mp4', bytes: VIDEO.byteLength }
    vi.spyOn(attachments, 'readFileStream').mockImplementation(async function* () { yield VIDEO })
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ status: 'succeeded', results: [{ url: 'https://cdn.example/video.mp4' }] }) : new Response(VIDEO))
    vi.stubGlobal('fetch', fetchMock)
    const result = await call({ model: 'wan-3.0', prompt: '商品展示', duration: 15,
      referenceVideoAttachmentId: source.attachmentId, referenceImageUrls: ['https://example.com/product.png'], startSeconds: 0, requireAudio: false,
    }, [createUserMessage({ content: [{ type: 'file', attachment: source }], source: { kind: 'user' } })])
    expect(result.isError).toBe(false)
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toMatchObject({
      model: 'wan-3.0', resolution: '720p', duration: 15, images: ['https://example.com/product.png'],
      videos: [{ url: `data:video/mp4;base64,${Buffer.from(VIDEO).toString('base64')}`, startSeconds: 0, requireAudio: false }],
    })
  })

  it('rejects a reference video absent from the current user message', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ model: 'wan-3.0', prompt: '商品展示', referenceVideoAttachmentId: 'another-session' })).isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('enforces paired frames and excludes independent references', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await call({ prompt: '商品展示', firstFrame: 'https://example.com/first.png' })).isError).toBe(true)
    expect((await call({ prompt: '商品展示', firstFrame: 'https://example.com/first.png', lastFrame: 'https://example.com/last.png', referenceAudioUrls: ['https://example.com/a.mp3'] })).isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses only the latest direct user request images and honors an explicit empty list', async () => {
    const oldImage: ImageAttachmentRef = {
      attachmentId: AttachmentId('old-image'), mediaType: 'image/png', bytes: 3, width: 1, height: 1,
    }
    const image: ImageAttachmentRef = { ...oldImage, attachmentId: AttachmentId('current-image') }
    const read = vi.spyOn(attachments, 'readImage').mockImplementation(async ref => ({ ref, data: Uint8Array.of(1, 2, 3) }))
    const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => String(input) === GENERATE_URL
      ? json({ results: [{ url: 'https://cdn.example/video.mp4' }] }) : new Response(VIDEO))
    vi.stubGlobal('fetch', fetchMock)
    const history = [
      createUserMessage({ content: [{ type: 'image', attachment: oldImage }], source: { kind: 'user' } }),
      createUserMessage({ content: [{ type: 'image', attachment: image }], source: { kind: 'user' } }),
    ]
    expect((await call({ prompt: '纸飞机' }, history)).isError).toBe(false)
    expect(read.mock.calls.map(([ref]) => ref.attachmentId)).toEqual(['current-image'])
    const submitted: unknown = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)
    expect(submitted).toMatchObject({ images: ['data:image/png;base64,AQID'] })
    read.mockClear()
    const next = [...history, createUserMessage({ content: [{ type: 'text', text: '生成无参考图的视频' }], source: { kind: 'user' } })]
    expect((await call({ prompt: '海边' }, next)).isError).toBe(false)
    expect((await call({ prompt: '海边', referenceImageUrls: [] }, history)).isError).toBe(false)
    expect(read).not.toHaveBeenCalled()
  })
})
