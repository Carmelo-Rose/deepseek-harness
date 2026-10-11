import { describe, expect, it } from 'vitest'
import {
  DESCRIPTION_LIMIT, NAME_LIMIT, PAGE_LIMIT, TITLE_LIMIT, decodeScreenshot, insertScreenshot, renderIssueBody,
  sanitizeDescription, sanitizeName, sanitizePage, sanitizeTitle,
} from '../src/text.ts'

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00])
const webp = Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])

describe('request text', () => {
  it('collapses a title onto one line and refuses an empty or oversized title', () => {
    expect(sanitizeTitle('  hello\nthere \u0000 ')).toBe('hello there')
    expect(sanitizeTitle('   \n')).toBeUndefined()
    expect(sanitizeTitle('a'.repeat(TITLE_LIMIT + 1))).toBeUndefined()
    expect(sanitizeTitle('a'.repeat(TITLE_LIMIT))).toBe('a'.repeat(TITLE_LIMIT))
  })

  it('keeps description newlines and drops other controls', () => {
    expect(sanitizeDescription('one\r\ntwo\u0000')).toBe('one\ntwo')
    expect(sanitizeDescription(' \n ')).toBeUndefined()
    expect(sanitizeDescription('a'.repeat(DESCRIPTION_LIMIT + 1))).toBeUndefined()
  })

  it('shortens a submitter name and drops controls', () => {
    expect(sanitizeName(' Ada\u0007 ')).toBe('Ada')
    expect(sanitizeName('n'.repeat(NAME_LIMIT + 5))).toBe('n'.repeat(NAME_LIMIT))
    expect(sanitizeName('   ')).toBe('')
  })

  it('drops the query and a token before recording the page', () => {
    expect(sanitizePage('/chat?token=secret')).toBe('/chat')
    expect(sanitizePage('/chat#part')).toBe('/chat')
    expect(sanitizePage('token=secret')).toBe('/')
    expect(sanitizePage('')).toBe('/')
    expect(sanitizePage(`/${'p'.repeat(PAGE_LIMIT)}`)).toBe(`/${'p'.repeat(PAGE_LIMIT - 1)}`)
  })

  it('accepts png, jpeg, and webp bytes and rejects everything else', () => {
    expect(decodeScreenshot('image/png', png.toString('base64'), png.length)?.mediaType).toBe('image/png')
    expect(decodeScreenshot('image/jpeg', jpeg.toString('base64'), jpeg.length)?.mediaType).toBe('image/jpeg')
    expect(decodeScreenshot('image/webp', webp.toString('base64'), webp.length)?.mediaType).toBe('image/webp')
    expect(decodeScreenshot('image/jpeg', png.toString('base64'), png.length)).toBeUndefined()
    expect(decodeScreenshot('image/gif', png.toString('base64'), png.length)).toBeUndefined()
    expect(decodeScreenshot('image/png', '****', 8)).toBeUndefined()
    expect(decodeScreenshot('image/png', 'abc', 8)).toBeUndefined()
    expect(decodeScreenshot('image/png', '', 8)).toBeUndefined()
    expect(decodeScreenshot('image/png', png.toString('base64'), png.length - 1)).toBeUndefined()
    const riff = Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x58, 0x58, 0x58, 0x58])
    expect(decodeScreenshot('image/webp', riff.toString('base64'), riff.length)).toBeUndefined()
  })

  it('writes Chinese metadata and names the submitter from whichever part arrived', () => {
    const body = renderIssueBody({
      description: '请加一个导出',
      submitterName: 'ada',
      submitterDisplayName: 'Ada',
      submittedAt: '2026-10-11T00:00:00.000Z',
      page: '/chat',
    })
    expect(body).toBe('请加一个导出\n\n---\n提交人：Ada（ada）\n时间：2026-10-11T00:00:00.000Z\n页面：/chat\n')
    expect(renderIssueBody({ ...fields(), submitterName: '', submitterDisplayName: 'Ada' })).toContain('提交人：Ada\n')
    expect(renderIssueBody({ ...fields(), submitterName: 'ada', submitterDisplayName: '' })).toContain('提交人：ada\n')
    expect(renderIssueBody({ ...fields(), submitterName: '', submitterDisplayName: '' })).toContain('提交人：未知\n')
  })

  it('inserts a screenshot ahead of the metadata, or at the end when the marker is absent', () => {
    const body = renderIssueBody(fields())
    expect(insertScreenshot(body, 'https://github.com/user-attachments/assets/abc')).toContain(
      '![screenshot](https://github.com/user-attachments/assets/abc)\n\n---\n提交人：',
    )
    expect(insertScreenshot('plain', 'https://github.com/user-attachments/assets/abc')).toBe(
      'plain\n\n![screenshot](https://github.com/user-attachments/assets/abc)\n',
    )
  })
})

function fields() {
  return {
    description: 'text',
    submitterName: 'ada',
    submitterDisplayName: 'Ada',
    submittedAt: '2026-10-11T00:00:00.000Z',
    page: '/chat',
  }
}
