import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { projectToolSchema } from '@deepseek-ai/dsh-tools'
import * as ToolVideoToPrompt from '@deepseek-ai/dsh-tool-video-to-prompt'
import {
  MAX_CELL_CHARS, MAX_SECTION_CHARS, MAX_SHOTS, MAX_STORYBOARD_CHARS, UPLOAD_URL_GRACE_SECONDS,
  parseVideoPrompt,
} from '@deepseek-ai/dsh-tool-video-to-prompt'

const testToolSignal = new AbortController().signal
const API_KEY_ENV = 'VIDEO_TO_PROMPT_TEST_KEY'
const BASE_URL = 'https://omni.example/v1'

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let counter = 0

function call(name: string, args: unknown): ReturnType<typeof executeToolFixture> {
  return executeToolFixture(ctx, {
    signal: testToolSignal,
    callId: ToolCallId(`call-${++counter}`),
    name,
    arguments: args,
  })
}

/** Flatten a settled result's text blocks, the model-visible failure surface. */
function text(out: Awaited<ReturnType<typeof executeToolFixture>>): string {
  return out.content.map(block => (block.type === 'text' ? block.text : '')).join('')
}

/** A complete bilingual answer in the shape the instruction asks for. */
const ANSWER = `[CN]
## 逐镜头拉片

| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |
| --- | --- | --- | --- | --- | --- |
| 1 | 特写/正面 | 固定 | 女孩转头，暖光打在侧脸 | 钢琴前奏，无人声 | 2.5 |
| 2 | 中景/仰视 | 缓慢推进 | street sign 入画，霓虹反射 | 鼓点进入，同步剪辑点 | 3.0 |

## 总结
**画面风格：** 暖色调，柔和自然光。
**音频风格：** 轻钢琴转电子鼓。
**人物与场景锚点：** 短发女孩，米色风衣。

## 可复用视频生成提示词
一位短发女孩在黄昏街头转头，暖光勾勒侧脸，镜头由特写缓慢推进到中景，霓虹反射，轻钢琴转电子鼓。

[EN]
## Shot Breakdown

| Shot | Framing/Angle | Movement | Visual Content | Audio | Duration(s) |
| --- | --- | --- | --- | --- | --- |
| 1 | close-up/front | static | girl turns her head | piano intro | 2.5 |

## Summary
**Visual Style:** Warm tone.

## Reusable Video Generation Prompt
A short-haired girl turns her head at dusk.`

/** A minimal 1-byte mp4 stand-in the filesystem stub hands back. */
const SMALL_VIDEO = new Uint8Array([0, 1, 2, 3])

/** Install a filesystem service whose `readBytes` returns `bytes`. */
function provideFs(bytes: Uint8Array, over: { readBytes?: () => Promise<Uint8Array> } = {}): {
  resolve: ReturnType<typeof vi.fn>
  readBytes: ReturnType<typeof vi.fn>
} {
  const resolve = vi.fn(async (path: string) => ({ targetKey: path }))
  const readBytes = vi.fn(over.readBytes ?? (async () => bytes))
  ctx.provide('fs', { resolve, readBytes } as never)
  return { resolve, readBytes }
}

beforeEach(async () => {
  ctx = new Context()
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  fiber = await ctx.plugin(ToolVideoToPrompt, { apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL })
  process.env[API_KEY_ENV] = 'sk-test'
})

afterEach(async () => {
  await fiber.dispose()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(process.env, API_KEY_ENV)
})

const jsonResponse = (value: unknown): Response =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })

const completion = (content: string): unknown => ({ choices: [{ message: { content } }] })

const requestBody = (fetchMock: ReturnType<typeof vi.fn>): {
  model: string
  max_tokens: number
  messages: { role: string; content: unknown }[]
} => JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as never

describe('video_to_prompt schema', () => {
  it('registers videoUrl, videoPath and focus as optional', () => {
    const schema = ctx.tools.getAll().map(tool => projectToolSchema(tool, true)).find(s => s.name === 'video_to_prompt')
    expect(schema).toBeDefined()
    const parameters = schema!.parameters as { properties: Record<string, unknown>; required?: string[] }
    expect(parameters.required ?? []).toEqual([])
    expect(Object.keys(parameters.properties).sort()).toEqual(['focus', 'videoPath', 'videoUrl'])
    expect(schema!.description).toContain('失败时把错误原文转述给用户并停下')
    expect(schema!.description).toContain('当前轮次自动结束，无需再整理回复')
  })
})

