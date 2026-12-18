import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { projectToolSchema } from '@deepseek-ai/dsh-tools'
import * as ToolImageToPrompt from '@deepseek-ai/dsh-tool-image-to-prompt'

const testToolSignal = new AbortController().signal
const API_KEY_ENV = 'IMAGE_TO_PROMPT_TEST_KEY'
const BASE_URL = 'https://vision.example/v1'

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let counter = 0

function call(
  name: string,
  args: unknown,
  extra: { agent?: unknown } = {},
): ReturnType<typeof executeToolFixture> {
  return executeToolFixture(ctx, {
    signal: testToolSignal,
    callId: ToolCallId(`call-${++counter}`),
    name,
    arguments: args,
    ...extra.agent === undefined ? {} : { agent: extra.agent as never },
  })
}

beforeEach(async () => {
  ctx = new Context()
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  fiber = await ctx.plugin(ToolImageToPrompt, { apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL })
})

afterEach(async () => {
  await fiber.dispose()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(process.env, API_KEY_ENV)
})

const jsonResponse = (value: unknown): Response =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })

const requestBody = (fetchMock: ReturnType<typeof vi.fn>, call = 0): {
  model: string
  max_tokens: number
  messages: { role: string; content: unknown[] }[]
} => JSON.parse((fetchMock.mock.calls[call]?.[1] as { body?: string } | undefined)?.body as string) as never

describe('image_to_prompt schema', () => {
  it('registers imageUrl and focus as optional', () => {
    const schema = ctx.tools.getAll().map(tool => projectToolSchema(tool, true)).find(s => s.name === 'image_to_prompt')
    expect(schema).toBeDefined()
    const parameters = schema!.parameters as { properties: Record<string, unknown>; required?: string[] }
    expect(parameters.required ?? []).toEqual([])
    expect(Object.keys(parameters.properties).sort()).toEqual(['focus', 'imageUrl'])
  })
})

describe('image_to_prompt is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.getAll().map(s => s.name)).toContain('image_to_prompt')
    await fiber.dispose()
    expect(ctx.tools.getAll().map(s => s.name)).not.toContain('image_to_prompt')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolImageToPrompt, { apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL })
  })
})

