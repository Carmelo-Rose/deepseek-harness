/**
 * Gateway deployment configuration: load gateway.config.yaml, validate every
 * field, and resolve it into absolute paths and milliseconds so nothing
 * downstream has to re-interpret raw YAML.
 */

import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { isValidRole } from './users.ts'

/** Absolute path of the `gateway/` directory holding this source tree. */
export const GATEWAY_DIR = resolve(fileURLToPath(import.meta.url), '../..')

/** Absolute path of the repository the gateway ships inside. */
export const REPO_ROOT = resolve(GATEWAY_DIR, '..')

/** Fully resolved deployment settings. */
export interface GatewayConfig {
  /** Bind address of the public listener. */
  listenHost: string
  /** Bind port of the public listener. */
  listenPort: number
  /** Directory holding one DSH_HOME per user. */
  tenantRoot: string
  /** Lowest backend port the supervisor may hand out. */
  basePort: number
  /** How many consecutive ports above `basePort` may be probed. */
  portSpan: number
  /** Deadline for a backend's readiness line, in milliseconds. */
  startupTimeoutMs: number
  /** Idle reaping threshold in milliseconds; 0 disables reaping. */
  idleTimeoutMs: number
  /** Cap on simultaneously running backends. */
  maxActiveBackends: number
  /** Working directory (and module anchor) for every spawned backend. */
  repoRoot: string
  /** Node binary used to spawn backends. */
  nodeExecutable: string
  /** Absolute `--patch` overlay paths, in application order. */
  patches: string[]
  /** Absolute `--patch` overlay paths per role, appended after {@link patches}. */
  rolePatches: Record<string, string[]>
  /** Role assumed for a user row without an explicit `role`. */
  defaultRole: string
  /**
   * Roles whose holders may use the admin console at `/__gw/admin`. Never
   * empty: a deployment that listed none would have an unreachable console and
   * no way to fix that except editing files on the server.
   */
  adminRoles: readonly string[]
  /** Gateway login-cookie lifetime in milliseconds. */
  sessionMaxAgeMs: number
  /** Absolute path of the user table. */
  usersFile: string
  /** Absolute path of the cookie-signing secret. */
  secretFile: string
  /**
   * Directory the admin console writes generated role overlays into. Empty
   * disables console writes entirely, which is the default: a deployment that
   * has not opted in gets a read-only console rather than a surface that can
   * silently start rewriting what tenants may do.
   */
  consoleOverlayDir: string
  /** Absolute path of the console's own state (role list, bases, drafts). */
  consoleStateFile: string
  /** Absolute path of the append-only admin audit log. */
  auditFile: string
  /** Absolute path of the generated entitlement catalog the console renders from. */
  entitlementCatalogFile: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function section(root: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = root[key]
  if (value === undefined) return {}
  if (!isRecord(value)) throw new Error(`gateway config: "${key}" must be a mapping`)
  return value
}

function readString(source: Record<string, unknown>, key: string, fallback: string): string {
  const value = source[key]
  if (value === undefined) return fallback
  if (typeof value !== 'string') throw new Error(`gateway config: "${key}" must be a string`)
  return value
}

function readNumber(source: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const value = source[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`gateway config: "${key}" must be a number`)
  }
  if (value < min || value > max) {
    throw new Error(`gateway config: "${key}" must be between ${String(min)} and ${String(max)}, got ${String(value)}`)
  }
  return value
}

function readStringList(source: Record<string, unknown>, key: string, fallback: string[]): string[] {
  const value = source[key]
  if (value === undefined) return fallback
  if (!Array.isArray(value) || value.some(entry => typeof entry !== 'string')) {
    throw new Error(`gateway config: "${key}" must be a list of strings`)
  }
  return value as string[]
}

function readStringListMap(source: Record<string, unknown>, key: string): Record<string, string[]> {
  const value = source[key]
  if (value === undefined) return {}
  if (!isRecord(value)) throw new Error(`gateway config: "${key}" must be a mapping of role name to a list of strings`)
  const map: Record<string, string[]> = {}
  for (const [role, entry] of Object.entries(value)) {
    if (!Array.isArray(entry) || entry.some(item => typeof item !== 'string')) {
      throw new Error(`gateway config: "${key}.${role}" must be a list of strings`)
    }
    map[role] = entry as string[]
  }
  return map
}