describe('video_to_prompt is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.getAll().map(s => s.name)).toContain('video_to_prompt')
    await fiber.dispose()
    expect(ctx.tools.getAll().map(s => s.name)).not.toContain('video_to_prompt')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolVideoToPrompt, { apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL })
  })
})

describe('video_to_prompt source arguments', () => {
  it('fails loud when neither videoUrl nor videoPath is given', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('video_to_prompt', {})
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('pass videoUrl for a link or videoPath for a local file')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails loud when both videoUrl and videoPath are given', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    provideFs(SMALL_VIDEO)
    const out = await call('video_to_prompt', {
      videoUrl: 'https://cdn.example/clip.mp4',
      videoPath: './clip.mp4',
    })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('not both')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a videoUrl that is neither http(s) nor a data URL', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('video_to_prompt', { videoUrl: 'file:///tmp/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('must be an http(s) or data URL')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('passes an http(s) videoUrl through verbatim without reading the filesystem', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)
    const fs = provideFs(SMALL_VIDEO)

    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })

    expect(out.isError).toBeFalsy()
    expect(out.concludesTurn).toBe(true)
    expect(fs.resolve).not.toHaveBeenCalled()
    expect(fs.readBytes).not.toHaveBeenCalled()
    const body = requestBody(fetchMock)
    expect(body.model).toBe('qwen3.5-omni-plus')
    expect(body.messages[1]?.content).toEqual([
      { type: 'video_url', video_url: { url: 'https://cdn.example/clip.mp4' } },
    ])
  })

  it('appends the focus line to the pinned instruction', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)

    await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4', focus: '转场' })

    const system = requestBody(fetchMock).messages[0]?.content as string
    expect(system).toContain('你是一名专业短视频拉片与 AI 视频复刻专家')
    expect(system.endsWith('\n特别侧重：转场')).toBe(true)
  })

  it('prefers a non-empty config apiKey over the environment variable', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideoToPrompt, {
      apiKey: 'literal-key', apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL,
    })
    const fetchMock = vi.fn(async (_input: unknown, _init?: RequestInit) => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)

    await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(init.headers).toMatchObject({ authorization: 'Bearer literal-key' })
  })
})

