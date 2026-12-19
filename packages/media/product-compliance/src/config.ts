/** Deployment configuration for product inspection and bounded intake. */
import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { ComplianceBox, ComplianceLimits } from './types.ts'
import type { LogoMatchSettings } from './logo-compare.ts'

/** An operator-approved Logo image kept outside the release directory. */
export interface ComplianceLogoStandard {
  /** Stable name recorded with comparison evidence. */
  readonly id: string
  /** Absolute path to the approved image; transparency excludes its surrounding background. */
  readonly path: string
}

/** The required Logo rectangle on a main image of one pixel size; images of the same aspect ratio use it scaled. */
export interface ComplianceLogoPlacement {
  /** Main-image width in pixels. */
  readonly width: number
  /** Main-image height in pixels. */
  readonly height: number
  /** Logo rectangle in this image size's pixels. */
  readonly box: ComplianceBox
}

/** One WeCom member who may receive a forwarded report. */
export interface ComplianceWecomRecipient {
  /** Address-book UserID. Empty until operations fills it. A display name is never stored here. */
  readonly userId: string
  /** Human-readable name shown beside the UserID. */
  readonly label: string
}

/** One signed-in dsh account who may be granted a report. */
export interface ComplianceShareRecipient {
  /** Account id from the signed-in identity on this Host. */
  readonly accountId: string
  /** Human-readable name shown beside the account id. */
  readonly label: string
}

/** A read-only directory visible under a stable, non-path identifier. */
export interface ComplianceRoot {
  /** Stable source name accepted by browser and tool requests. */
  readonly id: string
  /** Operator-facing source label. */
  readonly label: string
  /** Host directory available to this tenant's process; never sent to browsers. */
  readonly path: string
}

