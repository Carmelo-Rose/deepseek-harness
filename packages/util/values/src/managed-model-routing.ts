/** Local gateway policy shared by DSH model consumers. */
import { readFileSync } from 'node:fs'

/** A model assignment owned by the local gateway. */
export interface ManagedModelRoute { provider: 'qianwen'; model: string }

/** Model consumers that can be configured independently. */
export type ManagedModelSlot = 'conversation' | 'imageToPrompt' | 'videoToPrompt' | 'dewuJudge' | 'complianceVision' | 'productAngle'

/** Qianwen platform's OpenAI-compatible endpoint. */
export const QIANWEN_BASE_URL = 'https://maas.qianwenaiapi.com/compatible-mode/v1'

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
  if (typeof value !== 'object' || !('provider' in value) || value.provider !== 'qianwen'
    || !('model' in value) || typeof value.model !== 'string' || value.model.trim().length === 0) {
    throw new Error(`managed model policy has an invalid ${slot} route`)
  }
  return { provider: 'qianwen', model: value.model }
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