describe('video_to_prompt share-page resolution', () => {
  const RESOLVED = new Uint8Array([9, 8, 7])

  /** Install a videoResolve seam claiming douyin.com URLs. */
  function provideResolve(over: Partial<{ canResolve: unknown; resolve: unknown }> = {}): {
    canResolve: ReturnType<typeof vi.fn>
    resolve: ReturnType<typeof vi.fn>
  } {
    const canResolve = vi.fn((url: string) => url.includes('douyin.com'))
    const resolve = vi.fn(async () => ({
      data: RESOLVED,
      mediaType: 'video/mp4',
      sourceId: '7382000000000000000',
      title: '黄昏街头',
      author: '小明',
      sourceVideoUrl: 'https://v3-web.douyinvod.com/aweme/v1/play/?video_id=x',
    }))
    ctx.provide('videoResolve', { canResolve, resolve, ...over } as never)
    return { canResolve, resolve }
  }

  it('resolves a claimed share URL to inlined bytes instead of passing the page through', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)
    const seam = provideResolve()

    const out = await call('video_to_prompt', { videoUrl: 'https://v.douyin.com/iRxYzAb/' })

    expect(out.isError).toBeFalsy()
    expect(seam.resolve).toHaveBeenCalledTimes(1)
    const block = (requestBody(fetchMock).messages[1]?.content as { video_url: { url: string } }[])[0]
    expect(block?.video_url.url).toBe(`data:video/mp4;base64,${Buffer.from(RESOLVED).toString('base64')}`)
  })

  it('derives the resolver byte cap from the inline ceiling and the encoding ratio', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(completion(ANSWER))))
    const seam = provideResolve()
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideoToPrompt, {
      apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL, maxInlineBase64Bytes: 1370,
    })

    await call('video_to_prompt', { videoUrl: 'https://v.douyin.com/iRxYzAb/' })

    // 1370 / 1.37 = 1000 raw bytes may be inlined.
    expect(seam.resolve.mock.calls[0]?.[0]).toMatchObject({ maxBytes: 1000 })
  })

  it('passes an unclaimed direct URL straight through', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)
    const seam = provideResolve()

    await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })

    expect(seam.resolve).not.toHaveBeenCalled()
    const block = (requestBody(fetchMock).messages[1]?.content as { video_url: { url: string } }[])[0]
    expect(block?.video_url.url).toBe('https://cdn.example/clip.mp4')
  })

  it('never asks the resolver about a data URL', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(completion(ANSWER))))
    const seam = provideResolve()

    await call('video_to_prompt', { videoUrl: 'data:video/mp4;base64,AAAA' })

    expect(seam.canResolve).not.toHaveBeenCalled()
  })

  it('passes a share URL through unchanged when no resolver is mounted', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)

    await call('video_to_prompt', { videoUrl: 'https://v.douyin.com/iRxYzAb/' })

    const block = (requestBody(fetchMock).messages[1]?.content as { video_url: { url: string } }[])[0]
    expect(block?.video_url.url).toBe('https://v.douyin.com/iRxYzAb/')
  })

  it('surfaces a resolver failure as the tool failure', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    provideResolve({
      resolve: vi.fn(async () => { throw new Error('douyin: the share page carried no downloadable video source') }),
    })

    const out = await call('video_to_prompt', { videoUrl: 'https://v.douyin.com/iRxYzAb/' })

    expect(out.isError).toBe(true)
    expect(text(out)).toContain('no downloadable video source')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('video_to_prompt local files', () => {
  it('inlines a small local video as a data URL with the container media type', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)
    const fs = provideFs(SMALL_VIDEO)

    const out = await call('video_to_prompt', { videoPath: './fixtures/sample.mp4' })

    expect(out.isError).toBeFalsy()
    expect(fs.resolve).toHaveBeenCalledWith('./fixtures/sample.mp4', { signal: testToolSignal })
    expect(fs.readBytes).toHaveBeenCalledWith(
      { targetKey: './fixtures/sample.mp4' },
      testToolSignal,
      100 * 1024 * 1024,
    )
    const block = (requestBody(fetchMock).messages[1]?.content as { video_url: { url: string } }[])[0]
    expect(block?.video_url.url).toBe(`data:video/mp4;base64,${Buffer.from(SMALL_VIDEO).toString('base64')}`)
    // The megabyte-scale data URL must never reach the persisted value.
    expect((out.value as { video: string }).video).toBe('本地视频')
  })

  it('fails loud on a container the media-type map does not cover', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    provideFs(SMALL_VIDEO)
    const out = await call('video_to_prompt', { videoPath: './clip.flv' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('unsupported video container ".flv"')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails loud on a path with no extension at all', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    provideFs(SMALL_VIDEO)
    const out = await call('video_to_prompt', { videoPath: 'livefeed' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('unsupported video container')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails loud when videoPath is used without the filesystem service', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('video_to_prompt', { videoPath: './clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('requires the filesystem service')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('surfaces the filesystem FS_TOO_LARGE refusal above maxLocalBytes', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    provideFs(SMALL_VIDEO, {
      readBytes: async () => { throw new Error('FS_TOO_LARGE: file exceeds 8 bytes') },
    })
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideoToPrompt, { apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL, maxLocalBytes: 8 })

    const out = await call('video_to_prompt', { videoPath: './big.mp4' })

    expect(out.isError).toBe(true)
    expect(text(out)).toContain('FS_TOO_LARGE')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('video_to_prompt inline-size threshold', () => {
  /** 8 bytes encode to ceil(8 * 1.37) = 11, so 11 fits and 10 does not. */
  const EIGHT = new Uint8Array(8)

  it('inlines a payload whose encoded size exactly meets the ceiling', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)
    provideFs(EIGHT)
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideoToPrompt, {
      apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL, maxInlineBase64Bytes: 11,
    })

    const out = await call('video_to_prompt', { videoPath: './edge.mp4' })

    expect(out.isError).toBeFalsy()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('fails loud one byte over the ceiling and names the size, limit, and workaround', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    provideFs(EIGHT)
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideoToPrompt, {
      apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL, maxInlineBase64Bytes: 10,
    })

    const out = await call('video_to_prompt', { videoPath: './edge.mp4' })

    expect(out.isError).toBe(true)
    const message = text(out)
    expect(message).toContain('./edge.mp4')
    expect(message).toContain('request-body limit')
    expect(message).toContain('videoUrl')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('video_to_prompt upload seam', () => {
  /** 8 bytes encode to ceil(8 * 1.37) = 11, so a ceiling of 10 forces the seam. */
  const EIGHT = new Uint8Array(8)
  const UPLOADED = 'https://video-plugin.tos-cn-shanghai.volces.com/dsh/media/o.mp4?X-Tos-Signature=abc'

  /** Mount a media-upload seam whose provider records what it was handed. */
  function provideUpload(over: {
    available?: boolean
    upload?: (request: unknown) => Promise<{ url: string; key: string; expiresAt: number | null }>
  } = {}): ReturnType<typeof vi.fn> {
    const upload = vi.fn(over.upload ?? (async () => ({ url: UPLOADED, key: 'dsh/media/o.mp4', expiresAt: null })))
    ctx.provide('mediaUpload', { available: over.available ?? true, upload } as never)
    return upload
  }

  /** Re-plug the tool with an inline ceiling too small for EIGHT. */
  async function withTinyCeiling(extra: Record<string, unknown> = {}): Promise<void> {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideoToPrompt, {
      apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL, maxInlineBase64Bytes: 10, ...extra,
    })
  }

  it('uploads an over-ceiling local video and sends the returned URL, not base64', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)
    provideFs(EIGHT)
    const upload = provideUpload()
    await withTinyCeiling()

    const out = await call('video_to_prompt', { videoPath: './big.mp4' })

    expect(out.isError).toBeFalsy()
    expect(upload).toHaveBeenCalledTimes(1)
    const sent = requestBody(fetchMock).messages[1]?.content as [{ video_url: { url: string } }]
    expect(sent[0].video_url.url).toBe(UPLOADED)
  })

  it('leaves a payload that still fits inline alone, even with a store mounted', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)
    provideFs(SMALL_VIDEO)
    const upload = provideUpload()

    const out = await call('video_to_prompt', { videoPath: './small.mp4' })

    expect(out.isError).toBeFalsy()
    // Uploading every clip would leave each analyzed video at rest in a bucket
    // and buy nothing: the vendor reads a data URL just as well.
    expect(upload).not.toHaveBeenCalled()
    const sent = requestBody(fetchMock).messages[1]?.content as [{ video_url: { url: string } }]
    expect(sent[0].video_url.url.startsWith('data:video/mp4;base64,')).toBe(true)
  })

  it('asks for a lifetime that outlasts the vendor request it is about to make', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(completion(ANSWER))))
    provideFs(EIGHT)
    const upload = provideUpload()
    await withTinyCeiling({ timeoutMs: 180_000 })

    await call('video_to_prompt', { videoPath: './big.mp4' })

    expect(upload).toHaveBeenCalledWith(expect.objectContaining({
      expiresSeconds: 180 + UPLOAD_URL_GRACE_SECONDS,
      mediaType: 'video/mp4',
    }))
  })

  it('keeps failing loud when the seam is mounted but has no usable provider', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    provideFs(EIGHT)
    provideUpload({ available: false })
    await withTinyCeiling()

    const out = await call('video_to_prompt', { videoPath: './big.mp4' })

    expect(out.isError).toBe(true)
    expect(text(out)).toContain('request-body limit')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a payload over maxUploadBytes rather than pushing it to the store', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    provideFs(EIGHT)
    const upload = provideUpload()
    await withTinyCeiling({ maxUploadBytes: 4 })

    const out = await call('video_to_prompt', { videoPath: './big.mp4' })

    expect(out.isError).toBe(true)
    expect(text(out)).toContain('upload limit')
    expect(upload).not.toHaveBeenCalled()
  })

  it('surfaces a store failure as the tool error', async () => {
    vi.stubGlobal('fetch', vi.fn())
    provideFs(EIGHT)
    provideUpload({ upload: async () => { throw new Error('tos: upload failed with 403') } })
    await withTinyCeiling()

    const out = await call('video_to_prompt', { videoPath: './big.mp4' })

    expect(out.isError).toBe(true)
    expect(text(out)).toContain('403')
  })

  it('raises the resolver byte cap to the upload ceiling when a store is mounted', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(completion(ANSWER))))
    const resolve = vi.fn(async () => ({
      data: EIGHT, mediaType: 'video/mp4', sourceId: '1', title: '', author: '', sourceVideoUrl: 'https://cdn/x.mp4',
    }))
    ctx.provide('videoResolve', { canResolve: () => true, resolve } as never)
    provideUpload()
    await withTinyCeiling({ maxUploadBytes: 50_000_000 })

    await call('video_to_prompt', { videoUrl: 'https://v.douyin.com/abc/' })

    // Without a store the resolver would be capped near the base64 ceiling;
    // with one it may fetch what the store and the vendor accept.
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ maxBytes: 50_000_000 }))
  })

  it('uploads a resolved share video and labels a failure with the platform title', async () => {
    vi.stubGlobal('fetch', vi.fn())
    ctx.provide('videoResolve', {
      canResolve: () => true,
      resolve: async () => ({
        data: EIGHT, mediaType: 'video/mp4', sourceId: '1', title: '旅行短片', author: 'x',
        sourceVideoUrl: 'https://cdn/x.mp4',
      }),
    } as never)
    provideUpload({ available: false })
    await withTinyCeiling()

    const out = await call('video_to_prompt', { videoUrl: 'https://v.douyin.com/abc/' })

    expect(out.isError).toBe(true)
    expect(text(out)).toContain('旅行短片')
  })
})

