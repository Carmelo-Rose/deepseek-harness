/** Forwarding a saved report uses the Host account and records WeCom only after acceptance. */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import { SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { DeepSeekAccount, type AccountUserId } from '@deepseek-ai/dsh-deepseek-account'
import AuthorizationService from '@deepseek-ai/dsh-authorization'
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { ComplianceAssetId, ComplianceReport, ComplianceReportId } from '../src/types.ts'
import { RULES_VERSION } from '../src/rules.ts'
import { complianceDomain } from '../src/schema.ts'
import { REPORT_SHARES_PATH, SHARE_PROTOCOL } from '../src/gateway-share.ts'
import { bootCompliance } from './fixtures/composition.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  for (const close of cleanup.splice(0).reverse()) await close()
})

/** Parse the JSON text this client posts; every stubbed fetch body is a JSON string. */
function postedBody(init: Parameters<typeof fetch>[1]): unknown {
  const body: unknown = init?.body
  if (typeof body !== 'string') throw new Error('expected a JSON string request body')
  const parsed: unknown = JSON.parse(body)
  return parsed
}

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
    expect(options.wecom.some(item => item.label === '何盈快' || item.userId === 'outside-range')).toBe(false)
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

    await ctx.plugin(LocalCredentialProvider, { path: join(root, 'credentials.yaml'), watch: false })
    await ctx.plugin(AuthorizationService)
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
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_USER_HE_YINGKUAI', '何盈快')
    const displayName = await ctx.productCompliance.forwardWecom(owner, { reportId, userId: '何盈快' })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(displayName)).toBe('unknown-recipient')
    vi.stubEnv('PRODUCT_COMPLIANCE_WECOM_USER_HE_YINGKUAI', '')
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
    expect(bodies.every(body => !body.includes(corp) && !body.includes(secret) && !body.includes('何盈快'))).toBe(true)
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
    expect(afterSend.wecom.map(item => item.label)).toEqual(['成员', '范围外'])
    expect(afterSend.wecom.some(item => item.label === '何盈快')).toBe(false)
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
      shareRecipients: [{ accountId: 'acct-1', label: '李四' }],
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
    expect(options.wecom.some(item => item.label === '何盈快' || item.userId === 'member-a')).toBe(false)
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
    await expect(ctx.productCompliance.shareReport(owner, { reportId, accountId: 'acct-1' })).resolves.toEqual({ shared: true })
    const granted = await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(granted.wecomDemo).toBe(true)
    expect(granted.share).toEqual([{ accountId: 'acct-1', label: '李四', shared: true }])
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('delivers a gateway share while WeCom demo mode is on', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-demo-gateway-'))
    cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    vi.stubEnv('DSH_GATEWAY_SHARE_TOKEN', 'share-token-value')
    vi.stubEnv('DSH_GATEWAY_INTERNAL_URL', 'http://127.0.0.1:9')
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = requestUrl(input)
      expect(url).toBe(`http://127.0.0.1:9${REPORT_SHARES_PATH}`)
      expect(url).not.toContain('qyapi.weixin.qq.com')
      const body = postedBody(init) as { recipients: readonly string[] }
      expect(body.recipients).toEqual(['zhangsan'])
      return Response.json({ results: [{ name: 'zhangsan', ok: true }] })
    })
    vi.stubGlobal('fetch', fetchImpl)
    const ctx = await bootCompliance(root, {
      wecomDemo: true,
      wecomDemoRecipients: [{ label: '演示成员甲', userId: 'demo-member-a' }],
      shareRecipients: [{ accountId: 'acct-1', label: '李四' }],
    })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const owner = await agent(ctx, 'owner')
    const reportId = randomUUID() as ComplianceReportId
    await saveReport(ctx, reportId, owner.session.id)
    const options = await ctx.productCompliance.forwardOptions(owner, { reportId })
    expect(options.wecomDemo).toBe(true)
    expect(options.wecom.map(item => item.label)).toEqual(['演示成员甲'])
    expect(options.gateway).toBe(true)
    expect(options.share).toEqual([])
    const shared = await ctx.productCompliance.shareReport(owner, { reportId, recipients: ['zhangsan'] })
    expect(shared).toEqual({ shared: true, results: [{ name: 'zhangsan', ok: true }] })
    expect(shared).not.toMatchObject({ demo: true })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    await expect(ctx.productCompliance.forwardWecom(owner, { reportId, userId: 'demo-member-a' })).resolves.toEqual({
      sent: true, userId: 'demo-member-a', demo: true,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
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
      const body = postedBody(init) as { recipients: string[]; report: { id: string; payload: { id: string } } }
      expect(body.recipients).toEqual(['bob', 'cara'])
      expect(body.report.id).toBe(reportId)
      expect(body.report.payload.id).toBe(reportId)
      expect(JSON.stringify(body)).not.toContain(otherId)
      expect(init?.headers).toMatchObject({ authorization: 'Bearer share-token-value' })
      return Response.json({ results: [{ name: 'bob', ok: true }, { name: 'cara', ok: false, reason: 'rejected' }] })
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
      shared: true,
      results: [
        { name: 'bob', ok: true },
        { name: 'cara', ok: false, reason: 'rejected' },
        { name: 'alice', ok: false, reason: 'self' },
      ],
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
    fetchImpl.mockResolvedValueOnce(new Response(JSON.stringify({
      results: [{ name: 'bob', ok: true }], leak: 'SECRET=abc',
    }), { status: 413, headers: { 'content-type': 'application/json' } }))
    const tooLarge = await ctx.productCompliance.shareReport(owner, { reportId, recipients: ['bob'] })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(tooLarge)).toBe('gateway-too-large')
    expect(JSON.stringify(tooLarge)).not.toContain('SECRET')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET')
    fetchImpl.mockRejectedValueOnce(new Error('SECRET-network'))
    const offline = await ctx.productCompliance.shareReport(owner, { reportId, recipients: ['bob'] })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(offline)).toBe('gateway-rejected')
    expect(JSON.stringify(offline)).not.toContain('SECRET')
  })

  it('refuses share deliveries once shutdown starts and writes no report or chunk', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-compliance-gateway-drain-'))
    cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    vi.stubEnv('DSH_GATEWAY_SHARE_TOKEN', 'share-token-value')
    const ctx = await bootCompliance(root, {}, { web: true })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const port = ctx.webServer.port
    if (port === undefined) throw new Error('expected the share route to listen')
    const base = `http://127.0.0.1:${String(port)}/__share/internal/deliveries`
    const owner = await agent(ctx, 'owner')
    const reportId = randomUUID() as ComplianceReportId
    const headers = { 'content-type': 'application/json', authorization: 'Bearer share-token-value' }
    const picture = Buffer.from(PNG_BASE64, 'base64')
    const shareId = randomUUID()
    const chunkBody = JSON.stringify({
      kind: 'attachment-chunk', protocol: SHARE_PROTOCOL, shareId,
      from: { name: 'sender', displayName: '发送人' }, reportId,
      attachmentId: `sha256:${createHash('sha256').update(picture).digest('hex')}`,
      index: 0, total: 1, dataB64: picture.toString('base64'),
    })
    const reportBodyText = JSON.stringify({
      from: { name: 'sender', displayName: '发送人' },
      report: { id: reportId, title: '帽子', payload: reportBody(reportId, owner.session.id, '帽子') },
    })
    const beforeHome = await treeText(join(root, 'home'))
    const beforeStorage = await treeText(join(root, 'storage'))
    process.emit('SIGTERM')
    const chunked = await fetch(base, { method: 'POST', headers, body: chunkBody })
    process.emit('SIGINT')
    await ctx.parallel('app-boot/before-shutdown')
    const delivered = await fetch(base, { method: 'POST', headers, body: reportBodyText })
    expect(chunked.status).toBe(503)
    expect(await chunked.json()).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
    expect(delivered.status).toBe(503)
    expect(await delivered.json()).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
    expect(await treeText(join(root, 'home'))).toBe(beforeHome)
    expect(await treeText(join(root, 'storage'))).toBe(beforeStorage)
    const stored = await ctx.productCompliance.sharedReport(await agent(ctx, 'reader'), { reportId })
      .then(() => 'stored', () => 'absent')
    expect(stored).toBe('absent')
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
    await ctx.plugin(LocalCredentialProvider, { path: join(root, 'credentials.yaml'), watch: false })
    await ctx.plugin(AuthorizationService)
    new FixtureAccount(ctx)
    vi.stubEnv('DSH_GATEWAY_USER', 'mallory')
    const otherLogin = await ctx.productCompliance.sharedReport(reader, { reportId }).then(() => undefined, (error: unknown) => error)
    expect(reason(otherLogin)).toBe('not-shared')
    await expect(ctx.productCompliance.exportReport(reader, { reportId })).rejects.toThrow('unavailable in this Session')
    await expect(ctx.productCompliance.sharedReports(reader, {})).resolves.toEqual({ reports: [] })
    const unforwarded = await ctx.productCompliance.sharedReport(reader, { reportId: otherId })
      .then(() => undefined, (error: unknown) => error)
    expect(reason(unforwarded)).toBe('not-shared')
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    await expect(ctx.productCompliance.sharedReport(reader, { reportId })).resolves.toMatchObject({ id: reportId })
    const raceId = randomUUID() as ComplianceReportId
    const raceBody = JSON.stringify({
      from: { name: 'sender', displayName: '发送人' },
      report: { id: raceId, title: '并行', payload: reportBody(raceId, reader.session.id, '并行') },
    })
    const [left, right] = await Promise.all([
      fetch(base, { method: 'POST', headers, body: raceBody }),
      fetch(base, { method: 'POST', headers, body: raceBody }),
    ])
    expect([left.status, right.status].sort()).toEqual([200, 200])
    const racePayloads = [await left.json(), await right.json()] as Array<{ ok: boolean; duplicate?: boolean }>
    expect(racePayloads.filter(item => item.duplicate === true)).toHaveLength(1)
    await expect(ctx.productCompliance.sharedReport(reader, { reportId: raceId })).resolves.toMatchObject({
      products: [{ name: '并行' }],
    })
  })

  it('copies referenced PNG and JPEG bytes into the recipient home', async () => {
    const aliceRoot = await mkdtemp(join(tmpdir(), 'dsh-compliance-share-alice-'))
    const bobRoot = await mkdtemp(join(tmpdir(), 'dsh-compliance-share-bob-'))
    cleanup.push(async () => { await rm(aliceRoot, { recursive: true, force: true }) })
    cleanup.push(async () => { await rm(bobRoot, { recursive: true, force: true }) })
    vi.stubEnv('DSH_GATEWAY_USER', 'alice')
    vi.stubEnv('DSH_GATEWAY_SHARE_TOKEN', 'share-token-value')
    vi.stubEnv('DSH_GATEWAY_INTERNAL_URL', 'http://127.0.0.1:9')
    const alice = await bootCompliance(aliceRoot)
    const bob = await bootCompliance(bobRoot, {}, { web: true })
    let aliceClosed = false
    cleanup.push(async () => { if (!aliceClosed) await alice.fiber.dispose() })
    cleanup.push(async () => { await bob.fiber.dispose() })
    const owner = await agent(alice, 'owner')
    const reader = await agent(bob, 'reader')
    const png = Buffer.from(PNG_BASE64, 'base64')
    const jpeg = Buffer.from(JPEG_BASE64, 'base64')
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(jpeg.subarray(0, 3).toString('hex')).toBe('ffd8ff')
    expect(jpeg.subarray(jpeg.byteLength - 2).toString('hex')).toBe('ffd9')
    const extra = Buffer.from(png)
    extra[extra.byteLength - 1] = extra[extra.byteLength - 1] === 0 ? 1 : 0
    const pngFile = await alice.attachments.saveFile({ data: png, name: 'hat.png' })
    const jpegFile = await alice.attachments.saveFile({ data: jpeg, name: 'hat.jpg' })
    const extraFile = await alice.attachments.saveFile({ data: extra, name: 'extra.png' })
    const reportId = randomUUID() as ComplianceReportId
    const otherId = randomUUID() as ComplianceReportId
    const sourceUrl = 'https://example.invalid/not-fetched'
    await saveCustom(alice, imageReport(reportId, owner.session.id, pngFile, jpegFile, sourceUrl))
    await saveCustom(alice, imageReport(otherId, owner.session.id, extraFile, extraFile, sourceUrl))
    const realFetch = globalThis.fetch
    const posted: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (!url.includes('/__gw/internal/report-shares')) return realFetch(input, init)
      const body = postedBody(init) as Record<string, unknown> & { recipients?: string[] }
      posted.push(body)
      return Response.json({ results: (body.recipients ?? []).map(name => ({ name, ok: true })) })
    })
    await expect(alice.productCompliance.shareReport(owner, { reportId, recipients: ['bob'] })).resolves.toMatchObject({
      shared: true, results: [{ name: 'bob', ok: true }],
    })
    expect(posted.map(item => item.kind)).toEqual(['attachment-chunk', 'attachment-chunk', 'report'])
    const wire = JSON.stringify(posted)
    expect(wire).not.toContain(String(extraFile.attachmentId))
    expect(wire).not.toContain(otherId)
    const reportPost = posted.find(item => item.kind === 'report')
    expect(JSON.stringify(reportPost?.manifest)).not.toContain(sourceUrl)
    expect(JSON.stringify(posted.filter(item => item.kind === 'attachment-chunk'))).not.toContain(sourceUrl)
    expect(wire).not.toContain('share-token-value')
    const port = bob.webServer.port
    if (port === undefined) throw new Error('expected the share route to listen')
    const endpoint = `http://127.0.0.1:${String(port)}/__share/internal/deliveries`
    vi.stubEnv('DSH_GATEWAY_USER', 'bob')
    const headers = { 'content-type': 'application/json', authorization: 'Bearer share-token-value' }
    for (const body of posted) {
      const delivered = await realFetch(endpoint, { method: 'POST', headers, body: inbound(body) })
      expect(delivered.status).toBe(200)
      expect(await delivered.json()).toEqual({ ok: true })
    }
    const stored = await bob.productCompliance.sharedReport(reader, { reportId })
    const assets = stored.products[0]?.assets ?? []
    const pngAsset = assets.find(asset => asset.file?.name === 'hat.png')
    const jpegAsset = assets.find(asset => asset.file?.name === 'hat.jpg')
    if (pngAsset === undefined || jpegAsset === undefined) throw new Error('expected both image files')
    const storedPng = pngAsset.file
    const storedJpeg = jpegAsset.file
    if (storedPng === undefined || storedJpeg === undefined) throw new Error('expected both image files')
    const pngRead = await bob.productCompliance.asset(reader, { reportId, assetId: pngAsset.id }, AbortSignal.timeout(5_000))
    const jpegRead = await bob.productCompliance.asset(reader, { reportId, assetId: jpegAsset.id }, AbortSignal.timeout(5_000))
    expect(Buffer.from(pngRead.data).equals(png)).toBe(true)
    expect(Buffer.from(jpegRead.data).equals(jpeg)).toBe(true)
    expect(`sha256:${createHash('sha256').update(pngRead.data).digest('hex')}`).toBe(String(storedPng.attachmentId))
    expect(`sha256:${createHash('sha256').update(jpegRead.data).digest('hex')}`).toBe(String(storedJpeg.attachmentId))
    const pngPath = bob.attachments.fileHostPath(storedPng)
    const jpegPath = bob.attachments.fileHostPath(storedJpeg)
    if (pngPath === undefined || jpegPath === undefined) throw new Error('expected stored image paths')
    expect(pngPath.startsWith(join(bobRoot, 'home'))).toBe(true)
    expect(jpegPath.startsWith(join(aliceRoot, 'home'))).toBe(false)
    await expect(readFile(join(bobRoot, 'home', 'attachments', 'v1', 'file-objects', shaDir(extraFile), shaLeaf(extraFile))))
      .rejects.toThrow()
    const duplicate = await realFetch(endpoint, { method: 'POST', headers, body: inbound(posted.at(-1) ?? {}) })
    expect(duplicate.status).toBe(200)
    expect(await duplicate.json()).toEqual({ ok: true, duplicate: true })
    expect((await realFetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
    vi.stubEnv('DSH_GATEWAY_USER', '')
    expect((await realFetch(endpoint, { method: 'POST', headers, body: '{}' })).status).toBe(404)
    vi.stubEnv('DSH_GATEWAY_USER', 'carol')
    const otherLogin = await bob.productCompliance.sharedReport(reader, { reportId }).then(() => undefined, (error: unknown) => error)
    expect(reason(otherLogin)).toBe('not-shared')
    await rm(join(aliceRoot, 'home', 'attachments'), { recursive: true, force: true })
    await alice.fiber.dispose()
    aliceClosed = true
    vi.stubEnv('DSH_GATEWAY_USER', 'bob')
    const afterSender = await bob.productCompliance.asset(reader, { reportId, assetId: pngAsset.id }, AbortSignal.timeout(5_000))
    expect(Buffer.from(afterSender.data).equals(png)).toBe(true)
  }, 60_000)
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
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  })
  const parts: Buffer[] = []
  for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
    const path = join(dir, entry.name)
    parts.push(entry.isDirectory() ? Buffer.from(await treeText(path)) : await readFile(path))
  }
  return Buffer.concat(parts).toString('utf8')
}

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
const JPEG_BASE64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9k='

