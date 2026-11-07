/** Forwarding a saved report uses the Host account and records WeCom only after acceptance. */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { DeepSeekAccount, type AccountUserId } from '@deepseek-ai/dsh-deepseek-account'
import type { ComplianceAssetId, ComplianceReport, ComplianceReportId } from '../src/types.ts'
import { RULES_VERSION } from '../src/rules.ts'
import { complianceDomain } from '../src/schema.ts'
import { WECOM_DEFAULT_LABEL, WECOM_DEFAULT_USER_ENV } from '../src/wecom.ts'
import { bootCompliance } from './fixtures/composition.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  for (const close of cleanup.splice(0).reverse()) await close()
})

class FixtureAccount extends DeepSeekAccount {
  userId: string | undefined = 'acct-1'
  fail = false
  override async getDeviceIdentity() {
    if (this.fail) throw new Error('identity unavailable')
    if (this.userId === undefined) return { osVersion: 'test' }
    return { osVersion: 'test', userId: this.userId as AccountUserId }
  }
  override async getState(): Promise<never> { throw new Error('unused') }
  override async getProfile(): Promise<never> { throw new Error('unused') }
  override async getBalance(): Promise<never> { throw new Error('unused') }
  override async getUnnotifiedBonuses(): Promise<never> { throw new Error('unused') }
  override async ackBonusNotified(): Promise<never> { throw new Error('unused') }
  override async startSignIn(): Promise<never> { throw new Error('unused') }
  override async cancelSignIn(): Promise<never> { throw new Error('unused') }
  override async signOut(): Promise<never> { throw new Error('unused') }
  override async *watch(): AsyncGenerator<never, void, undefined> { throw new Error('unused') }
  override async resolveToken(): Promise<never> { throw new Error('unused') }
  override async rejectToken(): Promise<never> { throw new Error('unused') }
  override async getPlatformSession(): Promise<never> { throw new Error('unused') }
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function isForwardError(error: unknown): error is RemoteError<'product-compliance/forward'> {
  return error instanceof RemoteError && error.code === 'product-compliance/forward'
}

function reason(error: unknown): string {
  if (!isForwardError(error)) throw error
  return error.details.reason
}

describe('product compliance forward', () => {
  it('sends a configured UserID and opens a login-required share', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-forward-'))
    cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
    const corp = ['fixture', 'corp'].join('-')
    const secret = ['fixture', 'secret'].join('-')
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_CORP_ID', corp)
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_SECRET', secret)
    const ctx = await bootCompliance(root, {
      wecomRecipients: [{ label: '成员', userId: 'member-a' }, { label: '范围外', userId: 'outside-range' }],
      shareRecipients: [{ accountId: 'acct-1', label: '测试账号' }],
    })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const owner = await agent(ctx, 'owner')
    const reader = await agent(ctx, 'reader')
    const reportId = randomUUID() as ComplianceReportId
    const saved: ComplianceReport = {
      version: 1, id: reportId, owner: owner.session.id, createdAt: 1, updatedAt: 2, rulesVersion: RULES_VERSION,
      model: 'test', state: 'completed', products: [],
    }
    const domain = await ctx.storageDomain.open(complianceDomain)
    await domain.table('reports').put(reportId, saved)
    await domain.close()
    const calls: Array<{ url: string; body?: string }> = []
    let mode: 'ok' | 'invalid' | 'throw' = 'ok'
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (mode === 'throw') throw new TypeError('network down')
      const url = requestUrl(input)
      const body = typeof init?.body === 'string' ? init.body : undefined
      calls.push({ url, ...(body === undefined ? {} : { body }) })
      if (url.includes('/gettoken')) return Response.json({ errcode: 0, access_token: 'token-fixture', expires_in: 7200 })
      if (url.includes('/department/list')) {
        return Response.json({ errcode: 0, department: [
          { id: 10, name: '温州包罗', parentid: 1 },
          { id: 11, name: '子部门', parentid: 10 },
          { id: 99, name: '其他部门', parentid: 1 },
        ] })
      }
      if (url.includes('/user/simplelist')) {
        const id = new URL(url).searchParams.get('department_id')
        if (id === '99') throw new Error('outside the visible department')
        if (id === '11') return Response.json({ errcode: 0, userlist: [{ userid: 'member-b', name: '' }] })
        return Response.json({ errcode: 0, userlist: [{ userid: 'member-a', name: '成员', mobile: '13800000000' }] })
      }
      if (url.includes('/media/upload')) return Response.json({ errcode: 0, media_id: url.includes('type=image') ? 'media-image' : 'media-file' })
      if (mode === 'invalid') return Response.json({ errcode: 0, invaliduser: 'outside-range' })
      return Response.json({ errcode: 0, errmsg: 'ok' })
    })

    const options = await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(options.wecomReady).toBe(true)
    expect(options.wecom.map(item => ({ userId: item.userId, label: item.label, ready: item.ready }))).toEqual([
      { userId: 'member-a', label: '成员', ready: true },
      { userId: 'member-b', label: 'member-b', ready: true },
    ])
    expect(JSON.stringify(options)).not.toContain('13800000000')
    expect(options.wecom.some(item => item.label === WECOM_DEFAULT_LABEL || item.userId === 'outside-range')).toBe(false)
    await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(calls.filter(call => call.url.includes('/department/list'))).toHaveLength(1)
    expect(options.share).toEqual([{ accountId: 'acct-1', label: '测试账号', shared: false }])
    await expect(ctx.productCompliance.sharedReports(reader, {})).resolves.toEqual({ reports: [] })
    await expect(ctx.productCompliance.sharedReport(owner, { reportId })).resolves.toMatchObject({ id: reportId })
    await expect(ctx.productCompliance.exportReport(reader, { reportId })).rejects.toThrow('unavailable in this Session')
    const unsigned = await ctx.productCompliance.sharedReport(reader, { reportId }).then(() => undefined, (error: unknown) => error)
    expect(reason(unsigned)).toBe('sign-in-required')
    const missing = await ctx.productCompliance.sharedReport(reader, { reportId: randomUUID() as ComplianceReportId })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(missing)).toBe('not-shared')