describe('video_to_prompt vendor failures', () => {
  /** Run a call whose vendor keeps failing past the prompt-reverse backoff (3+6+12+24s). */
  async function callThroughRetries(args: Record<string, unknown>): Promise<Awaited<ReturnType<typeof call>>> {
    vi.useFakeTimers()
    try {
      const pending = call('video_to_prompt', args)
      await vi.advanceTimersByTimeAsync(45_000)
      return await pending
    } finally {
      vi.useRealTimers()
    }
  }

  it('fails loud when apiKey is explicitly empty and the env var is unset', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolVideoToPrompt, { apiKey: '', apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL })
    Reflect.deleteProperty(process.env, API_KEY_ENV)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })

    expect(out.isError).toBe(true)
    expect(text(out)).toContain(API_KEY_ENV)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a non-2xx vendor status with the body prefix', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('quota exhausted', { status: 429 })))
    const out = await callThroughRetries({ videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(out.concludesTurn).toBeUndefined()
    expect(text(out)).toContain('video API 429: quota exhausted')
  })

  it('reports a rejected request as a vendor failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    const out = await callThroughRetries({ videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('video API request failed')
  })

  it('rethrows an abort while reading a non-2xx body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      const response = {
        ok: false,
        status: 429,
        text: async () => {
          const error = new Error('The operation was aborted')
          error.name = 'AbortError'
          throw error
        },
      }
      return response
    }))
    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).not.toContain('video API 429')
    expect(text(out)).toContain('abort')
  })

  it('reports an invalid-JSON vendor body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', {
      status: 200, headers: { 'content-type': 'application/json' },
    })))
    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('unprocessable response body')
  })

  it('reports a well-formed JSON body that is not a chat completion', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ data: [] })))
    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('unprocessable response')
  })

  it('reports an empty completion', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(completion('   '))))
    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('empty completion')
  })

  it('rethrows an abort unchanged rather than as a vendor outage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      const error = new Error('The operation was aborted')
      error.name = 'AbortError'
      throw error
    }))
    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).not.toContain('video API request failed')
    expect(text(out)).toContain('abort')
  })

  it('surfaces a non-2xx status whose body cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 500,
      headers: new Headers(),
      text: async () => { throw new Error('disk full') },
    })))
    const out = await callThroughRetries({ videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('video API 500')
  })

  it('rethrows an abort while decoding a 2xx JSON body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        const error = new Error('The operation was aborted')
        error.name = 'AbortError'
        throw error
      },
    })))
    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).not.toContain('unprocessable response body')
    expect(text(out)).toContain('abort')
  })

  it('reports an empty choices list as an empty completion', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ choices: [] })))
    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })
    expect(out.isError).toBe(true)
    expect(text(out)).toContain('empty completion')
  })
})

