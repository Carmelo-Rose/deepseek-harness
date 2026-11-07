/** Share grants and the WeCom ledger fail loudly and record a send only after it succeeds. */
import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceReport, ComplianceReportId } from '../src/types.ts'
import {
  ComplianceDeliveryError, decideReportAccess, deliverWecomReport, forwardOptionsFor, grantReportShare,
  listGrantedReports, readGrantedReport, type DeliverySettings, type DeliveryStore,
} from '../src/delivery.ts'
import { WECOM_DEFAULT_LABEL, WECOM_DEFAULT_USER_ENV } from '../src/wecom.ts'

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
    wecomRecipients: [{ label: '成员', userId: 'member-a' }], wecomDemo: false, wecomDemoRecipients: [],
    shareRecipients: [{ accountId: 'acct-1', label: '账号' }],
    ...extra,
  }
}

function store(seed?: { share?: boolean; send?: boolean }): DeliveryStore {
  const shares = new Map<string, { reportId: string; accountId: string; ownerSessionId: string; grantedAt: number }>()
  const sends = new Map<string, { reportId: string; userId: string; sentAt: number }>()
  if (seed?.share === true) shares.set(`${reportId}\tacct-1`, { reportId, accountId: 'acct-1', ownerSessionId: 'owner-session', grantedAt: 5 })
  if (seed?.send === true) sends.set(`${reportId}\tmember-a`, { reportId, userId: 'member-a', sentAt: 9 })
  return {
    share: key => shares.get(key),
    putShare: async (key, value) => { shares.set(key, value) },
    shares: () => shares.values(),
    send: key => sends.get(key),
    putSend: async (key, value) => { sends.set(key, value) },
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
    const env = { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret', [WECOM_DEFAULT_USER_ENV]: '' }
    const base = { report: saved, settings: settings(), store: memory, env, history, fetch: vi.fn<typeof fetch>(), now: 10 }
    await expect(deliverWecomReport({ ...base, userId: 'missing', confirmRepeat: false })).rejects.toMatchObject({ reason: 'unknown-recipient' })
    const displayName = deliverWecomReport({
      ...base, userId: WECOM_DEFAULT_LABEL, confirmRepeat: false, settings: settings({ wecomRecipients: [] }),
      env: { ...env, [WECOM_DEFAULT_USER_ENV]: WECOM_DEFAULT_LABEL },
    })
    await expect(displayName).rejects.toMatchObject({ reason: 'display-name' })
    await grantReportShare({ report: saved, accountId: 'missing', settings: settings(), store: memory, now: 1 })
      .then(() => { throw new Error('missing account was accepted') }, (error: unknown) => {
        expect(error).toBeInstanceOf(ComplianceDeliveryError)
      })
    await expect(deliverWecomReport({ ...base, userId: 'member-a', confirmRepeat: false, env: { CORP_ENV: '' } })).rejects.toMatchObject({ reason: 'not-configured' })
    await memory.putSend(`${reportId}\tmember-a`, { reportId, userId: 'member-a', sentAt: 4 })
    await expect(deliverWecomReport({ ...base, userId: 'member-a', confirmRepeat: false })).rejects.toMatchObject({ reason: 'already-sent' })
    const options = forwardOptionsFor(saved, settings(), memory, env)
    expect(options.wecomReady).toBe(true)
    expect(options.wecom.find(item => item.label === WECOM_DEFAULT_LABEL)?.ready).toBe(false)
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
    await expect(deliverWecomReport({
      report: saved, userId: 'member-a', confirmRepeat: false, settings: settings(), store: memory,
      env: { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }, history: new Map(), fetch: fetchImpl, now: 20,
    })).rejects.toMatchObject({ reason: 'wecom-rejected', wecomCode: 81013 })
    expect(memory.send(`${reportId}\tmember-a`)).toBeUndefined()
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
    })
    expect(memory.send(`${reportId}\tmember-a`)?.sentAt).toBe(30)
    expect(history.get('member-a')).toEqual([1, 20, 30, 30, 30])
    fetchImpl.mockRejectedValue(new TypeError('network down'))
    await expect(deliverWecomReport({
      report: saved, userId: 'member-a', confirmRepeat: true, settings: settings(), store: memory,
      env: { CORP_ENV: 'fixture-corp', SECRET_ENV: 'fixture-secret' }, history: new Map(), fetch: fetchImpl, now: 40,
    })).rejects.toBeInstanceOf(TypeError)
    await grantReportShare({ report: saved, accountId: ' acct-1 ', settings: settings(), store: memory, now: 8 })
    await grantReportShare({ report: saved, accountId: 'acct-1', settings: settings(), store: memory, now: 9 })
    expect(memory.share(`${reportId}\tacct-1`)?.grantedAt).toBe(8)
    expect(forwardOptionsFor(saved, settings(), memory, {}).share).toEqual([{ accountId: 'acct-1', label: '账号', shared: true }])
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
      env: {}, history: new Map(), fetch: fetchImpl, now: 50,
    })).rejects.toMatchObject({ reason: 'unknown-recipient' })
    await expect(deliverWecomReport({
      report: saved, userId: 'demo-member-a', confirmRepeat: false, settings: demo, store: memory,
      env: {}, history: new Map(), fetch: fetchImpl, now: 50,
    })).resolves.toEqual({ demo: true })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(memory.send(`${reportId}\tmember-a`)?.sentAt).toBe(9)
    expect(memory.send(`${reportId}\tdemo-member-a`)).toBeUndefined()
    expect(forwardOptionsFor(saved, settings({ wecomDemoRecipients: [{ label: '演示成员甲', userId: 'demo-member-a' }] }), memory, {})
      .wecom.some(item => item.userId === 'demo-member-a')).toBe(false)
  })
})
