/**
 * CDP readiness helpers for the human-logged-in 1688 Chrome: probe the
 * configured endpoint, and optionally launch `start-chrome-1688.cmd` when it is
 * down so catalog.mjs can attach without a manual restart.
 *
 * The Host usually runs in Windows session 0 (no desktop). A Chrome spawned
 * straight from there is invisible, so nobody can log in to it, and it holds
 * the profile lock against the real one. On such a Host the starter is run
 * through an interactive scheduled task (`chromeStartTask`) that lands on the
 * logged-in desktop; without one, auto-start refuses instead of spawning blind.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/cdp
 */

import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ResolvedSourcingConfig } from './config.ts'

/** How often to re-probe CDP while waiting for a just-started Chrome. */
const CDP_POLL_MS = 500
/** Budget for one netstat / tasklist / schtasks helper call. */
const WIN_TOOL_TIMEOUT_MS = 10_000

/** Outcome of one {@link ensureCdpBrowser} attempt. */
export type CdpEnsureResult =
  | 'ready'
  | 'started'
  | 'unavailable'
  | 'disabled'
  /** The Host has no desktop and no `chromeStartTask`, so it did not spawn an invisible Chrome. */
  | 'no-desktop'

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
 * Run one Windows console helper and return its stdout.
 * @param file - executable name, for example `tasklist`.
 * @param args - arguments.
 * @returns stdout text, or undefined when the helper failed or timed out.
 */
function runWinTool(file: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(file, [...args], { timeout: WIN_TOOL_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      resolve(error === null ? stdout : undefined)
    })
  })
}

/**
 * Windows session id of one process, parsed from `tasklist /fo csv`.
 * @param pid - process id.
 * @returns the session id (`0` is the desktop-less services session), or undefined off Windows or on failure.
 */
export async function windowsSessionOf(pid: number): Promise<number | undefined> {
  if (process.platform !== 'win32') return undefined
  const out = await runWinTool('tasklist', ['/fi', `PID eq ${pid}`, '/fo', 'csv', '/nh'])
  // "image","pid","session name","session#","mem" — the name column is localized, the number is not.
  const columns = out?.trim().split(/\r?\n/)[0]?.split('","')
  const session = columns === undefined || columns.length < 4 ? Number.NaN : Number(columns[3])
  return Number.isInteger(session) ? session : undefined
}

/**
 * Process id listening on the CDP endpoint's port, parsed from `netstat -ano`.
 * @param endpoint - CDP base URL.
 * @returns the listener pid, or undefined off Windows, when nothing listens, or on failure.
 */
async function cdpListenerPid(endpoint: string): Promise<number | undefined> {
  if (process.platform !== 'win32') return undefined
  const port = new URL(endpoint).port || '80'
  const out = await runWinTool('netstat', ['-ano', '-p', 'TCP'])
  for (const line of out?.split(/\r?\n/) ?? []) {
    // Proto  Local  Foreign  State  PID; a listener's foreign address is `0.0.0.0:0`.
    const cells = line.trim().split(/\s+/)
    if (cells.length === 5 && cells[1]?.endsWith(`:${port}`) && cells[2] === '0.0.0.0:0') {
      const pid = Number(cells[4])
      if (Number.isInteger(pid) && pid > 0) return pid
    }
  }
  return undefined
}

/** Who owns the CDP port, for diagnosing an unusable browser. */
export interface CdpOwner {
  /** Listener process id. */
  readonly pid: number
  /** Windows session id of the listener, when it could be read. */
  readonly sessionId?: number
}

/**
 * Identify the process behind the CDP port.
 * @param endpoint - CDP base URL.
 * @returns pid and session of the listener, or undefined when unknown.
 */
export async function describeCdpOwner(endpoint: string): Promise<CdpOwner | undefined> {
  const pid = await cdpListenerPid(endpoint)
  if (pid === undefined) return undefined
  const sessionId = await windowsSessionOf(pid)
  return sessionId === undefined ? { pid } : { pid, sessionId }
}

/**
 * Trigger the interactive scheduled task that runs the Chrome starter on the
 * logged-in desktop.
 * @param taskName - scheduled task name, for example `DSH Chrome 1688 CDP`.
 * @returns true when `schtasks /Run` accepted the request.
 */
export async function launchChromeStartTask(taskName: string): Promise<boolean> {
  return (await runWinTool('schtasks', ['/Run', '/TN', taskName])) !== undefined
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
        reject(signal.reason instanceof Error ? signal.reason : /* plain-error: onAbort constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('aborted'))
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
 * With `chromeStartTask` set the starter runs through that scheduled task;
 * otherwise it is spawned directly, except from session 0 where the window
 * would be invisible.
 * @param config - resolved sourcing config.
 * @param signal - caller cancellation.
 * @returns whether CDP was already up, was started, could not be started, is blocked by a desktop-less Host, or auto-start is off.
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
      if (config.chromeStartTask.length > 0) {
        if (!(await launchChromeStartTask(config.chromeStartTask))) return 'unavailable'
      } else {
        if ((await windowsSessionOf(process.pid)) === 0) return 'no-desktop'
        const cmdPath = resolveChromeStartCmd(config)
        if (!existsSync(cmdPath)) return 'unavailable'
        try {
          await launchChromeStartCmd(cmdPath, config.aliBridgeRoot)
        } catch {
          return 'unavailable'
        }
      }
      const ready = await waitForCdp(config.cdpEndpoint, config.cdpReadyTimeoutMs, signal)
      return ready ? 'started' : 'unavailable'
    } finally {
      ensureInFlight = undefined
    }
  })()

  return ensureInFlight
}
