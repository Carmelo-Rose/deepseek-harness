import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolVideoToPrompt from '@deepseek-ai/dsh-tool-video-to-prompt'
import {
  MAX_CELL_CHARS, MAX_GROUP_PROMPT_CHARS, MAX_GROUP_SECONDS, MAX_GROUPS, MAX_SECTION_CHARS,
  MAX_SHOT_PROMPT_CHARS, MAX_SHOTS, MAX_STORYBOARD_CHARS, UPLOAD_URL_GRACE_SECONDS, VIDEO_VIEWS,
  instruction, parseVideoPrompt,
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

/** A complete answer in the shape the instruction asks for. */
const ANSWER = `## 逐镜头拉片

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

## 口播文案
无口播

## 复刻可行性
整体可行性：高。两个镜头都是常规运镜，没有真人特写口型。

## 逐镜头生成提示词
S1：<人物> 转头，暖光打在侧脸，特写正面固定机位。
S2：霓虹招牌入画，中景仰视缓慢推进。

\`\`\`video-spec
{"aspect":"portrait"}
\`\`\``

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
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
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
  it('registers every argument as optional, including the view and bilingual extensions', () => {
    const schema = ctx.tools.schemas().find(s => s.name === 'video_to_prompt')
    expect(schema).toBeDefined()
    const parameters = schema!.parameters as { properties: Record<string, unknown>; required?: string[] }
    expect(parameters.required ?? []).toEqual([])
    expect(Object.keys(parameters.properties).sort())
      .toEqual(['bilingual', 'focus', 'videoPath', 'videoUrl', 'view'])
    expect(schema!.description).toContain('失败时把错误原文转述给用户并停下')
    expect(schema!.description).toContain('当前轮次自动结束，无需再整理回复')
  })
})

describe('video_to_prompt is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.schemas().map(s => s.name)).toContain('video_to_prompt')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('video_to_prompt')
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

  it('omits the viewpoint emphasis and the English half by default', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)

    await call('video_to_prompt', { videoUrl: 'https://cdn.example/clip.mp4' })

    const system = requestBody(fetchMock).messages[0]?.content as string
    expect(system).not.toContain('[EN]')
    expect(system).not.toContain('带货口播')
    expect(system).toContain('video-spec')
  })

  it('sends the viewpoint emphasis and both halves when asked', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(completion(ANSWER)))
    vi.stubGlobal('fetch', fetchMock)

    await call('video_to_prompt', {
      videoUrl: 'https://cdn.example/clip.mp4', view: 'commerce', bilingual: true, focus: '光线',
    })

    const system = requestBody(fetchMock).messages[0]?.content as string
    expect(system).toContain('带货口播')
    expect(system).toContain('[EN]\n## Shot Breakdown')
    expect(system.endsWith('\n特别侧重：光线')).toBe(true)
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
      script: string
      feasibility: string
      aspect: string
      groups: Array<{ from: string; to: string; seconds: number; prompt: string }>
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
    expect(meta.reusablePrompt).toBe(
      '一位短发女孩在黄昏街头转头，暖光勾勒侧脸，镜头由特写缓慢推进到中景，霓虹反射，轻钢琴转电子鼓。',
    )
    // The appended sections get their own fields and stay out of the summary
    // block, so the summary module's copy action keeps its original currency.
    expect(meta.summary).not.toContain('## 口播文案')
    expect(meta.script).toBe('无口播')
    expect(meta.feasibility).toContain('整体可行性：高')
    expect(meta.aspect).toBe('portrait')
    // 2.5s + 3.0s fits one generation, rounded up to the whole seconds the
    // generator's duration argument takes.
    expect(meta.groups).toHaveLength(1)
    expect(meta.groups[0]).toMatchObject({ from: '1', to: '2', seconds: 6 })
    expect(meta.groups[0]?.prompt).toContain('<人物> 转头，暖光打在侧脸，特写正面固定机位。')
    expect(meta.groups[0]?.prompt).toContain('霓虹招牌入画，中景仰视缓慢推进。')
    expect(meta.groups[0]?.prompt).toContain('无任何转场特效')
    // The machine-readable block is lifted out before any section is read, so
    // its JSON never reaches a copy button.
    expect(meta.reusablePrompt).not.toContain('video-spec')
    expect(meta.summary).not.toContain('video-spec')
    expect(meta.storyboard).not.toContain('video-spec')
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
    expect(out.meta).toEqual({
      shots: [], storyboard: drifted, summary: '', reusablePrompt: '',
      script: '', feasibility: '', aspect: '', groups: [],
    })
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

  it('still reads an already-persisted bilingual answer', () => {
    const meta = parseVideoPrompt(
      '[CN]\n## 总结\n暖调。\n\n## 可复用视频生成提示词\n一段提示词。\n\n[EN]\n## Summary\nWarm tone.\n',
    )
    expect(meta.summary).toContain('暖调。')
    expect(meta.summary).not.toContain('Warm tone')
    expect(meta.reusablePrompt).toBe('一段提示词。')
  })
})

