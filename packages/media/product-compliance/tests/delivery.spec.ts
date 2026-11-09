/** Share grants and the WeCom ledger fail loudly and record a send only after it succeeds. */
import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceReport, ComplianceReportId } from '../src/types.ts'
import {
  ComplianceDeliveryError, decideReportAccess, deliverWecomReport, forwardOptionsFor, grantReportShare,
  listGrantedReports, loadForwardOptions, readGrantedReport, type DeliverySettings, type DeliveryStore,
} from '../src/delivery.ts'
import {
  WECOM_DIRECTORY_FAILURE_TTL_MS, WECOM_DIRECTORY_TTL_MS,
  type WecomDirectoryCache,
} from '../src/wecom.ts'

const reportId = '11111111-1111-4111-8111-111111111111' as ComplianceReportId

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function report(): ComplianceReport {
  return {
    version: 1, id: reportId, owner: 'owner-session' as SessionId, createdAt: 1, updatedAt: 2,
    rulesVersion: 'rules', model: 'test', state: 'completed', products: [],
  }
}

function settings(extra: Partial<DeliverySettings> = {}): DeliverySettings {
  return {
    wecomAgentId: 1000009, wecomCorpIdEnv: 'CORP_ENV', wecomSecretEnv: 'SECRET_ENV',
    wecomRecipients: [{ label: '成员', userId: 'member-a' }], wecomDepartmentName: '温州包罗',
    wecomDemo: false, wecomDemoRecipients: [],
    shareRecipients: [{ accountId: 'acct-1', label: '账号' }],
    ...extra,
  }
}

function store(seed?: { share?: boolean; send?: boolean; delivery?: { recipient: string; fromName?: string } }): DeliveryStore {
  const shares = new Map<string, { reportId: string; accountId: string; ownerSessionId: string; grantedAt: number }>()
  const sends = new Map<string, { reportId: string; userId: string; sentAt: number }>()
  const deliveries = new Map<string, {
    reportId: string
    recipient: string
    fromName: string
    fromDisplayName: string
    receivedAt: number
  }>()
  if (seed?.share === true) shares.set(`${reportId}\tacct-1`, { reportId, accountId: 'acct-1', ownerSessionId: 'owner-session', grantedAt: 5 })
  if (seed?.send === true) sends.set(`${reportId}\tmember-a`, { reportId, userId: 'member-a', sentAt: 9 })
  if (seed?.delivery !== undefined) {
    deliveries.set(reportId, {
      reportId, recipient: seed.delivery.recipient, fromName: seed.delivery.fromName ?? 'sender',
      fromDisplayName: '', receivedAt: 6,
    })
  }
  return {
    share: key => shares.get(key),
    putShare: async (key, value) => { shares.set(key, value) },
    shares: () => shares.values(),
    send: key => sends.get(key),
    putSend: async (key, value) => { sends.set(key, value) },
    delivery: key => deliveries.get(key),
    putDelivery: async (key, value) => { deliveries.set(key, value) },
    deliveries: () => deliveries.values(),
  }
}

