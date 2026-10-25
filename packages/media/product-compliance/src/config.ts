/** Deployment configuration for product inspection and bounded intake. */
import { isIP } from 'node:net'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { ComplianceLimits } from './types.ts'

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
  /** OpenAI-compatible model base URL, without the chat/completions suffix. */
  visionBaseUrl: string
  /** Provider model name shared by recognition and contextual assessment. */
  visionModel: string
  /** Secret reference resolved for each execution, never written into its report. */
  visionApiKeyEnv: string
  /** Upper bound for one model call and browser collection, in milliseconds. */
  visionTimeoutMs: number
  /** Maximum completion tokens for one recognition or assessment answer. */
  visionMaxTokens: number
  /** Send thinking:{type:'disabled'}; DeepSeek otherwise can spend the whole budget thinking and return no answer. */
  visionDisableThinking: boolean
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
}

/** Loader validation and explicit defaults for every deployment-varying limit. */
export const Config: Schema<Config> = z.object({
  roots: z.array(z.object({ id: z.string().required(), label: z.string().required(), path: z.string().required() })).default([]),
  visionBaseUrl: z.string().default('https://api.deepseek.com'),
  visionModel: z.string().default('deepseek-flash'),
  visionApiKeyEnv: z.string().default('DEEPSEEK_API_KEY'),
  visionTimeoutMs: z.number().min(1000).default(90_000),
  visionMaxTokens: z.number().min(256).default(8192),
  visionDisableThinking: z.boolean().default(false),
  productConcurrency: z.number().min(1).max(16).default(2),
  imageConcurrency: z.number().min(1).max(16).default(4),
  browserCdpUrl: z.string(),
  browserTunnelUrl: z.string(),
  browserTunnelListenPort: z.number().min(0).max(65535),
  browserProfileDir: z.string(),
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
})

/**
 * Validate relationships that individual Loader fields cannot express.
 * @param config - Loader-resolved deployment settings.
 * @returns the same settings after cross-field validation.
 */
export function validateConfig(config: Config): Config {
  for (const value of [config.productConcurrency, config.imageConcurrency]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 16) throw new Error('product-compliance: concurrency must be an integer between 1 and 16')
  }
  const ids = new Set<string>()
  for (const root of config.roots) {
    if (!/^[\w-]+$/u.test(root.id) || ids.has(root.id)) throw new Error('product-compliance: source root ids must be unique names')
    ids.add(root.id)
  }
  for (const value of Object.values(config.limits)) {
    if (!Number.isSafeInteger(value)) throw new Error('product-compliance: intake limits must be safe integers')
  }
  if (config.limits.tileOverlap >= Math.min(config.limits.tileWidth, config.limits.tileHeight)) {
    throw new Error('product-compliance: tile overlap must be smaller than both tile dimensions')
  }
  if (config.browserDnsServers.some(server => isIP(server) === 0)) {
    throw new Error('product-compliance: browser DNS servers must be IP addresses')
  }
  if (config.browserTunnelListenPort !== undefined
    && (!Number.isSafeInteger(config.browserTunnelListenPort) || config.browserTunnelListenPort < 0
      || config.browserTunnelListenPort > 65535)) {
    throw new Error('product-compliance: browser tunnel listen port must be an integer')
  }
  if (config.browserTunnelUrl !== undefined) {
    const tunnel = new URL(config.browserTunnelUrl)
    if (tunnel.protocol !== 'http:' || tunnel.hostname !== '127.0.0.1' || tunnel.username !== '' || tunnel.password !== ''
      || tunnel.pathname !== '/' || tunnel.search !== '' || tunnel.hash !== '') {
      throw new Error('product-compliance: browserTunnelUrl must be an HTTP proxy on 127.0.0.1 without credentials or a path')
    }
  }
  const endpoint = new URL(config.visionBaseUrl)
  if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.username !== '' || endpoint.password !== '') {
    throw new Error('product-compliance: vision endpoint must be an HTTP URL without embedded credentials')
  }
  if (config.browserCdpUrl !== undefined) {
    if (config.browserTunnelUrl === undefined) throw new Error('product-compliance: shared Chrome requires browserTunnelUrl')
    const cdp = new URL(config.browserCdpUrl)
    if (!['http:', 'ws:'].includes(cdp.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(cdp.hostname)) {
      throw new Error('product-compliance: browserCdpUrl must point at a Chrome on this Host (http://127.0.0.1:<port>)')
    }
  }
  return config
}