    const account = new FixtureAccount(ctx)
    const unknownAccount = await ctx.productCompliance.shareReport(owner, { reportId, accountId: 'other' })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(unknownAccount)).toBe('unknown-account')
    await expect(ctx.productCompliance.shareReport(owner, { reportId, accountId: 'acct-1' })).resolves.toEqual({ shared: true })
    await expect(ctx.productCompliance.shareReport(owner, { reportId, accountId: 'acct-1' })).resolves.toEqual({ shared: true })
    await expect(ctx.productCompliance.sharedReports(reader, {})).resolves.toMatchObject({
      reports: [{ reportId, fix: 0, confirm: 0, unchecked: 0 }],
    })
    await expect(ctx.productCompliance.sharedReport(reader, { reportId })).resolves.toMatchObject({ id: reportId })
    await expect(ctx.productCompliance.exportReport(reader, { reportId })).resolves.toMatchObject({ name: `商品违禁检测-${reportId}.xlsx` })
    const missingAsset = ctx.productCompliance.asset(
      reader, { reportId, assetId: 'missing' as ComplianceAssetId }, new AbortController().signal,
    )
    await expect(missingAsset).rejects.toThrow('Evidence file is unavailable')
    account.userId = 'acct-2'
    const otherAccount = await ctx.productCompliance.sharedReport(reader, { reportId }).then(() => undefined, (error: unknown) => error)
    expect(reason(otherAccount)).toBe('not-shared')
    await expect(ctx.productCompliance.exportReport(reader, { reportId })).rejects.toThrow('unavailable in this Session')
    account.fail = true
    const failedIdentity = await ctx.productCompliance.sharedReport(reader, { reportId }).then(() => undefined, (error: unknown) => error)
    expect(reason(failedIdentity)).toBe('sign-in-required')
    account.fail = false
    account.userId = undefined
    const signedOut = await ctx.productCompliance.sharedReport(reader, { reportId }).then(() => undefined, (error: unknown) => error)
    expect(reason(signedOut)).toBe('sign-in-required')
    account.userId = '   '
    const blankAccount = await ctx.productCompliance.sharedReport(reader, { reportId }).then(() => undefined, (error: unknown) => error)
    expect(reason(blankAccount)).toBe('sign-in-required')
    await ctx.productCompliance.exportReport(owner, { reportId })
    await expect(ctx.productCompliance.exportReport(owner, { reportId: randomUUID() as ComplianceReportId })).rejects.toThrow()
    account.userId = 'acct-1'

    const unknownRecipient = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'nope' })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(unknownRecipient)).toBe('unknown-recipient')
    vi.stubEnv(WECOM_DEFAULT_USER_ENV, WECOM_DEFAULT_LABEL)
    const displayName = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: WECOM_DEFAULT_LABEL })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(displayName)).toBe('unknown-recipient')
    vi.stubEnv(WECOM_DEFAULT_USER_ENV, '')
    const first = ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'member-a' })
    const overlapped = ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'member-a' })
    const overlap = await overlapped.then(() => undefined, (error: unknown) => error)
    expect(reason(overlap)).toBe('in-progress')
    await expect(first).resolves.toEqual({ sent: true, userId: 'member-a' })
    const sent = calls.filter(call => call.url.includes('/message/send'))
    expect(sent.map(call => JSON.parse(call.body ?? '{}') as { msgtype?: string; touser?: string })).toEqual([
      { touser: 'member-a', msgtype: 'image', agentid: 1000009, image: { media_id: 'media-image' } },
      expect.objectContaining({ touser: 'member-a', msgtype: 'text' }),
      { touser: 'member-a', msgtype: 'file', agentid: 1000009, file: { media_id: 'media-file' } },
    ])
    const bodies = sent.map(call => call.body ?? '')
    expect(bodies.every(body => !body.includes(corp) && !body.includes(secret) && !body.includes(WECOM_DEFAULT_LABEL))).toBe(true)
    const repeated = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'member-a' })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(repeated)).toBe('already-sent')
    const sentCount = calls.filter(call => call.url.includes('/message/send')).length
    mode = 'throw'
    const outside = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'outside-range' })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(outside)).toBe('unknown-recipient')
    expect(calls.filter(call => call.url.includes('/message/send'))).toHaveLength(sentCount)
    await expect(ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'member-b' })).rejects.toBeInstanceOf(TypeError)
    mode = 'invalid'
    const rejected = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'member-b' }).then(() => undefined, (error: unknown) => error)
    expect(reason(rejected)).toBe('wecom-rejected')
    if (isForwardError(rejected)) expect(rejected.details.wecomCode).toBe(81013)
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_SECRET', '')
    const unconfigured = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'member-a', confirmRepeat: true })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(unconfigured)).toBe('not-configured')
    const afterSend = await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(afterSend.wecomReady).toBe(false)
    expect(afterSend.wecomBlock).toBeUndefined()
    expect(afterSend.wecom.find(item => item.label === WECOM_DEFAULT_LABEL)).toMatchObject({ userId: '', ready: false })
    expect(afterSend.wecom.find(item => item.userId === 'member-a')?.sentAt).toEqual(expect.any(Number))
    expect(afterSend.wecomDemo).toBeUndefined()
    expect(calls.filter(call => call.url.includes('/department/list'))).toHaveLength(1)
  })

  it('disables WeCom send when the department read is refused', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-wecom-block-'))
    cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_CORP_ID', 'fixture-corp')
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_SECRET', 'fixture-secret')
    const calls: string[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = requestUrl(input)
      calls.push(url)
      return Response.json({ errcode: 60020, errmsg: 'not allow to access from your ip' })
    })
    const ctx = await bootCompliance(root, { wecomRecipients: [{ label: '成员', userId: 'member-a' }] })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const owner = await agent(ctx, 'owner')
    const reportId = randomUUID() as ComplianceReportId
    const domain = await ctx.storageDomain.open(complianceDomain)
    await domain.table('reports').put(reportId, {
      version: 1, id: reportId, owner: owner.session.id, createdAt: 1, updatedAt: 2, rulesVersion: RULES_VERSION,
      model: 'test', state: 'completed', products: [],
    })
    await domain.close()
    const options = await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(options).toMatchObject({ wecomReady: false, wecom: [], wecomBlock: 'untrusted-ip' })
    expect(JSON.stringify(options)).not.toMatch(/Secret|企业ID|token|UserID|AgentId|环境变量|60020|not allow/)
    const refused = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'member-a' })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(refused)).toBe('wecom-rejected')
    expect(calls.some(url => url.includes('/message/send'))).toBe(false)
    await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(calls.filter(url => url.includes('/gettoken'))).toHaveLength(1)
  })

  it('simulates a demo roster without credentials and without calling WeCom', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-wecom-demo-'))
    cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_CORP_ID', '')
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_SECRET', '')
    const recipients = JSON.parse(await readFile(new URL('./fixtures/wecom-demo-recipients.example.json', import.meta.url), 'utf8')) as Array<{
      label: string
      userId: string
    }>
    const fetchImpl = vi.fn(() => { throw new Error('WeCom must not be called') })
    vi.stubGlobal('fetch', fetchImpl)
    const ctx = await bootCompliance(root, {
      wecomDemo: true,
      wecomDemoRecipients: recipients,
      wecomRecipients: [{ label: '成员', userId: 'member-a' }],
    })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const owner = await agent(ctx, 'owner')
    const reportId = randomUUID() as ComplianceReportId
    const domain = await ctx.storageDomain.open(complianceDomain)
    await domain.table('reports').put(reportId, {
      version: 1, id: reportId, owner: owner.session.id, createdAt: 1, updatedAt: 2, rulesVersion: RULES_VERSION,
      model: 'test', state: 'completed', products: [],
    })
    await domain.close()
    const options = await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(options.wecomDemo).toBe(true)
    expect(options.wecomReady).toBe(true)
    expect(options.wecom.map(item => item.userId)).toEqual(recipients.map(item => item.userId))
    expect(options.wecom.some(item => item.label === WECOM_DEFAULT_LABEL || item.userId === 'member-a')).toBe(false)
    await expect(ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'demo-member-a' })).resolves.toEqual({
      sent: true, userId: 'demo-member-a', demo: true,
    })
    await expect(ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'demo-member-a' })).resolves.toEqual({
      sent: true, userId: 'demo-member-a', demo: true,
    })
    const live = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'member-a' })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(live)).toBe('unknown-recipient')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(callsToWecom(fetchImpl)).toBe(0)
  })

  it('keeps configured accounts when the Host has no gateway login', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-share-'))
    cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
    const ctx = await bootCompliance(root, { shareRecipients: [{ accountId: 'acct-1', label: '测试账号' }] })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const owner = await agent(ctx, 'owner')
    const reportId = randomUUID() as ComplianceReportId
    await saveReport(ctx, reportId, owner.session.id)
    const options = await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(options.gateway).toBeUndefined()
    expect(options.share).toEqual([{ accountId: 'acct-1', label: '测试账号', shared: false }])
    const refused = await ctx.productCompliance.shareReport(owner, { reportId, recipients: ['bob'] })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(refused)).toBe('gateway-rejected')
    await expect(ctx.productCompliance.shareReport(owner, { reportId, accountId: 'acct-1' })).resolves.toEqual({ shared: true })
  })

  it('sends one owned report with the server token and refuses a report the caller does not own', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-gateway-send-'))
    cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    vi.stubEnv('DSH_GATEWAY_SHARE_TOKEN', 'share-token-value')
    vi.stubEnv('DSH_GATEWAY_INTERNAL_URL', 'http://127.0.0.1:9')
    const ctx = await bootCompliance(root, { shareRecipients: [{ accountId: 'acct-1', label: '测试账号' }] })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const owner = await agent(ctx, 'owner')
    const reader = await agent(ctx, 'reader')
    const reportId = randomUUID() as ComplianceReportId
    const otherId = randomUUID() as ComplianceReportId
    await saveReport(ctx, reportId, owner.session.id, '渔夫帽')
    await saveReport(ctx, otherId, owner.session.id, '另一份')
    const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => undefined)
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { recipients: string[]; report: { id: string; payload: { id: string } } }
      expect(body.recipients).toEqual(['bob', 'cara'])
      expect(body.report.id).toBe(reportId)
      expect(body.report.payload.id).toBe(reportId)
      expect(JSON.stringify(body)).not.toContain(otherId)
      expect(init?.headers).toMatchObject({ authorization: 'Bearer share-token-value' })
      return Response.json({ results: [{ name: 'bob', ok: true }, { name: 'cara', ok: false, error: 'hidden' }] })
    })
    vi.stubGlobal('fetch', fetchImpl)
    const denied = await ctx.productCompliance.shareReport(reader, { reportId, recipients: ['bob'] })
      .then(() => undefined, (error: unknown) => error)
    expect(denied).toBeInstanceOf(RemoteError)
    if (!(denied instanceof RemoteError)) throw denied
    expect(denied.code).toBe('gateway/bad-request')
    expect(fetchImpl).not.toHaveBeenCalled()
    const options = await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(options.gateway).toBe(true)
    expect(options.gatewayUser).toBe('alice')
    expect(options.share).toEqual([])
    expect(JSON.stringify(options)).not.toContain('share-token-value')
    await expect(ctx.productCompliance.shareReport(owner, { reportId, recipients: ['bob', 'cara', 'alice'] })).resolves.toEqual({
      shared: true, results: [{ name: 'bob', ok: true }, { name: 'cara', ok: false }, { name: 'alice', ok: false }],
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const accountGrant = await ctx.productCompliance.shareReport(owner, { reportId, accountId: 'acct-1' })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(accountGrant)).toBe('gateway-rejected')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    vi.stubEnv('DSH_GATEWAY_INTERNAL_URL', 'http://example.com/gw')
    const missingTarget = await ctx.productCompliance.shareReport(owner, { reportId, recipients: ['bob'] })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(missingTarget)).toBe('gateway-rejected')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    vi.stubEnv('DSH_GATEWAY_INTERNAL_URL', 'http://127.0.0.1:9')
    fetchImpl.mockResolvedValueOnce(new Response('no', { status: 502 }))
    const rejected = await ctx.productCompliance.shareReport(owner, { reportId, recipients: ['bob'] })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(rejected)).toBe('gateway-rejected')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('share-token-value')
    expect(JSON.stringify(rejected)).not.toContain('share-token-value')
  })

  it('stores a delivered report for the gateway login and refuses every other login', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-gateway-receive-'))
    cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    vi.stubEnv('DSH_GATEWAY_SHARE_TOKEN', 'share-token-value')
    const ctx = await bootCompliance(root, {}, { web: true })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const port = ctx.webServer.port
    if (port === undefined) throw new Error('expected the share route to listen')
    const base = `http://127.0.0.1:${String(port)}/__share/internal/deliveries`
    const owner = await agent(ctx, 'owner')
    const reader = await agent(ctx, 'reader')
    const reportId = randomUUID() as ComplianceReportId
    const otherId = randomUUID() as ComplianceReportId
    const conflictId = randomUUID() as ComplianceReportId
    await saveReport(ctx, otherId, owner.session.id, '未转发')
    await saveReport(ctx, conflictId, owner.session.id, '本地')
    const before = await treeText(join(root, 'sessions'))
    const headers = { 'content-type': 'application/json', authorization: 'Bearer share-token-value', 'x-dsh-user': 'mallory' }
    expect((await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
    vi.stubEnv('DSH_GATEWAY_USER', '')
    expect((await fetch(base, { method: 'POST', headers, body: '{}' })).status).toBe(404)
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    expect((await fetch(base, {
      method: 'POST', headers, body: JSON.stringify({
        from: { name: 'sender', displayName: '发送人' },
        report: { id: conflictId, title: '本地', payload: reportBody(conflictId, owner.session.id, '本地') },
      }),
    })).status).toBe(409)
    const delivered = await fetch(base, {
      method: 'POST', headers, body: JSON.stringify({
        from: { name: 'sender', displayName: '发送人' },
        report: { id: reportId, title: '渔夫帽', payload: reportBody(reportId, reader.session.id, '渔夫帽') },
      }),
    })
    expect(delivered.status).toBe(200)
    expect(await delivered.json()).toEqual({ ok: true })
    expect(await treeText(join(root, 'sessions'))).toBe(before)
    const duplicate = await fetch(base, {
      method: 'POST', headers, body: JSON.stringify({
        from: { name: 'sender', displayName: '发送人' },
        report: { id: reportId, title: '渔夫帽', payload: reportBody(reportId, reader.session.id, '渔夫帽') },
      }),
    })
    expect(duplicate.status).toBe(200)
    expect(await duplicate.json()).toEqual({ ok: true, duplicate: true })
    const stored = JSON.parse(await readFile(join(root, 'storage', 'product_compliance_delivery.json'), 'utf8')) as {
      tables: { deliveries: Record<string, { recipient: string; fromName: string }> }
    }
    expect(stored.tables.deliveries[reportId]).toMatchObject({ recipient: 'alice', fromName: 'sender' })
    await expect(ctx.productCompliance.list(reader, {})).resolves.toEqual([])
    await expect(ctx.productCompliance.sharedReport(reader, { reportId })).resolves.toMatchObject({ id: reportId })
    await expect(ctx.productCompliance.sharedReports(reader, {})).resolves.toMatchObject({ reports: [{ reportId }] })
    await expect(ctx.productCompliance.asset(reader, { reportId, assetId: 'missing' as ComplianceAssetId }, AbortSignal.timeout(5_000)))
      .rejects.toThrow('Evidence file is unavailable')
    const forwardedAgain = await ctx.productCompliance.shareReport(reader, { reportId, recipients: ['bob'] })
      .then(() => undefined, (error: unknown) => error)
    expect(forwardedAgain).toBeInstanceOf(RemoteError)
    if (!(forwardedAgain instanceof RemoteError)) throw forwardedAgain
    expect(forwardedAgain.code).toBe('gateway/bad-request')
    new FixtureAccount(ctx)
    vi.stubEnv('DSH_GATEWAY_USER', 'mallory')
    const otherLogin = await ctx.productCompliance.sharedReport(reader, { reportId }).then(() => undefined, (error: unknown) => error)
    expect(reason(otherLogin)).toBe('not-shared')
    await expect(ctx.productCompliance.exportReport(reader, { reportId })).rejects.toThrow('unavailable in this Session')
    await expect(ctx.productCompliance.sharedReports(reader, {})).resolves.toEqual({ reports: [] })
    const unforwarded = await ctx.productCompliance.sharedReport(reader, { reportId: otherId }).then(() => undefined, (error: unknown) => error)
    expect(reason(unforwarded)).toBe('not-shared')
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    await expect(ctx.productCompliance.sharedReport(reader, { reportId })).resolves.toMatchObject({ id: reportId })
  })
})

