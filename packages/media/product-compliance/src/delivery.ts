/** Durable share grants and WeCom send ledger for one inspection report. */
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { exportComplianceExcel } from './excel.ts'
import { complianceOverview } from './overview.ts'
import { renderOverviewPng } from './overview-image.ts'
import type {
  ComplianceForwardOptions, ComplianceReport, ComplianceReportId, ComplianceSharedListing,
} from './types.ts'
import {
  WECOM_USER_ID, WeComSendError, readWeComCredentials, readWecomDirectory, repeatDecision,
  sendWecomOverview, wecomOverviewText,
  type WeComRecipient, type WecomDirectoryCache,
} from './wecom.ts'

const shareRecord = z.object({
  reportId: z.string().min(1),
  accountId: z.string().min(1),
  ownerSessionId: z.string().min(1),
  grantedAt: z.number(),
}).strict()
const sendRecord = z.object({
  reportId: z.string().min(1),
  userId: z.string().min(1),
  sentAt: z.number(),
}).strict()
const deliveryRecord = z.object({
  reportId: z.string().min(1),
  recipient: z.string().min(1),
  fromName: z.string().min(1),
  fromDisplayName: z.string(),
  receivedAt: z.number(),
}).strict()

/** Grants and completed WeCom sends. Reports stay in the inspection domain. */
export const complianceDeliveryDomain = defineDomain({
  name: 'product_compliance_delivery',
  version: 1,
  tables: {
    shares: domainTable(shareRecord),
    wecom_sends: domainTable(sendRecord),
    deliveries: domainTable(deliveryRecord),
  },
})

type ShareRecord = z.infer<typeof shareRecord>
type SendRecord = z.infer<typeof sendRecord>
type DeliveryRecord = z.infer<typeof deliveryRecord>

/** In-memory view of the delivery tables. */
export interface DeliveryStore {
  readonly share: (key: string) => ShareRecord | undefined
  readonly putShare: (key: string, value: ShareRecord) => Promise<void>
  readonly shares: () => Iterable<ShareRecord>
  readonly send: (key: string) => SendRecord | undefined
  readonly putSend: (key: string, value: SendRecord) => Promise<void>
  /** Gateway copy recorded for this home, keyed by report id. */
  readonly delivery: (key: string) => DeliveryRecord | undefined
  /** Record that this home received one report for its gateway login. */
  readonly putDelivery: (key: string, value: DeliveryRecord) => Promise<void>
  /** Every report the gateway has copied into this home. */
  readonly deliveries: () => Iterable<DeliveryRecord>
}

/** Deployment fields the forward path reads. Credential values are not included. */
export interface DeliverySettings {
  readonly wecomAgentId: number
  readonly wecomCorpIdEnv: string
  readonly wecomSecretEnv: string
  readonly wecomRecipients: readonly WeComRecipient[]
  /** Department listed when credentials are present. */
  readonly wecomDepartmentName: string
  /** When true, WeCom uses only `wecomDemoRecipients` and never calls WeCom. */
  readonly wecomDemo: boolean
  /** Members shown and accepted only while `wecomDemo` is true. */
  readonly wecomDemoRecipients: readonly WeComRecipient[]
  readonly shareRecipients: readonly { readonly accountId: string; readonly label: string }[]
}

/**
 * A forward failure with a stable reason. `wecomCode` is set only for WeCom responses.
 */
export class ComplianceDeliveryError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** Stable failure identity. */
  readonly reason: 'not-configured' | 'missing-userid' | 'display-name' | 'unknown-recipient' | 'already-sent'
    | 'rate-limited' | 'wecom-rejected' | 'in-progress' | 'not-shared' | 'sign-in-required' | 'unknown-account'
    | 'gateway-rejected' | 'gateway-too-large'
  /** WeCom errcode when the API returned one. */
  readonly wecomCode?: number
  /** WeCom errmsg when the API returned one. Credential values are absent. */
  readonly wecomError?: string

  /**
   * @param reason - stable failure identity.
   * @param message - English diagnostic without credential values.
   * @param extra - WeCom errcode and errmsg when present.
   */
  constructor(
    reason: ComplianceDeliveryError['reason'], message: string,
    extra?: { wecomCode?: number; wecomError?: string },
  ) {
    super(message)
    this.name = 'ComplianceDeliveryError'
    this.reason = reason
    if (extra?.wecomCode !== undefined) this.wecomCode = extra.wecomCode
    if (extra?.wecomError !== undefined) this.wecomError = extra.wecomError
  }
}