/** Deployment choices; unavailable shared drives do not prevent activation. */
export interface Config {
  /** Read-only source folders; missing or disconnected folders remain visible as unavailable. */
  roots: ComplianceRoot[]
  /** Approved Logo images; an empty list leaves visual verification to the model. */
  logoReferences: ComplianceLogoStandard[]
  /** Local pattern comparison and bounded region-search settings. */
  logoComparison: LogoMatchSettings
  /** Maximum relative width or height difference treated as equal Logo sizing. */
  logoSizeToleranceRatio: number
  /** Required main-image Logo rectangles; an empty list leaves Logo position and size to the model. */
  logoPlacements: ComplianceLogoPlacement[]
  /** Allowed edge offset from a required Logo rectangle, in that placement's pixels and scaled with the image. */
  logoPlacementTolerancePixels: number
  /** Native-pixel margin for separating text in a verified Logo from neighboring text. */
  logoClaimPaddingPixels: number
  /** Absolute path of the operator-maintained workbook; absence leaves workbook checks incomplete. */
  masterWorkbookPath?: string
  /** Worksheet containing the current product reference records. */
  masterSheetName: string
  /** Unit for reference-workbook dimensions that omit a unit; explicit units take precedence. */
  masterSizeDefaultUnit: 'mm' | 'cm' | 'm'
  /** Bounds for the workbook index and selected XML entries. */
  masterWorkbookLimits: {
    /** Maximum ZIP directory entries. */
    maxEntries: number
    /** Maximum decompressed bytes per selected XML entry. */
    maxXmlBytes: number
    /** Maximum worksheet rows. */
    maxRows: number
    /** Maximum characters per selected cell. */
    maxCellCharacters: number
    /** Maximum workbook shared strings. */
    maxSharedStrings: number
  }
  /** OpenAI-compatible model base URL, without the chat/completions suffix. */
  visionBaseUrl: string
  /** Provider model name shared by recognition and contextual assessment. */
  visionModel: string
  /** Secret reference resolved for each execution, never written into its report. */
  visionApiKeyEnv: string
  /** Upper bound for one model call and individual browser operations, in milliseconds. */
  visionTimeoutMs: number
  /**
   * Additional attempts for one model call after a timeout, network failure, 429, or 5xx answer; each attempt gets the
   * full visionTimeoutMs.
   */
  visionRetries: number
  /** Deadline for Pinduoduo preview capture; browser startup and cleanup can finish later. */
  pddPreviewTimeoutMs: number
  /** Maximum completion tokens for one recognition or assessment answer. */
  visionMaxTokens: number
  /** Send thinking:{type:'disabled'}; DeepSeek otherwise can spend the whole budget thinking and return no answer. */
  visionDisableThinking: boolean
  /**
   * Sampling temperature from 0 to 2 sent with every recognition, review, and assessment request; 0 minimizes variation
   * between repeated inspections of the same material.
   */
  visionTemperature: number
  /** Maximum products inspected concurrently within one report. */
  productConcurrency: number
  /** Maximum image recognitions running concurrently across one report. */
  imageConcurrency: number
  /** DevTools URL of the one logged-in Chrome shared by every tenant; preferred over a private profile. */
  browserCdpUrl?: string
  /** IPv4-loopback CONNECT proxy configured on the shared Chrome; required for link capture over CDP. */
  browserTunnelUrl?: string
  /** Bind one shared CONNECT listener in this Host only; all other tenant Hosts use browserTunnelUrl. */
  browserTunnelListenPort?: number
  /** Absolute tenant-private browser profile outside the release tree; used only without a shared Chrome. */
  browserProfileDir?: string
  /** Interactive Windows scheduled task that starts the shared Chrome when its DevTools endpoint is down; empty disables auto-start. */
  browserStartTask: string
  /** Total wait for the shared Chrome DevTools endpoint after starting its task, in milliseconds. */
  browserStartTimeoutMs: number
  /** Accept a TUN proxy's fake-ip DNS answers (198.18.0.0/15) for allow-listed Taobao hosts. */
  browserAllowFakeIp: boolean
  /** Installed Chromium channel, such as chrome or msedge. */
  browserChannel: string
  /** Explicit installed browser executable when the channel cannot locate it. */
  browserExecutablePath?: string
  /** Optional DNS server IPs for Taobao A-record lookups; an empty list uses the operating-system resolver. */
  browserDnsServers: string[]
  /** Bounded wait for dynamically loaded listing content, in milliseconds. */
  browserSettleMs: number
  /** Idle lifetime of a manual login control lease, in milliseconds. */
  browserControlLeaseMs: number
  /** Admission and image-tiling budgets shared by every intake route. */
  limits: ComplianceLimits
  /** WeCom self-built app AgentId. This is not a secret. */
  wecomAgentId: number
  /** Environment variable that holds the corp id. The value is never stored here. */
  wecomCorpIdEnv: string
  /** Environment variable that holds the app secret. The value is never stored here. */
  wecomSecretEnv: string
  /**
   * Members shown when WeCom credentials are absent.
   * An empty list stays empty. The service does not add a recipient.
   */
  wecomRecipients: ComplianceWecomRecipient[]
  /** Department name listed when credentials are set. Only departments the app can already see are read. */
  wecomDepartmentName: string
  /**
   * When true, WeCom forwarding lists `wecomDemoRecipients` and simulates a send.
   * It does not call WeCom and does not use the live recipient list. Default false.
   */
  wecomDemo: boolean
  /** Demo-only members used while `wecomDemo` is true. Ignored when the switch is off. */
  wecomDemoRecipients: ComplianceWecomRecipient[]
  /** Signed-in dsh accounts who may be granted a report. Empty until operations names them. */
  shareRecipients: ComplianceShareRecipient[]
}

