/** WeCom application messages use the address-book UserID and never include credential values. */
import { describe, expect, it, vi } from 'vitest'
import type { ComplianceOverview } from '../src/overview.ts'
import {
  WECOM_DEFAULT_LABEL, WECOM_DEFAULT_USER_ENV, WECOM_DIRECTORY_FAILURE_TTL_MS, WECOM_DIRECTORY_TTL_MS,
  explainWeComFailure, readWeComCredentials, readWecomDirectory, repeatDecision, resolveWecomRecipients,
  sendWecomOverview, wecomOverviewText, WeComSendError, type WecomDirectoryCache,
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
    expect(explainWeComFailure(60020, 'not allow')).not.toContain('保持空白')
  })
})

describe('WeCom visible department', () => {
  const departments = [
    { id: 10, name: '温州包罗', parentid: 11 },
    { id: 11, name: '子部门', parentid: 10 },
    { id: 99, name: '其他部门', parentid: 1 },
    { id: 13, name: '孤儿', parentid: 1.5 },
    { id: 15, name: '无父级' },
    { id: 1.5, name: '温州包罗', parentid: 1 },
    { id: 12, name: '叶子', parentid: 11 },
  ]

  function route(mode: 'ok' | 'retry' | 'expired' | 'forbidden' | 'unreadable' | 'network' | 'member-forbidden'): typeof fetch {
    let lists = 0
    return async (input) => {
      if (mode === 'network') throw new TypeError('network down')
      const url = new URL(requestUrl(input))
      if (url.pathname.endsWith('/user/list') || url.pathname.endsWith('/user/get')) {
        throw new Error('detail read')
      }
      if (url.pathname.endsWith('/gettoken')) return json({ errcode: 0, access_token: 'token-fixture', expires_in: 7200 })
      if (url.pathname.endsWith('/department/list')) {
        lists += 1
        if (mode === 'expired' && lists === 1) return json({ errcode: 42001, errmsg: 'expired' })
        if (mode === 'retry') return json({ errcode: 42001, errmsg: 'expired' })
        if (mode === 'forbidden') return json({ errcode: 60011, errmsg: 'no privilege' })
        if (mode === 'unreadable') return new Response('nope', { headers: { 'content-type': 'text/plain' } })
        return json({ errcode: 0, department: departments })
      }
      if (!url.pathname.endsWith('/user/simplelist')) return json({ errcode: 1, errmsg: 'other' })
      expect(url.searchParams.get('fetch_child')).toBe('0')
      const id = url.searchParams.get('department_id')
      expect(id === '10' || id === '11' || id === '12').toBe(true)
      if (mode === 'member-forbidden') return json({ errcode: 48002, errmsg: 'api forbidden' })
      if (id === '10') {
        return json({
          errcode: 0,
          userlist: [
            { userid: 'member-a', name: '成员甲', mobile: '13800000000', email: 'a@example.test', avatar: 'http://avatar.test/a' },
            { userid: '何盈快', name: '何盈快' },
            { userid: 'member-a', name: '重复' },
            { userid: 'member-b', name: '  ' },
            { userid: 'member-c' },
          ],
        })
      }
      return json({ errcode: 0 })
    }
  }

  it('keeps name and userid from the visible department and its listed children', async () => {
    const cache: WecomDirectoryCache = {}
    const fetchImpl = vi.fn(route('ok'))
    const read = await readWecomDirectory({
      corpId: corp, secret, departmentName: ' 温州包罗 ', fetch: fetchImpl, now: 0, cache,
    })
    expect(read).toEqual({
      ok: true,
      members: [
        { userId: 'member-a', label: '成员甲' },
        { userId: 'member-b', label: 'member-b' },
        { userId: 'member-c', label: 'member-c' },
      ],
    })
    expect(JSON.stringify(read)).not.toContain('13800000000')
    expect(JSON.stringify(read)).not.toContain('avatar')
    expect(JSON.stringify(read)).not.toContain(secret)
    const paths = fetchImpl.mock.calls.map(call => new URL(requestUrl(call[0] as URL)).pathname)
    expect(paths).toEqual([
      '/cgi-bin/gettoken', '/cgi-bin/department/list',
      '/cgi-bin/user/simplelist', '/cgi-bin/user/simplelist', '/cgi-bin/user/simplelist',
    ])
    await readWecomDirectory({ corpId: corp, secret, departmentName: '温州包罗', fetch: fetchImpl, now: WECOM_DIRECTORY_TTL_MS - 1, cache })
    expect(fetchImpl).toHaveBeenCalledTimes(5)
    await readWecomDirectory({ corpId: corp, secret, departmentName: '温州包罗', fetch: fetchImpl, now: WECOM_DIRECTORY_TTL_MS, cache })
    expect(pathsFrom(fetchImpl).filter(path => path.endsWith('/gettoken'))).toHaveLength(1)
  })

  it('blocks a missing, repeated, forbidden, or unreadable department without a detail read', async () => {
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '', fetch: vi.fn(), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'unavailable' })
    const missing = vi.fn(route('ok'))
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '不存在', fetch: missing, now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'forbidden' })
    expect(pathsFrom(missing).some(path => path.endsWith('/user/simplelist'))).toBe(false)
    const repeated = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(requestUrl(input))
      if (url.pathname.endsWith('/gettoken')) return json({ errcode: 0, access_token: 'token-fixture', expires_in: 10 })
      return json({ errcode: 0, department: [{ id: 10, name: '温州包罗' }, { id: 12, name: '温州包罗' }] })
    })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗', fetch: repeated, now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'forbidden' })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗', fetch: vi.fn(route('forbidden')), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'forbidden' })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗', fetch: vi.fn(route('member-forbidden')), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'forbidden' })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗', fetch: vi.fn(route('unreadable')), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'unavailable' })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗', fetch: vi.fn(route('network')), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'network' })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗',
      fetch: vi.fn(async () => json({ errcode: 'bad' })), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'unavailable' })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗',
      fetch: vi.fn(async () => json({})), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'unavailable' })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗',
      fetch: vi.fn(async () => json({ errcode: 45009, errmsg: 'freq' })), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'unavailable' })
  })

  it('refreshes an expired token once and does not loop', async () => {
    const refreshed = vi.fn(route('expired'))
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗', fetch: refreshed, now: 0, cache: {},
    })).resolves.toMatchObject({ ok: true })
    expect(pathsFrom(refreshed).filter(path => path.endsWith('/gettoken'))).toHaveLength(2)
    const stuck = vi.fn(route('retry'))
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗', fetch: stuck, now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'unavailable' })
    expect(pathsFrom(stuck).filter(path => path.endsWith('/department/list'))).toHaveLength(2)
  })

  it('refetches after a short token and after the failure cache expires', async () => {
    const short = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(requestUrl(input))
      if (url.pathname.endsWith('/gettoken')) return json({ errcode: 0, access_token: 'token-fixture', expires_in: 10 })
      if (url.pathname.endsWith('/department/list')) return json({ errcode: 0, department: [{ id: 10, name: '温州包罗' }] })
      return json({ errcode: 0, userlist: [{ userid: 'member-a', name: '成员甲' }] })
    })
    const cache: WecomDirectoryCache = { blocked: { at: 0, departmentName: '其他', block: 'network' } }
    await readWecomDirectory({ corpId: corp, secret, departmentName: '温州包罗', fetch: short, now: 0, cache })
    await readWecomDirectory({ corpId: corp, secret, departmentName: '温州包罗', fetch: short, now: WECOM_DIRECTORY_TTL_MS, cache })
    expect(pathsFrom(short).filter(path => path.endsWith('/gettoken'))).toHaveLength(2)
    const refused = vi.fn(async () => json({ errcode: 60020, errmsg: 'not allow' }))
    const failures: WecomDirectoryCache = {}
    await readWecomDirectory({ corpId: corp, secret, departmentName: '温州包罗', fetch: refused, now: 0, cache: failures })
    await readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗', fetch: refused, now: WECOM_DIRECTORY_FAILURE_TTL_MS, cache: failures,
    })
    expect(refused).toHaveBeenCalledTimes(2)
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗',
      fetch: vi.fn(async () => json({ errcode: 0, access_token: '' })), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'unavailable' })
    await expect(readWecomDirectory({
      corpId: corp, secret, departmentName: '温州包罗',
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(requestUrl(input))
        if (url.pathname.endsWith('/gettoken')) return json({ errcode: 0, access_token: 'token-fixture', expires_in: 7200 })
        return json({ errcode: 0 })
      }), now: 0, cache: {},
    })).resolves.toEqual({ ok: false, block: 'forbidden' })
  })
})

function pathsFrom(fetchImpl: ReturnType<typeof vi.fn>): string[] {
  return fetchImpl.mock.calls.map(call => new URL(requestUrl(call[0] as URL)).pathname)
}
