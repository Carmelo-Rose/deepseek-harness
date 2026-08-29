/**
 * Abort helpers shared by ComfyUI and Toolbox HTTP clients.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/abort
 */

/**
 * The error a caller-aborted vendor wait rejects with.
 * @param signal - aborted signal whose `reason` is reused when it is an Error.
 * @returns `signal.reason` when it is an Error, otherwise an AbortError DOMException.
 */
export function callerAbortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('product pipeline aborted', 'AbortError')
}

/**
 * Combine a caller signal with a whole-run timeout. The timeout is the
 * Config `timeoutMs` budget; it is not the 5-minute Workbench paid-slot value.
 * @param signal - optional caller cancellation.
 * @param timeoutMs - whole-run budget in milliseconds.
 * @returns a signal that aborts when either the caller or the timeout fires.
 */
export function mergeTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}

/**
 * Reject after `ms`, or earlier with the caller signal's abort reason.
 * @param ms - delay in milliseconds.
 * @param signal - caller cancellation; its reason rejects the wait.
 * @returns a void promise that resolves after the delay when the signal stays open.
 */
export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(callerAbortError(signal))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(undefined)
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(callerAbortError(signal))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