describe('report access', () => {
  it('allows the owning Session and a granted signed-in account', () => {
    const grants = [{ accountId: 'acct-1' }]
    expect(decideReportAccess({ ownerSessionId: 'owner', callerSessionId: 'owner', callerAccountId: undefined, grants })).toEqual({ ok: true })
    expect(decideReportAccess({ ownerSessionId: 'owner', callerSessionId: 'other', callerAccountId: undefined, grants })).toEqual({ ok: false, reason: 'sign-in-required' })
    expect(decideReportAccess({ ownerSessionId: 'owner', callerSessionId: 'other', callerAccountId: '', grants })).toEqual({ ok: false, reason: 'sign-in-required' })
    expect(decideReportAccess({ ownerSessionId: 'owner', callerSessionId: 'other', callerAccountId: 'acct-1', grants })).toEqual({ ok: true })
    expect(decideReportAccess({ ownerSessionId: 'owner', callerSessionId: 'other', callerAccountId: 'acct-2', grants })).toEqual({ ok: false, reason: 'not-shared' })
    expect(decideReportAccess({
      ownerSessionId: 'owner', callerSessionId: 'owner', callerAccountId: 'acct-1', grants,
      deliveredTo: 'alice', gatewayUser: 'alice',
    })).toEqual({ ok: true })
    expect(decideReportAccess({
      ownerSessionId: 'owner', callerSessionId: 'owner', callerAccountId: 'acct-1', grants,
      deliveredTo: 'alice', gatewayUser: 'mallory',
    })).toEqual({ ok: false, reason: 'not-shared' })
    expect(decideReportAccess({
      ownerSessionId: 'owner', callerSessionId: 'owner', callerAccountId: 'acct-1', grants,
      deliveredTo: 'alice',
    })).toEqual({ ok: false, reason: 'not-shared' })
  })

  it('reads a granted report and skips grants the caller does not hold', async () => {
    const saved = report()
    const memory = store({ share: true })
    await expect(readGrantedReport({ report: undefined, callerSessionId: 'other' as SessionId, callerAccountId: 'acct-1', store: memory }))
      .rejects.toMatchObject({ reason: 'not-shared' })
    await expect(readGrantedReport({ report: saved, callerSessionId: 'other' as SessionId, callerAccountId: undefined, store: memory }))
      .rejects.toMatchObject({ reason: 'sign-in-required' })
    await expect(readGrantedReport({ report: saved, callerSessionId: 'other' as SessionId, callerAccountId: 'acct-2', store: memory }))
      .rejects.toMatchObject({ reason: 'not-shared' })
    await expect(readGrantedReport({ report: saved, callerSessionId: 'owner-session' as SessionId, callerAccountId: undefined, store: memory }))
      .resolves.toBe(saved)
    await expect(readGrantedReport({ report: saved, callerSessionId: 'other' as SessionId, callerAccountId: 'acct-1', store: memory }))
      .resolves.toBe(saved)
    const copied = store({ share: true, delivery: { recipient: 'alice' } })
    await expect(readGrantedReport({
      report: saved, callerSessionId: 'owner-session' as SessionId, callerAccountId: 'acct-1', gatewayUser: 'mallory', store: copied,
    })).rejects.toMatchObject({ reason: 'not-shared' })
    await expect(readGrantedReport({
      report: saved, callerSessionId: 'owner-session' as SessionId, callerAccountId: 'acct-1', store: copied,
    })).rejects.toMatchObject({ reason: 'not-shared' })
    await expect(readGrantedReport({
      report: saved, callerSessionId: 'other' as SessionId, callerAccountId: undefined, gatewayUser: 'alice', store: copied,
    })).resolves.toBe(saved)
    const received = await listGrantedReports({
      callerAccountId: undefined, gatewayUser: 'alice', store: copied, load: async id => id === reportId ? saved : undefined,
    })
    expect(received.map(item => item.reportId)).toEqual([reportId])
    const both = await listGrantedReports({
      callerAccountId: 'acct-1', gatewayUser: 'alice', store: copied, load: async id => id === reportId ? saved : undefined,
    })
    expect(both.map(item => item.reportId)).toEqual([reportId])
    const otherLogin = await listGrantedReports({
      callerAccountId: 'acct-2', gatewayUser: 'mallory', store: copied, load: async id => id === reportId ? saved : undefined,
    })
    expect(otherLogin).toEqual([])
    const listings = await listGrantedReports({
      callerAccountId: 'acct-1', store: memory, load: async id => id === reportId ? saved : undefined,
    })
    expect(listings).toEqual([{ reportId, ownerSessionId: 'owner-session', updatedAt: 2, fix: 0, confirm: 0, unchecked: 0 }])
    const skipped = store()
    await skipped.putShare('missing\tacct-1', { reportId: 'missing', accountId: 'acct-1', ownerSessionId: 'owner-session', grantedAt: 1 })
    await skipped.putShare(`${reportId}\tacct-2`, { reportId, accountId: 'acct-2', ownerSessionId: 'owner-session', grantedAt: 1 })
    await expect(listGrantedReports({ callerAccountId: 'acct-1', store: skipped, load: async () => undefined })).resolves.toEqual([])
    await expect(listGrantedReports({ callerAccountId: undefined, store: memory, load: async () => saved })).resolves.toEqual([])
    await expect(listGrantedReports({ callerAccountId: '', store: memory, load: async () => saved })).resolves.toEqual([])
  })
})

