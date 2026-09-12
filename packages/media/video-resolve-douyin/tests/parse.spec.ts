/**
 * Page-shape contract for the Douyin resolver: the three embedded-JSON shapes
 * Douyin ships, candidate collection, and the ranking that makes the chosen
 * source the watermark-free one. Fixture-driven, no network.
 */
import { describe, expect, it } from 'vitest'
import {
  DOUYIN_VIDEO_HOST_SUFFIXES,
  buildDouyinPageData,
  collectVideoCandidates,
  decodeHtmlEntities,
  extractBalancedJson,
  extractDouyinAwemeId,
  hasVideoMagicBytes,
  isAllowedHost,
  isLikelyDouyinVideoUrl,
  isProbableVideoResponse,
  normalizeEscapedUrl,
  normalizeRemoteUrl,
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
    const html = '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{"a":1}</script>'
    expect(parseDouyinHtmlJson(html)).toEqual([{ a: 1 }])
  })

  it('reads a bare window._ROUTER_DATA assignment', () => {
    const html = 'window._ROUTER_DATA = {"loaderData":{"video":{"id":"7"}}};</script>'
    expect(parseDouyinHtmlJson(html)).toEqual([{ loaderData: { video: { id: '7' } } }])
  })

  it('decodes HTML entities inside an embedded payload', () => {
    const html = '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{&quot;desc&quot;:&quot;标题&quot;}</script>'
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

  it('accepts a body with magic bytes under a generic content type without a matching extension', () => {
    expect(isProbableVideoResponse('application/octet-stream', 'https://x.test/stream', mp4)).toBe(true)
  })

  it('accepts a body by URL extension when the content type and bytes are unhelpful', () => {
    const notMedia = new Uint8Array(Buffer.from('empty response'))
    expect(isProbableVideoResponse('text/plain', 'https://x.test/clip.mp4', notMedia)).toBe(true)
    expect(isProbableVideoResponse('text/plain', 'https://x.test/clip.bin', notMedia)).toBe(false)
  })

  it('rejects a body that is too short to be a container', () => {
    expect(hasVideoMagicBytes(new Uint8Array([1, 2, 3]))).toBe(false)
  })
})