/**
 * Decide whether the caller may read a report that is not their Session.
 * A gateway copy is readable only by `deliveredTo`. The owner Session and a DeepSeek account id do not open it.
 * Every other report allows the owner Session, then a signed-in account id that matches a grant.
 * @param input - owner, caller, grants, and the gateway copy when this home received one.
 * @returns allow, or the reason to refuse.
 */
export function decideReportAccess(input: {
  readonly ownerSessionId: string
  readonly callerSessionId: string
  readonly callerAccountId: string | undefined
  readonly grants: readonly { readonly accountId: string }[]
  /** Set only when this home received the report from the gateway. */
  readonly deliveredTo?: string
  /** `DSH_GATEWAY_USER` for this process. Browser headers are not a source. */
  readonly gatewayUser?: string
}): { ok: true } | { ok: false; reason: 'sign-in-required' | 'not-shared' } {
  if (input.deliveredTo !== undefined) {
    return input.gatewayUser !== undefined && input.gatewayUser !== '' && input.gatewayUser === input.deliveredTo
      ? { ok: true }
      : { ok: false, reason: 'not-shared' }
  }
  if (input.callerSessionId === input.ownerSessionId) return { ok: true }
  if (input.callerAccountId === undefined || input.callerAccountId === '') return { ok: false, reason: 'sign-in-required' }
  if (input.grants.some(grant => grant.accountId === input.callerAccountId)) return { ok: true }
  return { ok: false, reason: 'not-shared' }
}

/**
 * List configured recipients and whether credentials and prior sends exist.
 * @param report - owned report.
 * @param settings - deployment recipient lists and credential variable names.
 * @param store - delivery ledger.
 * @param env - process environment.
 * @param gatewayUser - gateway login for this Host. Absent outside a gateway launch. The share token is not included.
 * @returns options safe to show in the browser.
 */
export function forwardOptionsFor(
  report: ComplianceReport, settings: DeliverySettings, store: DeliveryStore, env: NodeJS.ProcessEnv,
  gatewayUser?: string,
): ComplianceForwardOptions {
  const wecom = configuredWecomRecipients(settings.wecomRecipients).map((recipient) => {
    const sent = store.send(sendKey(report.id, recipient.userId))
    return {
      userId: recipient.userId, label: recipient.label,
      ready: recipient.userId !== '' && recipient.userId !== recipient.label && /^[A-Za-z0-9_\-@.]{1,64}$/u.test(recipient.userId),
      ...(sent === undefined ? {} : { sentAt: sent.sentAt }),
    }
  })
  const login = gatewayLoginOf(gatewayUser)
  const share = login === undefined ? settings.shareRecipients.map(recipient => ({
    accountId: recipient.accountId, label: recipient.label,
    shared: store.share(shareKey(report.id, recipient.accountId)) !== undefined,
  })) : []
  const gateway = login === undefined ? {} : { gateway: true as const, gatewayUser: login }
  if (settings.wecomDemo) {
    return {
      wecomReady: true, wecomDemo: true, share, ...gateway,
      wecom: settings.wecomDemoRecipients.map(recipient => demoView(recipient)),
    }
  }
  const credentials = readWeComCredentials({ corpIdEnv: settings.wecomCorpIdEnv, secretEnv: settings.wecomSecretEnv }, env)
  return { wecomReady: credentials !== undefined, wecom, share, ...gateway }
}

/**
 * List recipients for one report.
 * Demo mode and a deployment without credentials keep {@link forwardOptionsFor}.
 * With credentials, WeCom members come from the visible department and a failed read returns `wecomBlock`.
 * @param input - owned report, deployment settings, and the process directory cache.
 * @returns options safe to show in the browser. Credential values are omitted.
 */
export async function loadForwardOptions(input: {
  readonly report: ComplianceReport
  readonly settings: DeliverySettings
  readonly store: DeliveryStore
  readonly env: NodeJS.ProcessEnv
  readonly fetch: typeof fetch
  readonly now: number
  readonly directory: WecomDirectoryCache
  /** Gateway login for this Host. Absent outside a gateway launch. */
  readonly gatewayUser?: string
}): Promise<ComplianceForwardOptions> {
  const listed = forwardOptionsFor(input.report, input.settings, input.store, input.env, input.gatewayUser)
  if (input.settings.wecomDemo) return listed
  const credentials = readWeComCredentials(
    { corpIdEnv: input.settings.wecomCorpIdEnv, secretEnv: input.settings.wecomSecretEnv }, input.env,
  )
  if (credentials === undefined) return listed
  const directory = await readWecomDirectory({
    ...credentials, departmentName: input.settings.wecomDepartmentName, fetch: input.fetch, now: input.now,
    cache: input.directory,
  })
  const gateway = gatewayFields(listed)
  if (!directory.ok) return { wecomReady: false, wecom: [], share: listed.share, wecomBlock: directory.block, ...gateway }
  return {
    wecomReady: true, share: listed.share, ...gateway,
    wecom: directory.members.map((recipient) => {
      const sent = input.store.send(sendKey(input.report.id, recipient.userId))
      return { userId: recipient.userId, label: recipient.label, ready: true, ...(sent === undefined ? {} : { sentAt: sent.sentAt }) }
    }),
  }
}