describe('parseVideoPrompt machine-readable block', () => {
  const SUMMARY = '## 总结\n暖调。\n'

  it('lifts the reported aspect and strips the fence from the blocks', () => {
    const meta = parseVideoPrompt(`${SUMMARY}\n\`\`\`video-spec\n{"aspect":"landscape"}\n\`\`\``)
    expect(meta.aspect).toBe('landscape')
    expect(meta.summary).toBe('## 总结\n暖调。')
  })

  it('keeps every other field when the fence is absent', () => {
    const meta = parseVideoPrompt(SUMMARY)
    expect(meta.aspect).toBe('')
    expect(meta.summary).toBe('## 总结\n暖调。')
  })

  it('keeps every other field when the fence holds malformed JSON', () => {
    const meta = parseVideoPrompt(`${SUMMARY}\n\`\`\`video-spec\n{aspect: portrait\n\`\`\``)
    expect(meta.aspect).toBe('')
    expect(meta.summary).toBe('## 总结\n暖调。')
  })

  it('keeps every other field when the aspect is outside the enum', () => {
    expect(parseVideoPrompt(`${SUMMARY}\n\`\`\`video-spec\n{"aspect":"square"}\n\`\`\``).aspect).toBe('')
  })

  it('keeps every other field when the aspect key is missing', () => {
    expect(parseVideoPrompt(`${SUMMARY}\n\`\`\`video-spec\n{}\n\`\`\``).aspect).toBe('')
  })

  it('reports the last fence when the answer echoed the request wording', () => {
    const text = `${SUMMARY}\n\`\`\`video-spec\n{"aspect":"landscape"}\n\`\`\`\n\n\`\`\`video-spec\n{"aspect":"portrait"}\n\`\`\``
    expect(parseVideoPrompt(text).aspect).toBe('portrait')
  })

  it('strips an unknown key rather than rejecting the block', () => {
    const meta = parseVideoPrompt(`${SUMMARY}\n\`\`\`video-spec\n{"aspect":"portrait","extra":1}\n\`\`\``)
    expect(meta.aspect).toBe('portrait')
  })

  it('accepts a plain json fence on content when no named fence is present', () => {
    // A live omni call answered this way: the aspect was right and only the
    // fence's info-string had drifted.
    const meta = parseVideoPrompt(`${SUMMARY}\n\`\`\`json\n{\n  "aspect": "portrait"\n}\n\`\`\``)
    expect(meta.aspect).toBe('portrait')
    expect(meta.summary).toBe('## 总结\n暖调。')
  })

  it('leaves an unrelated code block in the answer alone', () => {
    const meta = parseVideoPrompt(`${SUMMARY}\n\`\`\`json\n{"not":"a spec"}\n\`\`\``)
    expect(meta.aspect).toBe('')
    expect(meta.summary).toContain('"not":"a spec"')
  })

  it('prefers the named fence over an unnamed one that also validates', () => {
    const text = `${SUMMARY}\n\`\`\`json\n{"aspect":"landscape"}\n\`\`\`\n\n\`\`\`video-spec\n{"aspect":"portrait"}\n\`\`\``
    expect(parseVideoPrompt(text).aspect).toBe('portrait')
  })
})

describe('parseVideoPrompt appended sections', () => {
  it('reads the transcript and the feasibility note into their own fields', () => {
    const meta = parseVideoPrompt(
      '## 总结\n暖调。\n\n## 口播文案\nS1：这个真的绝了。\n\n## 复刻可行性\n整体可行性：中。\n',
    )
    expect(meta.script).toBe('S1：这个真的绝了。')
    expect(meta.feasibility).toBe('整体可行性：中。')
    // The summary block stays the pair the card copies, so the appended
    // per-shot sections must not join it.
    expect(meta.summary).toBe('## 总结\n暖调。')
  })

  it('leaves both empty when the answer omitted them', () => {
    const meta = parseVideoPrompt('## 总结\n暖调。\n')
    expect(meta.script).toBe('')
    expect(meta.feasibility).toBe('')
  })

  it('caps an oversized transcript at MAX_SECTION_CHARS', () => {
    const long = '字'.repeat(MAX_SECTION_CHARS + 10)
    const meta = parseVideoPrompt(`## 口播文案\n${long}\n`)
    expect(meta.script).toHaveLength(MAX_SECTION_CHARS)
    expect(meta.script.endsWith('…')).toBe(true)
  })
})

