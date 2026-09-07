/**
 * Provider behavior against a stubbed `fetch`: URL claiming, the three-source
 * read, candidate download with its sniffing, the byte cap, and abort
 * pass-through. Also boots the plugin through a real Cordis composition so the
 * registration and its disposal are exercised.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import VideoResolveRuntime from '@deepseek-ai/dsh-video-resolve'
import * as DouyinPlugin from '@deepseek-ai/dsh-video-resolve-douyin'
import { DouyinVideoResolveProvider } from '../src/provider.ts'

const SHORT = 'https://v.douyin.com/iRxYzAb/'
const CANONICAL = 'https://www.douyin.com/video/7382000000000000000'
const PLAY = 'https://v3-web.douyinvod.com/aweme/v1/play/?video_id=v0300fg'
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 9, 9, 9, 9])

const PAGE = `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify({
  aweme_detail: {
    aweme_id: '7382000000000000000',
    desc: '黄昏街头',
    author: { nickname: '小明' },
    video: { play_addr: { url_list: [PLAY] } },
  },
})}</script></html>`

const provider = new DouyinVideoResolveProvider({ timeoutMs: 5_000 })

/** Build a Response-like object the provider's fetch path accepts. */
function reply(body: string | Uint8Array, init: { url?: string; type?: string; status?: number } = {}): Response {
  const bytes = typeof body === 'string' ? new Uint8Array(Buffer.from(body)) : body
  return {
    url: init.url ?? '',
    status: init.status ?? 200,
    headers: new Headers(init.type === undefined ? {} : { 'content-type': init.type }),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as Response
}

/** Route stubbed requests by URL prefix; unmatched URLs fail the test. */
function routes(table: Array<[RegExp, () => Response]>): ReturnType<typeof vi.fn> {
  return vi.fn(async (url: string) => {
    for (const [pattern, make] of table) if (pattern.test(url)) return make()
    throw new Error(`unexpected fetch: ${url}`)
  })
}

const happyPath: Array<[RegExp, () => Response]> = [
  [/^https:\/\/v\.douyin\.com/, () => reply(PAGE, { url: CANONICAL, type: 'text/html' })],
  [/aweme\/v1\/web\/aweme\/detail/, () => reply('{"status_code":2154}', { type: 'application/json' })],
  [/iesdouyin\.com\/share\/video/, () => reply(PAGE, { type: 'text/html' })],
  [/douyinvod\.com/, () => reply(MP4, { url: PLAY, type: 'video/mp4' })],
]

afterEach(() => { vi.unstubAllGlobals() })

describe('canResolve', () => {
  it.each([SHORT, CANONICAL, 'https://www.iesdouyin.com/share/video/7/'])('claims %s', (url) => {
    expect(provider.canResolve(url)).toBe(true)
  })

  it.each(['https://example.test/clip.mp4', 'not a url', 'ftp://douyin.com/a'])('declines %s', (url) => {
    expect(provider.canResolve(url)).toBe(false)
  })
})

describe('resolve', () => {
  it('follows the short link, reads the page, and downloads the ranked source', async () => {
    const fetchMock = routes(happyPath)
    vi.stubGlobal('fetch', fetchMock)

    const result = await provider.resolve({ url: SHORT, maxBytes: 1024 })

    expect(result.data).toEqual(MP4)
    expect(result.mediaType).toBe('video/mp4')
    expect(result.sourceId).toBe('7382000000000000000')
    expect(result.title).toBe('黄昏街头')
    expect(result.author).toBe('小明')
    expect(result.sourceVideoUrl).toBe(PLAY)
  })

  it('sends a Referer on the CDN download, which the vendor could not', async () => {
    const fetchMock = routes(happyPath)
    vi.stubGlobal('fetch', fetchMock)

    await provider.resolve({ url: SHORT, maxBytes: 1024 })

    const download = fetchMock.mock.calls.find(call => String(call[0]).includes('douyinvod.com'))
    expect((download?.[1] as { headers: Record<string, string> }).headers.referer).toBe(CANONICAL)
  })

  it('survives the detail endpoint refusing an unsigned request', async () => {
    const fetchMock = routes([
      [/^https:\/\/v\.douyin\.com/, () => reply(PAGE, { url: CANONICAL, type: 'text/html' })],
      [/aweme\/v1\/web\/aweme\/detail/, () => { throw new Error('403') }],
      [/iesdouyin\.com\/share\/video/, () => { throw new Error('timeout') }],
      [/douyinvod\.com/, () => reply(MP4, { url: PLAY, type: 'video/mp4' })],
    ])
    vi.stubGlobal('fetch', fetchMock)

    const result = await provider.resolve({ url: SHORT, maxBytes: 1024 })

    expect(result.data).toEqual(MP4)
  })

  it('fails with SOURCE_NOT_FOUND when the page carries no video', async () => {
    vi.stubGlobal('fetch', routes([
      [/./, () => reply('<html>私密作品</html>', { url: CANONICAL, type: 'text/html' })],
    ]))

    await expect(provider.resolve({ url: SHORT, maxBytes: 1024 }))
      .rejects.toMatchObject({ code: 'SOURCE_NOT_FOUND' })
  })

  it('fails with VIDEO_TOO_LARGE above the byte cap', async () => {
    vi.stubGlobal('fetch', routes(happyPath))

    await expect(provider.resolve({ url: SHORT, maxBytes: 4 }))
      .rejects.toMatchObject({ code: 'VIDEO_TOO_LARGE' })
  })

  it('fails with DOWNLOAD_FAILED when the CDN returns an HTML block page', async () => {
    vi.stubGlobal('fetch', routes([
      [/^https:\/\/v\.douyin\.com/, () => reply(PAGE, { url: CANONICAL, type: 'text/html' })],
      [/aweme\/v1\/web\/aweme\/detail/, () => reply('{}', { type: 'application/json' })],
      [/iesdouyin\.com\/share\/video/, () => reply(PAGE, { type: 'text/html' })],
      // A video content type over an HTML body is exactly the block-page shape.
      [/douyinvod\.com/, () => reply('<!DOCTYPE html><html>blocked</html>', { url: PLAY, type: 'video/mp4' })],
    ]))

    await expect(provider.resolve({ url: SHORT, maxBytes: 1024 }))
      .rejects.toMatchObject({ code: 'DOWNLOAD_FAILED' })
  })

  it('rejects a URL it does not own', async () => {
    await expect(provider.resolve({ url: 'https://example.test/clip.mp4', maxBytes: 1024 }))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_URL' })
  })

  it('rethrows a caller abort rather than reporting a platform failure', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn(async () => {
      controller.abort()
      const error = new Error('aborted')
      error.name = 'AbortError'
      throw error
    }))

    await expect(provider.resolve({ url: SHORT, maxBytes: 1024, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('plugin registration', () => {
  let ctx: Context

  beforeEach(async () => {
    ctx = new Context()
    await ctx.plugin(VideoResolveRuntime)
  })

  it('registers on ctx.videoResolve and retracts on disposal', async () => {
    const fiber = await ctx.plugin(DouyinPlugin, {})
    expect(ctx.videoResolve.canResolve(SHORT)).toBe(true)

    await fiber.dispose()

    expect(ctx.videoResolve.canResolve(SHORT)).toBe(false)
  })

  it('resolves end to end through the seam', async () => {
    vi.stubGlobal('fetch', routes(happyPath))
    const fiber = await ctx.plugin(DouyinPlugin, {})

    const result = await ctx.videoResolve.resolve({ url: SHORT, maxBytes: 1024 })

    expect(result.sourceId).toBe('7382000000000000000')
    await fiber.dispose()
  })
})