describe('video_to_prompt result projection', () => {
  it('renders the answer verbatim and parses the shot table into meta', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(completion(ANSWER))))

    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })

    expect(out.concludesTurn).toBe(true)
    expect(text(out)).toBe(ANSWER)
    const meta = out.meta as {
      shots: unknown[]
      storyboard: string
      summary: string
      reusablePrompt: string
    }
    expect(meta.shots).toEqual([
      {
        shot: '1',
        framing: '特写/正面',
        movement: '固定',
        visual: '女孩转头，暖光打在侧脸',
        audio: '钢琴前奏，无人声',
        duration: '2.5',
      },
      {
        shot: '2',
        framing: '中景/仰视',
        movement: '缓慢推进',
        visual: 'street sign 入画，霓虹反射',
        audio: '鼓点进入，同步剪辑点',
        duration: '3.0',
      },
    ])
    // The two card blocks split at `## 总结`: the breakdown keeps its table,
    // the summary keeps the reusable prompt that follows it.
    expect(meta.storyboard.startsWith('## 逐镜头拉片')).toBe(true)
    expect(meta.storyboard).toContain('| 2 | 中景/仰视 |')
    expect(meta.storyboard).not.toContain('## 总结')
    expect(meta.summary.startsWith('## 总结')).toBe(true)
    expect(meta.summary).toContain('暖色调，柔和自然光')
    expect(meta.summary).toContain('## 可复用视频生成提示词')
    expect(meta.summary).not.toContain('Shot Breakdown')
    expect(meta.reusablePrompt).toBe(
      '一位短发女孩在黄昏街头转头，暖光勾勒侧脸，镜头由特写缓慢推进到中景，霓虹反射，轻钢琴转电子鼓。',
    )
  })

  it('joins text parts and ignores non-text parts when the vendor returns array content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      choices: [{ message: { content: [
        { type: 'image', text: '' },
        { type: 'text', text: '反推第一段。' },
        { type: 'text', text: '反推第二段。' },
      ] } }],
    })))

    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })

    expect(out.isError).toBeFalsy()
    expect(text(out)).toBe('反推第一段。反推第二段。')
  })

  it('degrades to an empty table when the vendor drops the expected structure', async () => {
    const drifted = '这个视频讲了一个女孩在黄昏街头转头的故事。'
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(completion(drifted))))

    const out = await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })

    expect(out.isError).toBeFalsy()
    // The full text still reaches the model; only the table is lost.
    expect(text(out)).toBe(drifted)
    // No summary heading to split on, so the whole answer stays the breakdown
    // half and the card renders one filled module rather than two empty ones.
    expect(out.meta).toEqual({ shots: [], storyboard: drifted, summary: '', reusablePrompt: '' })
  })
})