describe('image_to_prompt execute()', () => {
  it('reads a managed image route at the start of each invocation', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'image-model-route-'))
    const policy = join(directory, 'routes.json')
    const key = join(directory, 'key')
    process.env.DSH_MODEL_ROUTING_FILE = policy
    process.env.DSH_QIANWEN_KEY_FILE = key
    writeFileSync(key, 'managed-key')
    const fetchMock = vi.fn(async (_url: string | URL, _init?: RequestInit) => jsonResponse({ choices: [{ message: { content: '提示词' } }] }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      writeFileSync(policy, JSON.stringify({ version: 1, routes: { imageToPrompt: { provider: 'qianwen', model: 'qwen3.8-flash' } } }))
      expect((await call('image_to_prompt', { imageUrl: 'https://example.test/a.png' })).isError).toBe(false)
      expect(fetchMock.mock.calls[0]?.[0]).toBe('https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions')
      expect(requestBody(fetchMock).model).toBe('qwen3.8-flash')
      expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: 'Bearer managed-key' })
      writeFileSync(policy, JSON.stringify({ version: 1, routes: { imageToPrompt: { provider: 'qianwen', model: 'qwen3.8-max' } } }))
      await call('image_to_prompt', { imageUrl: 'https://example.test/b.png' })
      expect(requestBody(fetchMock, 1).model).toBe('qwen3.8-max')
    } finally {
      delete process.env.DSH_MODEL_ROUTING_FILE
      delete process.env.DSH_QIANWEN_KEY_FILE
      rmSync(directory, { recursive: true, force: true })
    }
  })
  /** Run a call whose vendor keeps failing past the prompt-reverse backoff (3+6+12+24s). */
  async function callThroughRetries(args: Record<string, unknown>): Promise<Awaited<ReturnType<typeof call>>> {
    vi.useFakeTimers()
    try {
      const pending = call('image_to_prompt', args)
      await vi.advanceTimersByTimeAsync(45_000)
      return await pending
    } finally {
      vi.useRealTimers()
    }
  }

  it('fails loud when apiKey is explicitly empty and the env var is unset', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolImageToPrompt, { apiKey: '', apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL })
    Reflect.deleteProperty(process.env, API_KEY_ENV)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('image_to_prompt', { imageUrl: 'https://example.test/cat.png' })
    expect(out.isError).toBe(true)
    expect(out.concludesTurn).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain(API_KEY_ENV)
  })

  it('fails loud when apiKey is omitted and the env var is unset', async () => {
    Reflect.deleteProperty(process.env, API_KEY_ENV)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('image_to_prompt', { imageUrl: 'https://example.test/default-key.png' })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain(API_KEY_ENV)
  })

  it('prefers a non-empty config apiKey over the env var', async () => {
    process.env[API_KEY_ENV] = 'sk-from-env'
    await fiber.dispose()
    fiber = await ctx.plugin(ToolImageToPrompt, { apiKey: 'sk-from-config', apiKeyEnv: API_KEY_ENV, baseUrl: BASE_URL })
    const fetchMock = vi.fn(async (_url: string | URL, _init?: RequestInit) => jsonResponse({
      choices: [{ message: { content: '配置密钥提示词' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('image_to_prompt', { imageUrl: 'https://example.test/config-key.png' })
    expect(out.isError).toBe(false)
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: 'Bearer sk-from-config' })
  })

  it('sends the reverse-engineering instruction, image, and focus to the configured endpoint', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const fetchMock = vi.fn(async (_url: string | URL, _init?: RequestInit) => jsonResponse({
      choices: [{ message: { content: '一只水墨风格的锦鲤，宣纸背景，柔和光线' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/a.png', focus: '光影' })
    expect(out.isError).toBe(false)

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe(`${BASE_URL}/chat/completions`)
    expect(init?.method).toBe('POST')
    expect(init?.redirect).toBe('error')
    expect(init?.headers).toMatchObject({
      authorization: 'Bearer sk-test',
      'content-type': 'application/json',
    })
    const body = requestBody(fetchMock)
    expect(body.model).toBe('doubao-seed-1-6-vision-250815')
    expect(body.max_tokens).toBe(1024)
    expect(body.messages[0]!.role).toBe('system')
    expect(body.messages[0]!.content).toContain('中文提示词')
    expect(body.messages[0]!.content).toContain('特别侧重：光影')
    expect(body.messages[1]!.content[0]).toEqual({ type: 'image_url', image_url: { url: 'https://img.example/a.png' } })
    expect(body.messages[1]!.content[1]).toEqual({ type: 'text', text: '光影' })
  })

  it('omits the focus suffix and text part when no focus is given', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const fetchMock = vi.fn(async (_url: string | URL, _init?: RequestInit) => jsonResponse({
      choices: [{ message: { content: '提示词' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/b.png' })
    expect(out.isError).toBe(false)
    const body = requestBody(fetchMock)
    expect(body.messages[0]!.content).not.toContain('特别侧重')
    expect(body.messages[1]!.content).toHaveLength(1)
  })

  it('surfaces non-2xx responses as tool errors', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    vi.stubGlobal('fetch', vi.fn(async (_url: string | URL, _init?: RequestInit) =>
      new Response('unauthorized', { status: 401 })))

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/d.png' })
    expect(out.isError).toBe(true)
    expect(out.concludesTurn).toBeUndefined()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('401')
  })

  it('surfaces non-2xx responses whose body cannot be read', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const broken = new ReadableStream({
      pull(controller) {
        controller.error(new Error('stream broken'))
      },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(broken, { status: 502 })))

    const out = await callThroughRetries({ imageUrl: 'https://img.example/d2.png' })
    expect(out.isError).toBe(true)
  })

  it('surfaces a rejected request (e.g. a rejected redirect) as a tool error', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    // `redirect: 'error'` rejects the fetch when the server answers with a
    // redirect; the failure must surface as a tool error, not escape.
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('redirect')
    }))

    const out = await callThroughRetries({ imageUrl: 'https://img.example/d4.png' })
    expect(out.isError).toBe(true)
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('request failed')
  })

  it('rethrows an aborted fetch instead of wrapping it as a vendor failure', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const abort = new DOMException('The operation was aborted.', 'AbortError')
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw abort
    }))

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/d4-abort.png' })
    expect(out.isError).toBe(true)
    const text = out.content.map(b => (b.type === 'text' ? b.text : '')).join('')
    expect(text).not.toContain('request failed')
    expect(text).toContain('aborted')
  })

  it('rethrows an abort while reading a non-2xx body', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const abort = new DOMException('The operation was aborted.', 'AbortError')
    vi.stubGlobal('fetch', vi.fn(async () => {
      const response = new Response('unauthorized', { status: 401 })
      vi.spyOn(response, 'text').mockRejectedValue(abort)
      return response
    }))

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/d4-abort-body.png' })
    expect(out.isError).toBe(true)
    const text = out.content.map(b => (b.type === 'text' ? b.text : '')).join('')
    expect(text).not.toContain('401')
    expect(text).toContain('aborted')
  })

  it('fails loud when the vision API returns an invalid JSON body', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not json', { status: 200 })))

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/d5.png' })
    expect(out.isError).toBe(true)
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('unprocessable response body')
  })

  it('rethrows an abort while decoding a 2xx JSON body', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const abort = new DOMException('The operation was aborted.', 'AbortError')
    vi.stubGlobal('fetch', vi.fn(async () => {
      const response = new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      vi.spyOn(response, 'json').mockRejectedValue(abort)
      return response
    }))

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/d5-abort.png' })
    expect(out.isError).toBe(true)
    const text = out.content.map(b => (b.type === 'text' ? b.text : '')).join('')
    expect(text).not.toContain('unprocessable response body')
    expect(text).toContain('aborted')
  })

  it('fails loud when the vision API response fails Schemastery validation', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ choices: [{ message: {} }] })))

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/d6.png' })
    expect(out.isError).toBe(true)
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('unprocessable response')
  })

  it('fails loud when the vision API returns an empty completion', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ choices: [] })))

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/d3.png' })
    expect(out.isError).toBe(true)
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('empty completion')
  })

  it('renders the trimmed prompt as the model-visible text block', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      choices: [{ message: { content: '  反推的提示词  ' } }],
    })))

    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/e.png' })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    expect(out.concludesTurn).toBe(true)
    expect(out.value).toEqual({ imageUrl: 'https://img.example/e.png', prompt: '反推的提示词' })
    expect(out.meta).toEqual({ prompt: '反推的提示词' })
    const text = out.content.filter(b => b.type === 'text').map(b => (b as { text?: string }).text).join('')
    expect(text).toBe('反推的提示词')
  })

  it('joins text parts when the vision API returns array content', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      choices: [{ message: { content: [{ type: 'text', text: '数组' }, { type: 'text', text: '提示词' }] } }],
    })))
    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/parts.png' })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    expect(out.value).toEqual({ imageUrl: 'https://img.example/parts.png', prompt: '数组提示词' })
    expect(out.concludesTurn).toBe(true)
  })

  it('ignores non-text completion parts when joining array content', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      choices: [{ message: { content: [{ type: 'image', text: 'ignore' }, { type: 'text', text: '只留文本' }] } }],
    })))
    const out = await call('image_to_prompt', { imageUrl: 'https://img.example/mixed.png' })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    expect((out.value as { prompt: string }).prompt).toBe('只留文本')
  })

  it('fails when imageUrl is omitted and user messages have no image blocks', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const messages: Array<{ role: string; content: unknown[] } | undefined> = [
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
      { role: 'user', content: [{ type: 'text', text: 'no image here' }] },
    ]
    messages[5] = { role: 'user', content: [{ type: 'text', text: 'still none' }] }
    const agent = { session: { deriveMessages: () => messages } }
    const out = await call('image_to_prompt', {}, { agent })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('no image')
  })

  it('fails when a session image is present but the attachments service is missing', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'b'.repeat(64)}`),
      mediaType: 'image/png',
      bytes: 3,
      width: 1,
      height: 1,
    }
    const agent = {
      session: {
        deriveMessages: () => [{
          role: 'user',
          content: [{ type: 'image', attachment: ref }],
        }],
      },
    }
    const out = await call('image_to_prompt', {}, { agent })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('attachments service')
  })

  it('fails when imageUrl is omitted and the session has no user image', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('image_to_prompt', {})
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('no image')
  })

  it('rejects a local path imageUrl', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const out = await call('image_to_prompt', { imageUrl: '/tmp/cat.png' })
    expect(out.isError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(out.content.map(b => (b.type === 'text' ? b.text : '')).join('')).toContain('http(s) or data URL')
  })

  it('encodes the latest user session image as a data URL when imageUrl is omitted', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`),
      mediaType: 'image/png',
      bytes: 3,
      width: 1,
      height: 1,
    }
    class MemoryStore extends AttachmentStore {
      readonly imageLimits = {
        maxImageBytes: 16,
        maxImagesPerMessage: 2,
        maxMessageImageBytes: 16,
        maxImagePixels: 4,
        maxImageDimension: 64,
        mediaTypes: ['image/png'] as const,
      }
      async validateImage(_input: SaveImageAttachment): Promise<void> {}
      async saveImage(_input: SaveImageAttachment): Promise<ImageAttachmentRef> {
        throw new Error('unused')
      }
      async readImage(
        requested: ImageAttachmentRef,
        _signal?: AbortSignal,
      ): Promise<StoredImageAttachment> {
        return { data: new Uint8Array([1, 2, 3]), ref: requested }
      }
    }
    await ctx.plugin(MemoryStore)
    const fetchMock = vi.fn(async (_url: string | URL, _init?: RequestInit) => jsonResponse({
      choices: [{ message: { content: '附件提示词' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = {
      session: {
        deriveMessages: () => [{
          role: 'user',
          content: [{ type: 'image', attachment: ref }],
        }],
      },
    }
    const out = await call('image_to_prompt', {}, { agent })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    expect(out.value).toEqual({ imageUrl: 'session attachment', prompt: '附件提示词' })
    expect(out.concludesTurn).toBe(true)
    expect(out.meta).toEqual({ prompt: '附件提示词' })
    expect(JSON.stringify(out.meta)).not.toContain('data:')
    const body = requestBody(fetchMock)
    expect(body.messages[1]!.content[0]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,AQID' },
    })
  })

  it('persists only the prompt when the model passes a data URL as imageUrl', async () => {
    process.env[API_KEY_ENV] = 'sk-test'
    const fetchMock = vi.fn(async (_url: string | URL, _init?: RequestInit) => jsonResponse({
      choices: [{ message: { content: 'data URL 提示词' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const dataUrl = `data:image/png;base64,${'A'.repeat(4096)}`
    const out = await call('image_to_prompt', { imageUrl: dataUrl })
    expect(out.isError).toBe(false)
    if (out.isError) throw new Error('expected success')
    expect(out.value).toEqual({ imageUrl: 'data URL', prompt: 'data URL 提示词' })
    expect(out.meta).toEqual({ prompt: 'data URL 提示词' })
    expect(JSON.stringify(out.meta)).not.toContain('data:')
    expect(requestBody(fetchMock).messages[1]!.content[0]).toEqual({
      type: 'image_url',
      image_url: { url: dataUrl },
    })
  })

  it('classifies as concurrency-safe and presents calls and results', async () => {
    const tool = ctx.tools.get('image_to_prompt')

    expect(tool?.isConcurrencySafe?.({ imageUrl: 'x' })).toBe(true)
    expect(tool?.presentCall?.({ imageUrl: 'https://img.example/f.png' })).toEqual({
      card: 'generic',
      title: '图片反推',
      kind: 'other',
      rawInput: 'https://img.example/f.png',
    })
    expect(tool?.presentCall?.({ imageUrl: '' })).toEqual({
      card: 'generic',
      title: '图片反推',
      kind: 'other',
      rawInput: 'session attachment',
    })
    expect(tool?.presentCall?.({ imageUrl: 'data:image/png;base64,AAAA' })).toEqual({
      card: 'generic',
      title: '图片反推',
      kind: 'other',
      rawInput: 'data URL',
    })
    expect(tool?.presentResult?.({ imageUrl: 'https://img.example/f.png' }, {
      content: [],
      isError: false,
      meta: { prompt: '一只水墨锦鲤' },
    })).toEqual({
      card: 'generic',
      title: '图片反推结果',
      content: [{ type: 'text', text: '一只水墨锦鲤' }],
    })
    expect(tool?.presentResult?.({ imageUrl: 'https://img.example/f.png' }, {
      content: [],
      isError: false,
      meta: { prompt: '短提示词', imageUrl: `data:image/png;base64,${'A'.repeat(10_000)}` },
    })).toEqual({
      card: 'generic',
      title: '图片反推结果',
      content: [{ type: 'text', text: '短提示词' }],
    })
    expect(tool?.presentResult?.({ imageUrl: 'https://img.example/f.png' }, { content: [], isError: false })).toEqual({
      card: 'generic',
      title: '图片反推结果',
    })
    expect(tool?.presentResult?.({}, {
      content: [{ type: 'text', text: '来自 content 的提示词' }],
      isError: false,
    })).toEqual({
      card: 'generic',
      title: '图片反推结果',
      content: [{ type: 'text', text: '来自 content 的提示词' }],
    })
  })
})