describe('WeCom delivery ledger', () => {
  it('refuses an unknown member, a repeat, a missing credential, and an overlapping send', async () => {
    const saved = report()
    const memory = store()
    const history = new Map<string, number[]>()
    const env = { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }
    const directory: WecomDirectoryCache = {
      fresh: { at: 10, departmentName: '温州包罗', members: [{ userId: 'member-a', label: '成员' }] },
    }
    const base = {
      report: saved, settings: settings(), store: memory, env, history, fetch: vi.fn<typeof fetch>(), now: 10, directory,
    }
    await expect(deliverWecomReport({ ...base, userId: 'missing', confirmRepeat: false })).rejects.toMatchObject({
      reason: 'unknown-recipient', message: 'WeCom UserID is not in the visible department',
    })
    await expect(deliverWecomReport({
      ...base, userId: 'missing', confirmRepeat: false, env: {}, directory: {},
    })).rejects.toMatchObject({
      reason: 'unknown-recipient', message: 'WeCom UserID is not in the configured recipient list',
    })
    expect(base.fetch).not.toHaveBeenCalled()
    await expect(deliverWecomReport({
      ...base, userId: 'member-a', confirmRepeat: false, settings: settings({ wecomRecipients: [] }),
      directory: {},
      fetch: vi.fn<typeof fetch>(async () => Response.json({ errcode: 60011, errmsg: 'no privilege' })),
    })).rejects.toMatchObject({ reason: 'wecom-rejected' })
    await grantReportShare({ report: saved, accountId: 'missing', settings: settings(), store: memory, now: 1 })
      .then(() => { throw new Error('missing account was accepted') }, (error: unknown) => {
        expect(error).toBeInstanceOf(ComplianceDeliveryError)
      })
    await expect(deliverWecomReport({
      ...base, userId: 'member-a', confirmRepeat: false, env: { CORP_ENV: '' }, directory: {},
    })).rejects.toMatchObject({ reason: 'not-configured' })
    await memory.putSend(`${reportId}\tmember-a`, { reportId, userId: 'member-a', sentAt: 4 })
    await expect(deliverWecomReport({ ...base, userId: 'member-a', confirmRepeat: false })).rejects.toMatchObject({ reason: 'already-sent' })
    const options = forwardOptionsFor(saved, settings(), memory, env)
    expect(options.wecomReady).toBe(true)
    expect(options.wecom.map(item => item.label)).toEqual(['成员'])
    expect(options.wecom.find(item => item.userId === 'member-a')?.sentAt).toBe(4)
    expect(forwardOptionsFor(saved, settings(), store(), {}).wecomReady).toBe(false)
  })

  it('records a send only after WeCom accepts it and grants an account once', async () => {
    const saved = report()
    const memory = store()
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      if (url.includes('gettoken')) return Response.json({ errcode: 0, access_token: 'token-fixture' })
      if (url.includes('upload')) return Response.json({ errcode: 0, media_id: 'media' })
      if (url.includes('message/send')) return Response.json({ errcode: 81013, errmsg: 'invaliduser' })
      return Response.json({ errcode: 1 })
    })
    const known = { fresh: { at: 20, departmentName: '温州包罗', members: [{ userId: 'member-a', label: '成员' }] } }
    await expect(deliverWecomReport({
      report: saved, userId: 'member-a', confirmRepeat: false, settings: settings(), store: memory,
      env: { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }, history: new Map(), fetch: fetchImpl, now: 20,
      directory: known,
    })).rejects.toMatchObject({ reason: 'wecom-rejected', wecomCode: 81013, wecomError: 'invaliduser' })
    expect(memory.send(`${reportId}\tmember-a`)).toBeUndefined()
    fetchImpl.mockImplementation(async (input) => {
      const url = requestUrl(input)
      if (url.includes('gettoken')) return Response.json({ errcode: 0, access_token: 'token-fixture' })
      if (url.includes('upload')) return Response.json({ errcode: 0, media_id: 'media' })
      return new Response('nope')
    })
    await expect(deliverWecomReport({
      report: saved, userId: 'member-a', confirmRepeat: false, settings: settings(), store: memory,
      env: { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }, history: new Map(), fetch: fetchImpl, now: 20,
      directory: known,
    })).rejects.toMatchObject({ reason: 'wecom-rejected', wecomCode: undefined, wecomError: undefined })
    fetchImpl.mockImplementation(async (input) => {
      const url = requestUrl(input)
      if (url.includes('gettoken')) return Response.json({ errcode: 0, access_token: 'token-fixture' })
      if (url.includes('upload')) return Response.json({ errcode: 0, media_id: 'media' })
      return Response.json({ errcode: 0, errmsg: 'ok' })
    })
    const history = new Map<string, number[]>([['member-a', [1, 20]]])
    await deliverWecomReport({
      report: saved, userId: ' member-a ', confirmRepeat: true, settings: settings(), store: memory,
      env: { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }, history, fetch: fetchImpl, now: 30,
      directory: { fresh: { at: 30, departmentName: '温州包罗', members: [{ userId: 'member-a', label: '成员' }] } },
    })
    expect(memory.send(`${reportId}\tmember-a`)?.sentAt).toBe(30)
    expect(history.get('member-a')).toEqual([1, 20, 30, 30, 30])
    fetchImpl.mockRejectedValue(new TypeError('network down'))
    await expect(deliverWecomReport({
      report: saved, userId: 'member-a', confirmRepeat: true, settings: settings(), store: memory,
      env: { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }, history: new Map(), fetch: fetchImpl, now: 40,
      directory: { fresh: { at: 40, departmentName: '温州包罗', members: [{ userId: 'member-a', label: '成员' }] } },
    })).rejects.toBeInstanceOf(TypeError)
    await expect(deliverWecomReport({
      report: saved, userId: 'member-a', confirmRepeat: true, settings: settings(), store: memory,
      env: { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }, history: new Map(), fetch: fetchImpl, now: 40,
      directory: {},
    })).rejects.toMatchObject({ reason: 'wecom-rejected' })
    expect(memory.send(`${reportId}\tmember-a`)?.sentAt).toBe(30)
    await grantReportShare({ report: saved, accountId: ' acct-1 ', settings: settings(), store: memory, now: 8 })
    await grantReportShare({ report: saved, accountId: 'acct-1', settings: settings(), store: memory, now: 9 })
    expect(memory.share(`${reportId}\tacct-1`)?.grantedAt).toBe(8)
    expect(forwardOptionsFor(saved, settings(), memory, {}).share).toEqual([{ accountId: 'acct-1', label: '账号', shared: true }])
    const gatewayOptions = forwardOptionsFor(saved, settings(), memory, {}, ' alice ')
    expect(gatewayOptions.gateway).toBe(true)
    expect(gatewayOptions.gatewayUser).toBe('alice')
    expect(gatewayOptions.share).toEqual([])
    expect(forwardOptionsFor(saved, settings(), memory, {}).wecomDemo).toBeUndefined()
  })

  it('simulates a demo send without calling WeCom or recording a live send', async () => {
    const saved = report()
    const memory = store({ send: true })
    const fetchImpl = vi.fn<typeof fetch>()
    const demo = settings({
      wecomDemo: true,
      wecomDemoRecipients: [{ label: '演示成员甲', userId: 'demo-member-a' }, { label: '未配置', userId: '' }],
    })
    const options = forwardOptionsFor(saved, demo, memory, { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' })
    expect(options.wecomDemo).toBe(true)
    expect(options.wecomReady).toBe(true)
    expect(options.wecom.map(item => item.label)).toEqual(['演示成员甲', '未配置'])
    expect(options.wecom.find(item => item.userId === 'member-a')).toBeUndefined()
    await expect(deliverWecomReport({
      report: saved, userId: 'member-a', confirmRepeat: false, settings: demo, store: memory,
      env: {}, history: new Map(), fetch: fetchImpl, now: 50, directory: {},
    })).rejects.toMatchObject({ reason: 'unknown-recipient' })
    await expect(deliverWecomReport({
      report: saved, userId: 'demo-member-a', confirmRepeat: false, settings: demo, store: memory,
      env: {}, history: new Map(), fetch: fetchImpl, now: 50, directory: {},
    })).resolves.toEqual({ demo: true })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(memory.send(`${reportId}\tmember-a`)?.sentAt).toBe(9)
    expect(memory.send(`${reportId}\tdemo-member-a`)).toBeUndefined()
    expect(forwardOptionsFor(saved, settings({ wecomDemoRecipients: [{ label: '演示成员甲', userId: 'demo-member-a' }] }), memory, {})
      .wecom.some(item => item.userId === 'demo-member-a')).toBe(false)
  })

  it('lists the visible department when credentials exist and keeps the static list without them', async () => {
    const saved = report()
    const memory = store({ send: true })
    const calls: string[] = []
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(requestUrl(input))
      calls.push(url.pathname)
      if (url.pathname.endsWith('/gettoken')) return Response.json({ errcode: 0, access_token: 'token-fixture', expires_in: 7200 })
      if (url.pathname.endsWith('/department/list')) {
        return Response.json({ errcode: 0, department: [{ id: 10, name: '温州包罗', parentid: 1 }] })
      }
      if (url.pathname.endsWith('/user/simplelist')) {
        return Response.json({ errcode: 0, userlist: [{ userid: 'member-a', name: '成员甲', mobile: '13800000000' }] })
      }
      return Response.json({ errcode: 1 })
    })
    const directory: WecomDirectoryCache = {}
    const env = { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }
    const loaded = await loadForwardOptions({
      report: saved, settings: settings(), store: memory, env, fetch: fetchImpl, now: 1_000, directory,
      gatewayUser: 'alice',
    })
    expect(loaded.wecom).toEqual([{ userId: 'member-a', label: '成员甲', ready: true, sentAt: 9 }])
    const unsent = await loadForwardOptions({
      report: saved, settings: settings(), store: store(), env, fetch: fetchImpl, now: 1_000, directory,
    })
    expect(unsent.wecom).toEqual([{ userId: 'member-a', label: '成员甲', ready: true }])
    expect(loaded.wecomReady).toBe(true)
    expect(loaded.gateway).toBe(true)
    expect(loaded.gatewayUser).toBe('alice')
    expect(loaded.share).toEqual([])
    expect(loaded.wecomBlock).toBeUndefined()
    expect(JSON.stringify(loaded)).not.toContain('13800000000')
    await loadForwardOptions({
      report: saved, settings: settings(), store: memory, env, fetch: fetchImpl, now: 1_000 + WECOM_DIRECTORY_TTL_MS - 1, directory,
    })
    expect(calls.filter(path => path.endsWith('/department/list'))).toHaveLength(1)
    const blockedFetch = vi.fn<typeof fetch>(async () => Response.json({ errcode: 60020, errmsg: 'not allow to access from your ip' }))
    const blockedCache: WecomDirectoryCache = {}
    const blocked = await loadForwardOptions({
      report: saved, settings: settings(), store: memory, env, fetch: blockedFetch, now: 5_000, directory: blockedCache,
      gatewayUser: 'alice',
    })
    expect(blocked).toMatchObject({ wecomReady: false, wecom: [], share: [], wecomBlock: 'untrusted-ip', gateway: true, gatewayUser: 'alice' })
    expect(JSON.stringify(blocked)).not.toContain('not allow')
    await loadForwardOptions({
      report: saved, settings: settings(), store: memory, env, fetch: blockedFetch,
      now: 5_000 + WECOM_DIRECTORY_FAILURE_TTL_MS - 1, directory: blockedCache,
    })
    expect(blockedFetch).toHaveBeenCalledTimes(1)
    const demo = settings({ wecomDemo: true, wecomDemoRecipients: [{ label: '演示成员甲', userId: 'demo-member-a' }] })
    const demoFetch = vi.fn<typeof fetch>()
    const demoOptions = await loadForwardOptions({
      report: saved, settings: demo, store: memory, env, fetch: demoFetch, now: 1, directory: {}, gatewayUser: 'alice',
    })
    expect(demoOptions.wecom.map(item => item.userId)).toEqual(['demo-member-a'])
    expect(demoOptions.gateway).toBe(true)
    expect(demoOptions.share).toEqual([])
    expect(demoFetch).not.toHaveBeenCalled()
    const offline = await loadForwardOptions({
      report: saved, settings: settings(), store: memory, env: {}, fetch: demoFetch, now: 1, directory: {},
    })
    expect(offline.wecomReady).toBe(false)
    expect(offline.wecom.map(item => item.label)).toEqual(['成员'])
    expect(offline.wecomBlock).toBeUndefined()
    const empty = await loadForwardOptions({
      report: saved, settings: settings({ wecomRecipients: [] }), store: memory,
      env: { PRODUCT_COMPLIANCE_WECOM_USER_HE_YINGKUAI: 'member-hyk' }, fetch: demoFetch, now: 2, directory: {},
    })
    expect(empty.wecomReady).toBe(false)
    expect(empty.wecom).toEqual([])
    expect(empty.share.map(item => item.label)).toEqual(['账号'])
  })
})