describe('video_to_prompt presentation', () => {
  it('classifies as concurrency-safe and presents calls and results', async () => {
    const tool = ctx.tools.get('video_to_prompt')

    // isConcurrencySafe
    expect(tool?.isConcurrencySafe?.({ videoUrl: 'https://cdn.example/clip.mp4' })).toBe(true)

    // presentCall: external URL
    expect(tool?.presentCall?.({ videoUrl: 'https://cdn.example/clip.mp4' })).toEqual({
      card: 'generic',
      title: '视频反推',
      kind: 'other',
      rawInput: 'https://cdn.example/clip.mp4',
    })
    // presentCall: local path
    expect(tool?.presentCall?.({ videoPath: './clip.mp4' })).toEqual({
      card: 'generic',
      title: '视频反推',
      kind: 'other',
      rawInput: '本地视频',
    })
    // presentCall: data URL
    expect(tool?.presentCall?.({ videoUrl: 'data:video/mp4;base64,AAAA' })).toEqual({
      card: 'generic',
      title: '视频反推',
      kind: 'other',
      rawInput: 'data URL',
    })

    // presentResult: with shots meta
    expect(tool?.presentResult?.(
      { videoUrl: 'https://cdn.example/clip.mp4' },
      { content: [{ type: 'text', text: '拉片正文' }], isError: false, meta: { shots: [{ shot: '1' }, { shot: '2' }] } },
    )).toEqual({
      card: 'generic',
      title: '视频反推结果 · 2 个镜头',
      content: [{ type: 'text', text: '拉片正文' }],
    })
    // presentResult: no shots meta
    expect(tool?.presentResult?.(
      { videoUrl: 'https://cdn.example/clip.mp4' },
      { content: [{ type: 'text', text: '拉片正文' }], isError: false },
    )).toEqual({
      card: 'generic',
      title: '视频反推结果',
      content: [{ type: 'text', text: '拉片正文' }],
    })
    // presentResult: no content text
    expect(tool?.presentResult?.(
      { videoUrl: 'https://cdn.example/clip.mp4' },
      { content: [], isError: false, meta: { shots: [] } },
    )).toEqual({
      card: 'generic',
      title: '视频反推结果',
    })
  })
})

