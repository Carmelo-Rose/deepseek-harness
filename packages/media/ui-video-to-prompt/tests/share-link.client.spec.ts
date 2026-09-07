import { describe, expect, it } from 'vitest'
import { extractShareUrl } from '../src/client/share-link.ts'

describe('extractShareUrl', () => {
  it('keeps only the address out of a Douyin share line', () => {
    const pasted = '3.58 :7pm 11/16 I@I.VY SYZ:/ 谁能拒绝在这种氛围下听这首《Past lives 》呢？'
      + '   https://v.douyin.com/bNVnPiXfrJg/ 复制此链接，打开Dou音搜索，直接观看视频！'

    expect(extractShareUrl(pasted)).toBe('https://v.douyin.com/bNVnPiXfrJg/')
  })

  it('passes a bare URL through unchanged', () => {
    expect(extractShareUrl('https://cdn.example.com/clip.mp4')).toBe('https://cdn.example.com/clip.mp4')
  })

  it('stops at CJK punctuation pressed straight against the address', () => {
    expect(extractShareUrl('链接是 http://example.com/v/1，复制打开')).toBe('http://example.com/v/1')
  })

  it('drops sentence punctuation that trails the address', () => {
    expect(extractShareUrl('见 https://example.com/a.mp4.')).toBe('https://example.com/a.mp4')
  })

  it('returns empty when the text carries no http(s) address', () => {
    expect(extractShareUrl('抖音口令 8.42 复制打开抖音')).toBe('')
  })
})
