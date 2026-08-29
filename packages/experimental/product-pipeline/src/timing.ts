/**
 * Structured stage timing for product-set diagnosis. One JSON line per stage;
 * default sink is `console.info`. Tests replace the sink; production leaves it.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/timing
 */

/** Closed set of stage names written into timing events. */
export type PipelineTimingStage =
  | 'run'
  | 'prepare'
  | 'prepare.frame'
  | 'cutout'
  | 'cutout.upload'
  | 'cutout.create'
  | 'cutout.poll'
  | 'cutout.download'
  | 'comfy.upload'
  | 'comfy.submit'
  | 'comfy.poll'
  | 'comfy.download'
  | 'whitefield.main'
  | 'whitefield.sku'
  | 'main.frame'
  | 'sku.frame'
  | 'images'
  | 'publish.main'
  | 'publish.sku'
  | 'publish.images'
  | 'exclusive.wait'
  | 'exclusive.hold'

/** One completed stage measurement. */
export interface PipelineTimingEvent {
  readonly kind: 'product-pipeline.timing'
  readonly stage: PipelineTimingStage
  readonly ms: number
  readonly ok: boolean
  readonly at: string
  readonly folderKey?: string
  readonly stem?: string
  readonly attempt?: number
  readonly promptId?: string
  readonly jobId?: string
  readonly queueMs?: number
  readonly runMs?: number
  readonly polls?: number
  readonly detail?: string
  readonly error?: string
}

/** Optional fields attached to a timed stage besides the measured duration. */
export type PipelineTimingFields = Omit<
  PipelineTimingEvent,
  'kind' | 'stage' | 'ms' | 'ok' | 'at'
>

/** Where timing events go. */
export type PipelineTimingSink = (event: PipelineTimingEvent) => void

const defaultSink: PipelineTimingSink = (event) => {
  console.info(JSON.stringify(event))
}

let sink: PipelineTimingSink = defaultSink

/**
 * Replace or restore the process-wide timing sink.
 * @param next - custom sink, or `undefined` to restore `console.info` JSON lines.
 */
export function setPipelineTimingSink(next: PipelineTimingSink | undefined): void {
  sink = next ?? defaultSink
}

/**
 * Emit one timing event without measuring work.
 * @param stage - closed stage name.
 * @param ms - wall duration in milliseconds.
 * @param ok - whether the stage finished successfully.
 * @param fields - optional correlation fields.
 */
export function emitPipelineTiming(
  stage: PipelineTimingStage,
  ms: number,
  ok: boolean,
  fields: PipelineTimingFields = {},
): void {
  sink({
    kind: 'product-pipeline.timing',
    stage,
    ms: Math.max(0, Math.round(ms)),
    ok,
    at: new Date().toISOString(),
    ...fields,
  })
}

/**
 * Measure `work` and emit a timing event for `stage`.
 * @param stage - closed stage name.
 * @param fields - optional correlation fields (error is filled on failure).
 * @param work - async body to measure.
 * @returns the body result.
 */
export async function timeStage<T>(
  stage: PipelineTimingStage,
  fields: PipelineTimingFields,
  work: () => Promise<T>,
): Promise<T> {
  const started = performance.now()
  try {
    const value = await work()
    emitPipelineTiming(stage, performance.now() - started, true, fields)
    return value
  } catch (error: unknown) {
    emitPipelineTiming(stage, performance.now() - started, false, {
      ...fields,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}