/** Loader validation and explicit defaults for every deployment-varying limit. */
export const Config: Schema<Config> = z.object({
  roots: z.array(z.object({ id: z.string().required(), label: z.string().required(), path: z.string().required() })).default([]),
  logoReferences: z.array(z.object({ id: z.string().required(), path: z.string().required() })).default([]),
  logoComparison: z.object({
    sampleWidth: z.number().min(32).max(512).default(128),
    colorTolerance: z.number().min(0).max(1).default(0.16),
    maxForegroundColorDistance: z.number().min(0).max(1).default(0.04),
    minPartHeightRatio: z.number().min(0).max(1).default(0.5),
    pixelThreshold: z.number().min(0).max(1).default(0.1),
    maxDifferenceRatio: z.number().min(0).max(1).default(0.025),
    localWindowSize: z.number().min(1).default(16),
    maxLocalDifferenceRatio: z.number().min(0).max(1).default(0.15),
    searchPaddingRatio: z.number().min(0).max(2).default(0.5),
    minSourceWidth: z.number().min(1).default(32),
    maxAspectRatioError: z.number().min(0).max(1).default(0.08),
    minRegionOverlapRatio: z.number().min(0).max(1).default(0.6),
    maxSearchPixels: z.number().min(1).default(500_000),
    alignmentSearchPixels: z.number().min(0).max(8).default(2),
  }).default({}),
  logoSizeToleranceRatio: z.number().min(0).max(1).default(0.05),
  logoPlacements: z.array(z.object({
    width: z.natural().required(), height: z.natural().required(),
    box: z.object({ x: z.natural().required(), y: z.natural().required(),
      width: z.natural().required(), height: z.natural().required() }).required(),
  })).default([]),
  logoPlacementTolerancePixels: z.natural().default(4),
  logoClaimPaddingPixels: z.number().min(0).max(32).default(8),
  masterWorkbookPath: z.string(),
  masterSheetName: z.string().default('2026秋冬款'),
  masterSizeDefaultUnit: z.union(['mm', 'cm', 'm']).default('cm'),
  masterWorkbookLimits: z.object({
    maxEntries: z.number().min(1).default(10000),
    maxXmlBytes: z.number().min(1).default(16 * 1024 * 1024),
    maxRows: z.number().min(1).default(100000),
    maxCellCharacters: z.number().min(1).default(16384),
    maxSharedStrings: z.number().min(1).default(500000),
  }).default({}),
  visionBaseUrl: z.string().default('https://api.deepseek.com'),
  visionModel: z.string().default('deepseek-flash'),
  visionApiKeyEnv: z.string().default('DEEPSEEK_API_KEY'),
  visionTimeoutMs: z.number().min(1000).default(90_000),
  visionRetries: z.number().min(0).max(5).default(1),
  pddPreviewTimeoutMs: z.number().min(1000).max(900_000).default(300_000),
  visionMaxTokens: z.number().min(256).default(8192),
  visionDisableThinking: z.boolean().default(false),
  visionTemperature: z.number().min(0).max(2).default(0),
  productConcurrency: z.number().min(1).max(16).default(2),
  imageConcurrency: z.number().min(1).max(16).default(4),
  browserCdpUrl: z.string(),
  browserTunnelUrl: z.string(),
  browserTunnelListenPort: z.number().min(0).max(65535),
  browserProfileDir: z.string(),
  browserStartTask: z.string().default(''),
  browserStartTimeoutMs: z.number().min(1000).max(120_000).default(30_000),
  browserAllowFakeIp: z.boolean().default(false),
  browserChannel: z.string().default('chrome'),
  browserExecutablePath: z.string(),
  browserDnsServers: z.array(z.string()).default([]),
  browserSettleMs: z.number().min(0).default(3000),
  browserControlLeaseMs: z.number().min(1000).default(60_000),
  limits: z.object({
    maxProducts: z.number().min(1).default(50),
    maxFiles: z.number().min(1).default(2000),
    maxFileBytes: z.number().min(1).default(32 * 1024 * 1024),
    maxTotalBytes: z.number().min(1).default(512 * 1024 * 1024),
    maxArchiveBytes: z.number().min(1).default(512 * 1024 * 1024),
    maxTextCharacters: z.number().min(1).default(200_000),
    maxImagePixels: z.number().min(1).default(120_000_000),
    tileWidth: z.number().min(64).default(1600),
    tileHeight: z.number().min(64).default(2000),
    tileOverlap: z.number().min(0).default(160),
  }).default({}),
  wecomAgentId: z.number().min(1).default(1000009),
  wecomCorpIdEnv: z.string().default('PRODUCT_COMPLIANCE_WECOM_CORP_ID'),
  wecomSecretEnv: z.string().default('PRODUCT_COMPLIANCE_WECOM_SECRET'),
  wecomRecipients: z.array(z.object({ userId: z.string().default(''), label: z.string().required() })).default([]),
  wecomDepartmentName: z.string().default('温州包罗'),
  wecomDemo: z.boolean().default(false),
  wecomDemoRecipients: z.array(z.object({ userId: z.string().default(''), label: z.string().required() })).default([]),
  shareRecipients: z.array(z.object({ accountId: z.string().required(), label: z.string().required() })).default([]),
})

/**
 * Validate one WeCom recipient row and return the trimmed address-book UserID.
 * @param recipient - configured live or demo recipient.
 * @returns the trimmed UserID, or an empty string when operations has not filled it.
 */
