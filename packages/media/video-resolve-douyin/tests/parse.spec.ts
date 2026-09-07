/**
 * Page-shape contract for the Douyin resolver: the three embedded-JSON shapes
 * Douyin ships, candidate collection, and the ranking that makes the chosen
 * source the watermark-free one. Fixture-driven, no network.
 */
import { describe, expect, it } from 'vitest'
import {
  buildDouyinPageData,
  collectVideoCandidates,
  extractBalancedJson,
  extractDouyinAwemeId,
  hasVideoMagicBytes,
  isLikelyDouyinVideoUrl,
  isProbableVideoResponse,
  normalizeEscapedUrl,
  normalizeVideoContentType,
  parseDouyinHtmlJson,
  rankVideoCandidates,
  scoreVideoCandidate,
  type VideoCandidate,
} from '../src/parse.ts'

const PLAY = 'https://v3-web.douyinvod.com/aweme/v1/play/?video_id=v0300fg&ratio=720p'
const PLAY_WM = 'https://v3-web.douyinvod.com/aweme/v1/playwm/?video_id=v0300fg&ratio=720p'

describe('extractDouyinAwemeId', () => {
  it.each([
    ['https://www.douyin.com/video/7382000000000000000', '7382000000000000000'],
    ['https://www.douyin.com/note/7382000000000000001', '7382000000000000001'],
    ['https://www.douyin.com/?modal_id=7382000000000000002', '7382000000000000002'],
    ['https://www.iesdouyin.com/share/video/7382000000000000003/?region=CN', '7382000000000000003'],
  ])('reads the id from %s', (url, expected) => {
    expect(extractDouyinAwemeId(url)).toBe(expected)
  })

  it('falls back to a text scan when the value is not a URL', () => {
    expect(extractDouyinAwemeId('{"aweme_id":"7382000000000000004"}')).toBe('7382000000000000004')
  })

  it('returns empty for a short link that has not been followed yet', () => {
    expect(extractDouyinAwemeId('https://v.douyin.com/iRxYzAb/')).toBe('')
  })
})

describe('parseDouyinHtmlJson', () => {
  it('reads the percent-encoded RENDER_DATA script', () => {
    const payload = encodeURIComponent(JSON.stringify({ aweme_detail: { aweme_id: '1' } }))
    const objects = parseDouyinHtmlJson(`<script id="RENDER_DATA" type="application/json">${payload}</script>`)
    expect(objects).toEqual([{ aweme_detail: { aweme_id: '1' } }])
  })

  it('reads the plain __UNIVERSAL_DATA_FOR_REHYDRATION__ script', () => {
    const html = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{"a":1}</script>`
    expect(parseDouyinHtmlJson(html)).toEqual([{ a: 1 }])
  })

  it('reads a bare window._ROUTER_DATA assignment', () => {
    const html = 'window._ROUTER_DATA = {"loaderData":{"video":{"id":"7"}}};</script>'
    expect(parseDouyinHtmlJson(html)).toEqual([{ loaderData: { video: { id: '7' } } }])
  })

  it('decodes HTML entities inside an embedded payload', () => {
    const html = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{&quot;desc&quot;:&quot;标题&quot;}</script>`
    expect(parseDouyinHtmlJson(html)).toEqual([{ desc: '标题' }])
  })

  it('skips an unparseable payload instead of throwing', () => {
    expect(parseDouyinHtmlJson('<script id="RENDER_DATA">not json</script>')).toEqual([])
  })
})

describe('extractBalancedJson', () => {
  it('stops at the matching brace, ignoring braces inside strings', () => {
    const text = 'x = {"a":"}{","b":[1,2]} tail'
    expect(extractBalancedJson(text, text.indexOf('{'))).toBe('{"a":"}{","b":[1,2]}')
  })

  it('respects backslash escapes inside strings', () => {
    const text = 'x = {"a":"\\"}"} tail'
    expect(JSON.parse(extractBalancedJson(text, text.indexOf('{')))).toEqual({ a: '"}' })
  })

  it('returns empty when no literal starts there', () => {
    expect(extractBalancedJson('x = 42', 4)).toBe('')
  })
})

