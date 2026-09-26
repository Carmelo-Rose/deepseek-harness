// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  dewuResultCardModel,
  parseDewuResultMeta,
  parseDewuResultMetaFromText,
} from '../src/client/result-card-model.ts'

const META = {
  kind: 'dewu-sourcing-results' as const,
  elapsedMs: 15_000,
  reportPath: '/tmp/run/report.csv',
  counts: { ok: 2, dup: 1, error: 1 },
  rows: [
    {
      id: '1',
      title: '无同款帽',
      status: 'ok' as const,
      url: 'https://detail.1688.com/offer/1.html',
      thumb: '/tmp/run/images/1.jpg',
    },
    {
      id: '2',
      title: '有同款鞋',
      status: 'dup' as const,
      url: 'https://detail.1688.com/offer/2.html',
    },
    {
      id: '3',
      title: '异常款',
      status: 'error' as const,
      url: 'https://detail.1688.com/offer/3.html',
      reason: '匹配超时',
    },
  ],
}

describe('parseDewuResultMeta', () => {
  it('accepts a well-formed envelope and drops malformed rows', () => {
    const parsed = parseDewuResultMeta({
      ...META,
      rows: [...META.rows, { id: '', title: 'bad', status: 'ok', url: 'https://detail.1688.com/offer/x.html' }],
    })
    expect(parsed?.counts).toEqual(META.counts)
    expect(parsed?.rows).toHaveLength(3)
    expect(parsed?.rows[2]?.reason).toBe('匹配超时')
  })

  it('rejects a foreign or incomplete envelope', () => {
    expect(parseDewuResultMeta({ kind: 'other' })).toBeNull()
    expect(parseDewuResultMeta({ ...META, elapsedMs: -1 })).toBeNull()
    expect(parseDewuResultMeta({ ...META, reportPath: '' })).toBeNull()
  })
})

describe('parseDewuResultMetaFromText', () => {
  it('reads the trailing Host trailer and ignores the human body', () => {
    const text = [
      '筛款完成：✅ 无同款 2 / ⚠️ 有同款 1 / ❌ 筛选异常 1',
      `<!--dsh-dewu-result:${JSON.stringify(META)}-->`,
    ].join('\n')
    expect(parseDewuResultMetaFromText(text)).toEqual(META)
  })

  it('returns null when the trailer is missing or corrupt', () => {
    expect(parseDewuResultMetaFromText('筛款完成')).toBeNull()
    expect(parseDewuResultMetaFromText('<!--dsh-dewu-result:{not-json}-->')).toBeNull()
  })
})

describe('dewuResultCardModel', () => {
  it('exposes a ready model when the settled block carries the trailer', () => {
    const text = `ok\n<!--dsh-dewu-result:${JSON.stringify(META)}-->`
    const model = dewuResultCardModel({
      kind: 'result',
      content: [{ type: 'text', text }],
      isError: false,
      meta: {},
    } as never)
    expect(model.state).toBe('ready')
    expect(model.result?.counts.ok).toBe(2)
  })

  it('falls back for non-Dewu job_output text', () => {
    const model = dewuResultCardModel({
      kind: 'result',
      content: [{ type: 'text', text: 'bash finished\n[status: completed]' }],
      isError: false,
      meta: {},
    } as never)
    expect(model.state).toBe('fallback')
    expect(model.fallbackText).toContain('bash finished')
  })

  it('reports running for a dispatched call polling a Dewu sourcing job', () => {
    const model = dewuResultCardModel({
      phase: 'start',
      argsRaw: JSON.stringify({ job_id: 'dewu-sourcing-1' }),
    } as never)
    expect(model.state).toBe('running')
  })

  it('reports running-other for a dispatched call polling some other job kind', () => {
    const model = dewuResultCardModel({
      phase: 'start',
      argsRaw: JSON.stringify({ job_id: 'bash-3' }),
    } as never)
    expect(model.state).toBe('running-other')
  })

  it('reports running-other while a call is still preparing (arguments not yet known)', () => {
    const model = dewuResultCardModel({ phase: 'preparing' } as never)
    expect(model.state).toBe('running-other')
  })

  it('reports running-other for malformed poll arguments', () => {
    const model = dewuResultCardModel({ phase: 'start', argsRaw: '{not-json}' } as never)
    expect(model.state).toBe('running-other')
  })
})
