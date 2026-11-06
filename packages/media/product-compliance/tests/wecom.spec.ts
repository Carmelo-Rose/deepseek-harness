/** WeCom application messages use the address-book UserID and never include credential values. */
import { describe, expect, it, vi } from 'vitest'
import type { ComplianceOverview } from '../src/overview.ts'
import {
  WECOM_DEFAULT_LABEL, WECOM_DEFAULT_USER_ENV, explainWeComFailure, readWeComCredentials, repeatDecision,
  resolveWecomRecipients, sendWecomOverview, wecomOverviewText, WeComSendError,
} from '../src/wecom.ts'

const corp = ['fixture', 'corp'].join('-')
const secret = ['fixture', 'secret'].join('-')
const names = { corpIdEnv: 'CORP_ENV', secretEnv: 'SECRET_ENV' }

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function overview(summary = '发现其他品牌'): ComplianceOverview {
  return {
    fix: 1, confirm: 2, unchecked: 3, products: [],
    priority: [{ productId: 'p' as ComplianceOverview['priority'][number]['productId'], productName: '帽子', findingId: 'f', kind: 'fix', summary }],
  }
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
}

describe('WeCom recipient configuration', () => {
  it('keeps 何盈快 as a label and reads the UserID only from the environment', () => {
    expect(resolveWecomRecipients([], { [WECOM_DEFAULT_USER_ENV]: '  member-a  ' })).toEqual([{ label: WECOM_DEFAULT_LABEL, userId: 'member-a' }])
    expect(resolveWecomRecipients([{ label: WECOM_DEFAULT_LABEL, userId: '' }], { [WECOM_DEFAULT_USER_ENV]: 'member-a' }))
      .toEqual([{ label: WECOM_DEFAULT_LABEL, userId: '' }])
    expect(resolveWecomRecipients([], {})).toEqual([{ label: WECOM_DEFAULT_LABEL, userId: '' }])
    expect(readWeComCredentials(names, { CORP_ENV: ` ${corp} `, SECRET_ENV: secret })).toEqual({ corpId: corp, secret })
    expect(readWeComCredentials(names, { CORP_ENV: corp })).toBeUndefined()
    expect(readWeComCredentials(names, { SECRET_ENV: '  ' })).toBeUndefined()
    expect(repeatDecision(undefined, false)).toBe('send')
    expect(repeatDecision(1, false)).toBe('confirm')
    expect(repeatDecision(1, true)).toBe('send')
  })

  it('rejects a blank id and a display name before any request', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const input = { agentId: 1000009, corpId: corp, secret, label: WECOM_DEFAULT_LABEL, png: new Uint8Array([1]),
      excel: new Uint8Array([2]), excelName: 'report.xlsx', text: '概览', recentSends: [], now: 1_000, fetch: fetchImpl }
    await expect(sendWecomOverview({ ...input, userId: '  ' })).rejects.toMatchObject({ reason: 'missing-userid' })
    await expect(sendWecomOverview({ ...input, userId: WECOM_DEFAULT_LABEL })).rejects.toMatchObject({ reason: 'display-name' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('stops at the per-member limit before calling WeCom', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const now = 10_000
    const recent = Array.from({ length: 28 }, () => now)
    await expect(sendWecomOverview({
      agentId: 1000009, corpId: corp, secret, userId: 'member-a', label: '成员', png: new Uint8Array([1]),
      excel: new Uint8Array([2]), excelName: 'report.xlsx', text: '概览', recentSends: recent, now, fetch: fetchImpl,
    })).rejects.toMatchObject({ reason: 'rate-limited' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('WeCom message send', () => {
  it('sends the overview image, then the KPI text, then the Excel file to the UserID', async () => {
    const calls: Array<{ url: string; body: string | undefined }> = []
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = requestUrl(input)
      const body = typeof init?.body === 'string' ? init.body : undefined
      calls.push({ url, body })
      if (url.includes('/cgi-bin/gettoken')) return json({ errcode: 0, access_token: 'token-fixture', expires_in: 10, extra: true })
      if (url.includes('/cgi-bin/media/upload')) return json({ errcode: 0, media_id: url.includes('type=image') ? 'media-image' : 'media-file' })
      return json({ errcode: 0, errmsg: 'ok', invaliduser: '' })
    }
    const sent = await sendWecomOverview({
      agentId: 1000009, corpId: corp, secret, userId: 'member-a', label: WECOM_DEFAULT_LABEL, png: new Uint8Array([1, 2]),
      excel: new Uint8Array([3]), excelName: '商品违禁检测.xlsx', text: wecomOverviewText(overview()), recentSends: [1], now: 70_000, fetch: fetchImpl,
    })
    expect(sent.messages.map(message => message.msgtype)).toEqual(['image', 'text', 'file'])
    expect(sent.messages.every(message => message.touser === 'member-a' && message.agentid === 1000009)).toBe(true)
    expect(sent.sentAt).toEqual([70_000, 70_000, 70_000])
    const payloads = calls.flatMap(call => call.body ?? [])
    expect(payloads.join('\n')).not.toContain(corp)
    expect(payloads.join('\n')).not.toContain(secret)
    expect(payloads.join('\n')).not.toContain(WECOM_DEFAULT_LABEL)
    expect(calls.map(call => call.url).some(url => url.includes('type=image'))).toBe(true)
    expect(calls.map(call => call.url).some(url => url.includes('type=file'))).toBe(true)
    expect(calls[0]?.url).toContain('/cgi-bin/gettoken')
  })

  it('surfaces invalid users, unreadable responses, and credential failures', async () => {
    const send = (handler: typeof fetch) => sendWecomOverview({
      agentId: 1000009, corpId: corp, secret, userId: 'member-a', label: '成员', png: new Uint8Array([1]),
      excel: new Uint8Array([2]), excelName: 'a.xlsx', text: '概览', recentSends: [], now: 1, fetch: handler,
    })
    await expect(send(async () => new Response('not-json'))).rejects.toMatchObject({ reason: 'wecom-rejected' })
    await expect(send(async () => json([]))).rejects.toMatchObject({ reason: 'wecom-rejected' })
    await expect(send(async () => json({}))).rejects.toMatchObject({ reason: 'wecom-rejected' })
    await expect(send(async () => json({ errmsg: '' }))).rejects.toMatchObject({ reason: 'wecom-rejected' })
    await expect(send(async () => json({ errcode: 40014, errmsg: 'invalid' }))).rejects.toMatchObject({ reason: 'wecom-rejected', wecomCode: 40014 })
    await expect(send(async () => json({ errcode: 0, access_token: '' }))).rejects.toMatchObject({ reason: 'wecom-rejected' })
    await expect(send(async input => json(requestUrl(input).includes('upload')
      ? { errcode: 45009, errmsg: 'api freq out of limit' } : { errcode: 0, access_token: 'token-fixture' })))
      .rejects.toMatchObject({ wecomCode: 45009 })
    await expect(send(async (input) => {
      const url = requestUrl(input)
      if (url.includes('gettoken')) return json({ errcode: 0, access_token: 'token-fixture' })
      if (url.includes('upload')) return json({ errcode: 0, media_id: 'media' })
      return json({ errcode: 0, invaliduser: 'member-a' })
    })).rejects.toMatchObject({ wecomCode: 81013, wecomError: 'invaliduser:member-a' })
    await expect(send(async (input) => {
      const url = requestUrl(input)
      if (url.includes('gettoken')) return json({ errcode: 0, access_token: 'token-fixture' })
      if (url.includes('upload')) return json({ errcode: 0, media_id: 'media' })
      return json({ errcode: 81013, errmsg: 'invaliduser' })
    })).rejects.toBeInstanceOf(WeComSendError)
  })

  it('explains the operator-facing WeCom codes and shortens a long overview', () => {
    expect(explainWeComFailure(40014, 'bad')).toContain('40014')
    expect(explainWeComFailure(41001, undefined)).toContain('41001')
    expect(explainWeComFailure(42001, '')).toContain('42001')
    expect(explainWeComFailure(45009, 'limit')).toContain('30')
    expect(explainWeComFailure(81013, 'invaliduser:member-a')).toContain('可见范围')
    expect(explainWeComFailure(undefined, 'invaliduser:member-a')).toContain('可见范围')
    expect(explainWeComFailure(60011, 'no privilege')).toContain('无权')
    expect(explainWeComFailure(60020, 'not allow')).toContain('可信 IP')
    expect(explainWeComFailure(undefined, undefined)).toBe('企业微信没有接受这次发送')
    expect(explainWeComFailure(1, 'other')).toContain('other')
    const sample = overview()
    const long = { ...sample, priority: Array.from({ length: 8 }, (_, index) => ({ ...sample.priority[0]!, findingId: `f${index}`, summary: '字'.repeat(300) })) }
    const text = wecomOverviewText(long)
    expect(text.endsWith('…')).toBe(true)
    expect(text.length).toBeLessThanOrEqual(2000)
    expect(wecomOverviewText(overview())).toContain('要改 1')
  })
})
