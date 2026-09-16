import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  instructionWithFocus,
  requestReversePrompt,
  resolveReversePromptApiKey,
  type ReversePromptRequest,
} from '@deepseek-ai/dsh-prompt-reverse'

const KEY_ENV = 'PROMPT_REVERSE_TEST_KEY'
const BASE_URL = 'https://omni.example/v1'

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(process.env, KEY_ENV)
})

const jsonResponse = (value: unknown): Response =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })

/** A minimal request whose media part is the asserted marker. */
function request(overrides: Partial<ReversePromptRequest> = {}): ReversePromptRequest {
  return {
    baseUrl: BASE_URL,
    apiKey: 'key',
    model: 'model-1',
    maxTokens: 16,
    toolName: 'probe_tool',
    vendorLabel: 'probe',
    instruction: 'instruction',
    mediaUrl: 'https://cdn.example/clip.mp4',
    userContent: (url) => [{ type: 'media_url', media_url: { url } }],
    signal: new AbortController().signal,
    ...overrides,
  }
}

/** The parsed request body of the first `fetch` call. */
function bodyOf(fetchMock: ReturnType<typeof vi.fn>): {
  model: string
  max_tokens: number
  messages: { role: string; content: unknown }[]
} {
  return JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as never
}

describe('instructionWithFocus', () => {
  it('returns the base instruction unchanged when focus is absent', () => {
    expect(instructionWithFocus('base')).toBe('base')
  })

  it('returns the base instruction unchanged when focus is empty', () => {
    expect(instructionWithFocus('base', '')).toBe('base')
  })

  it('appends the 特别侧重 suffix when focus is non-empty', () => {
    expect(instructionWithFocus('base', '光影')).toBe('base\n特别侧重：光影')
  })
})

describe('resolveReversePromptApiKey', () => {
  it('prefers a non-empty literal apiKey over the environment', () => {
    process.env[KEY_ENV] = 'from-env'
    expect(resolveReversePromptApiKey({ apiKey: 'literal', apiKeyEnv: KEY_ENV }, 'probe_tool', 'probe'))
      .toBe('literal')
  })

  it('falls back to a non-empty environment variable when apiKey is absent', () => {
    process.env[KEY_ENV] = 'from-env'
    expect(resolveReversePromptApiKey({ apiKeyEnv: KEY_ENV }, 'probe_tool', 'probe')).toBe('from-env')
  })

  it('falls back to the environment when apiKey is an explicit empty string', () => {
    process.env[KEY_ENV] = 'from-env'
    expect(resolveReversePromptApiKey({ apiKey: '', apiKeyEnv: KEY_ENV }, 'probe_tool', 'probe'))
      .toBe('from-env')
  })

  it('names the tool, the missing label, and the variable when no credential resolves', () => {
    expect(() => resolveReversePromptApiKey({ apiKeyEnv: KEY_ENV }, 'probe_tool', 'probe'))
      .toThrowError(`probe_tool: missing probe API key (set ${KEY_ENV})`)
  })

  it('rejects an empty environment variable', () => {
    process.env[KEY_ENV] = ''
    expect(() => resolveReversePromptApiKey({ apiKeyEnv: KEY_ENV }, 'probe_tool', 'probe')).toThrowError()
  })
})