describe('edge coverage for pure helpers', () => {
  it('matches an exact suffix and a subdomain suffix in isAllowedHost', () => {
    expect(isAllowedHost('douyin.com', DOUYIN_VIDEO_HOST_SUFFIXES)).toBe(true)
    expect(isAllowedHost('www.douyin.com', DOUYIN_VIDEO_HOST_SUFFIXES)).toBe(true)
    expect(isAllowedHost('douyinevil.test', DOUYIN_VIDEO_HOST_SUFFIXES)).toBe(false)
  })

  it('normalizes empty and non-URL input', () => {
    expect(normalizeRemoteUrl('')).toBe('')
    expect(normalizeRemoteUrl(undefined)).toBe('')
    expect(normalizeRemoteUrl('ftp://douyin.com/a')).toBe('')
    expect(normalizeRemoteUrl('\n  https://v.douyin.com/x \n')).toBe('https://v.douyin.com/x')
  })

  it('decodes html entities and empty values', () => {
    expect(normalizeEscapedUrl(undefined)).toBe('')
    expect(decodeHtmlEntities(undefined)).toBe('')
    expect(decodeHtmlEntities('a&#x4E2D;b&#20013;c&session&#39;s')).toBe('a中b中c&session\'s')
  })

  it('returns empty for a non-URL aweme extraction input', () => {
    expect(extractDouyinAwemeId(undefined)).toBe('')
    expect(extractDouyinAwemeId('no id here')).toBe('')
  })

  it('balances an array literal and rejects an unbalanced object', () => {
    const text = 'x = [1, {"a": "]"}, 3] tail'
    expect(extractBalancedJson(text, text.indexOf('['))).toBe('[1, {"a": "]"}, 3]')
    expect(extractBalancedJson('x = {"a": 1', 4)).toBe('')
  })

  it('skips a window marker with no assignment or a scalar value', () => {
    expect(parseDouyinHtmlJson('window._ROUTER_DATA')).toEqual([])
    expect(parseDouyinHtmlJson('window._ROUTER_DATA = 42;')).toEqual([])
    expect(parseDouyinHtmlJson('<script id="RENDER_DATA"></script>')).toEqual([])
    expect(parseDouyinHtmlJson('')).toEqual([])
  })

  it('tolerates a percent-encoded payload that does not decode', () => {
    expect(parseDouyinHtmlJson('<script id="RENDER_DATA">%zz</script>')).toEqual([])
  })

  it('rejects a malformed and a non-http video URL in isLikelyDouyinVideoUrl', () => {
    expect(isLikelyDouyinVideoUrl('not a url')).toBe(false)
    expect(isLikelyDouyinVideoUrl('ftp://v.douyinvod.com/x.mp4')).toBe(false)
  })

  it('accumulates every secondary rank in scoreVideoCandidate', () => {
    expect(scoreVideoCandidate('http://x.test/a.mp4?mime_type=video&b=1', 'play_addr.bit_rate.download_addr')).toBe(210)
  })

  it('collects nothing for a null node and ignores empty candidate URLs at ranking', () => {
    const out: VideoCandidate[] = []
    collectVideoCandidates(null, out)
    expect(out).toEqual([])
    expect(rankVideoCandidates([{ url: '', source: 'html', score: 1 }])).toEqual([])
  })

  it('walks an array item while searching for the aweme object', () => {
    const data = buildDouyinPageData({ objects: [[{ video: { cover: 'x' } }]], html: '', awemeId: '' })
    expect(data.candidates).toEqual([])
  })

  it('finds the aweme object by any of its identity subfields', () => {
    const byDesc = buildDouyinPageData({ objects: [{ video: {}, desc: '标题' }], html: '', awemeId: '' })
    expect(byDesc.title).toBe('标题')
    const byAuthor = buildDouyinPageData({ objects: [{ video: {}, author: { nickname: '甲' } }], html: '', awemeId: '' })
    expect(byAuthor.author).toBe('甲')
    const byShare = buildDouyinPageData({ objects: [{ video: {}, share_info: { share_title: '乙' } }], html: '', awemeId: '' })
    expect(byShare.title).toBe('乙')
    const neither = buildDouyinPageData({ objects: [{ video: {} }], html: '', awemeId: '' })
    expect(neither.candidates).toEqual([])
  })

  it('infers mov and mkv media types from the URL', () => {
    expect(normalizeVideoContentType('', 'https://x.test/a.mov')).toBe('video/quicktime')
    expect(normalizeVideoContentType('', 'https://x.test/a.mkv')).toBe('video/x-matroska')
  })

  it('skips unusable cover URLs and falls back to the next, or to empty', () => {
    const usable = buildDouyinPageData({ objects: [{ video: { cover: { url_list: ['not-a-url', PLAY] } }, desc: 't' }], html: '', awemeId: '' })
    expect(usable.coverUrl).toBe(PLAY)
    const noList = buildDouyinPageData({ objects: [{ video: { cover: { thumb: 'x' } }, desc: 't' }], html: '', awemeId: '' })
    expect(noList.coverUrl).toBe('')
  })

  it('lifts a title found at a nested object depth', () => {
    const data = buildDouyinPageData({ objects: [{ deep: { desc: '深层标题' } }], html: '', awemeId: '' })
    expect(data.title).toBe('深层标题')
  })

  it('uses a plain string video cover directly', () => {
    const data = buildDouyinPageData({ objects: [{ video: { cover: PLAY }, desc: 't' }], html: '', awemeId: '' })
    expect(data.coverUrl).toBe(PLAY)
  })

  it('skips non-object values while scanning for a nested string', () => {
    const data = buildDouyinPageData({ objects: [null, 42, { video: {}, desc: '最后一段' }], html: '', awemeId: '' })
    expect(data.title).toBe('最后一段')
  })

  it('recognizes a Matroska/WebM container signature', () => {
    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
    expect(hasVideoMagicBytes(webm)).toBe(true)
    expect(isProbableVideoResponse('application/octet-stream', 'https://x.test/a', webm)).toBe(true)
  })
})
