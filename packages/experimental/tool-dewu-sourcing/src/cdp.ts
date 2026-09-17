/**
 * CDP readiness helpers for the human-logged-in 1688 Chrome: probe the
 * configured endpoint, and optionally launch `start-chrome-1688.cmd` when it is
 * down so catalog.mjs can attach without a manual restart.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/cdp
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ResolvedSourcingConfig } from './config.ts'

/** How often to re-probe CDP while waiting for a just-started Chrome. */
const CDP_POLL_MS = 500

/** Outcome of one {@link ensureCdpBrowser} attempt. */
export type CdpEnsureResult =
  | 'ready'
  | 'started'
  | 'unavailable'
  | 'disabled'

/** In-process lock so concurrent catalog calls share one Chrome launch. */
let ensureInFlight: Promise<CdpEnsureResult> | undefined

/**
 * Absolute path of the CDP Chrome launcher for this ali-bridge checkout.
 * @param config - resolved sourcing config.
 * @returns the configured override, or `start-chrome-1688.cmd` under `aliBridgeRoot`.
 */
export function resolveChromeStartCmd(config: ResolvedSourcingConfig): string {
  const override = config.chromeStartCmd.trim()
  if (override.length > 0) return override
  return join(config.aliBridgeRoot, 'start-chrome-1688.cmd')
}

/**
 * Probe whether the CDP HTTP endpoint answers `/json/version`.
 * @param endpoint - base CDP URL, for example `http://127.0.0.1:9222`.
 * @param signal - caller cancellation.
 * @returns true when the endpoint responds with a successful HTTP status.
 */
export async function probeCdpEndpoint(endpoint: string, signal: AbortSignal): Promise<boolean> {
  const url = `${endpoint.replace(/\/$/, '')}/json/version`
  try {
    const response = await fetch(url, { signal })
    return response.ok
  } catch {
    // CDP closed, refused, or aborted — treat as down.
    return false
  }
}

/**
 * Fire-and-forget launch of the CDP Chrome starter script.
 * @param cmdPath - absolute path of `start-chrome-1688.cmd` (or override).
 * @param cwd - working directory for the starter (ali-bridge root).
 * @returns resolves once the starter process has been spawned (not when Chrome is ready).
 */
export function launchChromeStartCmd(cmdPath: string, cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmdPath, [], {
      cwd,
      detached: true,
      stdio: 'ignore',
      shell: true,
      windowsHide: false,
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/**
 * Wait until CDP answers or the budget expires.
 * @param endpoint - CDP base URL.
 * @param timeoutMs - total wait budget.
 * @param signal - caller cancellation.
 * @returns true when CDP became reachable within the budget.
 */
async function waitForCdp(endpoint: string, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal.aborted) return false
    if (await probeCdpEndpoint(endpoint, signal)) return true
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, Math.min(CDP_POLL_MS, remaining))
      const onAbort = (): void => {
        clearTimeout(timer)
        reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
      }
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
      timer.unref()
    }).catch(() => undefined)
  }
  return probeCdpEndpoint(endpoint, signal)
}

/**
 * Ensure the human-logged-in CDP Chrome is reachable, starting it when allowed.
 *
 * Login cookies live in the Chrome profile; this only brings the process back.
 * A missing login or a captcha still fails later as catalog exit `3` / `2`.
 * @param config - resolved sourcing config.
 * @param signal - caller cancellation.
 * @returns whether CDP was already up, was started, could not be started, or auto-start is off.
 */
export async function ensureCdpBrowser(
  config: ResolvedSourcingConfig,
  signal: AbortSignal,
): Promise<CdpEnsureResult> {
  if (!config.autoStartChrome) return 'disabled'
  if (await probeCdpEndpoint(config.cdpEndpoint, signal)) return 'ready'

  if (ensureInFlight !== undefined) return ensureInFlight

  ensureInFlight = (async (): Promise<CdpEnsureResult> => {
    try {
      if (await probeCdpEndpoint(config.cdpEndpoint, signal)) return 'ready'
      const cmdPath = resolveChromeStartCmd(config)
      if (!existsSync(cmdPath)) return 'unavailable'
      try {
        await launchChromeStartCmd(cmdPath, config.aliBridgeRoot)
      } catch {
        return 'unavailable'
      }
      const ready = await waitForCdp(config.cdpEndpoint, config.cdpReadyTimeoutMs, signal)
      return ready ? 'started' : 'unavailable'
    } finally {
      ensureInFlight = undefined
    }
  })()

  return ensureInFlight
}