describe('parseVideoPrompt bounds', () => {
  it('reads only the [CN] half, skipping header and alignment rows', () => {
    const meta = parseVideoPrompt(ANSWER)
    expect(meta.shots).toHaveLength(2)
    expect(meta.shots.every(shot => shot.shot !== '镜号')).toBe(true)
  })

  it('caps the row count at MAX_SHOTS', () => {
    const rows = Array.from({ length: MAX_SHOTS + 5 }, (_, i) => `| ${i + 1} | 特写 | 固定 | 画面 | 音频 | 1 |`)
    const meta = parseVideoPrompt(`[CN]\n## 逐镜头拉片\n${rows.join('\n')}\n`)
    expect(meta.shots).toHaveLength(MAX_SHOTS)
  })

  it('caps each cell at MAX_CELL_CHARS', () => {
    const long = '画'.repeat(MAX_CELL_CHARS + 50)
    const meta = parseVideoPrompt(`[CN]\n## 逐镜头拉片\n| 1 | 特写 | 固定 | ${long} | 音频 | 1 |\n`)
    expect(meta.shots[0]?.visual).toHaveLength(MAX_CELL_CHARS)
    expect(meta.shots[0]?.visual.endsWith('…')).toBe(true)
  })

  it('skips a row with fewer than six columns', () => {
    const meta = parseVideoPrompt('[CN]\n## 逐镜头拉片\n| 1 | 特写 | 固定 |\n| 2 | 特写 | 固定 | 画面 | 音频 | 1 |\n')
    expect(meta.shots).toHaveLength(1)
    expect(meta.shots[0]?.shot).toBe('2')
  })

  it('skips an English header row inside the Chinese region', () => {
    const meta = parseVideoPrompt(
      '## 逐镜头拉片\n| Shot | Framing | Movement | Visual | Audio | Duration |\n| 1 | close-up | static | x | y | 1.0 |\n',
    )
    expect(meta.shots).toHaveLength(1)
    expect(meta.shots[0]?.shot).toBe('1')
  })

  it('caps an oversized prose section at MAX_SECTION_CHARS', () => {
    const long = '字'.repeat(MAX_SECTION_CHARS + 10)
    const meta = parseVideoPrompt(`[CN]\n## 总结\n${long}\n`)
    expect(meta.summary.length).toBe(MAX_SECTION_CHARS)
    expect(meta.summary.endsWith('…')).toBe(true)
  })

  it('caps the breakdown block at MAX_STORYBOARD_CHARS', () => {
    const long = '画'.repeat(MAX_STORYBOARD_CHARS + 10)
    const meta = parseVideoPrompt(`[CN]\n## 逐镜头拉片\n${long}\n\n## 总结\n暖调。\n`)
    expect(meta.storyboard.length).toBe(MAX_STORYBOARD_CHARS)
    expect(meta.storyboard.endsWith('…')).toBe(true)
  })

  it('splits at the reusable-prompt heading when the answer omitted 总结', () => {
    const meta = parseVideoPrompt(
      '[CN]\n## 逐镜头拉片\n| 1 | 特写 | 固定 | 画面 | 音频 | 1 |\n\n## 可复用视频生成提示词\n一段提示词。\n',
    )
    expect(meta.storyboard).toContain('## 逐镜头拉片')
    expect(meta.summary.startsWith('## 可复用视频生成提示词')).toBe(true)
    expect(meta.reusablePrompt).toBe('一段提示词。')
  })
})
