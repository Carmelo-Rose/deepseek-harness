/** Session-owned product inspection, immutable evidence, and interactive collection. */
import { createHash, randomUUID } from 'node:crypto'
import { basename, isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { isImageAdmissionError } from '@deepseek-ai/dsh-attachment'
import type { AdmittedPromptContentPart, AttachmentId, FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type {} from '@deepseek-ai/dsh-client-file-upload'
import type { StagedAttachment } from '@deepseek-ai/dsh-client-file-upload/types'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import type { JobHandle, JobOutcome } from '@deepseek-ai/dsh-jobs'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import { managedBaseUrl, readManagedKey, readManagedModelRoute, type ManagedModelRoute } from '@deepseek-ai/dsh-util-values/managed-model-routing'

/** Report-recorded model label for a managed route; the provider prefix keeps a switch of source from resuming old reports. */
function managedReportModel(route: ManagedModelRoute): string {
  return route.provider === 'qianwen-plan' ? `qianwen-plan/${route.model}` : `qianwen/${route.model}`
}

/** Inverse of {@link managedReportModel}; undefined for a report that used the configured (unmanaged) model. */
function managedRouteOfReport(model: string): ManagedModelRoute | undefined {
  if (model.startsWith('qianwen-plan/')) return { provider: 'qianwen-plan', model: model.slice('qianwen-plan/'.length) }
  if (model.startsWith('qianwen/')) return { provider: 'qianwen', model: model.slice('qianwen/'.length) }
  return undefined
}
import type { Session } from '@deepseek-ai/dsh-session'
import { SessionTitleProviderId } from '@deepseek-ai/dsh-session-title'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { Remote, RemoteError, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { createConcurrencyLimit, mapConcurrent } from './concurrency.ts'
import { uncheckedMaterialCount, uncheckedSectionCount } from './coverage.ts'
import { complianceFindingCopy, complianceProductConclusion } from './presentation-zh.ts'
import { isCurrentComplianceFinding } from './presentation.ts'
import { Config, validateConfig } from './config.ts'
import { loadLogoStandards } from './logo-standards.ts'
import { readMasterWorkbook, type MasterWorkbookSnapshot } from './master-workbook.ts'
import { evaluateMasterProduct } from './master-evaluate.ts'
import { notifyParentShareDraining } from './parent-ipc.ts'
import { complianceDomain, complianceQuerySchema, complianceStartSchema } from './schema.ts'
import { browseComplianceSource, containedDirectory, safeRelativePath, snapshotComplianceSource, ComplianceSourceError } from './sources.ts'
import { materialCoverage, prepareMaterials, type ComplianceMaterialIO } from './materials.ts'
import { AuditFailure, inspectProduct, type ComplianceCachedRecognition, type ComplianceDetectorOptions, type ComplianceModelInput } from './detector.ts'
import { COMPLIANCE_RULES, RULES_VERSION } from './rules.ts'
import { exportComplianceExcel } from './excel.ts'
import {
  ComplianceDeliveryError, complianceDeliveryDomain, decideReportAccess, deliverWecomReport, loadForwardOptions,
  grantReportShare, listGrantedReports, readGrantedReport, type DeliveryStore,
} from './delivery.ts'
import { probeEgressAtStartup } from './egress-probe.ts'
import {
  SHARE_DELIVERIES_PATH, GatewayShareError, chainShareCommit, commitGatewayShare, gatewayLogin, gatewayShareTarget,
  handleShareDelivery, postGatewayReport, readShareAttachment, releaseShareCommit, shareStagingDirectory, ShareStaging,
  type AcceptedShare, type ShareChunk, type ShareCommitResult,
} from './gateway-share.ts'
import { type WecomDirectoryCache } from './wecom.ts'
import { isPinduoduoMerchantUrl, normalizeInspectionUrl, PinduoduoCollectorError } from './pinduoduo-policy.ts'
import { PinduoduoCollector } from './pinduoduo.ts'
import { TaobaoCollector, TaobaoCollectorError, TAOBAO_LOGIN_OWNER } from './taobao.ts'
import { TaobaoTunnel } from './taobao-tunnel.ts'
import type {
  ComplianceAccount, ComplianceAssetId, ComplianceBrowserAction, ComplianceBrowserFrame, ComplianceBrowseRequest, ComplianceCapabilities,
  ComplianceControlId, ComplianceControlRequest, ComplianceDirectory, ComplianceMaterialFile, ComplianceProduct,
  ComplianceProductId, CompliancePublished, CompliancePublishedFinding, ComplianceQueryRequest, ComplianceReport, ComplianceReportId,
  ComplianceReportRequest, ComplianceResumeRequest, ComplianceStarted, ComplianceStartRequest, ComplianceMaterialGroup,
  ComplianceSubmittedFolder, ComplianceForwardOptions, ComplianceSharedListing, ComplianceWecomForwardRequest,
  ComplianceWecomForwardResult, ComplianceSharePersonResult, ComplianceShareRequest,
} from './types.ts'

export { Config } from './config.ts'
export type { ComplianceRoot } from './config.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Session-owned inspection and evidence service. */
    productCompliance: ProductCompliance
  }
}
declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap { productCompliance: 'product-compliance' }
}
declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Exact external-model input, committed before transmission; credentials are excluded.
     * @param data - report, product, and reconstructable inspection request.
     */
    'productCompliance/model-input': { readonly reportId: ComplianceReportId; readonly productId: ComplianceProductId; readonly input: ComplianceModelInput }
    /**
     * Retained external-model answer associated with its preceding input.
     * @param data - report, product, input identity, and original response text.
     */
    'productCompliance/model-output': { readonly reportId: ComplianceReportId; readonly productId: ComplianceProductId; readonly inputId: string; readonly raw: string }
  }
}

interface Execution {
  readonly controller: AbortController
  readonly done: Promise<JobOutcome>
  readonly jobId: string
}

/** Staged uploads keep the Session-facing file reference that inspection snapshots and prompts retain. */
function stagedFileRef(staged: StagedAttachment, fallbackName: string): FileAttachmentRef {
  const { attachment } = staged
  return { attachmentId: attachment.attachmentId, name: attachment.name ?? fallbackName, bytes: attachment.bytes }
}