/** A shot table whose rows all read `特写/固定` and differ only by duration. */
function durationTable(durations: readonly string[]): string {
  const rows = durations.map((duration, index) =>
    `| ${index + 1} | 特写 | 固定 | 画面${index + 1} | 音频 | ${duration} |`)
  return '## 逐镜头拉片\n| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |\n'
    + '|---|---|---|---|---|---|\n' + rows.join('\n')
}

describe('parseVideoPrompt segmented plan', () => {
  it('packs adjacent shots while they fit the generator ceiling', () => {
    const meta = parseVideoPrompt(durationTable(['3', '4', '5', '6', '2']))
    expect(meta.groups.map(group => [group.from, group.to, group.seconds]))
      .toEqual([['1', '3', 12], ['4', '5', 8]])
  })

  it('keeps one group whose total lands exactly on the ceiling', () => {
    const meta = parseVideoPrompt(durationTable(['8', '7']))
    expect(meta.groups).toHaveLength(1)
    expect(meta.groups[0]?.seconds).toBe(MAX_GROUP_SECONDS)
  })

  it('starts a new group one tenth of a second over the ceiling', () => {
    expect(parseVideoPrompt(durationTable(['8', '7.1'])).groups.map(group => group.seconds))
      .toEqual([8, 8])
  })

  it('clamps a single shot longer than the ceiling into its own group', () => {
    const meta = parseVideoPrompt(durationTable(['20']))
    expect(meta.groups).toHaveLength(1)
    expect(meta.groups[0]?.seconds).toBe(MAX_GROUP_SECONDS)
  })

  it('rounds a fractional group total up to at least one whole second', () => {
    expect(parseVideoPrompt(durationTable(['0.4'])).groups[0]?.seconds).toBe(1)
  })

  it('derives no group when a duration cell carries no number', () => {
    expect(parseVideoPrompt(durationTable(['3', '约几秒'])).groups).toEqual([])
  })

  it('derives no group when a duration cell is zero', () => {
    expect(parseVideoPrompt(durationTable(['0'])).groups).toEqual([])
  })

  it('derives no group when a duration cell overflows to infinity', () => {
    expect(parseVideoPrompt(durationTable(['9'.repeat(400)])).groups).toEqual([])
  })

  it('derives no group when the answer carried no table', () => {
    expect(parseVideoPrompt('## 总结\n暖调。\n').groups).toEqual([])
  })

  it('caps the group count at MAX_GROUPS', () => {
    const meta = parseVideoPrompt(
      durationTable(Array.from({ length: MAX_GROUPS + 5 }, () => String(MAX_GROUP_SECONDS))),
    )
    expect(meta.groups).toHaveLength(MAX_GROUPS)
  })

  it('states the shot count, duration and hard-cut contract in every group prompt', () => {
    const prompt = parseVideoPrompt(durationTable(['3', '4'])).groups[0]?.prompt ?? ''
    expect(prompt.startsWith('以下 2 个镜头为一段连续生成，镜头之间硬切，总时长 7 秒。')).toBe(true)
    expect(prompt.endsWith('真实手机拍摄质感。画面中无文字、无字幕、无水印；镜头之间硬切，无任何转场特效。')).toBe(true)
  })

  it('uses the per-shot prompt line when the answer carried one', () => {
    const meta = parseVideoPrompt(`${durationTable(['3'])}\n\n## 逐镜头生成提示词\nS1：主体特写，固定机位。\n`)
    expect(meta.groups[0]?.prompt).toContain('主体特写，固定机位。')
  })

  it('falls back to the shot visual cell when no prompt section was emitted', () => {
    expect(parseVideoPrompt(durationTable(['3'])).groups[0]?.prompt).toContain('画面1')
  })

  it('falls back to the shot visual cell when the prompt line names another shot', () => {
    const meta = parseVideoPrompt(`${durationTable(['3'])}\n\n## 逐镜头生成提示词\nS7：别的镜头。\n`)
    expect(meta.groups[0]?.prompt).toContain('画面1')
    expect(meta.groups[0]?.prompt).not.toContain('别的镜头')
  })

  it('matches a decorated shot label to its prompt line by number', () => {
    const text = '## 逐镜头拉片\n| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |\n|---|---|---|---|---|---|\n'
      + '| 镜 1 | 特写 | 固定 | 画面 | 音频 | 3 |\n\n## 逐镜头生成提示词\nS1：主体特写。\n'
    expect(parseVideoPrompt(text).groups[0]?.prompt).toContain('主体特写。')
  })

  it('falls back to the visual cell when the shot label carries no number', () => {
    const text = '## 逐镜头拉片\n| 镜号 | 景别/角度 | 运动 | 画面内容 | 音频 | 时长(秒) |\n|---|---|---|---|---|---|\n'
      + '| 甲 | 特写 | 固定 | 画面甲 | 音频 | 3 |\n\n## 逐镜头生成提示词\nS1：主体特写。\n'
    expect(parseVideoPrompt(text).groups[0]?.prompt).toContain('画面甲')
  })

  it('ignores a line that is not a shot prompt at all', () => {
    const meta = parseVideoPrompt(
      `${durationTable(['3'])}\n\n## 逐镜头生成提示词\n本节按镜头给出提示词。\nS1：主体特写。\n`,
    )
    expect(meta.groups[0]?.prompt).toContain('主体特写。')
    expect(meta.groups[0]?.prompt).not.toContain('本节按镜头给出提示词')
  })

  it('reads a bullet-prefixed prompt line', () => {
    const meta = parseVideoPrompt(`${durationTable(['3'])}\n\n## 逐镜头生成提示词\n- S1：主体特写。\n`)
    expect(meta.groups[0]?.prompt).toContain('主体特写。')
  })

  it('caps one prompt line at MAX_SHOT_PROMPT_CHARS', () => {
    const long = '字'.repeat(MAX_SHOT_PROMPT_CHARS + 10)
    const meta = parseVideoPrompt(`${durationTable(['3'])}\n\n## 逐镜头生成提示词\nS1：${long}\n`)
    expect(meta.groups[0]?.prompt).toContain('…')
    expect(meta.groups[0]?.prompt).not.toContain(long)
  })

  it('caps an assembled group prompt at MAX_GROUP_PROMPT_CHARS', () => {
    const long = '字'.repeat(MAX_SHOT_PROMPT_CHARS)
    const meta = parseVideoPrompt(
      `${durationTable(Array.from({ length: MAX_GROUP_SECONDS }, () => '1'))}\n\n## 逐镜头生成提示词\n${
        Array.from({ length: MAX_GROUP_SECONDS }, (_, index) => `S${index + 1}：${long}`).join('\n')}\n`,
    )
    expect(meta.groups).toHaveLength(1)
    expect(meta.groups[0]?.prompt).toHaveLength(MAX_GROUP_PROMPT_CHARS)
    expect(meta.groups[0]?.prompt?.endsWith('…')).toBe(true)
  })
})

