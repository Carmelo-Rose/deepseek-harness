/** Fatal durable-state failures retained for recovery. @module @deepseek-ai/dsh-product-pipeline/job-state-error */
import type { JobId } from '@deepseek-ai/dsh-jobs'

/** A persistence or metering failure that must stop dependent model submissions and terminal cleanup. */
export class ProductPipelineStateFailure extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** Stable failure identity; the last committed state remains available for recovery. */
  readonly code = 'job-state-outcome-unknown'
  /**
   * @param operation - durable action whose outcome could not be confirmed.
   * @param cause - storage, quota or checkpoint failure.
   */
  constructor(readonly operation: string, cause: unknown) {
    super(`product-pipeline: ${operation} could not be durably confirmed; stop execution and recover the same task after repairing the reported failure.`, { cause })
    this.name = 'ProductPipelineStateFailure'
  }
}

/** A stopped background executor whose last committed job must remain recoverable. */
export class ProductJobStateFailure extends ProductPipelineStateFailure {
  /**
   * @param jobId - logical task whose committed record must be retained.
   * @param cause - internal execution or storage failure.
   */
  constructor(readonly jobId: JobId, cause: unknown) {
    super(`job ${jobId} execution state`, cause)
    this.name = 'ProductJobStateFailure'
  }
}
