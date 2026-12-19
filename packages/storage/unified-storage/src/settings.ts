/** Deployment policy is read independently of the disposable query cache. */
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'

const id = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/)
const absolute = z.string().refine(value => isAbsolute(value) && !value.includes('\0'))
const folderPath = z.string().min(1).refine(value => value.split('/').every(part =>
  part !== '' && part !== '.' && part !== '..' && !/[\\:\0\r\n]/u.test(part)))
const source = z.strictObject({
  id, root: absolute, kind: z.enum(['products', 'media', 'templates', 'browse']),
  productFolders: z.array(folderPath).nonempty().optional(),
}).refine(value => !value.productFolders || value.kind === 'products')
const policy = z.strictObject({
  revision: z.number().int().positive(),
  sources: z.array(source),
  tenants: z.array(z.strictObject({
    id, sources: z.array(id), privateRoots: z.array(absolute).default([]),
    rehearsed: z.array(z.enum(['media', 'jobs'])).default([]),
  })),
})
const amount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const seconds = z.number().int().min(1).max(86400 * 30)
/** Configurable bounds on shared work and cache retention. */
export const tuning = z.strictObject({
  redisHost: z.enum(['127.0.0.1', 'localhost', '::1']).default('127.0.0.1'),
  redisPort: z.number().int().min(1).max(65535).default(6379),
  redisMaxBytes: amount.default(536870912),
  quotaBytes: amount.default(33554432),
  diskQuotaBytes: amount.default(268435456),
  publicQuotaBytes: amount.default(134217728),
  ttlSeconds: seconds.default(300),
  cleanupSeconds: seconds.default(60),
  watch: z.boolean().default(true),
  reconcileSeconds: seconds.default(900),
  concurrency: z.number().int().min(1).max(16).default(2),
  migrationBatchSize: z.number().int().min(1).max(5000).default(200),
  retrySeconds: seconds.default(30),
})
/** Runtime settings, excluding credentials. */
export type Tuning = z.infer<typeof tuning>
/** Only these sources may be published. */
export type Source = z.infer<typeof source>
/** A policy revision lists complete grants for each account incarnation. */
export type Policy = z.infer<typeof policy>
/** Distinguish an authorization failure from a cache or index outage. */
export class AccessDenied extends /* plain-error: package-local error class; no coded public contract. */ Error {
  constructor() { super('Storage access denied. Refresh the deployment policy.') }
}

/**
 * Hash a structured key without exposing names or search terms.
 * @param value - JSON data with stable field order.
 * @returns Lowercase digest.
 */
export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

/**
 * Resolve storage paths before opening any database.
 * @param role - Trusted deployment role.
 * @returns Local directory, principal and loopback port.
 */
export function resolveSettings(role: 'public' | 'tenant'): Settings {
  const env = process.env
  const root = absolute.parse(env.DSH_UNIFIED_ROOT)
  if (/^[\\/]{2}/u.test(root)) throw /* plain-error: resolveSettings throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Use a local disk for DSH_UNIFIED_ROOT')
  const environment = id.parse(env.DSH_UNIFIED_ENV ?? 'production')
  const dir = join(root, environment)
  const port = z.coerce.number().int().min(1).max(65535).parse(env.DSH_UNIFIED_PORT ?? 9487)
  const principal = role === 'tenant' ? id.parse(env.DSH_UNIFIED_TENANT_ID) : ''
  const settings: Settings = { dir, environment, port, principal }
  const active = readPolicy(settings)
  if (principal && !active.tenants.some(t => t.id === principal)) throw new AccessDenied()
  mkdirSync(principal ? tenantDir(settings, principal) : join(dir, 'public'), { recursive: true, mode: 0o700 })
  return settings
}
/** Startup state omits secrets. */
export interface Settings {
  dir: string
  environment: string
  port: number
  principal: string
  policyCache?: { text: string; parsed: Policy }
}

/**
 * Resolve the private data directory for one gateway principal.
 * @param settings - Deployment root.
 * @param principal - Gateway account incarnation.
 * @returns Private data directory.
 */
export function tenantDir(settings: Settings, principal: string): string {
  return join(settings.dir, 'tenants', digest(principal))
}

/**
 * Read and validate the current deployment grants from the policy file.
 * @param settings - Deployment root.
 * @returns Validated current grants.
 */
export function readPolicy(settings: Settings): Policy {
  const text = readFileSync(join(settings.dir, 'policy.json'), 'utf8')
  if (settings.policyCache?.text === text) return settings.policyCache.parsed
  const parsed = policy.parse(JSON.parse(text))
  const sources = new Set(parsed.sources.map(s => s.id))
  const tenants = new Set(parsed.tenants.map(t => t.id))
  if (sources.size !== parsed.sources.length || tenants.size !== parsed.tenants.length || tenants.has('global')
    || parsed.tenants.some(t => t.sources.some(s => !sources.has(s)))) throw new AccessDenied()
  for (const [i, tenant] of parsed.tenants.entries()) {
    if (tenant.privateRoots.some(root => parsed.tenants.slice(i + 1).some(other =>
      other.privateRoots.some(candidate => overlaps(root, candidate))))) throw new AccessDenied()
  }
  for (const [i, item] of parsed.sources.entries()) {
    if (parsed.sources.slice(i + 1).some(other => overlaps(item.root, other.root))
      || overlaps(item.root, settings.dir)) throw new AccessDenied()
  }
  settings.policyCache = { text, parsed }
  return parsed
}

/**
 * Reject links from a tenant's output tree into another account's files.
 * @param settings - Process identity.
 * @param folder - Configured output or a resolved product directory.
 */
export function checkOutput(settings: Settings, folder: string): void {
  const allowed = grant(settings, folder)
  if (!('privateRoot' in allowed) || !allowed.privateRoot) throw new AccessDenied()
  let current = allowed.privateRoot
  for (const part of ['', ...relative(current, folder).split(sep).filter(Boolean)]) {
    current = join(current, part)
    try {
      const info = lstatSync(current)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new AccessDenied()
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return
      throw error
    }
  }
}

function overlaps(a: string, b: string): boolean {
  const inside = (part: string) => !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
  return inside(relative(a, b)) || inside(relative(b, a))
}

/**
 * Resolve a configured path without treating a revoked public root as private.
 * @param settings - Process identity.
 * @param root - Business plugin configuration, never a client path.
 * @returns Grant and policy fingerprint. Unlisted roots fail closed.
 */
export function grant(settings: Settings, root?: string): { stamp: string; source: Source | undefined; privateRoot?: string } {
  const current = readPolicy(settings)
  const tenant = current.tenants.find(t => t.id === settings.principal)
  if (!tenant) throw new AccessDenied()
  const stamp = digest([current.revision, tenant, current.sources])
  if (root === undefined) return { stamp, source: undefined }
  if (!isAbsolute(root)) throw new AccessDenied()
  const contains = (path: string) => {
    const part = relative(resolve(path), resolve(root))
    return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)
  }
  const item = current.sources.find(s => contains(s.root))
  if (item && tenant.sources.includes(item.id)) {
    const branch = relative(item.root, root).split(sep).join('/')
    if (branch && item.productFolders && !item.productFolders.some(folder => branch === folder || branch.startsWith(folder + '/'))) {
      throw new AccessDenied()
    }
    return { stamp, source: item }
  }
  const privateRoot = tenant.privateRoots.find(contains)
  if (!item && privateRoot && !current.sources.some(s => overlaps(s.root, privateRoot))
    && !overlaps(settings.dir, privateRoot)) return { stamp, source: undefined, privateRoot }
  throw new AccessDenied()
}