function imageReport(
  id: ComplianceReportId, owner: ComplianceReport['owner'],
  left: FileAttachmentRef, right: FileAttachmentRef, sourceUrl: string,
): ComplianceReport {
  const asset = (assetId: string, file: FileAttachmentRef, mediaType: string) => ({
    id: assetId as ComplianceAssetId, relativePath: file.name, part: 'main' as const, kind: 'image' as const,
    file, mediaType, width: 1, height: 1,
  })
  return {
    version: 1, id, owner, createdAt: 1, updatedAt: 2, rulesVersion: RULES_VERSION, model: 'test', state: 'completed',
    products: [{
      id: 'product-1' as ComplianceReport['products'][number]['id'], name: '渔夫帽', state: 'completed',
      assets: [
        asset('hat-png', left, 'image/png'),
        asset('hat-jpg', right, 'image/jpeg'),
        { id: 'page' as ComplianceAssetId, relativePath: 'page', part: 'detail', kind: 'text', sourceUrl },
      ],
      coverage: [], findings: [],
    }],
  }
}

async function saveCustom(ctx: Context, report: ComplianceReport): Promise<void> {
  const domain = await ctx.storageDomain.open(complianceDomain)
  await domain.table('reports').put(report.id, report)
  await domain.close()
}

function inbound(body: Record<string, unknown>): string {
  const { recipients: _recipients, ...rest } = body
  void _recipients
  return JSON.stringify({ ...rest, from: { name: 'alice', displayName: '爱丽丝' } })
}

function shaLeaf(ref: FileAttachmentRef): string {
  return String(ref.attachmentId).slice('sha256:'.length)
}

function shaDir(ref: FileAttachmentRef): string {
  return shaLeaf(ref).slice(0, 2)
}