/** Count fetch calls whose URL would reach WeCom. The demo spy should stay at zero. */
function callsToWecom(fetchImpl: ReturnType<typeof vi.fn>): number {
  return fetchImpl.mock.calls.filter(call => JSON.stringify(call).includes('qyapi.weixin.qq.com')).length
}

async function agent(ctx: Context, name: string) {
  return (await ctx.agents.create({ sessionId: SessionId(name), agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
}

function reportBody(id: ComplianceReportId, owner: ComplianceReport['owner'], name = ''): ComplianceReport {
  return {
    version: 1, id, owner, createdAt: 1, updatedAt: 2, rulesVersion: RULES_VERSION,
    model: 'test', state: 'completed',
    products: name === '' ? [] : [{
      id: 'product-1' as ComplianceReport['products'][number]['id'], name, state: 'completed', assets: [], coverage: [], findings: [],
    }],
  }
}

async function saveReport(ctx: Context, id: ComplianceReportId, owner: ComplianceReport['owner'], name = ''): Promise<void> {
  const domain = await ctx.storageDomain.open(complianceDomain)
  await domain.table('reports').put(id, reportBody(id, owner, name))
  await domain.close()
}

async function treeText(dir: string): Promise<string> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const parts: Buffer[] = []
  for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
    const path = join(dir, entry.name)
    parts.push(entry.isDirectory() ? Buffer.from(await treeText(path)) : await readFile(path))
  }
  return Buffer.concat(parts).toString('utf8')
}