/**
 * Trim a deployment WeCom list. An empty list stays empty.
 * @param configured - recipients from deployment configuration.
 * @returns the same people, with surrounding whitespace removed from each field.
 */
function configuredWecomRecipients(configured: readonly WeComRecipient[]): WeComRecipient[] {
  return configured.map(recipient => ({ userId: recipient.userId.trim(), label: recipient.label.trim() }))
}

/** One demo member. The live ledger and the live recipient list are not consulted. */
function demoView(recipient: WeComRecipient): ComplianceForwardOptions['wecom'][number] {
  const userId = recipient.userId.trim()
  const label = recipient.label.trim()
  return { userId, label, ready: userId !== '' && userId !== label && WECOM_USER_ID.test(userId) }
}

/**
 * Send one report through the self-built app and record the send only after WeCom accepts all three messages.
 * Demo mode returns without calling WeCom or writing the live send ledger.
 * @param input - owned report, selected UserID, and process collaborators.
 * @returns `{ demo: true }` when the send was simulated. Otherwise the ledger records the live send.
 */
export async function deliverWecomReport(input: {
  readonly report: ComplianceReport
  readonly userId: string
  readonly confirmRepeat: boolean
  readonly settings: DeliverySettings
  readonly store: DeliveryStore
  readonly env: NodeJS.ProcessEnv
  readonly history: Map<string, number[]>
  readonly fetch: typeof fetch
  readonly now: number
  readonly directory: WecomDirectoryCache
}): Promise<{ readonly demo: true } | undefined> {
  if (input.settings.wecomDemo) {
    const recipient = input.settings.wecomDemoRecipients
      .map(item => ({ userId: item.userId.trim(), label: item.label.trim() }))
      .find(item => item.userId === input.userId.trim() && item.userId !== '' && item.userId !== item.label && WECOM_USER_ID.test(item.userId))
    if (recipient === undefined) throw new ComplianceDeliveryError('unknown-recipient', 'WeCom UserID is not in the configured demo recipient list')
    return { demo: true }
  }
  const credentials = readWeComCredentials(
    { corpIdEnv: input.settings.wecomCorpIdEnv, secretEnv: input.settings.wecomSecretEnv }, input.env,
  )
  const recipient = credentials === undefined
    ? configuredWecomRecipients(input.settings.wecomRecipients).find(item => item.userId === input.userId.trim())
    : (await readWecomDirectory({
      ...credentials, departmentName: input.settings.wecomDepartmentName, fetch: input.fetch, now: input.now,
      cache: input.directory,
    }).then((directory) => {
      if (!directory.ok) throw new ComplianceDeliveryError('wecom-rejected', 'WeCom directory is unavailable')
      return directory.members.find(item => item.userId === input.userId.trim())
    }))
  if (recipient === undefined) throw new ComplianceDeliveryError('unknown-recipient', credentials === undefined
    ? 'WeCom UserID is not in the configured recipient list'
    : 'WeCom UserID is not in the visible department')
  const key = sendKey(input.report.id, recipient.userId)
  const prior = input.store.send(key)
  if (repeatDecision(prior?.sentAt, input.confirmRepeat) === 'confirm') {
    throw new ComplianceDeliveryError('already-sent', 'This report was already sent to this WeCom UserID')
  }
  if (credentials === undefined) throw new ComplianceDeliveryError('not-configured', 'WeCom credentials are not configured')
  const overview = complianceOverview(input.report)
  const recent = input.history.get(recipient.userId) ?? []
  try {
    const sent = await sendWecomOverview({
      agentId: input.settings.wecomAgentId, ...credentials, userId: recipient.userId, label: recipient.label,
      png: await renderOverviewPng(overview), excel: await exportComplianceExcel(input.report),
      excelName: `商品违禁检测-${input.report.id}.xlsx`, text: wecomOverviewText(overview),
      recentSends: recent, now: input.now, fetch: input.fetch,
    })
    input.history.set(recipient.userId, [...recent.filter(at => input.now - at < 60_000), ...sent.sentAt])
  } catch (error) {
    if (error instanceof WeComSendError) {
      throw new ComplianceDeliveryError(error.reason, error.message, {
        ...(error.wecomCode === undefined ? {} : { wecomCode: error.wecomCode }),
        ...(error.wecomError === undefined ? {} : { wecomError: error.wecomError }),
      })
    }
    throw error
  }
  await input.store.putSend(key, { reportId: input.report.id, userId: recipient.userId, sentAt: input.now })
  return undefined
}