describe('candidate collection and ranking', () => {
  it('scores a play_addr entry above a loose HTML match', () => {
    expect(scoreVideoCandidate(PLAY, 'aweme_detail.video.play_addr'))
      .toBeGreaterThan(scoreVideoCandidate(PLAY, 'html'))
  })

  it('ranks the watermark-free source above the watermarked one', () => {
    const ranked = rankVideoCandidates([
      { url: PLAY_WM, source: 'video.play_addr', score: scoreVideoCandidate(PLAY_WM, 'video.play_addr') },
      { url: PLAY, source: 'video.play_addr', score: scoreVideoCandidate(PLAY, 'video.play_addr') },
    ])
    expect(ranked[0]?.url).toBe(PLAY)
  })

  it('pushes an m3u8 manifest to the bottom', () => {
    const manifest = 'https://v3-web.douyinvod.com/video/tos/playlist.m3u8'
    expect(scoreVideoCandidate(manifest, 'video.play_addr')).toBeLessThan(scoreVideoCandidate(PLAY, 'html'))
  })

  it('collects a url_list entry under its owning JSON path, and dedupes at ranking', () => {
    const out: VideoCandidate[] = []
    collectVideoCandidates({ video: { play_addr: { url_list: [PLAY] } } }, out)
    // Two raw hits by design: the url_list node records the entry under the
    // owning path, and the recursive walk finds the same string one level
    // deeper. Only the first carries the `play_addr` score, and ranking keeps it.
    expect(out.map(candidate => candidate.source))
      .toEqual(['video.play_addr', 'video.play_addr.url_list.0'])

    const ranked = rankVideoCandidates(out)
    expect(ranked).toHaveLength(1)
    expect(ranked[0]?.source).toBe('video.play_addr')
  })

  it('deduplicates one URL to its best score', () => {
    const ranked = rankVideoCandidates([
      { url: PLAY, source: 'html', score: 1 },
      { url: PLAY, source: 'video.play_addr', score: 99 },
    ])
    expect(ranked).toHaveLength(1)
    expect(ranked[0]?.score).toBe(99)
  })

  it('rejects a non-Douyin host', () => {
    expect(isLikelyDouyinVideoUrl('https://evil.test/aweme/v1/play/?video_id=x')).toBe(false)
    expect(isLikelyDouyinVideoUrl(PLAY)).toBe(true)
  })

  it('unescapes URLs the way Douyin embeds them', () => {
    expect(normalizeEscapedUrl('https:\\u002F\\u002Fv3.douyinvod.com\\u002Fa?b=1\\u0026c=2'))
      .toBe('https://v3.douyinvod.com/a?b=1&c=2')
  })
})

describe('buildDouyinPageData', () => {
  const objects = [{
    aweme_detail: {
      aweme_id: '7382000000000000000',
      desc: '黄昏街头转头',
      author: { nickname: '小明' },
      video: {
        play_addr: { url_list: [PLAY] },
        cover: { url_list: ['https://p3.douyinpic.com/cover.jpeg'] },
      },
    },
  }]

  it('lifts title, author, cover and the ranked candidate', () => {
    const data = buildDouyinPageData({ objects, html: '', awemeId: '7382000000000000000' })
    expect(data.title).toBe('黄昏街头转头')
    expect(data.author).toBe('小明')
    expect(data.coverUrl).toBe('https://p3.douyinpic.com/cover.jpeg')
    expect(data.candidates[0]?.url).toBe(PLAY)
  })

  it('falls back to the HTML scan when no payload parsed', () => {
    const data = buildDouyinPageData({ objects: [], html: `see ${PLAY} here`, awemeId: '' })
    expect(data.candidates[0]?.url).toBe(PLAY)
    expect(data.candidates[0]?.source).toBe('html')
  })

  it('yields no candidates for an image-only post', () => {
    const imagesOnly = [{ aweme_detail: { aweme_id: '1', images: [{ url_list: ['https://p3.douyinpic.com/a.jpeg'] }] } }]
    expect(buildDouyinPageData({ objects: imagesOnly, html: '', awemeId: '1' }).candidates).toEqual([])
  })
})

describe('response sniffing', () => {
  const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])

  it('accepts an ISO-BMFF body even when the content type is generic', () => {
    expect(hasVideoMagicBytes(mp4)).toBe(true)
    expect(isProbableVideoResponse('application/octet-stream', 'https://x.test/a', mp4)).toBe(true)
  })

  it('rejects an HTML error page served with a video content type', () => {
    const html = new Uint8Array(Buffer.from('<!DOCTYPE html><html>blocked</html>'))
    expect(isProbableVideoResponse('video/mp4', 'https://x.test/a.mp4', html)).toBe(false)
  })

  it('rejects a JSON error body', () => {
    const json = new Uint8Array(Buffer.from('{"status_code":2154}'))
    expect(isProbableVideoResponse('application/json', 'https://x.test/a', json)).toBe(false)
  })

  it('infers the media type from the URL when the header is unhelpful', () => {
    expect(normalizeVideoContentType('application/octet-stream', 'https://x.test/a.webm')).toBe('video/webm')
    expect(normalizeVideoContentType('video/mp4; charset=utf-8', 'https://x.test/a')).toBe('video/mp4')
    expect(normalizeVideoContentType('', 'https://x.test/a')).toBe('video/mp4')
  })
})