function checkedWecomUserId(recipient: ComplianceWecomRecipient): string {
  const userId = recipient.userId.trim()
  const label = recipient.label.trim()
  if (label === '' || label.length > 40) throw /* plain-error: checkedWecomUserId throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: WeCom recipient label must be 1-40 characters')
  if (userId !== '' && (userId === label || !/^[A-Za-z0-9_\-@.]{1,64}$/u.test(userId))) {
    throw /* plain-error: checkedWecomUserId throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: WeCom userId must be an address-book UserID, not a display name')
  }
  return userId
}

/**
 * Validate relationships that individual Loader fields cannot express.
 * @param config - Loader-resolved deployment settings.
 * @returns the same settings after cross-field validation.
 */
export function validateConfig(config: Config): Config {
  for (const value of [config.productConcurrency, config.imageConcurrency]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 16) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: concurrency must be an integer between 1 and 16')
  }
  if (!Number.isSafeInteger(config.pddPreviewTimeoutMs) || config.pddPreviewTimeoutMs < 1000 || config.pddPreviewTimeoutMs > 900_000) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: pddPreviewTimeoutMs must be an integer between 1000 and 900000')
  }
  if (!Number.isSafeInteger(config.visionRetries) || config.visionRetries < 0 || config.visionRetries > 5) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: visionRetries must be an integer between 0 and 5')
  }
  if (!Number.isFinite(config.visionTemperature) || config.visionTemperature < 0 || config.visionTemperature > 2) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: visionTemperature must be between 0 and 2')
  }
  if (config.masterWorkbookPath !== undefined && !isAbsolute(config.masterWorkbookPath)) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: workbook path must be absolute')
  if (config.masterSheetName.trim() === '' || Object.values(config.masterWorkbookLimits).some(value => !Number.isSafeInteger(value) || value < 1)) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: workbook sheet name and limits must be valid')
  }
  const ids = new Set<string>()
  for (const reference of config.logoReferences) {
    if (!/^[\w-]+$/u.test(reference.id) || ids.has(reference.id) || !isAbsolute(reference.path)) {
      throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: Logo standards need unique names and absolute image paths')
    }
    ids.add(reference.id)
  }
  if (config.logoReferences.length > config.limits.maxFiles) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: too many Logo standards')
  ids.clear()
  const comparison = config.logoComparison
  for (const key of ['sampleWidth', 'localWindowSize', 'minSourceWidth', 'maxSearchPixels'] as const) {
    if (!Number.isSafeInteger(comparison[key]) || comparison[key] < 1) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: Logo comparison sizes must be positive integers')
  }
  for (const key of ['colorTolerance', 'maxForegroundColorDistance', 'minPartHeightRatio', 'pixelThreshold', 'maxDifferenceRatio',
    'maxLocalDifferenceRatio', 'maxAspectRatioError', 'minRegionOverlapRatio'] as const) {
    if (!Number.isFinite(comparison[key]) || comparison[key] < 0 || comparison[key] > 1) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: Logo comparison ratios must be between zero and one')
  }
  if (!Number.isFinite(comparison.searchPaddingRatio) || comparison.searchPaddingRatio < 0 || comparison.searchPaddingRatio > 2
    || comparison.localWindowSize > comparison.sampleWidth) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: Logo search padding or comparison window is invalid')
  if (!Number.isSafeInteger(comparison.alignmentSearchPixels)
    || comparison.alignmentSearchPixels < 0 || comparison.alignmentSearchPixels > 8
    || !Number.isSafeInteger(config.logoClaimPaddingPixels) || config.logoClaimPaddingPixels < 0 || config.logoClaimPaddingPixels > 32
    || !Number.isFinite(config.logoSizeToleranceRatio) || config.logoSizeToleranceRatio < 0 || config.logoSizeToleranceRatio > 1) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: Logo alignment or size tolerance is invalid')
  }
  const sizes = new Set<string>()
  for (const placement of config.logoPlacements) {
    const { width, height, box } = placement
    if (![width, height, box.x, box.y, box.width, box.height].every(Number.isSafeInteger) || width < 1 || height < 1
      || box.width < 1 || box.height < 1 || box.x + box.width > width || box.y + box.height > height || sizes.has(`${width}x${height}`)) {
      throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: Logo placements need unique image sizes and a rectangle inside the image')
    }
    sizes.add(`${width}x${height}`)
  }
  if (!Number.isSafeInteger(config.logoPlacementTolerancePixels) || config.logoPlacementTolerancePixels < 0) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: Logo placement tolerance must be a non-negative integer')
  }
  for (const root of config.roots) {
    if (!/^[\w-]+$/u.test(root.id) || ids.has(root.id)) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: source root ids must be unique names')
    ids.add(root.id)
  }
  for (const value of Object.values(config.limits)) {
    if (!Number.isSafeInteger(value)) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: intake limits must be safe integers')
  }
  if (config.limits.tileOverlap >= Math.min(config.limits.tileWidth, config.limits.tileHeight)) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: tile overlap must be smaller than both tile dimensions')
  }
  if (config.browserDnsServers.some(server => isIP(server) === 0)) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: browser DNS servers must be IP addresses')
  }
  if (config.browserTunnelListenPort !== undefined
    && (!Number.isSafeInteger(config.browserTunnelListenPort) || config.browserTunnelListenPort < 0
      || config.browserTunnelListenPort > 65535)) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: browser tunnel listen port must be an integer')
  }
  if (config.browserTunnelUrl !== undefined) {
    const tunnel = new URL(config.browserTunnelUrl)
    if (tunnel.protocol !== 'http:' || tunnel.hostname !== '127.0.0.1' || tunnel.username !== '' || tunnel.password !== ''
      || tunnel.pathname !== '/' || tunnel.search !== '' || tunnel.hash !== '') {
      throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: browserTunnelUrl must be an HTTP proxy on 127.0.0.1 without credentials or a path')
    }
  }
  const endpoint = new URL(config.visionBaseUrl)
  if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.username !== '' || endpoint.password !== '') {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: vision endpoint must be an HTTP URL without embedded credentials')
  }
  if (!Number.isSafeInteger(config.wecomAgentId) || config.wecomAgentId < 1) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: wecomAgentId must be a positive integer')
  if (!/^[A-Z][A-Z0-9_]*$/u.test(config.wecomCorpIdEnv) || !/^[A-Z][A-Z0-9_]*$/u.test(config.wecomSecretEnv)) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: WeCom credential settings must name environment variables')
  }
  const departmentName = config.wecomDepartmentName.trim()
  if (departmentName === '' || departmentName.length > 64 || /[\r\n]/u.test(departmentName)) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: wecomDepartmentName must be 1-64 characters')
  }
  const wecomIds = new Set<string>()
  for (const recipient of config.wecomRecipients) {
    const userId = checkedWecomUserId(recipient)
    if (userId !== '' && wecomIds.has(userId)) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: WeCom userIds must be unique')
    if (userId !== '') wecomIds.add(userId)
  }
  const demoIds = new Set<string>()
  for (const recipient of config.wecomDemoRecipients) {
    const userId = checkedWecomUserId(recipient)
    if (userId !== '' && wecomIds.has(userId)) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: demo WeCom userIds must not repeat a live recipient')
    if (userId !== '' && demoIds.has(userId)) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: WeCom userIds must be unique')
    if (userId !== '') demoIds.add(userId)
  }
  const shareIds = new Set<string>()
  for (const recipient of config.shareRecipients) {
    const accountId = recipient.accountId.trim()
    const label = recipient.label.trim()
    if (label === '' || label.length > 40 || !/^[\w@.-]{1,128}$/u.test(accountId) || shareIds.has(accountId)) {
      throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: share recipients need a unique account id and a 1-40 character label')
    }
    shareIds.add(accountId)
  }
  if (config.browserCdpUrl !== undefined) {
    if (config.browserTunnelUrl === undefined) throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: shared Chrome requires browserTunnelUrl')
    const cdp = new URL(config.browserCdpUrl)
    if (!['http:', 'ws:'].includes(cdp.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(cdp.hostname)) {
      throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: browserCdpUrl must point at a Chrome on this Host (http://127.0.0.1:<port>)')
    }
  }
  if (config.browserStartTask.trim() !== '' && config.browserCdpUrl === undefined) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: browserStartTask requires browserCdpUrl')
  }
  if (!Number.isSafeInteger(config.browserStartTimeoutMs)
    || config.browserStartTimeoutMs < 1000 || config.browserStartTimeoutMs > 120_000) {
    throw /* plain-error: validateConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-compliance: browserStartTimeoutMs must be an integer between 1000 and 120000')
  }
  return config
}