describe('requestReversePrompt request', () => {
  it('posts to /chat/completions with the bearer token, system instruction, and media part', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      choices: [{ message: { content: 'answer' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(requestReversePrompt(request())).resolves.toBe('answer')

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE_URL}/chat/completions`)
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(init.headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer key' })
    expect(bodyOf(fetchMock)).toEqual({
      model: 'model-1',
      max_tokens: 16,
      messages: [
        { role: 'system', content: 'instruction' },
        { role: 'user', content: [{ type: 'media_url', media_url: { url: 'https://cdn.example/clip.mp4' } }] },
      ],
    })
  })

  it('tolerates trailing slashes on baseUrl', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'a' } }] }))
    vi.stubGlobal('fetch', fetchMock)

    await requestReversePrompt(request({ baseUrl: 'https://omni.example/v1///' }))
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://omni.example/v1/chat/completions')
  })

  it('passes the signal through', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'a' } }] }))
    vi.stubGlobal('fetch', fetchMock)

    await requestReversePrompt(request({ signal: controller.signal }))
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal).toBe(controller.signal)
  })

  it('builds the media part from mediaUrl through the caller factory', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'a' } }] }))
    vi.stubGlobal('fetch', fetchMock)

    await requestReversePrompt(request({
      mediaUrl: 'data:video/mp4;base64,AAAA',
      userContent: (url) => [{ type: 'video_url', video_url: { url } }, { type: 'text', text: 'focus' }],
    }))
    expect(bodyOf(fetchMock).messages[1]?.content).toEqual([
      { type: 'video_url', video_url: { url: 'data:video/mp4;base64,AAAA' } },
      { type: 'text', text: 'focus' },
    ])
  })
})

describe('requestReversePrompt decoding', () => {
  const withBody = (value: unknown): ReturnType<typeof vi.fn> => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(value))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('trims a string completion', async () => {
    withBody({ choices: [{ message: { content: '  spaced  ' } }] })
    await expect(requestReversePrompt(request())).resolves.toBe('spaced')
  })

  it('joins the text parts of an array completion and trims the outer whitespace', async () => {
    withBody({
      choices: [{
        message: {
          content: [
            { type: 'text', text: ' one ' },
            { type: 'image_url', text: 'ignored' },
            { type: 'text', text: ' two' },
          ],
        },
      }],
    })
    // Parts concatenate with no separator; only the joined ends are trimmed.
    await expect(requestReversePrompt(request())).resolves.toBe('one  two')
  })

  it('treats an empty text-part array as an empty completion', async () => {
    withBody({ choices: [{ message: { content: [] } }] })
    await expect(requestReversePrompt(request())).rejects
      .toThrowError('probe_tool: probe API returned an empty completion')
  })

  it('treats all-non-text parts as an empty completion', async () => {
    withBody({ choices: [{ message: { content: [{ type: 'image_url', text: 'x' }] } }] })
    await expect(requestReversePrompt(request())).rejects
      .toThrowError('probe_tool: probe API returned an empty completion')
  })

  it('treats an absent first choice as an empty completion', async () => {
    withBody({ choices: [] })
    await expect(requestReversePrompt(request())).rejects
      .toThrowError('probe_tool: probe API returned an empty completion')
  })
})

describe('requestReversePrompt failures', () => {
  it('names the tool and vendor when the request itself fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('socket')))
    await expect(requestReversePrompt(request())).rejects
      .toThrowError('probe_tool: probe API request failed: TypeError: socket')
  })

  it('rethrows an abort from the request unchanged', async () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abort))
    await expect(requestReversePrompt(request())).rejects.toBe(abort)
  })

  it('includes the status and a truncated body for a non-2xx response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('nope', { status: 429 })))
    await expect(requestReversePrompt(request())).rejects
      .toThrowError('probe_tool: probe API 429: nope')
  })

  it('caps the reported body at 400 characters', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('x'.repeat(500), { status: 500 })))
    await expect(requestReversePrompt(request())).rejects
      .toThrowError(`probe_tool: probe API 500: ${'x'.repeat(400)}`)
  })

  it('keeps the HTTP status when the failure body cannot be read', async () => {
    const response = new Response(null, { status: 502 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    await expect(requestReversePrompt(request())).rejects
      .toThrowError('probe_tool: probe API 502: ')
  })

  it('does not rewrite an abort raised while reading the failure body', async () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    const response = { ok: false, status: 500, text: () => Promise.reject(abort) } as unknown as Response
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    await expect(requestReversePrompt(request())).rejects.toBe(abort)
  })

  it('swallows a non-abort failure while reading the failure body and keeps the status', async () => {
    const response = {
      ok: false,
      status: 503,
      text: () => Promise.reject(new TypeError('stream torn')),
    } as unknown as Response
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    await expect(requestReversePrompt(request())).rejects.toThrowError('probe_tool: probe API 503: ')
  })

  it('reports an invalid-JSON body as unprocessable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{not json', { status: 200 })))
    await expect(requestReversePrompt(request())).rejects
      .toThrowError(/^probe_tool: probe API returned an unprocessable response body: /)
  })

  it('rethrows an abort raised while decoding the body', async () => {
    const abort = new Error('aborted')
    abort.name = 'AbortError'
    const response = { ok: true, json: () => Promise.reject(abort) } as unknown as Response
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    await expect(requestReversePrompt(request())).rejects.toBe(abort)
  })

  it('reports a schema-invalid envelope as an unprocessable response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ choices: 'nope' })))
    await expect(requestReversePrompt(request())).rejects
      .toThrowError(/^probe_tool: probe API returned an unprocessable response: /)
  })
})
