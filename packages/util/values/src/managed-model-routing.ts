/** Local gateway policy shared by DSH model consumers. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

/** Vendor endpoints a gateway assignment can name; both speak the OpenAI-compatible protocol. */
export type ManagedModelProvider = 'qianwen' | 'qianwen-plan'

/** A model assignment owned by the local gateway. */
export interface ManagedModelRoute { provider: ManagedModelProvider; model: string }

/** One conversation route and the credential captured for its requests. */
export interface ManagedConversationBinding {
  readonly route: ManagedModelRoute
  readonly apiKey?: string
}

const requestBindingSymbol = Symbol.for('@deepseek-ai/dsh-util-values/managed-conversation-requests')
const realm: typeof globalThis & { [requestBindingSymbol]?: WeakMap<AbortSignal, ManagedConversationBinding> } = globalThis
// A unique-symbol read is typed as the map itself, so name the missing case before installing one shared map.
const currentBindings: WeakMap<AbortSignal, ManagedConversationBinding> | undefined = realm[requestBindingSymbol]
const requestBindings = currentBindings ?? (realm[requestBindingSymbol] = new WeakMap())

/** Model consumers that can be configured independently. */
export type ManagedModelSlot = 'conversation' | 'imageToPrompt' | 'videoToPrompt' | 'dewuJudge' | 'complianceVision' | 'productAngle'

/** Qianwen platform's OpenAI-compatible endpoint. */
export const QIANWEN_BASE_URL = 'https://maas.qianwenaiapi.com/compatible-mode/v1'

/** Qianwen Token Plan: the same vendor behind its own host and its own key. */
export const QIANWEN_PLAN_BASE_URL = 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1'

/**
 * Whether a base URL is one of the managed Qianwen endpoints. Callers use this
 * where behaviour depends on the vendor (for example turning thinking off).
 * @param baseUrl - endpoint a request is about to use.
 * @returns true for the platform and the Token Plan endpoints.
 */
export function isManagedQianwenBaseUrl(baseUrl: string): boolean {
  const normalized = baseUrl.replace(/\/+$/u, '')
  return normalized === QIANWEN_BASE_URL || normalized === QIANWEN_PLAN_BASE_URL
}

/**
 * Endpoint for an assignment.
 * @param route - gateway assignment.
 * @returns the OpenAI-compatible base URL the route's provider serves.
 */
export function managedBaseUrl(route: ManagedModelRoute): string {
  return route.provider === 'qianwen-plan' ? QIANWEN_PLAN_BASE_URL : QIANWEN_BASE_URL
}

/**
 * Key for an assignment, read at call time from the provider's gateway-owned file.
 * @param route - gateway assignment.
 * @returns the trimmed API key for the route's provider.
 */
export function readManagedKey(route: ManagedModelRoute): string {
  return route.provider === 'qianwen-plan' ? readManagedQianwenPlanKey() : readManagedQianwenKey()
}

/**
 * Read a gateway assignment. An absent policy or null slot leaves the existing route active.
 * @param slot - model consumer whose route to look up.
 * @returns the assigned Qianwen model, or undefined when the slot stays on its existing route.
 */
export function readManagedModelRoute(slot: ManagedModelSlot): ManagedModelRoute | undefined {
  const path = process.env.DSH_MODEL_ROUTING_FILE
  if (!path) return undefined
  return readRoute(readDeploymentFile(path, 'managed model policy'), slot)
}

function readDeploymentFile(path: string, label: string): Buffer {
  try { return readFileSync(path) }
  catch (error: unknown) { throw new Error(`${label} cannot be read`, { cause: error }) }
}