const reportRequest = z.object({ reportId: z.uuid().transform(value => value as ComplianceReportId) }).strict()
const wecomForwardRequest = reportRequest.extend({ userId: z.string(), confirmRepeat: z.boolean().optional() }).strict()
const shareRequest = z.union([
  reportRequest.extend({ accountId: z.string() }).strict(),
  reportRequest.extend({ recipients: z.array(z.string().min(1)).min(1).max(100) }).strict(),
])
const resumeRequest = reportRequest.extend({
  productId: z.string().min(1).transform(value => value as ComplianceProductId).optional(),
}).strict()
const browseRequest = z.object({ rootId: z.string().min(1), relativePath: z.string() }).strict()
const masterRequest = reportRequest.extend({ productId: z.string().min(1).transform(value => value as ComplianceProductId) }).strict()
const masterSelectRequest = masterRequest.extend({
  row: z.number().int().positive(), version: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict()
const controlRequest = reportRequest.extend({ controlId: z.string().min(1).transform(value => value as ComplianceControlId) }).strict()
const loginRequest = z.object({ controlId: z.string().min(1).transform(value => value as ComplianceControlId) }).strict()
function masterVersion(snapshot: MasterWorkbookSnapshot, settings: Pick<Config, 'masterSheetName' | 'masterSizeDefaultUnit'>): string {
  return createHash('sha256').update(JSON.stringify({ sheet: settings.masterSheetName,
    rows: snapshot.rows, sizeDefaultUnit: settings.masterSizeDefaultUnit })).digest('hex')
}

/** Business rules whose placeholder needs internal records the inspection never has. */
const RECORD_ONLY_RULES = new Set(['price-floor', 'approval-status', 'parameter-accuracy'])

/**
 * Summary used by both the model-free conversation card and report history.
 * @param report - committed report snapshot.
 * @returns stable report identity and visible counts.
 */
export function summarizeComplianceReport(report: ComplianceReport): CompliancePublished {
  const findings = report.products.flatMap(product => product.findings.filter(isCurrentComplianceFinding))
  const items = report.products.map(product => ({
    productId: product.id, name: product.name, state: product.state,
    ...findingCounts(product.findings.filter(isCurrentComplianceFinding)),
    unchecked: Math.max(product.findings.filter(finding => isCurrentComplianceFinding(finding) && finding.status === 'unchecked').length,
      uncheckedSectionCount(product), uncheckedMaterialCount(product)),
    retryable: retryableProduct(product),
    ...(product.error === undefined ? {} : { reason: product.error }),
    highlights: highlights(product.findings.filter(isCurrentComplianceFinding)),
  }))
  const failed = report.products.filter(product => product.state === 'failed' || product.state === 'awaiting-user')
  const reason = failed.find(product => product.error !== undefined)?.error ?? report.error
  return {
    reportId: report.id, state: report.state, products: report.products.length,
    findings: findings.length,
    issues: items.reduce((count, item) => count + item.issues, 0),
    confirm: items.reduce((count, item) => count + item.confirm, 0),
    unchecked: items.reduce((count, item) => count + item.unchecked, 0),
    failedProducts: failed.length,
    ...(reason === undefined ? {} : { reason }),
    items,
  }
}

function retryableProduct(product: ComplianceProduct): boolean {
  if (product.retryable !== undefined) return product.retryable
  if (product.state !== 'completed') return product.sourceUrl !== undefined || product.assets.some(asset => asset.kind !== 'unsupported' && asset.unavailableReason === undefined)
  return product.findings.some(finding => finding.status === 'unchecked' && (finding.evidence.assetId === undefined
    ? product.assets.some(asset => asset.kind !== 'unsupported' && asset.unavailableReason === undefined)
    : product.assets.some(asset => asset.id === finding.evidence.assetId && asset.kind === 'image' && asset.file !== undefined && asset.unavailableReason === undefined)))
}

function inspectionTitle(name: string, count: number): string {
  const code = name.match(/(?<!\d)62\d{6}(?!\d)/u)?.[0]
  return `检测 · ${code ?? name}${count > 1 ? ` 等 ${count} 个商品` : ''}`
}

function isConfirmation(finding: ComplianceProduct['findings'][number]): boolean {
  return (finding.status === 'suspected' || finding.status === 'needs-evidence')
    && !(RECORD_ONLY_RULES.has(finding.ruleId) && finding.evidence.quote === '')
}

function findingCounts(findings: ComplianceProduct['findings']): { issues: number; confirm: number } {
  return { issues: findings.filter(finding => finding.status === 'issue').length,
    confirm: findings.filter(isConfirmation).length }
}

/** The card names at most this many problems per product; the report holds the rest. */
const CARD_HIGHLIGHTS = 3

function highlights(findings: ComplianceProduct['findings']): CompliancePublishedFinding[] {
  const fixes = findings.filter(finding => finding.status === 'issue')
  return [...fixes, ...findings.filter(isConfirmation)].slice(0, CARD_HIGHLIGHTS).map(finding => ({
    findingId: finding.id, ruleId: finding.ruleId, kind: finding.status === 'issue' ? 'fix' : 'confirm', summary: complianceFindingCopy(finding).summary,
  }))
}

function completionSummary(report: ComplianceReport): string {
  return report.products.map((product) => {
    const counts = new Map<string, number>()
    for (const finding of product.findings.filter(isCurrentComplianceFinding)) {
      if (finding.status !== 'issue' && !isConfirmation(finding)) continue
      counts.set(finding.ruleId, (counts.get(finding.ruleId) ?? 0) + 1)
    }
    const rules = [...counts].sort((left, right) => right[1] - left[1]).slice(0, 3)
      .map(([ruleId, count]) => `${COMPLIANCE_RULES.find(rule => rule.id === ruleId)?.label ?? ruleId} ${count}处`)
    const result = complianceProductConclusion(product, report.rulesVersion)
    return `${product.name}：${result}${rules.length === 0 ? '' : `（${rules.join('、')}）`}${product.error === undefined ? '' : `；未完成：${product.error}`}`
  }).join('\n')
}

/**
 * Explain a product failure in words an operator can act on; raw errors go to the Host log only.
 * @param error - failure raised while collecting or inspecting one product.
 * @returns one Chinese sentence naming the cause and the next step.
 */
export function complianceFailureReason(error: unknown): string {
  if (error instanceof AuditFailure) return '检测记录保存失败，检测已停止，请联系管理员检查存储'
  if (error instanceof PinduoduoCollectorError) {
    return {
      'invalid-url': '这不是拼多多商家后台的商品链接，请检查链接',
      'preview-login': '请先在服务机浏览器登录拼多多，再重试',
      'preview-missing': '没有找到商品详情右侧的手机预览，请确认打开的是商品详情页',
      'browser-operation': '拼多多预览读取失败，请重试',
      'download-limit': '预览图片超过下载上限，请联系管理员调高限制',
      'blocked-network': '预览跳转到了不允许访问的网站，无法检测',
      timeout: '商品预览读取超时，详情还未检查，请重试',
    }[error.code]
  }
  if (error instanceof TaobaoCollectorError) {
    return {
      'invalid-url': '这不是淘宝或天猫的商品链接，请检查链接',
      'blocked-network': '商品页面跳转到了不允许访问的网站，无法检测',
      'download-limit': '商品页面内容超过下载上限，请联系管理员调高限制',
      'browser-unavailable': '检测浏览器暂时无法连接，请联系管理员',
      'browser-proxy': '检测浏览器的连接设置不完整，请联系管理员',
      'browser-busy': '检测浏览器正忙，请稍后重试',
      'control-expired': '登录窗口已过期，请重新打开',
      'invalid-input': '浏览器操作无效，请重试',
      'browser-operation': '没能打开商品页面，请重试',
      'collector-closed': '检测服务正在重启，请稍后重试',
      timeout: '商品页面加载超时，请重试',
    }[error.code]
  }
  if (error instanceof ComplianceSourceError) return '素材读取失败，请检查共享盘连接后重试'
  return '检测出错，请重试；多次失败请联系管理员'
}

/** Shared business service for direct Web interactions and model-facing tools. */
export class ProductCompliance extends TypertRemoteService {
  /** Resources retained until all owned work and browser contexts close. */
  static inject = ['agents', 'attachments', 'sessions', 'jobs', 'storageDomain']
  /** Loader validator for source roots, model settings, and resource limits. */
  static Config = Config

  private readonly settings: Config
  private logoReferences: NonNullable<ComplianceDetectorOptions['logoComparison']>['references'] = []
  private domain: Promise<Domain<typeof complianceDomain>> | undefined
  private deliveryPromise: Promise<Domain<typeof complianceDeliveryDomain>> | undefined
  private readonly wecomHistory = new Map<string, number[]>()
  private readonly wecomInflight = new Set<string>()
  private readonly wecomDirectory: WecomDirectoryCache = {}
  private readonly active = new Map<ComplianceReportId, Execution>()
  private collector: TaobaoCollector | undefined
  private pddCollector: PinduoduoCollector | undefined
  private tunnel: TaobaoTunnel | undefined
  private browserOwner: ComplianceReportId | undefined
  private closing = false
  private readonly lifetime = new AbortController()
  private readonly starts = new Map<string, Promise<ComplianceStarted>>()
  private readonly controls = new Map<ComplianceReportId, Promise<void>>()
  private readonly reconciliations = new Map<ComplianceReportId, Promise<void>>()
  private shareStaging: ShareStaging | undefined
  private shareDraining = false
  private readonly shareWrites = new Map<string, Promise<void>>()
  /**
   * Refuse new share writes and notify the parent the first time drain starts.
   * A chunk or report write that has already started still finishes.
   */
  private readonly beginShareDrain = (): void => {
    if (this.shareDraining) return
    this.shareDraining = true
    notifyParentShareDraining()
  }

  /**
   * @param ctx - Host services supplying Agent ownership, jobs, storage, and attachments.
   * @param config - Loader-resolved deployment settings.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'productCompliance')
    this.settings = validateConfig(config)
    if (config.browserCdpUrl === undefined && config.browserProfileDir !== undefined && !isAbsolute(config.browserProfileDir)) {
      throw /* plain-error: ProductCompliance throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: browserProfileDir must be an absolute, tenant-private directory')
    }
    ctx.effect(async () => {
      // Default off. One public-IPv4 observation after the launcher installed the proxy.
      // Not awaited: a slow or failed probe must not delay the tunnel or fail Host startup.
      probeEgressAtStartup((line) => { ctx.logger('productCompliance').info(line) }, fetch)
      this.logoReferences = await loadLogoStandards(this.settings, this.io(), this.lifetime.signal)
      if (this.settings.browserTunnelListenPort !== undefined) {
        this.tunnel = new TaobaoTunnel({
          dnsServers: this.settings.browserDnsServers, allowFakeIp: this.settings.browserAllowFakeIp,
          timeoutMs: this.settings.visionTimeoutMs, maxConnections: this.settings.limits.maxFiles,
          maxBytes: this.settings.limits.maxTotalBytes,
        })
        const endpoint = await this.tunnel.listen(this.settings.browserTunnelListenPort)
        ctx.logger('productCompliance').info('Taobao CONNECT tunnel listening at %s', endpoint)
      }
      return async () => {
        this.closing = true
        this.lifetime.abort(/* plain-error: ProductCompliance constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Inspection Host stopped'))
        await Promise.allSettled([...this.starts.values(), ...this.controls.values(), ...this.reconciliations.values()])
        const executions = [...this.active.values()]
        for (const execution of executions) execution.controller.abort(/* plain-error: ProductCompliance constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Inspection Host stopped'))
        await Promise.all(executions.map(execution => execution.done))
        try { await this.collector?.close() }
        finally {
          try { await this.tunnel?.close() }
          finally {
            await this.domain?.then(domain => domain.close())
            await this.deliveryPromise?.then(domain => domain.close())
          }
        }
      }
    }, 'product-compliance: owned tasks, browser, and report storage')
    this.registerShareRoute()
    ctx.on('app-boot/before-shutdown', this.beginShareDrain, { global: true })
    ctx.effect(() => {
      process.on('SIGTERM', this.beginShareDrain)
      process.on('SIGINT', this.beginShareDrain)
      return () => {
        this.beginShareDrain()
        process.off('SIGTERM', this.beginShareDrain)
        process.off('SIGINT', this.beginShareDrain)
      }
    }, 'product-compliance: share drain')
  }

  /**
   * Probe configured roots on each request so a reconnected drive becomes available immediately.
   * @param agent - receiving Agent resolved by the Gateway.
   * @param _request - empty request.
   * @returns source labels, current availability, and intake limits.
   */
  @Remote('capabilities')
  async capabilities(agent: Agent, _request: {}): Promise<ComplianceCapabilities> {
    this.assertAgent(agent)
    const roots = await Promise.all(this.settings.roots.map(async (root) => {
      const available = await containedDirectory(root, '').then(() => true, () => false)
      return { id: root.id, label: root.label, available }
    }))
    return { roots, limits: this.settings.limits, rulesVersion: RULES_VERSION }
  }

  /**
   * Browse one configured read-only source.
   * @param agent - receiving Agent.
   * @param request - source id and relative folder.
   * @returns directory entries without Host paths.
   */
  @Remote('browse')
  async browse(agent: Agent, request: ComplianceBrowseRequest): Promise<ComplianceDirectory> {
    this.assertAgent(agent)
    const parsed = browseRequest.parse(request)
    const root = this.settings.roots.find(root => root.id === parsed.rootId)
    if (root === undefined) throw invalid('Unknown material source')
    try { return await browseComplianceSource(root, parsed.relativePath) }
    catch (error) { throw sourceFailure(error) }
  }

  /**
   * Resolve selected materials or an owned report without invoking a model.
   * @param agent - receiving Agent.
   * @param request - selected source and operator-confirmed section overrides.
   * @param signal - caller cancellation.
   * @returns uninspected products retaining material paths and grouping; saved links require fresh collection.
   */
  @Remote('prepare')
  async prepare(agent: Agent, request: ComplianceStartRequest, signal: AbortSignal): Promise<{ products: readonly ComplianceProduct[] }> {
    this.assertAgent(agent)
    signal = AbortSignal.any([signal, this.lifetime.signal])
    signal.throwIfAborted()
    const parsed = complianceStartSchema.parse(request)
    const source = parsed.source
    const limits = this.settings.limits
    if (source.kind === 'links') {
      if (source.urls.length > limits.maxProducts) throw invalid('Too many product links in this batch')
      let urls: readonly string[]
      try { urls = [...new Set(source.urls.map(normalizeInspectionUrl))] }
      catch (error) {
        if (error instanceof TaobaoCollectorError || error instanceof PinduoduoCollectorError) {
          if (error.code === 'invalid-url') throw invalidLink()
        }
        throw error
      }
      return { products: urls.map((url, index) => ({
        id: `product-${index + 1}` as ComplianceProductId, name: `商品 ${index + 1}`, sourceUrl: url,
        state: 'queued', assets: [], findings: [], coverage: [],
      })) }
    }
    if (source.kind === 'report') {
      const report = await this.ownedReport(agent, source.reportId)
      if (report.state === 'running' || report.state === 'awaiting-user') {
        throw invalid('Finish or cancel the current inspection before checking its report again')
      }
      if (report.products.length > limits.maxProducts) throw invalid('Too many products in the saved report')
      const assets = report.products.flatMap(product => product.sourceUrl === undefined ? product.assets : [])
      if (assets.length > limits.maxFiles) throw invalid('Too many saved material files')
      if (assets.some(asset => (asset.file?.bytes ?? 0) > limits.maxFileBytes)
        || assets.reduce((total, asset) => total + (asset.file?.bytes ?? 0), 0) > limits.maxTotalBytes) {
        throw invalid('Saved material exceeds the configured byte limits')
      }
      if (report.products.reduce((total, product) => total + product.name.length, 0) > limits.maxTextCharacters
        || assets.reduce((total, asset) => total + (asset.texts ?? [])
          .reduce((sum, item) => sum + item.text.length, 0), 0) > limits.maxTextCharacters) {
        throw invalid('Saved material exceeds the configured text limit')
      }
      return { products: report.products.map(product => ({
        id: product.id, name: product.name, state: 'queued', findings: [],
        ...(product.sourceUrl === undefined ? { assets: product.assets, coverage: product.coverage }
          : { sourceUrl: product.sourceUrl, assets: [], coverage: [] }),
      })) }
    }
    let files: ComplianceMaterialFile[]
    let text: string | undefined
    let name: string | undefined
    let groups: readonly ComplianceMaterialGroup[] | undefined
    if (source.kind === 'drive') {
      const root = this.settings.roots.find(root => root.id === source.rootId)
      if (root === undefined) throw invalid('Unknown material source')
      try {
        files = await snapshotComplianceSource(root, source.relativePath, limits,
          (data, name, signal) => this.ctx.attachments.saveFileStream({ data, name, signal }), signal)
      } catch (error) { throw sourceFailure(error) }
      name = basename(source.relativePath) || root.label
    } else if (source.kind === 'session') {
      files = await this.sessionFiles(agent.session, source.attachmentIds, signal)
      text = source.text
      name = source.name
    } else {
      if (source.files.length > limits.maxFiles) throw invalid('Too many uploaded files')
      const uploads = this.ctx.get('fileUploads')
      if (source.files.length > 0 && uploads === undefined) throw invalid('File uploads are not configured on this Host')
      files = source.files.map((upload) => {
        const staged = uploads?.resolve(agent, upload.receiptId)
        if (staged === undefined) throw invalid('An uploaded file is unavailable or belongs to another Session; upload it again')
        return {
          relativePath: safeRelativePath(upload.relativePath),
          file: stagedFileRef(staged, upload.relativePath),
          ...(upload.part === undefined ? {} : { part: upload.part }),
        }
      })
      text = source.text
      name = source.name
      groups = source.groups
    }
    if (groups !== undefined) {
      if (groups.length > limits.maxProducts) throw invalid('Too many confirmed product groups')
      const characters = groups.reduce((sum, group) => sum + group.name.length + (group.text?.length ?? 0), 0)
      if (characters > limits.maxTextCharacters) throw invalid('Grouped product names and copy exceed the configured text limit')
      const paths = new Set(files.map(file => file.relativePath))
      const assigned = new Set<string>()
      for (const group of groups) for (const path of group.paths) {
        const normalized = safeRelativePath(path)
        if (!paths.has(normalized) || assigned.has(normalized)) throw invalid('Every uploaded path must belong to exactly one product group')
        assigned.add(normalized)
      }
      if (assigned.size !== paths.size) throw invalid('Assign every uploaded path to a product group')
      groups = await Promise.all(groups.map(async (group, index) => {
        if (group.text === undefined || group.text.trim() === '') return group
        let relativePath = `商品文案-${index + 1}.txt`
        for (let suffix = 1; paths.has(relativePath); suffix++) relativePath = `商品文案-${index + 1}-${suffix}.txt`
        paths.add(relativePath)
        signal.throwIfAborted()
        const file = await this.ctx.attachments.saveFile({ data: new TextEncoder().encode(group.text), name: relativePath })
        files.push({ relativePath, file, part: 'unclassified' })
        return { ...group, paths: [...group.paths, relativePath] }
      }))
    }
    if (text !== undefined && text.trim() !== '') {
      if (text.length > limits.maxTextCharacters) throw invalid('Pasted text exceeds the configured limit')
      signal.throwIfAborted()
      const file = await this.ctx.attachments.saveFile({ data: new TextEncoder().encode(text), name: '粘贴文案.txt' })
      files.push({ relativePath: '粘贴文案.txt', file, part: 'unclassified' })
    }
    if (files.length === 0) throw invalid('Select material files or enter product copy')
    const products = await prepareMaterials(files, source.grouping, this.io(), limits, signal, groups)
    const overrides = new Map(parsed.partOverrides?.map(item => [item.relativePath, item.part]))
    const paths = new Set(products.flatMap(product => product.assets.map(asset => asset.relativePath)))
    for (const path of overrides.keys()) if (!paths.has(path)) throw invalid('A section override does not match an imported file')
    return { products: products.map((product) => {
      const assets = product.assets.map(asset => ({ ...asset, part: overrides.get(asset.relativePath) ?? asset.part }))
      return { ...product,
        ...(source.grouping === 'single' && name !== undefined && name.trim() !== '' ? { name } : {}),
        assets, coverage: materialCoverage(assets),
      }
    }) }
  }

  /**
   * Freeze intake and record optional direct-composer input without starting a chat turn.
   * @param agent - receiving Agent.
   * @param request - normalized source selection.
   * @param signal - preadmission cancellation.
   * @returns stable report and background job ids; completion updates the report without a model notice.
   */
  @Remote('start')
  async start(agent: Agent, request: ComplianceStartRequest, signal: AbortSignal): Promise<ComplianceStarted> {
    this.assertAgent(agent)
    const parsed = complianceStartSchema.parse(request)
    if (parsed.userText !== undefined && parsed.userText.length > this.settings.limits.maxTextCharacters) {
      throw invalid('Submitted text exceeds the configured limit')
    }
    const key = `${agent.id}:${JSON.stringify(parsed)}`
    const existing = this.starts.get(key)
    if (existing !== undefined) return existing
    const pending = (async (): Promise<ComplianceStarted> => {
      const managed = readManagedModelRoute('complianceVision')
      const { products } = await this.prepare(agent, parsed, signal)
      signal.throwIfAborted()
      this.assertAgent(agent)
      if (products.some(product => product.sourceUrl !== undefined)) {
        if (this.browserOwner !== undefined) throw unavailable('Another batch is using the Taobao browser; finish or cancel it first', 'browser-busy')
        this.browser()
      }
      await this.modelKey(managed)
      signal.throwIfAborted()
      let message: UserMessage | undefined
      if (parsed.userText !== undefined) {
        const { content, folders } = await this.submittedContent(agent, { ...parsed, userText: parsed.userText }, products, signal)
        const principal = principalOf(this.ctx.invocation)
        message = createUserMessage({ content, source: {
          kind: 'user', toolFeature: 'product-compliance', ...(principal === undefined ? {} : { principal }),
          ...(folders === undefined ? {} : { folders }),
        } })
      }
      const now = Date.now()
      const report: ComplianceReport = {
        version: 1, id: randomUUID() as ComplianceReportId, owner: agent.session.id,
        createdAt: now, updatedAt: now, rulesVersion: RULES_VERSION,
        model: managed ? managedReportModel(managed) : this.settings.visionModel,
        state: 'running', products,
      }
      return await this.control(report.id, async () => await this.launch(agent, report, signal, message))
    })()
    this.starts.set(key, pending)
    try { return await pending }
    finally { this.starts.delete(key) }
  }

  /**
   * Read only a report owned by the receiving Session; optional filters do not call the model.
   * Running rows without a live execution or admission are exposed as interrupted.
   * @param agent - receiving Agent.
   * @param request - report and optional product/rule selectors.
   * @returns persisted evidence and coverage with the current execution state.
   */
  @Remote('report')
  async report(agent: Agent, request: ComplianceQueryRequest): Promise<ComplianceReport> {
    this.assertAgent(agent)
    const parsed = complianceQuerySchema.parse(request)
    const report = await this.ownedReport(agent, parsed.reportId)
    return {
      ...report,
      products: report.products.filter(product => parsed.productId === undefined || product.id === parsed.productId).map(product => ({
        ...product, findings: product.findings.filter(finding => parsed.ruleId === undefined || finding.ruleId === parsed.ruleId),
      })),
    }
  }

  /**
   * List reference rows for an owned product when an operator needs to select the correct record.
   * @param agent - receiving Agent.
   * @param request - owned report and product identifiers.
   * @returns the current reference version and rows suitable for operator selection.
   */
  @Remote('masterChoices')
  async masterChoices(agent: Agent, request: { readonly reportId: ComplianceReportId; readonly productId: ComplianceProductId }): Promise<{
    version: string
    rows: readonly { readonly row: number; readonly code: string; readonly name: string }[]
  }> {
    const parsed = masterRequest.parse(request)
    const report = await this.ownedReport(agent, parsed.reportId)
    const product = report.products.find(item => item.id === parsed.productId)
    if (product === undefined || product.state !== 'completed' || report.rulesVersion !== RULES_VERSION) {
      throw unavailable('该商品需要先按当前规则完成检测', 'report-configuration')
    }
    const { version, snapshot } = await this.masterSelection(agent, product)
    return { version, rows: snapshot.rows.map(row => ({ row: row.row, code: row.code, name: row.name })) }
  }

  /**
   * Recheck one owned product against the explicitly selected reference row.
   * @param agent - receiving Agent.
   * @param request - owned report, product, selected row and reference version.
   * @returns completion after the updated report has been persisted and published.
   */
  @Remote('selectMaster')
  async selectMaster(agent: Agent, request: {
    readonly reportId: ComplianceReportId
    readonly productId: ComplianceProductId
    readonly row: number
    readonly version: string
  }): Promise<void> {
    const parsed = masterSelectRequest.parse(request)
    await this.control(parsed.reportId, async () => {
      const report = await this.ownedReport(agent, parsed.reportId)
      if (this.active.has(report.id)) throw unavailable('检测仍在进行，请完成后选择商品', 'browser-busy')
      const index = report.products.findIndex(item => item.id === parsed.productId)
      const product = report.products[index]
      if (product === undefined || product.state !== 'completed' || report.rulesVersion !== RULES_VERSION) {
        throw unavailable('该商品需要先按当前规则完成检测', 'report-configuration')
      }
      const { version, snapshot } = await this.masterSelection(agent, product, parsed.version)
      if (!snapshot.rows.some(item => item.row === parsed.row)) throw invalid('表格中没有所选商品，请重新选择')
      const result = evaluateMasterProduct(product, snapshot, { selectedRow: parsed.row, sheetName: this.settings.masterSheetName,
        sizeDefaultUnit: this.settings.masterSizeDefaultUnit })
      const updated: ComplianceProduct = { ...product, masterVersion: version, masterSelectedRow: parsed.row,
        ...(result.match?.status === 'matched' ? { masterRecord: { sheet: this.settings.masterSheetName,
          ...result.match.row, sizeDefaultUnit: this.settings.masterSizeDefaultUnit } } : {}),
        findings: [...product.findings.filter(finding => !finding.ruleId.startsWith('master-')), ...result.findings] }
      await this.updateProduct(agent.session, report, index, updated)
    })
  }

  /**
   * Load the reference workbook and reject a stale reference version.
   * @param agent - receiving Agent.
   * @param product - owned product that may already record a reference version.
   * @param expectedVersion - version the caller observed, when it supplies one.
   * @returns the workbook snapshot and its current version.
   */
  private async masterSelection(agent: Agent, product: ComplianceProduct, expectedVersion?: string): Promise<{
    version: string
    snapshot: MasterWorkbookSnapshot
  }> {
    const snapshot = await this.masterWorkbook(this.lifetime.signal)
    this.assertAgent(agent)
    const version = masterVersion(snapshot, this.settings)
    if ((expectedVersion !== undefined && version !== expectedVersion)
      || product.masterVersion !== undefined && product.masterVersion !== version) {
      throw unavailable('商品表格已更新，请重新检测后选择商品', 'report-configuration')
    }
    return { version, snapshot }
  }

  private async masterWorkbook(signal: AbortSignal): Promise<MasterWorkbookSnapshot> {
    const path = this.settings.masterWorkbookPath
    if (path === undefined || !isAbsolute(path)) throw unavailable('商品表格未配置，请联系管理员', 'report-configuration')
    try {
      return await readMasterWorkbook(path, this.settings.masterSheetName, this.settings.masterWorkbookLimits, signal)
    } catch (error) {
      signal.throwIfAborted()
      this.ctx.logger('productCompliance').warn('Product reference workbook could not be read', describe(error))
      throw unavailable('商品表格读取失败，请联系管理员检查文件和工作表', 'report-configuration')
    }
  }

  /**
   * List this Session's reports without exposing another Session's existence.
   * @param agent - receiving Agent.
   * @param _request - empty request.
   * @returns newest report summaries first.
   */
  @Remote('list')
  async list(agent: Agent, _request: {}): Promise<readonly CompliancePublished[]> {
    this.assertAgent(agent)
    const store = await this.deliveryStore()
    const reports = [...(await this.storage()).table('reports').entries()].map(([, report]) => report)
      .filter(report => report.owner === agent.session.id && store.delivery(report.id) === undefined)
      .sort((a, b) => b.createdAt - a.createdAt)
    return await Promise.all(reports.map(async report => summarizeComplianceReport(await this.ownedReport(agent, report.id))))
  }

  /**
   * Cancel an owned batch and retain every committed result.
   * @param agent - receiving Agent.
   * @param request - owned report id.
   * @returns whether a live or waiting batch was cancelled.
   */
  @Remote('cancel')
  async cancel(agent: Agent, request: ComplianceReportRequest): Promise<{ cancelled: boolean }> {
    const id = reportRequest.parse(request).reportId
    return await this.control(id, async () => {
      const report = await this.ownedReport(agent, id)
      const execution = this.active.get(report.id)
      if (execution !== undefined) {
        execution.controller.abort(/* plain-error: cancel constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Inspection cancelled'))
        await execution.done
        return { cancelled: true }
      }
      if (!['running', 'awaiting-user', 'interrupted', 'failed'].includes(report.state)) return { cancelled: false }
      await this.saveAndPublish(agent.session, { ...report, state: 'cancelled', updatedAt: Date.now() })
      await this.releaseBrowser(report.id)
      return { cancelled: true }
    })
  }

  /**
   * Continue eligible unfinished inspection, reusing successful image recognition and retained results.
   * @param agent - receiving Agent.
   * @param request - report and optional product to continue.
   * @returns the same report id and a new background execution id.
   */
  @Remote('resume')
  async resume(agent: Agent, request: ComplianceResumeRequest): Promise<ComplianceStarted> {
    const { reportId: id, productId } = resumeRequest.parse(request)
    return await this.control(id, async () => {
      const report = await this.ownedReport(agent, id)
      const execution = this.active.get(report.id)
      if (execution !== undefined) return { reportId: report.id, jobId: execution.jobId }
      if (report.rulesVersion !== RULES_VERSION) throw unavailable('Inspection rules changed; start a new report using the current rules', 'report-configuration')
      const managed = readManagedModelRoute('complianceVision')
      if (report.model !== (managed ? managedReportModel(managed) : this.settings.visionModel)) throw unavailable('Inspection model changed; start a new report using the current model', 'report-configuration')
      if (productId !== undefined && !report.products.some(product => product.id === productId)) throw invalid('Product is unavailable in this report')
      const eligible = report.products.filter(product => (productId === undefined || product.id === productId) && retryableProduct(product))
      if (eligible.length === 0) throw invalid('This selection has no recoverable inspection work; upload missing or unsupported material in a new report')
      if (eligible.some(product => product.sourceUrl !== undefined)) {
        if (this.browserOwner !== undefined && this.browserOwner !== report.id) throw unavailable('Another batch is using the Taobao browser', 'browser-busy')
        this.browser()
      }
      await this.modelKey(managed)
      this.assertAgent(agent)
      return await this.launch(agent, { ...report, state: 'running', updatedAt: Date.now() }, this.lifetime.signal, undefined, new Set(eligible.map(product => product.id)))
    })
  }

  /**
   * Export a real Excel workbook from a report the caller may read.
   * A Session that neither owns the report nor holds a grant gets the same unavailable result as a missing report.
   * @param agent - receiving Agent.
   * @param request - report id.
   * @returns temporary workbook bytes and a display filename.
   */
  @Remote('exportReport')
  async exportReport(agent: Agent, request: ComplianceReportRequest): Promise<{ data: Uint8Array; name: string }> {
    const report = await this.readableReport(agent, reportRequest.parse(request).reportId)
    return { data: await exportComplianceExcel(report), name: `商品违禁检测-${report.id}.xlsx` }
  }

  /**
   * List WeCom members and dsh accounts for one owned report.
   * With app credentials and demo mode off, WeCom names come from the app's visible department.
   * A failed read sets `wecomBlock` and returns no WeCom members. Credential values are omitted.
   * @param agent - receiving Agent.
   * @param request - owned report id.
   * @returns recipient labels and readiness. Credential values are omitted.
   */
  @Remote('forwardOptions')
  async forwardOptions(agent: Agent, request: ComplianceReportRequest): Promise<ComplianceForwardOptions> {
    const report = await this.ownedReport(agent, reportRequest.parse(request).reportId)
    const gatewayUser = gatewayLogin(process.env)
    return loadForwardOptions({
      report, settings: this.settings, store: await this.deliveryStore(), env: process.env,
      fetch, now: Date.now(), directory: this.wecomDirectory,
      ...(gatewayUser === undefined ? {} : { gatewayUser }),
    })
  }

  /**
   * Send the overview image, KPI text, and Excel file through the WeCom self-built app.
   * A repeat send of the same report to the same UserID waits for `confirmRepeat`.
   * @param agent - receiving Agent.
   * @param request - owned report, configured UserID, and repeat confirmation.
   * @returns after WeCom accepts all three messages, or after demo mode simulates that send.
   */
  @Remote('forwardWecom')
  async forwardWecom(agent: Agent, request: ComplianceWecomForwardRequest): Promise<ComplianceWecomForwardResult> {
    const parsed = wecomForwardRequest.parse(request)
    const userId = parsed.userId.trim()
    const flight = `${parsed.reportId}\t${userId}`
    if (this.wecomInflight.has(flight)) throw forwardFailure(new ComplianceDeliveryError('in-progress', 'A WeCom send for this report and UserID is already running'))
    this.wecomInflight.add(flight)
    try {
      const report = await this.ownedReport(agent, parsed.reportId)
      const outcome = await this.guardDelivery(async () => deliverWecomReport({
        report, userId, confirmRepeat: parsed.confirmRepeat === true, settings: this.settings,
        store: await this.deliveryStore(), env: process.env, history: this.wecomHistory, fetch, now: Date.now(),
        directory: this.wecomDirectory,
      }))
      return outcome?.demo === true ? { sent: true, userId, demo: true } : { sent: true, userId }
    } finally {
      this.wecomInflight.delete(flight)
    }
  }

  /**
   * Grant a configured dsh account, or ask the gateway to copy this one report to the named logins.
   * The caller must already own the report. Gateway mode does not write an account grant.
   * @param agent - receiving Agent.
   * @param request - owned report, and either a configured account id or gateway logins.
   * @returns after the grant is stored, or one result per requested login. Gateway error text is omitted.
   */
  @Remote('shareReport')
  async shareReport(
    agent: Agent,
    request: ComplianceShareRequest,
  ): Promise<{ shared: true; results?: readonly ComplianceSharePersonResult[] }> {
    const parsed = shareRequest.parse(request)
    const report = await this.ownedReport(agent, parsed.reportId)
    if ('recipients' in parsed) return await this.shareThroughGateway(report, parsed.recipients)
    if (gatewayLogin(process.env) !== undefined) {
      throw forwardFailure(new ComplianceDeliveryError('gateway-rejected', 'Gateway share delivery was refused'))
    }
    await this.guardDelivery(async () => {
      await grantReportShare({
        report, accountId: parsed.accountId, settings: this.settings, store: await this.deliveryStore(), now: Date.now(),
      })
    })
    return { shared: true }
  }

  /**
   * List reports granted to the account signed in on this Host.
   * @param agent - receiving Agent.
   * @param _request - empty request.
   * @returns overview counts. An unsigned-in caller receives an empty list.
   */
  @Remote('sharedReports')
  async sharedReports(agent: Agent, _request: {}): Promise<{ reports: readonly ComplianceSharedListing[] }> {
    this.assertAgent(agent)
    const gatewayUser = gatewayLogin(process.env)
    const reports = await listGrantedReports({
      callerAccountId: await this.callerAccountId(),
      ...(gatewayUser === undefined ? {} : { gatewayUser }),
      store: await this.deliveryStore(), load: reportId => this.loadStored(reportId),
    })
    return { reports }
  }

  /**
   * Read one report for its owning Session or for a signed-in account that was granted access.
   * Knowing the report id is not access.
   * @param agent - receiving Agent.
   * @param request - report id.
   * @returns the saved report, including evidence the overview links to.
   */
  @Remote('sharedReport')
  async sharedReport(agent: Agent, request: ComplianceReportRequest): Promise<ComplianceReport> {
    this.assertAgent(agent)
    const reportId = reportRequest.parse(request).reportId
    const gatewayUser = gatewayLogin(process.env)
    return await this.guardDelivery(async () => readGrantedReport({
      report: await this.loadStored(reportId),
      callerSessionId: agent.session.id, callerAccountId: await this.callerAccountId(),
      ...(gatewayUser === undefined ? {} : { gatewayUser }),
      store: await this.deliveryStore(),
    }))
  }

  /**
   * Read original evidence for the owning Session or a granted account.
   * Any other Session gets the same unavailable result as a missing report.
   * @param agent - receiving Agent.
   * @param request - report and evidence asset ids.
   * @param signal - caller cancellation.
   * @returns immutable source bytes with their admitted media type.
   */
  @Remote('asset')
  async asset(
    agent: Agent, request: ComplianceReportRequest & { readonly assetId: ComplianceAssetId }, signal: AbortSignal,
  ): Promise<{ data: Uint8Array; mediaType: string; name: string }> {
    const report = await this.readableReport(agent, reportRequest.parse({ reportId: request.reportId }).reportId)
    const asset = report.products.flatMap(product => product.assets).find(asset => asset.id === request.assetId)
    if (asset?.file === undefined) throw invalid('Evidence file is unavailable')
    const data = await this.io().readFile(asset.file, signal)
    return { data, mediaType: asset.mediaType ?? 'application/octet-stream', name: asset.file.name }
  }

  /**
   * Acquire temporary control of this report's waiting browser.
   * @param agent - receiving Agent.
   * @param request - waiting report.
   * @returns a short-lived control lease.
   */
  @Remote('takeControl')
  async takeControl(agent: Agent, request: ComplianceReportRequest): Promise<{ controlId: ComplianceControlId }> {
    const report = await this.ownedReport(agent, reportRequest.parse(request).reportId)
    if (report.state !== 'awaiting-user') throw invalid('This batch is not waiting for browser verification')
    return await this.browser().takeControl(report.id)
  }

  /**
   * Read one transient login frame; the bytes never enter attachment storage.
   * @param agent - receiving Agent.
   * @param request - report and live control lease.
   * @returns temporary JPEG frame.
   */
  @Remote('browserFrame')
  async browserFrame(agent: Agent, request: ComplianceControlRequest): Promise<ComplianceBrowserFrame> {
    const parsed = controlRequest.parse(request)
    await this.ownedReport(agent, parsed.reportId)
    return await this.browser().frame(parsed.reportId, parsed.controlId)
  }

  /**
   * Forward one ephemeral input action without recording its contents or original errors.
   * @param agent - receiving Agent.
   * @param request - owned browser lease and input action.
   * @returns acknowledgement only.
   */
  @Remote('browserInput')
  async browserInput(
    agent: Agent, request: ComplianceControlRequest & { readonly action: ComplianceBrowserAction },
  ): Promise<{ ok: true }> {
    const parsed = controlRequest.parse({ reportId: request.reportId, controlId: request.controlId })
    await this.ownedReport(agent, parsed.reportId)
    await this.browser().input(parsed.reportId, parsed.controlId, request.action)
    return { ok: true }
  }

  /**
   * Close the operator's control lease without signing out of Taobao.
   * @param agent - receiving Agent.
   * @param request - owned report and lease.
   * @returns acknowledgement only.
   */
  @Remote('releaseControl')
  async releaseControl(agent: Agent, request: ComplianceControlRequest): Promise<{ ok: true }> {
    const parsed = controlRequest.parse(request)
    await this.ownedReport(agent, parsed.reportId)
    await this.browser().releaseControl(parsed.reportId, parsed.controlId)
    return { ok: true }
  }

  /**
   * Sign out of the tenant-private inspection browser after all batches release it.
   * @param agent - receiving Agent.
   * @param _request - empty request.
   * @returns acknowledgement after the profile has been removed.
   */
  @Remote('logout')
  async logout(agent: Agent, _request: {}): Promise<{ ok: true }> {
    this.assertAgent(agent)
    if (this.browserOwner !== undefined) throw invalid('Finish or cancel the active Taobao batch before signing out')
    await this.browser().logout()
    return { ok: true }
  }

  /**
   * Check the Taobao browser before a batch starts, so the operator signs in first instead of failing later.
   * @param agent - receiving Agent.
   * @param _request - empty request.
   * @returns signed-in state, or why the browser cannot be used.
   */
  @Remote('account')
  async account(agent: Agent, _request: {}): Promise<ComplianceAccount> {
    this.assertAgent(agent)
    if (this.settings.browserCdpUrl === undefined && this.settings.browserProfileDir === undefined) return { state: 'unavailable', reason: 'not-configured' }
    try {
      const account = await this.browser().account()
      if (!account.loggedIn) return { state: 'logged-out' }
      return { state: 'logged-in', ...(account.nick === undefined ? {} : { nick: account.nick }) }
    } catch (error) {
      if (error instanceof TaobaoCollectorError && error.code === 'browser-busy') return { state: 'busy' }
      this.ctx.logger('productCompliance').warn('Taobao browser is unavailable', describe(error))
      return { state: 'unavailable', reason: 'not-running' }
    }
  }

  /**
   * Open the Taobao login page under a short-lived control lease; no report is involved.
   * @param agent - receiving Agent.
   * @param _request - empty request.
   * @returns the control lease for frames and input.
   */
  @Remote('loginOpen')
  async loginOpen(agent: Agent, _request: {}): Promise<{ controlId: ComplianceControlId }> {
    this.assertAgent(agent)
    if (this.browserOwner !== undefined) throw unavailable('A Taobao batch is running; sign in after it finishes', 'browser-busy')
    try { return await this.browser().beginLogin() }
    catch (error) { throw browserFailure(error) }
  }

  /**
   * Read one transient login frame.
   * @param agent - receiving Agent.
   * @param request - live login lease.
   * @returns temporary JPEG frame.
   */
  @Remote('loginFrame')
  async loginFrame(agent: Agent, request: { readonly controlId: ComplianceControlId }): Promise<ComplianceBrowserFrame> {
    this.assertAgent(agent)
    try { return await this.browser().frame(TAOBAO_LOGIN_OWNER, loginRequest.parse(request).controlId) }
    catch (error) { throw browserFailure(error) }
  }

  /**
   * Forward one login input action without recording its contents.
   * @param agent - receiving Agent.
   * @param request - live login lease and action.
   * @returns acknowledgement only.
   */
  @Remote('loginInput')
  async loginInput(
    agent: Agent, request: { readonly controlId: ComplianceControlId; readonly action: ComplianceBrowserAction },
  ): Promise<{ ok: true }> {
    this.assertAgent(agent)
    const parsed = loginRequest.parse({ controlId: request.controlId })
    try { await this.browser().input(TAOBAO_LOGIN_OWNER, parsed.controlId, request.action) }
    catch (error) { throw browserFailure(error) }
    return { ok: true }
  }

  /**
   * Close the login window and report the resulting account state.
   * @param agent - receiving Agent.
   * @param request - login lease to end.
   * @returns the account state after the window closed.
   */
  @Remote('loginClose')
  async loginClose(agent: Agent, request: { readonly controlId: ComplianceControlId }): Promise<ComplianceAccount> {
    this.assertAgent(agent)
    await this.browser().endLogin(loginRequest.parse(request).controlId).catch((error: unknown) => {
      this.ctx.logger('productCompliance').warn('Taobao login window did not close cleanly', describe(error))
    })
    return await this.account(agent, {})
  }

  private async guardDelivery<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation()
    } catch (error) {
      if (error instanceof ComplianceDeliveryError) throw forwardFailure(error)
      throw error
    }
  }

  private async delivery(): Promise<Domain<typeof complianceDeliveryDomain>> {
    this.lifetime.signal.throwIfAborted()
    this.deliveryPromise ??= this.ctx.storageDomain.open(complianceDeliveryDomain)
    const domain = await this.deliveryPromise
    this.lifetime.signal.throwIfAborted()
    return domain
  }

  private async deliveryStore(): Promise<DeliveryStore> {
    const domain = await this.delivery()
    const shares = domain.table('shares')
    const sends = domain.table('wecom_sends')
    const deliveries = domain.table('deliveries')
    return {
      share: key => shares.get(key),
      putShare: (key, value) => shares.put(key, value),
      shares: () => [...shares.entries()].map(([, value]) => value),
      send: key => sends.get(key),
      putSend: (key, value) => sends.put(key, value),
      delivery: key => deliveries.get(key),
      putDelivery: (key, value) => deliveries.put(key, value),
      deliveries: () => [...deliveries.entries()].map(([, value]) => value),
    }
  }

  private async loadStored(id: ComplianceReportId): Promise<ComplianceReport | undefined> {
    const stored = (await this.storage()).table('reports').get(id)
    return stored === undefined ? undefined : this.executionState(stored)
  }

  private async readableReport(agent: Agent, id: ComplianceReportId): Promise<ComplianceReport> {
    this.assertAgent(agent)
    const stored = await this.loadStored(id)
    if (stored !== undefined) {
      const delivered = (await this.deliveryStore()).delivery(stored.id)
      if (delivered !== undefined) {
        const gatewayUser = gatewayLogin(process.env)
        const decision = decideReportAccess({
          ownerSessionId: stored.owner, callerSessionId: agent.session.id,
          callerAccountId: await this.callerAccountId(), grants: [],
          deliveredTo: delivered.recipient,
          ...(gatewayUser === undefined ? {} : { gatewayUser }),
        })
        if (!decision.ok) throw invalid('Report is unavailable in this Session')
        return stored
      }
    }
    if (stored === undefined || stored.owner === agent.session.id) return await this.ownedReport(agent, id)
    const store = await this.deliveryStore()
    const decision = decideReportAccess({
      ownerSessionId: stored.owner, callerSessionId: agent.session.id, callerAccountId: await this.callerAccountId(),
      grants: [...store.shares()].filter(grant => grant.reportId === stored.id),
    })
    // Ordinary reads stay indistinguishable from a missing report. Share calls report the specific refusal.
    if (!decision.ok) throw invalid('Report is unavailable in this Session')
    return stored
  }

  private async callerAccountId(): Promise<string | undefined> {
    const account = this.ctx.get('deepseekAccount')
    if (account === undefined) return undefined
    try {
      const userId = (await account.getDeviceIdentity()).userId?.trim()
      return userId === undefined || userId === '' ? undefined : userId
    } catch (error) {
      // A failed identity read is not a signed-in recipient.
      this.ctx.logger('productCompliance').warn('compliance share could not read the signed-in account', describe(error))
      return undefined
    }
  }

  private assertAgent(agent: Agent): void {
    if (this.closing || this.ctx.agents.get(agent.id) !== agent) throw invalid('The receiving Session is no longer active')
  }

  private async storage(): Promise<Domain<typeof complianceDomain>> {
    this.lifetime.signal.throwIfAborted()
    this.domain ??= this.ctx.storageDomain.open(complianceDomain).then(async (domain) => {
      try {
        for (const [id, report] of domain.table('reports').entries()) {
          if (report.state === 'running') await domain.table('reports').put(id, { ...report, state: 'interrupted', updatedAt: Date.now() })
        }
        return domain
      } catch (error) {
        await domain.close()
        throw error
      }
    })
    const domain = await this.domain
    this.lifetime.signal.throwIfAborted()
    return domain
  }

  private async ownedReport(agent: Agent, id: ComplianceReportId): Promise<ComplianceReport> {
    this.assertAgent(agent)
    const storage = await this.storage()
    const report = storage.table('reports').get(id)
    if (report === undefined || report.owner !== agent.session.id) throw invalid('Report is unavailable in this Session')
    if ((await this.deliveryStore()).delivery(id) !== undefined) throw invalid('Report is unavailable in this Session')
    const current = {
      ...this.executionState(report),
      products: report.products.map(product => ({ ...product, retryable: retryableProduct(product) })),
    }
    if (current.state === 'interrupted') {
      this.assertAgent(agent)
      let pending = this.reconciliations.get(id)
      if (pending === undefined) {
        pending = this.publish(agent.session, current).catch((error: unknown) => { this.reconciliations.delete(id); throw error })
        this.reconciliations.set(id, pending)
      }
      await pending
      this.assertAgent(agent)
    }
    return current
  }

  private executionState(report: ComplianceReport): ComplianceReport {
    return report.state === 'running' && !this.active.has(report.id) && !this.controls.has(report.id)
      ? { ...report, state: 'interrupted' } : report
  }

  private io(): ComplianceMaterialIO {
    return {
      readFile: async (ref, signal) => {
        signal = AbortSignal.any([signal, this.lifetime.signal])
        signal.throwIfAborted()
        if (ref.bytes > this.settings.limits.maxFileBytes) throw invalid('Evidence file exceeds the configured size limit')
        const chunks: Uint8Array[] = []
        let bytes = 0
        for await (const chunk of this.ctx.attachments.readFileStream(ref, signal)) {
          bytes += chunk.byteLength
          if (bytes > this.settings.limits.maxFileBytes) throw invalid('Evidence file exceeds the configured size limit')
          chunks.push(chunk)
        }
        return Buffer.concat(chunks)
      },
      saveFile: (data, name) => {
        this.lifetime.signal.throwIfAborted()
        return this.ctx.attachments.saveFile({ data, name })
      },
    }
  }

  private async submittedContent(
    agent: Agent, request: ComplianceStartRequest & { readonly userText: string },
    products: readonly ComplianceProduct[], signal: AbortSignal,
  ): Promise<{ content: AdmittedPromptContentPart[]; folders?: readonly ComplianceSubmittedFolder[] }> {
    const { source, folderOrigins } = request
    const content: AdmittedPromptContentPart[] = [{ type: 'text', text: request.userText }]
    if (source.kind !== 'materials') return { content }
    const submitted = new Map<string, { readonly contentIndex: number; readonly attachmentId: AttachmentId; readonly bytes: number }>()
    const assets = new Map(products.flatMap(product => product.assets).map(asset => [asset.relativePath, asset]))
    for (const upload of source.files) {
      signal.throwIfAborted()
      const staged = this.ctx.get('fileUploads')?.resolve(agent, upload.receiptId)
      if (staged === undefined) throw invalid('An uploaded file is unavailable; upload it again')
      const file = stagedFileRef(staged, upload.relativePath)
      const asset = assets.get(upload.relativePath)
      const mediaType = asset?.kind === 'image' ? asset.mediaType : undefined
      if (mediaType === 'image/png' || mediaType === 'image/jpeg' || mediaType === 'image/webp' || mediaType === 'image/gif') {
        const data = await this.io().readFile(file, signal)
        let attachment: ImageAttachmentRef
        try { attachment = await this.ctx.attachments.saveImage({ data, mediaType, name: file.name }) }
        catch (error) {
          if (!isImageAdmissionError(error)) throw error
          // Chat preview limits must not reject material accepted by inspection.
          submitted.set(upload.relativePath, { contentIndex: content.length, attachmentId: file.attachmentId, bytes: file.bytes })
          content.push({ type: 'file', attachment: file })
          continue
        }
        submitted.set(upload.relativePath, { contentIndex: content.length, attachmentId: attachment.attachmentId, bytes: file.bytes })
        content.push({ type: 'image', attachment })
      } else {
        submitted.set(upload.relativePath, { contentIndex: content.length, attachmentId: file.attachmentId, bytes: file.bytes })
        content.push({ type: 'file', attachment: file })
      }
    }
    if (folderOrigins === undefined) return { content }
    const folders = folderOrigins.map((folder) => {
      let bytes = 0
      const materials = folder.paths.map((relativePath) => {
        const material = submitted.get(relativePath)
        if (material === undefined) throw invalid('A folder material is not present in the submitted message')
        bytes += material.bytes
        return { relativePath, contentIndex: material.contentIndex, attachmentId: material.attachmentId }
      })
      return { name: folder.name, bytes, materials }
    })
    return { content, folders }
  }

  private async sessionFiles(session: Session, ids: readonly AttachmentId[], signal: AbortSignal): Promise<ComplianceMaterialFile[]> {
    if (ids.length > this.settings.limits.maxFiles) throw invalid('Too many Session attachments')
    const files = new Map<AttachmentId, FileAttachmentRef | ImageAttachmentRef>()
    for (const message of session.deriveMessages()) {
      if (message.role !== 'user') continue
      for (const content of message.content) {
        if (content.type === 'file' || content.type === 'image') files.set(content.attachment.attachmentId, content.attachment)
      }
    }
    const selected: ComplianceMaterialFile[] = []
    for (const id of ids) {
      signal.throwIfAborted()
      const ref = files.get(id)
      if (ref === undefined) throw invalid('An attachment is not present in this Session')
      if ('mediaType' in ref) {
        const image = await this.ctx.attachments.readImage(ref, signal)
        signal.throwIfAborted()
        const name = ref.name ?? `图片.${ref.mediaType.split('/')[1]}`
        const file = await this.ctx.attachments.saveFile({ data: image.data, name })
        selected.push({ relativePath: `${selected.length + 1}-${name}`, file })
      } else selected.push({ relativePath: `${selected.length + 1}-${ref.name}`, file: ref })
    }
    return selected
  }

  private browser(): TaobaoCollector {
    if (this.collector !== undefined) return this.collector
    const cdpUrl = this.settings.browserCdpUrl
    const profileDir = this.settings.browserProfileDir
    const startTask = cdpUrl === undefined ? '' : this.settings.browserStartTask.trim()
    if (cdpUrl === undefined && profileDir === undefined) throw unavailable('Configure the shared Taobao browser before checking Taobao links', 'browser-configuration')
    this.collector = new TaobaoCollector({
      ...(cdpUrl === undefined ? {} : { cdpUrl }), ...(profileDir === undefined ? {} : { profileDir }),
      ...(this.settings.browserTunnelUrl === undefined ? {} : { tunnelUrl: this.settings.browserTunnelUrl }),
      ...(startTask === '' ? {} : { startTask, startTimeoutMs: this.settings.browserStartTimeoutMs }),
      allowFakeIp: this.settings.browserAllowFakeIp,
      channel: this.settings.browserChannel,
      onError: (error) => { this.ctx.logger('productCompliance').warn('Taobao browser operation failed', describe(error)) },
      ...(this.settings.browserExecutablePath === undefined ? {} : { executablePath: this.settings.browserExecutablePath }),
      timeoutMs: this.settings.visionTimeoutMs, settleMs: this.settings.browserSettleMs,
      dnsServers: this.settings.browserDnsServers,
      maxFileBytes: this.settings.limits.maxFileBytes, maxTotalBytes: this.settings.limits.maxTotalBytes,
      maxImagePixels: this.settings.limits.maxImagePixels,
      maxAssets: this.settings.limits.maxFiles, controlLeaseMs: this.settings.browserControlLeaseMs,
    })
    return this.collector
  }

  private pinduoduo(): PinduoduoCollector {
    this.pddCollector ??= new PinduoduoCollector(this.browser(), {
      timeoutMs: this.settings.visionTimeoutMs, previewTimeoutMs: this.settings.pddPreviewTimeoutMs,
      maxFileBytes: this.settings.limits.maxFileBytes, maxTotalBytes: this.settings.limits.maxTotalBytes,
      maxImagePixels: this.settings.limits.maxImagePixels, maxAssets: this.settings.limits.maxFiles,
    })
    return this.pddCollector
  }

  private async modelKey(managed?: ManagedModelRoute): Promise<string> {
    if (managed !== undefined) return readManagedKey(managed)
    const credentials = this.ctx.get('credentials')
    const value = credentials === undefined ? process.env[this.settings.visionApiKeyEnv]
      : (await credentials.resolve(credentialRef(this.settings.visionApiKeyEnv)))?.value
    if (value === undefined || value.trim() === '') throw unavailable(`Configure the inspection model credential (${this.settings.visionApiKeyEnv})`, 'model-configuration')
    return value
  }

  private control<T>(id: ComplianceReportId, operation: () => Promise<T>): Promise<T> {
    const previous = this.controls.get(id) ?? Promise.resolve()
    const pending = previous.then(operation)
    const tail = pending.then(() => {}, () => {})
    this.controls.set(id, tail)
    return pending.finally(() => { if (this.controls.get(id) === tail) this.controls.delete(id) })
  }

  private async launch(
    agent: Agent, report: ComplianceReport, signal: AbortSignal, message?: UserMessage,
    selected?: ReadonlySet<ComplianceProductId>,
  ): Promise<ComplianceStarted> {
    const { error: previousError, ...current } = report
    void previousError
    report = current
    signal = AbortSignal.any([signal, this.lifetime.signal])
    signal.throwIfAborted()
    this.assertAgent(agent)
    const storage = await this.storage()
    signal.throwIfAborted()
    this.assertAgent(agent)
    if (report.products.some(product => product.sourceUrl !== undefined)) {
      if (this.browserOwner !== undefined && this.browserOwner !== report.id) throw unavailable('Another batch is using the Taobao browser', 'browser-busy')
      this.browserOwner = report.id
    }
    const controller = new AbortController()
    let done: Promise<JobOutcome> | undefined
    let jobId: string
    try {
      this.reconciliations.delete(report.id)
      await storage.table('reports').put(report.id, report)
      signal.throwIfAborted()
      this.assertAgent(agent)
      await this.publish(agent.session, report)
      signal.throwIfAborted()
      this.assertAgent(agent)
      jobId = this.ctx.jobs.start({
        kind: 'product-compliance', label: `商品违禁检测 · ${report.products.length}`, owner: agent.session.id,
        notifyOnCompletion: false,
        run: (job) => {
          done = Promise.resolve().then(async () => await this.run(agent, report.id, controller.signal, job, selected))
            .catch((error: unknown): JobOutcome => {
              if (this.closing) return { status: 'killed', detail: 'Host stopped; continue the interrupted report after reopening' }
              this.ctx.logger('productCompliance').error('Inspection could not commit its report; retained state requires review', error)
              return { status: 'failed', detail: 'Report persistence failed; do not treat the report as complete' }
            }).finally(() => { this.active.delete(report.id) })
          return { cancel: () => { controller.abort(/* plain-error: launch constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Inspection cancelled')) }, done }
        },
      })
      if (done === undefined) throw /* plain-error: launch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: job did not start its producer')
    } catch (error) {
      try {
        if (!this.closing) {
          const failure: ComplianceReport = { ...report, state: signal.aborted ? 'cancelled' : 'failed',
            error: signal.aborted ? 'Background task was cancelled before admission' : 'Background task could not be admitted', updatedAt: Date.now() }
          await this.saveAndPublish(agent.session, failure)
        }
      } finally { await this.releaseBrowser(report.id) }
      throw error
    }
    this.active.set(report.id, { controller, done, jobId })
    if (message !== undefined) agent.session.append('user/message', message, { surfaceOp: 'append' })
    this.titleUntitledInspection(agent.session, report)
    return { reportId: report.id, jobId }
  }

  /**
   * Name a Session that still has no title.
   * @param session - Session that admitted this inspection.
   * @param report - admitted report; its first product supplies the title.
   */
  private titleUntitledInspection(session: Session, report: ComplianceReport): void {
    const first = report.products[0]
    const titles = this.ctx.get('sessionTitle')
    if (first === undefined || titles === undefined) return
    try {
      const current = titles.get(session)
      if (current !== undefined && current.source.kind !== 'fallback') return
      const title = inspectionTitle(first.sourceUrl === undefined ? first.name : '商品', report.products.length)
      const provider = SessionTitleProviderId(first.sourceUrl === undefined ? 'product-compliance' : `product-compliance:${report.id}`)
      if (titles.suggestFirst(session, title, provider) !== undefined) return
      const standing = titles.get(session)
      if (standing === undefined || standing.source.kind === 'fallback') titles.rename(session, title)
    } catch (error) {
      this.ctx.logger('productCompliance').warn('Session title update failed', error)
    }
  }

  private async run(
    agent: Agent, id: ComplianceReportId, signal: AbortSignal, job: JobHandle,
    selected?: ReadonlySet<ComplianceProductId>,
  ): Promise<JobOutcome> {
    signal = AbortSignal.any([signal, this.lifetime.signal])
    const storage = await this.storage()
    const storedReport = storage.table('reports').get(id)
    if (storedReport === undefined) {
      await this.releaseBrowser(id)
      return { status: 'failed', detail: 'Inspection report is unavailable' }
    }
    let report: ComplianceReport = storedReport
    const cache = new Map<string, ComplianceCachedRecognition>()
    const recognitionFlights = new Map<string, Promise<ComplianceCachedRecognition>>()
    const persist = createConcurrencyLimit(1, signal)
    const collectSerially = createConcurrencyLimit(1, signal)
    const runRecognition = createConcurrencyLimit(this.settings.imageConcurrency, signal)
    const loginState = { awaiting: false }
    const update = async (index: number, product: ComplianceProduct): Promise<void> => {
      await persist(async () => { report = await this.updateProduct(agent.session, report, index, product) })
    }
    try {
      const managed = managedRouteOfReport(report.model)
      const apiKey = await this.modelKey(managed)
      let master: MasterWorkbookSnapshot | undefined
      try { master = await this.masterWorkbook(signal) }
      catch (error) {
        signal.throwIfAborted()
        this.ctx.logger('productCompliance').warn('Workbook checks are incomplete', describe(error))
      }
      const referenceVersion = master === undefined ? undefined : masterVersion(master, this.settings)
      await mapConcurrent(report.products, this.settings.productConcurrency, signal, async (candidate, index) => {
        signal.throwIfAborted()
        this.assertAgent(agent)
        if (loginState.awaiting || (selected === undefined ? candidate.state === 'completed' : !selected.has(candidate.id))) return
        let product: ComplianceProduct = candidate
        const collect = product.sourceUrl !== undefined && (product.assets.length === 0 || product.state === 'awaiting-user')
        job.updateProgress(`${index + 1}/${report.products.length} · ${product.name}`)
        const { error: previousError, ...retryable } = product
        product = {
          ...retryable, state: 'running', retryable: true,
          findings: previousError === undefined ? product.findings : product.findings.filter(finding =>
            finding.ruleId !== 'coverage' || finding.status !== 'unchecked' || finding.summary !== previousError),
        }
        await update(index, product)
        const productId = product.id
        const detectorOptions: ComplianceDetectorOptions = {
          io: this.io(), limits: this.settings.limits, signal, cache,
          logoComparison: { settings: this.settings.logoComparison, references: this.logoReferences,
            sizeToleranceRatio: this.settings.logoSizeToleranceRatio, claimPaddingPixels: this.settings.logoClaimPaddingPixels,
            placements: this.settings.logoPlacements, placementTolerancePixels: this.settings.logoPlacementTolerancePixels },
          imageConcurrency: this.settings.imageConcurrency, runRecognition, recognitionFlights,
          model: { baseUrl: managed ? managedBaseUrl(managed) : this.settings.visionBaseUrl, apiKey,
            model: managed ? managed.model : this.settings.visionModel,
            timeoutMs: this.settings.visionTimeoutMs, retries: this.settings.visionRetries, maxTokens: this.settings.visionMaxTokens,
            temperature: this.settings.visionTemperature,
            ...(managed !== undefined || this.settings.visionDisableThinking ? { disableThinking: true } : {}) },
          beforeModel: async (input) => {
            signal.throwIfAborted()
            agent.session.append('productCompliance/model-input', { reportId: id, productId, input })
            await this.ctx.sessions.flush(agent.session)
          },
          onRecognition: async (recognition) => {
            signal.throwIfAborted()
            product = { ...product, recognition }
            await update(index, product)
          },
          onError: (stage, error) => {
            this.ctx.logger('productCompliance').warn(`Product ${productId} of report ${id}: ${stage} failed`, describe(error))
          },
          afterModel: async (output) => {
            signal.throwIfAborted()
            this.lifetime.signal.throwIfAborted()
            agent.session.append('productCompliance/model-output', { reportId: id, productId, ...output })
            await this.ctx.sessions.flush(agent.session)
          },
        }
        try {
          if (collect && product.sourceUrl !== undefined) {
            const sourceUrl = product.sourceUrl
            const collected = await collectSerially(async () => {
              if (loginState.awaiting) return undefined
              const collected = isPinduoduoMerchantUrl(sourceUrl)
                ? await this.pinduoduo().collect(id, sourceUrl, this.io(), signal)
                : await this.browser().collect(id, sourceUrl, this.io(), signal)
              if (collected.requiresLogin) loginState.awaiting = true
              return collected
            })
            if (collected === undefined) { await update(index, candidate); return }
            product = { ...product, name: collected.name, sourceUrl: collected.sourceUrl,
              assets: collected.assets, coverage: collected.coverage }
            if (collected.requiresLogin) {
              product = { ...product, state: 'awaiting-user' }
              await update(index, product)
              return
            }
            if (index === 0 && collected.name.trim() !== '') {
              const titles = this.ctx.get('sessionTitle')
              const provider = SessionTitleProviderId(`product-compliance:${id}`)
              const placeholder = inspectionTitle('商品', report.products.length)
              const nextTitle = inspectionTitle(collected.name, report.products.length)
              const current = titles?.get(agent.session)
              const owns = current?.source.kind === 'provider' && current.source.provider === provider
              if (owns || current?.title === placeholder) await update(index, product)
              try {
                const latest = titles?.get(agent.session)
                const stillOwns = latest?.source.kind === 'provider' && latest.source.provider === provider
                const accepted = owns && stillOwns ? titles?.suggestFirst(agent.session, nextTitle, provider) : undefined
                if (titles !== undefined && accepted === undefined && titles.get(agent.session)?.title === placeholder) {
                  titles.rename(agent.session, nextTitle)
                }
              } catch (error) { this.ctx.logger('productCompliance').warn('Session title update failed', error) }
            }
          }
          const inspected = await inspectProduct(product, detectorOptions)
          const sameReference = candidate.masterVersion === undefined || referenceVersion === undefined
            || candidate.masterVersion === referenceVersion
          const snapshot = sameReference ? master : undefined
          const evaluation = evaluateMasterProduct(inspected, snapshot, {
            sheetName: this.settings.masterSheetName,
            sizeDefaultUnit: this.settings.masterSizeDefaultUnit,
            ...(candidate.masterSelectedRow === undefined || !sameReference ? {} : { selectedRow: candidate.masterSelectedRow }),
          })
          const { masterRecord: previousMasterRecord, ...withoutMasterRecord } = inspected
          void previousMasterRecord
          const verified: ComplianceProduct = { ...withoutMasterRecord,
            ...(snapshot === undefined || referenceVersion === undefined ? {} : { masterVersion: referenceVersion }),
            ...(evaluation.match?.status === 'matched' ? { masterRecord: { sheet: this.settings.masterSheetName,
              ...evaluation.match.row, sizeDefaultUnit: this.settings.masterSizeDefaultUnit } } : {}),
            retryable: inspected.retryable === true || snapshot === undefined && sameReference,
            findings: [...inspected.findings.filter(finding => !finding.ruleId.startsWith('master-')), ...evaluation.findings.map(finding =>
              !sameReference && finding.ruleId === 'master-source'
                ? { ...finding, summary: '商品表格已更新，原报告不能继续对照', suggestion: '重新提交商品进行检测' } : finding)] }

          await update(index, verified)
        } catch (error) {
          if (signal.aborted) throw error
          const message = complianceFailureReason(error)
          this.ctx.logger('productCompliance').warn(`Product ${product.id} of report ${id} failed: ${message}`, describe(error))
          await update(index, { ...product, state: 'failed', retryable: true, error: message })
        }
      })
      if (loginState.awaiting) {
        report = { ...report, state: 'awaiting-user', updatedAt: Date.now() }
        await this.saveAndPublish(agent.session, report)
        return { status: 'completed', result: `商品违禁检测报告 ${id} 暂停：淘宝要求登录或验证，请在报告中扫码登录后继续。` }
      }
      const complete = report.products.every(product => product.state === 'completed')
      report = { ...report, state: complete ? 'completed' : 'failed', updatedAt: Date.now() }
      await this.saveAndPublish(agent.session, report)
      return { status: complete ? 'completed' : 'failed', result: `商品违禁检测报告 ${id} ${complete ? '已完成' : '检测未完成'}，共 ${report.products.length} 个商品。\n${completionSummary(report)}\n请直接用一两句话点出重点商品和主要问题类别，不要分点、不要逐条复述，也不要调用 product_compliance_report；细节在对话卡片和结果页，用户追问时再读取。` }
    } catch (error) {
      // Shutdown keeps the last committed result; reopening marks running reports interrupted.
      if (this.closing) return { status: 'killed', detail: 'Host stopped; continue the interrupted report after reopening' }
      const state = signal.aborted ? 'cancelled' : 'failed'
      if (!signal.aborted) this.ctx.logger('productCompliance').warn(`Report ${id} stopped`, describe(error))
      report = { ...report, state, updatedAt: Date.now(), ...(state === 'failed' ? { error: complianceFailureReason(error) } : {}) }
      await this.saveAndPublish(agent.session, report)
      return { status: signal.aborted ? 'killed' : 'failed', detail: signal.aborted ? 'Inspection cancelled; completed results retained' : 'Inspection failed; completed results retained' }
    } finally {
      if (!this.closing) await this.releaseBrowser(id)
    }
  }

  private async updateProduct(
    session: Session, report: ComplianceReport, index: number, product: ComplianceProduct,
  ): Promise<ComplianceReport> {
    this.lifetime.signal.throwIfAborted()
    const products = report.products.map((previous, position) => position === index ? product : previous)
    const next = { ...report, products, updatedAt: Date.now() }
    await (await this.storage()).table('reports').put(report.id, next)
    await this.publish(session, next)
    return next
  }

  private async saveAndPublish(session: Session, report: ComplianceReport): Promise<void> {
    this.lifetime.signal.throwIfAborted()
    await (await this.storage()).table('reports').put(report.id, report)
    await this.publish(session, report)
  }

  private async publish(session: Session, report: ComplianceReport): Promise<void> {
    this.lifetime.signal.throwIfAborted()
    session.append('productCompliance/report-published', summarizeComplianceReport(report))
    await this.ctx.sessions.flush(session)
  }

  /** Accept `POST /__share/internal/deliveries` when this composition has a web server. */
  private registerShareRoute(): void {
    this.ctx.inject(['webServer'], (scope) => {
      scope.effect(() => scope.webServer.register({
        kind: 'exact',
        path: SHARE_DELIVERIES_PATH,
        // Gateway deliveries authenticate with their own bearer token in handleShareDelivery.
        auth: 'anonymous',
        handler: (req, res) => handleShareDelivery(req, res, {
          env: process.env,
          log: this.warnShare.bind(this),
          draining: () => this.shareDraining,
          signal: this.lifetime.signal,
          acceptChunk: (chunk, signal) => this.acceptChunk(chunk, signal),
          accept: (delivery, signal) => this.acceptShare(delivery, signal),
        }),
      }), 'product-compliance: share deliveries')
    })
  }

  /**
   * Keep one chunk until the report arrives. The recipient is this home.
   * @param chunk - parsed file part.
   * @param signal - caller cancellation. An aborted signal is not stored.
   * @returns `stored` when the chunk is kept, `unavailable` while this Host is draining and the write has not
   * started, `too_large` when the chunk exceeds a protocol limit, otherwise `rejected`.
   */
  private acceptChunk(chunk: ShareChunk, signal: AbortSignal): Promise<'stored' | 'rejected' | 'too_large' | 'unavailable'> {
    void signal
    return this.staging().putChunk(chunk)
  }

  /** Staged chunks beside this home's attachment files. */
  private staging(): ShareStaging {
    this.shareStaging ??= new ShareStaging(
      shareStagingDirectory(this.ctx.attachments), Date.now, () => !this.shareDraining,
    )
    return this.shareStaging
  }

  /**
   * Copy one gateway report into this home for `DSH_GATEWAY_USER`.
   * Commits for the same report id run one at a time. This does not append to a Session.
   * @param delivery - parsed report and sender.
   * @param signal - caller cancellation. It is checked after validation and before the writes.
   * @returns whether the copy was stored, repeated, blocked, incomplete, or aborted.
   */
  private acceptShare(delivery: AcceptedShare, signal: AbortSignal): Promise<ShareCommitResult> {
    const previous = this.shareWrites.get(delivery.report.id) ?? Promise.resolve()
    const chained = chainShareCommit(previous, () => this.commitShare(delivery, signal))
    this.shareWrites.set(delivery.report.id, chained.settled)
    return chained.result.finally(() => { releaseShareCommit(this.shareWrites, delivery.report.id, chained.settled) })
  }

  /** Publish one parsed delivery into this home's attachment store and report tables. */
  private async commitShare(delivery: AcceptedShare, signal: AbortSignal): Promise<ShareCommitResult> {
    const reports = (await this.storage()).table('reports')
    const store = await this.deliveryStore()
    return commitGatewayShare({
      delivery, signal, draining: () => this.shareDraining, staging: this.staging(), now: () => Date.now(),
      saveFile: async (data, name) => this.ctx.attachments.saveFile({ data, name }),
      getReport: id => reports.get(id),
      getDelivery: id => store.delivery(id),
      putReport: report => reports.put(report.id, report),
      deleteReport: reports.delete.bind(reports),
      putDelivery: record => store.putDelivery(record.reportId, record),
    })
  }

  /**
   * Ask the gateway to copy this one report. The share token stays in the request header.
   * @param report - report the caller owns.
   * @param recipients - selected gateway logins.
   * @returns one result per requested login, without gateway error text.
   */
  private async shareThroughGateway(report: ComplianceReport, recipients: readonly string[]): Promise<{
    shared: true
    results: readonly ComplianceSharePersonResult[]
  }> {
    const target = gatewayShareTarget(process.env)
    if (target === undefined) throw forwardFailure(new ComplianceDeliveryError('gateway-rejected', 'Gateway share delivery was refused'))
    try {
      const results = await postGatewayReport({
        report, recipients, target, fetch,
        readFile: ref => readShareAttachment(this.ctx.attachments, ref, this.lifetime.signal),
      })
      return { shared: true, results }
    } catch (error) {
      // The gateway response can repeat the request. Keep the token and that body out of the log.
      void error
      this.warnShare('Gateway share delivery was refused')
      const tooLarge = error instanceof GatewayShareError && error.reason === 'too_large'
      throw forwardFailure(new ComplianceDeliveryError(
        tooLarge ? 'gateway-too-large' : 'gateway-rejected',
        tooLarge ? 'The report or attachment is too large' : 'Gateway share delivery was refused',
      ))
    }
  }

  /** @param message - fixed diagnostic. It must not include the share token or a gateway body. */
  private warnShare(message: string): void {
    this.ctx.logger('productCompliance').warn(message)
  }

  private async releaseBrowser(id: ComplianceReportId): Promise<void> {
    if (this.browserOwner !== id) return
    await this.collector?.release(id)
    this.browserOwner = undefined
  }
}

function forwardFailure(error: ComplianceDeliveryError): RemoteError<'product-compliance/forward'> {
  return new RemoteError('product-compliance/forward', error.message, {
    reason: error.reason,
    ...(error.wecomCode === undefined ? {} : { wecomCode: error.wecomCode }),
    ...(error.wecomError === undefined ? {} : { wecomError: error.wecomError }),
  })
}

function invalid(message: string): RemoteError<'gateway/bad-request'> {
  return new RemoteError('gateway/bad-request', message, {})
}

function invalidLink(): RemoteError<'product-compliance/invalid-link'> {
  return new RemoteError('product-compliance/invalid-link', 'Provide only valid Taobao, Tmall, or Pinduoduo merchant goods_detail links.', {})
}

function unavailable(
  message: string, reason: 'model-configuration' | 'browser-configuration' | 'source-unavailable' | 'browser-busy' | 'report-configuration',
): RemoteError<'product-compliance/unavailable'> {
  return new RemoteError('product-compliance/unavailable', message, { reason })
}

function browserFailure(error: unknown): RemoteError<'product-compliance/unavailable'> | RemoteError<'gateway/bad-request'> {
  if (error instanceof RemoteError) return error
  if (error instanceof TaobaoCollectorError && error.code === 'browser-busy') return unavailable(error.message, 'browser-busy')
  if (error instanceof TaobaoCollectorError && (error.code === 'browser-unavailable' || error.code === 'browser-proxy')) return unavailable(error.message, 'browser-configuration')
  return invalid(error instanceof TaobaoCollectorError ? error.message : 'The login window failed; close it and try again')
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

function sourceFailure(error: unknown): RemoteError<'product-compliance/unavailable'> {
  return unavailable(error instanceof ComplianceSourceError ? error.message : 'Material source could not be read; reconnect it and refresh', 'source-unavailable')
}

export default ProductCompliance
