/** Local gateway policy shared by DSH model consumers. */
import { readFileSync } from 'node:fs'

/** Vendor endpoints a gateway assignment can name; both speak the OpenAI-compatible protocol. */
export type ManagedModelProvider = 'qianwen' | 'qianwen-plan'

/** A model assignment owned by the local gateway. */
export interface ManagedModelRoute { provider: ManagedModelProvider; model: string }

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
  let text: string
  try { text = readFileSync(path, 'utf8') }
  catch (error: unknown) {
    throw new Error('managed model policy cannot be read', { cause: error })
  }
  let parsed: unknown
  try { parsed = JSON.parse(text) }
  catch (error: unknown) { throw new Error('managed model policy is invalid JSON', { cause: error }) }
  if (typeof parsed !== 'object' || parsed === null || !('version' in parsed) || parsed.version !== 1
    || !('routes' in parsed) || typeof parsed.routes !== 'object' || parsed.routes === null) {
    throw new Error('managed model policy has invalid version or routes')
  }
  const routes: Record<string, unknown> = Object.fromEntries(Object.entries(parsed.routes))
  const value = routes[slot]
  if (value === null) return undefined
  if (typeof value !== 'object' || !('provider' in value) || (value.provider !== 'qianwen' && value.provider !== 'qianwen-plan')
    || !('model' in value) || typeof value.model !== 'string' || value.model.trim().length === 0) {
    throw new Error(`managed model policy has an invalid ${slot} route`)
  }
  return { provider: value.provider, model: value.model }
}

/**
 * Read the gateway-owned key at call time without exposing it in diagnostics.
 * @returns the trimmed Qianwen API key.
 */
export function readManagedQianwenKey(): string {
  const path = process.env.DSH_QIANWEN_KEY_FILE
  if (!path) throw new Error('Qianwen API key is not configured')
  let key: string
  try { key = readFileSync(path, 'utf8').trim() }
  catch { throw new Error('Qianwen API key cannot be read') }
  if (!key) throw new Error('Qianwen API key is not configured')
  return key
}

/**
 * Read the gateway-owned Token Plan key at call time without exposing it in diagnostics.
 * @returns the trimmed Qianwen Token Plan API key.
 */
export function readManagedQianwenPlanKey(): string {
  const path = process.env.DSH_QIANWEN_PLAN_KEY_FILE
  if (!path) throw new Error('Qianwen Plan API key is not configured')
  let key: string
  try { key = readFileSync(path, 'utf8').trim() }
  catch { throw new Error('Qianwen Plan API key cannot be read') }
  if (!key) throw new Error('Qianwen Plan API key is not configured')
  return key
}