/**
 * Read and validate the deployment configuration.
 * @param file - config path; defaults to `gateway/gateway.config.yaml`.
 * @returns the resolved settings.
 */
export function loadGatewayConfig(file = resolve(GATEWAY_DIR, 'gateway.config.yaml')): GatewayConfig {
  let parsed: unknown
  try {
    parsed = yaml.load(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`gateway config: cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (parsed === undefined || parsed === null) parsed = {}
  if (!isRecord(parsed)) throw new Error(`gateway config: ${file} must contain a mapping`)

  const listen = section(parsed, 'listen')
  const tenants = section(parsed, 'tenants')
  const backends = section(parsed, 'backends')
  const harness = section(parsed, 'harness')
  const sessionSection = section(parsed, 'session')
  const admin = section(parsed, 'admin')

  // Validated at load rather than at first console request: an empty or
  // misspelled list makes the console unreachable for everyone, and a gateway
  // that refuses to start says so far more clearly than one that starts and
  // then 404s its only operator.
  const adminRoles = readStringList(admin, 'roles', ['admin'])
  if (adminRoles.length === 0) {
    throw new Error('gateway config: "admin.roles" must list at least one role, or the admin console is unreachable')
  }
  for (const role of adminRoles) {
    if (!isValidRole(role)) {
      throw new Error(`gateway config: "admin.roles" entry ${JSON.stringify(role)} is not a valid role name`)
    }
  }

  const configuredRepoRoot = readString(harness, 'repoRoot', '')
  const repoRoot = configuredRepoRoot === '' ? REPO_ROOT : resolve(configuredRepoRoot)
  const tenantRoot = resolve(readString(tenants, 'root', resolve(GATEWAY_DIR, 'tenants')))
  const resolvePatch = (entry: string): string => (isAbsolute(entry) ? entry : resolve(repoRoot, entry))
  const patches = readStringList(harness, 'patches', []).map(resolvePatch)
  const rolePatches = Object.fromEntries(
    Object.entries(readStringListMap(harness, 'rolePatches'))
      .map(([role, entries]) => [role, entries.map(resolvePatch)]),
  )
  const basePort = readNumber(backends, 'basePort', 4100, 1024, 65_000)
  const portSpan = readNumber(backends, 'portSpan', 512, 1, 65_535 - basePort)

  return {
    listenHost: readString(listen, 'host', '0.0.0.0'),
    listenPort: readNumber(listen, 'port', 8080, 1, 65_535),
    tenantRoot,
    basePort,
    portSpan,
    startupTimeoutMs: readNumber(backends, 'startupTimeoutSeconds', 180, 5, 3600) * 1000,
    idleTimeoutMs: readNumber(backends, 'idleTimeoutMinutes', 30, 0, 10_080) * 60_000,
    maxActiveBackends: readNumber(backends, 'maxActive', 8, 1, 64),
    repoRoot,
    nodeExecutable: readString(harness, 'nodeExecutable', '') || process.execPath,
    patches,
    rolePatches,
    defaultRole: readString(harness, 'defaultRole', 'member'),
    adminRoles,
    sessionMaxAgeMs: readNumber(sessionSection, 'maxAgeHours', 168, 1, 8760) * 3_600_000,
    usersFile: resolve(GATEWAY_DIR, 'users.yaml'),
    secretFile: resolve(GATEWAY_DIR, '.secret'),
    consoleOverlayDir: readString(admin, 'overlayDir', '') === ''
      ? ''
      : resolvePatch(readString(admin, 'overlayDir', '')),
    consoleStateFile: resolve(GATEWAY_DIR, 'console-state.yaml'),
    auditFile: resolve(GATEWAY_DIR, 'audit.jsonl'),
    entitlementCatalogFile: resolve(repoRoot, 'docs', 'entitlement-catalog.json'),
  }
}