function parseObject(bytes: Buffer, label: string): Record<string, unknown> {
  let parsed: unknown
  try { parsed = JSON.parse(bytes.toString('utf8')) }
  catch (error: unknown) { throw new Error(`${label} is invalid JSON`, { cause: error }) }
  if (!isRecord(parsed) || parsed.version !== 1) throw new Error(`${label} has invalid version`)
  return parsed
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function own(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

function readRoute(bytes: Buffer, slot: ManagedModelSlot): ManagedModelRoute | undefined {
  const { routes } = parseObject(bytes, 'managed model policy')
  if (!isRecord(routes)) {
    throw new Error('managed model policy has invalid version or routes')
  }
  const value = own(routes, slot)
  if (value === null) return undefined
  if (!isRecord(value) || (value.provider !== 'qianwen' && value.provider !== 'qianwen-plan')
    || typeof value.model !== 'string' || value.model.trim().length === 0) {
    throw new Error(`managed model policy has an invalid ${slot} route`)
  }
  return { provider: value.provider, model: value.model }
}

function conversationPolicy(path: string): { file: string; sha256: string; keyFile: string; planKeyFile?: string } | undefined {
  const registry = parseObject(readDeploymentFile(path, 'tenant deployment registry'), 'tenant deployment registry')
  const tenant = process.env.DSH_GATEWAY_USER
  const home = process.env.DSH_HOME
  const { tenantRoot, assignments, policies } = registry
  if (!tenant || !/^[a-z0-9][a-z0-9._-]{0,31}$/u.test(tenant) || !home || typeof tenantRoot !== 'string' || !isAbsolute(tenantRoot)
    || !isRecord(assignments) || !isRecord(policies) || !samePath(home, resolve(tenantRoot, tenant))) {
    throw new Error('tenant deployment registry does not match the running tenant')
  }
  const assignment = own(assignments, tenant)
  if (assignment === undefined) {
    if (process.env.DSH_MODEL_POLICY_REVISION) throw new Error('running tenant has lost its model policy assignment')
    return undefined
  }
  const policy = isRecord(assignment) && typeof assignment.policyRevision === 'string' ? own(policies, assignment.policyRevision) : undefined
  if (!isRecord(policy) || typeof policy.file !== 'string' || !isAbsolute(policy.file)
    || typeof policy.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(policy.sha256)
    || typeof policy.keyFile !== 'string' || !isAbsolute(policy.keyFile)
    || (policy.planKeyFile !== undefined && (typeof policy.planKeyFile !== 'string' || !isAbsolute(policy.planKeyFile)))) {
    throw new Error('tenant deployment registry has an invalid model policy assignment')
  }
  const { file, sha256, keyFile, planKeyFile } = policy
  return { file, sha256, keyFile, ...planKeyFile === undefined ? {} : { planKeyFile } }
}

function samePath(left: string, right: string): boolean {
  return process.platform === 'win32' ? resolve(left).toLowerCase() === right.toLowerCase() : resolve(left) === right
}

/**
 * Capture the current published conversation route and its matching credential.
 * @returns a managed binding, or undefined when the tenant inherits its own model.
 */
export function readManagedConversation(): ManagedConversationBinding | undefined {
  const deployments = process.env.DSH_CONVERSATION_DEPLOYMENTS_FILE
  const policy = deployments === undefined ? undefined : conversationPolicy(deployments)
  if (policy === undefined) {
    const route = readManagedModelRoute('conversation')
    if (route === undefined) return undefined
    const key = route.provider === 'qianwen-plan' ? process.env.DSH_QIANWEN_PLAN_KEY_FILE : process.env.DSH_QIANWEN_KEY_FILE
    return key ? { route, apiKey: readManagedKey(route) } : { route }
  }
  const bytes = readDeploymentFile(policy.file, 'managed model policy')
  if (createHash('sha256').update(bytes).digest('hex') !== policy.sha256) throw new Error('managed model policy does not match its published digest')
  const route = readRoute(bytes, 'conversation')
  if (route === undefined) return undefined
  const tokenPlan = route.provider === 'qianwen-plan'
  return { route, apiKey: readKeyFile(tokenPlan ? policy.planKeyFile : policy.keyFile, tokenPlan ? 'Qianwen Plan' : 'Qianwen') }
}

/**
 * Associate a model request attempt with the credential captured at turn start.
 * @param signal - the same attempt signal delivered to the adapter.
 * @param binding - active turn binding, if the request uses its model.
 */
export function bindManagedConversationRequest(signal: AbortSignal, binding: ManagedConversationBinding | undefined): void {
  if (binding === undefined) requestBindings.delete(signal)
  else requestBindings.set(signal, binding)
}

/**
 * Resolve the captured key for this exact managed request, when present.
 * @param signal - the request attempt's cancellation signal.
 * @param provider - the managed provider used by the adapter.
 * @returns the captured key, if this request has a matching turn binding.
 */
export function managedConversationKey(signal: AbortSignal | undefined, provider: ManagedModelProvider): string | undefined {
  const binding = signal === undefined ? undefined : requestBindings.get(signal)
  return binding?.route.provider === provider ? binding.apiKey : undefined
}

/**
 * Read the gateway-owned key at call time without exposing it in diagnostics.
 * @returns the trimmed Qianwen API key.
 */
export function readManagedQianwenKey(): string {
  return readKeyFile(process.env.DSH_QIANWEN_KEY_FILE, 'Qianwen')
}

/**
 * Read the gateway-owned Token Plan key at call time without exposing it in diagnostics.
 * @returns the trimmed Qianwen Token Plan API key.
 */
export function readManagedQianwenPlanKey(): string {
  return readKeyFile(process.env.DSH_QIANWEN_PLAN_KEY_FILE, 'Qianwen Plan')
}

function readKeyFile(path: string | undefined, provider: string): string {
  if (!path) throw new Error(`${provider} API key is not configured`)
  let key: string
  try { key = readFileSync(path, 'utf8').trim() }
  catch (error: unknown) { throw new Error(`${provider} API key cannot be read`, { cause: error }) }
  if (!key) throw new Error(`${provider} API key is not configured`)
  return key
}
