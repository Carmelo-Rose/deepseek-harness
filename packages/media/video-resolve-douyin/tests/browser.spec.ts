import { Buffer } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'
import { VideoResolveError } from '@deepseek-ai/dsh-video-resolve'
import {
  DouyinVideoResolveProvider, observePayloads, resolveThroughBrowser,
  type BrowserFetchResponseLike, type BrowserLauncher, type BrowserPageLike, type BrowserResponseLike,
} from '@deepseek-ai/dsh-video-resolve-douyin'

const LIMITS = {
  timeoutMs: 5_000,
  settleMs: 0,
  headless: true,
  channel: 'chrome',
}

const SHARE = 'https://v.douyin.com/bNVnPiXfrJg/'
const LANDED = 'https://www.douyin.com/video/7110422749088156943?previous_page=web_code_link'
const PLAY_URL = 'https://v95-web.douyinvod.com/video/tos/cn/tos-cn-ve-15/945acc/?a=6383&br=1612'

/** An MP4 header: `isProbableVideoResponse` sniffs the `ftyp` box, not the header. */
function mp4Bytes(size = 64): Uint8Array {
  const bytes = new Uint8Array(size)
  bytes.set([0x00, 0x00, 0x00, 0x20], 0)
  bytes.set([...Buffer.from('ftypisom', 'ascii')], 4)
  return bytes
}

/** The signed detail payload a real page fetches for itself. */
function detailBody(): string {
  return JSON.stringify({
    aweme_detail: {
      aweme_id: '7110422749088156943',
      desc: '谁能拒绝这首《Past lives》呢',
      author: { nickname: '旅行家的车库' },
      video: { play_addr: { url_list: [PLAY_URL] } },
      share_info: { share_title: '分享标题' },
    },
  })
}

/** One scripted response the fake page replays to its observer. */
interface ScriptedResponse {
  url: string
  contentType: string
  body: string
}

/** Build a launcher whose page replays `responses` and whose fetch returns `download`. */
function fakeLauncher(options: {
  responses: readonly ScriptedResponse[]
  download?: (url: string) => BrowserFetchResponseLike
  domSources?: readonly string[]
  onGet?: (url: string, headers: Record<string, string>) => void
  closed?: { value: boolean }
}): BrowserLauncher {
  const download = options.download ?? (() => ({
    status: () => 200,
    headers: () => ({ 'content-type': 'video/mp4' }),
    body: async () => Buffer.from(mp4Bytes()),
  }))
  return async () => ({
    newContext: async () => ({
      newPage: async (): Promise<BrowserPageLike> => {
        let handler: ((response: BrowserResponseLike) => void) | undefined
        return {
          on: (_event, next) => { handler = next },
          goto: async () => {
            for (const scripted of options.responses) {
              handler?.({
                url: () => scripted.url,
                headers: () => ({ 'content-type': scripted.contentType }),
                text: async () => scripted.body,
              })
            }
            // The observer reads bodies asynchronously; let those settle.
            await Promise.resolve()
            return undefined
          },
          waitForTimeout: async () => undefined,
          url: () => LANDED,
          evaluate: async () => options.domSources ?? [],
        }
      },
      request: {
        get: async (url: string, init: { headers: Record<string, string>; timeout: number }) => {
          options.onGet?.(url, init.headers)
          return download(url)
        },
      },
    }),
    close: async () => {
      if (options.closed !== undefined) options.closed.value = true
    },
  })
}

/**
 * A page that only records the response handler `observePayloads` installs; the
 * resolver-facing page surface has no other member the observer can reach.
 */
function pageRecordingObserver(into: (next: (response: BrowserResponseLike) => void) => void): BrowserPageLike {
  return {
    on: (_event, next) => { into(next) },
    goto: async () => { throw new Error('observePayloads never navigates') },
    waitForTimeout: async () => { throw new Error('observePayloads never waits') },
    url: () => { throw new Error('observePayloads never reads the page URL') },
    evaluate: async () => { throw new Error('observePayloads never evaluates a script') },
  }
}