describe('instruction assembly', () => {
  it('pins the first line the wire fixture asserts on', () => {
    expect(instruction().startsWith('你是一名专业短视频拉片')).toBe(true)
  })

  it('omits the language markers unless the English half is requested', () => {
    const text = instruction()
    expect(text).not.toContain('[CN]')
    expect(text).not.toContain('[EN]')
    expect(text).toContain('## 逐镜头拉片')
  })

  it('restores both halves under their markers when bilingual is requested', () => {
    const text = instruction(undefined, { bilingual: true })
    expect(text).toContain('[CN]\n## 逐镜头拉片')
    expect(text).toContain('[EN]\n## Shot Breakdown')
  })

  it('appends a non-empty focus line last and drops an empty one', () => {
    expect(instruction('转场').endsWith('特别侧重：转场')).toBe(true)
    expect(instruction('')).toBe(instruction())
    expect(instruction()).toBe(instruction(undefined))
  })

  it('appends every viewpoint emphasis without branching the base', () => {
    const base = instruction()
    for (const view of VIDEO_VIEWS) {
      const text = instruction(undefined, { view })
      expect(text.startsWith('你是一名专业短视频拉片')).toBe(true)
      expect(text).toContain('## 逐镜头拉片')
      expect(text.length).toBeGreaterThan(base.length)
    }
  })

  it('composes a viewpoint with the focus line', () => {
    const text = instruction('光线', { view: 'commerce' })
    expect(text).toContain('带货口播')
    expect(text.endsWith('特别侧重：光线')).toBe(true)
  })

  it('asks for the machine-readable block in both language modes', () => {
    expect(instruction()).toContain('video-spec')
    expect(instruction(undefined, { bilingual: true })).toContain('video-spec')
  })
})
