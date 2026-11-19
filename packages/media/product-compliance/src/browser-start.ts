/** Bring the shared Chrome up on demand when its DevTools endpoint is unreachable. */
import { execFile } from 'node:child_process'

/** How often to re-probe CDP while waiting for a just-started Chrome. */
const CDP_POLL_MS = 500
/** Budget for one `schtasks` helper call. */
const START_TASK_TIMEOUT_MS = 10_000

/** Outcome of one shared-browser start attempt. */
export type BrowserStartResult = 'ready' | 'started' | 'disabled' | 'unavailable'

/** Settings for one shared-browser start attempt. */
export interface BrowserStartOptions {
  /** DevTools base URL, for example `http://127.0.0.1:9333`. */
  readonly cdpUrl: string
  /** Interactive Windows scheduled task that starts the logged-in Chrome; empty disables auto-start. */
  readonly startTask: string
  /** Total wait for the DevTools endpoint after the task starts, in milliseconds. */
  readonly timeoutMs: number
}

/**
 * Probe whether a DevTools endpoint answers `/json/version`.
 * @param cdpUrl - CDP base URL.
 * @param signal - caller cancellation.
 * @returns true when the endpoint is reachable.
 */
export async function probeCdpEndpoint(cdpUrl: string, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${cdpUrl.replace(/\/$/u, '')}/json/version`, { signal })
    return response.ok
  } catch {
    // Closed, refused, or aborted endpoints are all down for this attempt.
    return false
  }
}

/**
 * Trigger the interactive scheduled task that starts the shared Chrome.
 * @param taskName - Windows scheduled task name.
 * @returns true when `schtasks /Run` accepted the request.
 */
export function startScheduledTask(taskName: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('schtasks', ['/Run', '/TN', taskName], { timeout: START_TASK_TIMEOUT_MS, windowsHide: true }, (error) => {
      resolve(error === null)
    })
  })
}

/**
 * Wait until the DevTools endpoint answers or the budget expires.
 * @param cdpUrl - CDP base URL.
 * @param timeoutMs - total wait budget.
 * @param signal - caller cancellation.
 * @returns true when the endpoint became reachable within the budget.
 */
async function waitForCdp(cdpUrl: string, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (signal.aborted) return false
    if (await probeCdpEndpoint(cdpUrl, signal)) return true
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, Math.min(CDP_POLL_MS, remaining))
      timer.unref()
      signal.addEventListener('abort', done, { once: true })
    })
  }
  return await probeCdpEndpoint(cdpUrl, signal)
}

/**
 * Ensure the shared Chrome is reachable, starting its task when configured and down.
 * @param options - CDP endpoint, task name, and wait budget.
 * @param signal - caller cancellation.
 * @returns whether the browser was already ready, started, disabled, or unavailable.
 */
export async function ensureCdpBrowser(options: BrowserStartOptions, signal: AbortSignal): Promise<BrowserStartResult> {
  if (signal.aborted) return 'unavailable'
  if (await probeCdpEndpoint(options.cdpUrl, signal)) return 'ready'
  if (signal.reason !== undefined) return 'unavailable'
  if (options.startTask === '') return 'disabled'
  if (!(await startScheduledTask(options.startTask))) return 'unavailable'
  return await waitForCdp(options.cdpUrl, options.timeoutMs, signal) ? 'started' : 'unavailable'
}
