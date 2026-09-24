/** Shared local retry policy for the WhiteField main and SKU workflows. */

/**
 * Retry one WhiteField request up to three times, stopping when its caller aborts.
 * @param signal - caller cancellation signal.
 * @param name - request name used in the exhaustion error.
 * @param runAttempt - workflow for one numbered attempt.
 * @returns the first successful attempt result.
 */
export async function retryWhiteFieldRequest<T>(
  signal: AbortSignal,
  name: string,
  runAttempt: (attempt: number) => Promise<T>,
): Promise<T> {
  let lastFailure = ''
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await runAttempt(attempt)
    } catch (error: unknown) {
      if (signal.aborted) throw error
      lastFailure = error instanceof Error ? error.message : String(error)
    }
  }
  throw new Error(`product-pipeline: ${name} failed three times: ${lastFailure}`)
}
