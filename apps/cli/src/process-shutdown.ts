/** Bounded, escalating process shutdown for the long-lived CLI surfaces. */
import { writeSync } from 'node:fs'
import { inspect } from 'node:util'

/** Maximum grace allowed for the application tree to dispose before process exit. */
export const PROCESS_SHUTDOWN_TIMEOUT_MS = 5_000

/** Process-exit controller shared by normal completion, Unix signals, and parent IPC. */
export interface ProcessShutdown {
  /** Start or join graceful disposal before allowing natural completion with `code`. */
  shutdown(code: number): Promise<void>
  /** Start graceful disposal followed by exit, or force exit when shutdown is already running. */
  interrupt(code: number): void
  /**
   * Start the same disposal and exit as the first `interrupt(code)`.
   * A call after disposal has started does not force exit.
   * @param code - Exit code used when this call is the one that starts disposal.
   */
  gracefulStop(code: number): void
}

/**
 * Create one process-exit controller around an application disposer.
 * @param dispose - Whole-application teardown that resolves at quiescence.
 * @param forceExit - Function that exits the process immediately, replaceable by tests.
 * @param complete - Function that records the natural completion code, replaceable by tests.
 * @param timeoutMs - Grace before forced exit, replaceable by tests.
 * @param reportFailure - Synchronously reports a disposal failure before exit.
 * @returns A controller whose normal calls coalesce, whose repeated signal call escalates, and whose graceful stop never escalates.
 */
export function createProcessShutdown(
  dispose: () => Promise<void>,
  forceExit: (code: number) => void = (code) => { process.exit(code) },
  complete: (code: number) => void = (code) => { process.exitCode = code },
  timeoutMs = PROCESS_SHUTDOWN_TIMEOUT_MS,
  reportFailure: (error: unknown) => void = (error) => { writeSync(2, `dsh: shutdown failed: ${inspect(error)}\n`) },
): ProcessShutdown {
  let pending: Promise<void> | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  let completed = false
  let forceExited = false

  const clearExitTimeout = (): void => {
    /* v8 ignore else -- shutdown() arms the timer before any asynchronous exit path can run. */
    if (timeout !== undefined) clearTimeout(timeout)
  }

  const forceExitOnce = (code: number): void => {
    if (forceExited) return
    forceExited = true
    clearExitTimeout()
    forceExit(code)
  }

  const completeOnce = (code: number): void => {
    if (completed || forceExited) return
    completed = true
    clearExitTimeout()
    complete(code)
  }

  const failAndExit = (error: unknown, code: number): void => {
    if (forceExited) return
    try { reportFailure(error) } catch (_reportError: unknown) {
      // The process must still exit unsuccessfully if stderr is unavailable.
    }
    forceExitOnce(code === 0 ? 1 : code)
  }

  const start = (code: number, forceAfterDispose: boolean): Promise<void> => {
    if (pending !== undefined) return pending
    timeout = setTimeout(() => {
      failAndExit(/* plain-error: start constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(`shutdown timed out after ${String(timeoutMs)} ms; pending work may not have been saved`), code)
    }, timeoutMs)
    pending = Promise.resolve().then(dispose).then(
      () => {
        if (forceAfterDispose) forceExitOnce(code)
        else completeOnce(code)
      },
      (error: unknown) => { failAndExit(error, code) },
    )
    return pending
  }

  return {
    shutdown(code) {
      return start(code, false)
    },
    interrupt(code) {
      if (pending !== undefined) {
        forceExitOnce(code)
        return
      }
      void start(code, true)
    },
    gracefulStop(code) {
      if (pending !== undefined) return
      void start(code, true)
    },
  }
}