/**
 * Grant one configured account access to this report. Repeating the grant keeps the first time.
 * @param input - owned report and the selected account id.
 * @returns after the grant is stored.
 */
export async function grantReportShare(input: {
  readonly report: ComplianceReport
  readonly accountId: string
  readonly settings: DeliverySettings
  readonly store: DeliveryStore
  readonly now: number
}): Promise<void> {
  const accountId = input.accountId.trim()
  const known = input.settings.shareRecipients.some(recipient => recipient.accountId === accountId)
  if (!known) throw new ComplianceDeliveryError('unknown-account', 'dsh account is not in the configured share list')
  const key = shareKey(input.report.id, accountId)
  if (input.store.share(key) !== undefined) return
  await input.store.putShare(key, {
    reportId: input.report.id, accountId, ownerSessionId: input.report.owner, grantedAt: input.now,
  })
}

/**
 * List reports granted to the signed-in account.
 * @param input - caller account and a report lookup.
 * @returns overview counts for each grant whose report still exists.
 */
export async function listGrantedReports(input: {
  readonly callerAccountId: string | undefined
  readonly gatewayUser?: string
  readonly store: DeliveryStore
  readonly load: (reportId: ComplianceReportId) => Promise<ComplianceReport | undefined>
}): Promise<ComplianceSharedListing[]> {
  const login = gatewayLoginOf(input.gatewayUser)
  const accountId = input.callerAccountId?.trim()
  if ((accountId === undefined || accountId === '') && login === undefined) return []
  const seen = new Set<string>()
  const listings: ComplianceSharedListing[] = []
  const push = async (reportId: string): Promise<void> => {
    if (seen.has(reportId)) return
    seen.add(reportId)
    const report = await input.load(reportId as ComplianceReportId)
    if (report === undefined) return
    const overview = complianceOverview(report)
    listings.push({
      reportId: report.id, ownerSessionId: report.owner, updatedAt: report.updatedAt,
      fix: overview.fix, confirm: overview.confirm, unchecked: overview.unchecked,
    })
  }
  if (accountId !== undefined && accountId !== '') {
    for (const grant of input.store.shares()) {
      if (grant.accountId === accountId) await push(grant.reportId)
    }
  }
  if (login !== undefined) {
    for (const delivery of input.store.deliveries()) {
      if (delivery.recipient === login) await push(delivery.reportId)
    }
  }
  return listings
}

/**
 * Read a report for a caller who is the owning Session or a granted signed-in account.
 * @param input - caller identity and the requested report.
 * @returns the saved report. Refusal is a rejected promise with `not-shared` or `sign-in-required`.
 */
export function readGrantedReport(input: {
  readonly report: ComplianceReport | undefined
  readonly callerSessionId: SessionId
  readonly callerAccountId: string | undefined
  readonly gatewayUser?: string
  readonly store: DeliveryStore
}): Promise<ComplianceReport> {
  const report = input.report
  if (report === undefined) {
    return Promise.reject(new ComplianceDeliveryError('not-shared', 'Report is not shared with this account'))
  }
  const grants = [...input.store.shares()].filter(grant => grant.reportId === report.id)
  const delivery = input.store.delivery(report.id)
  const gatewayUser = gatewayLoginOf(input.gatewayUser)
  const decision = decideReportAccess({
    ownerSessionId: report.owner, callerSessionId: input.callerSessionId,
    callerAccountId: input.callerAccountId, grants,
    ...(delivery === undefined ? {} : { deliveredTo: delivery.recipient }),
    ...(delivery !== undefined && gatewayUser !== undefined ? { gatewayUser } : {}),
  })
  if (!decision.ok) {
    return Promise.reject(new ComplianceDeliveryError(decision.reason, 'Report is not shared with this account'))
  }
  return Promise.resolve(report)
}

function gatewayLoginOf(value: string | undefined): string | undefined {
  const login = value?.trim()
  return login === undefined || login === '' ? undefined : login
}

function gatewayFields(options: ComplianceForwardOptions): Pick<ComplianceForwardOptions, 'gateway' | 'gatewayUser'> {
  return options.gateway === true && options.gatewayUser !== undefined
    ? { gateway: true, gatewayUser: options.gatewayUser }
    : {}
}

function shareKey(reportId: string, accountId: string): string {
  return `${reportId}\t${accountId}`
}

function sendKey(reportId: string, userId: string): string {
  return `${reportId}\t${userId}`
}
