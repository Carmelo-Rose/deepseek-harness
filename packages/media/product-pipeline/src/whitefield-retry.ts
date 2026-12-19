/** Shared local retry policy for the WhiteField main and SKU workflows. */
import { ComfyWorkflowFailure } from './comfyui.ts'
import { ProductPipelineStateFailure } from './job-state-error.ts'

/**
 * Retry safe pre-submission work up to three times. Accepted, unknown, terminal and
 * deadline Comfy failures stop immediately so an outer retry cannot submit them again.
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
      if (error instanceof ProductPipelineStateFailure) throw error
      if (error instanceof ComfyWorkflowFailure && !error.retryable) throw error
      lastFailure = error instanceof Error ? error.message : String(error)
    }
  }
  throw /* plain-error: retryWhiteFieldRequest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ${name} failed three times: ${lastFailure}`)
}