describe('observePayloads', () => {
  it('keeps parseable JSON payloads and skips bodies that are not payloads', async () => {
    let handler: ((response: BrowserResponseLike) => void) | undefined
    const page = pageRecordingObserver((next) => { handler = next })
    const observed = observePayloads(page)

    handler?.({ url: () => 'a', headers: () => ({ 'content-type': 'application/json' }), text: async () => '{"a":1}' })
    handler?.({ url: () => 'b', headers: () => ({ 'content-type': 'image/png' }), text: async () => 'ignored' })
    handler?.({ url: () => 'c', headers: () => ({ 'content-type': 'text/html' }), text: async () => 'not json' })
    handler?.({ url: () => 'd', headers: () => ({ 'content-type': 'application/json' }), text: async () => '' })
    await Promise.resolve()
    await Promise.resolve()

    expect(observed.objects).toEqual([{ a: 1 }])
    // The unparseable HTML body still reaches the last-resort URL scan.
    expect(observed.text).toContain('not json')
    expect(observed.text).not.toContain('ignored')
  })

  it('survives a response whose body can no longer be read', async () => {
    let handler: ((response: BrowserResponseLike) => void) | undefined
    const page = pageRecordingObserver((next) => { handler = next })
    const observed = observePayloads(page)

    handler?.({
      url: () => 'gone',
      headers: () => ({ 'content-type': 'application/json' }),
      text: async () => { throw new Error('body already consumed') },
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(observed.objects).toEqual([])
  })
})

describe('resolveThroughBrowser', () => {
  it('reads the signed payload the page fetched and downloads through the same context', async () => {
    const seen: Array<{ url: string; referer: string }> = []
    const resolved = await resolveThroughBrowser(
      { url: SHARE, maxBytes: 1_000_000 },
      LIMITS,
      fakeLauncher({
        responses: [{
          url: 'https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=7110422749088156943',
          contentType: 'application/json; charset=utf-8',
          body: detailBody(),
        }],
        onGet: (url, headers) => { seen.push({ url, referer: headers.referer ?? '' }) },
      }),
    )

    expect(resolved.sourceVideoUrl).toBe(PLAY_URL)
    expect(resolved.mediaType).toBe('video/mp4')
    expect(resolved.sourceId).toBe('7110422749088156943')
    expect(resolved.title).toBe('谁能拒绝这首《Past lives》呢')
    expect(resolved.author).toBe('旅行家的车库')
    // The CDN keys off the platform's own Referer, which is why the download
    // rides the browser context rather than a bare fetch.
    expect(seen).toEqual([{ url: PLAY_URL, referer: LANDED }])
  })

  it('accepts a source the player committed to the DOM when no payload carried one', async () => {
    const resolved = await resolveThroughBrowser(
      { url: SHARE, maxBytes: 1_000_000 },
      LIMITS,
      fakeLauncher({ responses: [], domSources: [PLAY_URL] }),
    )

    expect(resolved.sourceVideoUrl).toBe(PLAY_URL)
    expect(resolved.title).toBe('')
  })

  it('reports SOURCE_NOT_FOUND when the page exposed nothing', async () => {
    await expect(resolveThroughBrowser(
      { url: SHARE, maxBytes: 1_000_000 },
      LIMITS,
      fakeLauncher({ responses: [{ url: 'x', contentType: 'application/json', body: '{"ok":true}' }] }),
    )).rejects.toMatchObject({ code: 'SOURCE_NOT_FOUND' })
  })

  it('refuses a source over the caller ceiling rather than truncating it', async () => {
    await expect(resolveThroughBrowser(
      { url: SHARE, maxBytes: 32 },
      LIMITS,
      fakeLauncher({
        responses: [{ url: 'detail', contentType: 'application/json', body: detailBody() }],
        download: () => ({
          status: () => 200,
          headers: () => ({ 'content-type': 'video/mp4' }),
          body: async () => Buffer.from(mp4Bytes(512)),
        }),
      }),
    )).rejects.toMatchObject({ code: 'VIDEO_TOO_LARGE' })
  })

  it('rejects an interstitial served with a video content type', async () => {
    await expect(resolveThroughBrowser(
      { url: SHARE, maxBytes: 1_000_000 },
      LIMITS,
      fakeLauncher({
        responses: [{ url: 'detail', contentType: 'application/json', body: detailBody() }],
        download: () => ({
          status: () => 200,
          headers: () => ({ 'content-type': 'video/mp4' }),
          body: async () => Buffer.from('<!doctype html><html>verify</html>', 'utf8'),
        }),
      }),
    )).rejects.toMatchObject({ code: 'DOWNLOAD_FAILED' })
  })

  it('closes the browser even when the visit fails', async () => {
    const closed = { value: false }
    await expect(resolveThroughBrowser(
      { url: SHARE, maxBytes: 1_000_000 },
      LIMITS,
      fakeLauncher({ responses: [], closed }),
    )).rejects.toBeInstanceOf(VideoResolveError)

    expect(closed.value).toBe(true)
  })
})

describe('DouyinVideoResolveProvider browser path', () => {
  const limits = { timeoutMs: 5_000, browser: { ...LIMITS, enabled: true } }

  it('resolves through the browser without touching the network', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    try {
      const provider = new DouyinVideoResolveProvider(limits, fakeLauncher({
        responses: [{ url: 'detail', contentType: 'application/json', body: detailBody() }],
      }))

      const resolved = await provider.resolve({ url: SHARE, maxBytes: 1_000_000 })

      expect(resolved.sourceVideoUrl).toBe(PLAY_URL)
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reports a browser that cannot launch inside the fallback failure', async () => {
    // Douyin serves the page read nothing, so the fallback fails too — and the
    // message has to say which of the two paths the deployment should fix.
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html></html>', {
      headers: { 'content-type': 'text/html' },
    })))
    try {
      const provider = new DouyinVideoResolveProvider(limits, async () => {
        throw new Error("Executable doesn't exist at chrome.exe")
      })
      const messageMatcher: unknown = expect.stringContaining("Browser attempt: Executable doesn't exist")

      await expect(provider.resolve({ url: SHARE, maxBytes: 1_000_000 })).rejects.toMatchObject({
        code: 'SOURCE_NOT_FOUND',
        message: messageMatcher,
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not repeat the visit through the page read when the post is unavailable', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    try {
      const provider = new DouyinVideoResolveProvider(limits, fakeLauncher({ responses: [] }))

      await expect(provider.resolve({ url: SHARE, maxBytes: 1_000_000 }))
        .rejects.toMatchObject({ code: 'SOURCE_NOT_FOUND' })
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('skips the browser entirely when the composition turned it off', async () => {
    const launch = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html></html>', {
      headers: { 'content-type': 'text/html' },
    })))
    try {
      const provider = new DouyinVideoResolveProvider(
        { timeoutMs: 5_000, browser: { ...LIMITS, enabled: false } },
        launch,
      )

      await expect(provider.resolve({ url: SHARE, maxBytes: 1_000_000 }))
        .rejects.toMatchObject({ code: 'SOURCE_NOT_FOUND' })
      expect(launch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
