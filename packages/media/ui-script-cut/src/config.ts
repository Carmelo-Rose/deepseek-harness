/** Refresh cadence for the native script-cut review surfaces. */
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
/** Validated browser refresh configuration. */
export interface Config {
  /** Milliseconds between task reads; defaults to 2000. */
  pollIntervalMs: number
}
/** Loader validation and default refresh cadence. */
export const Config: Schema<Config> = z.object({ pollIntervalMs: z.number().min(1).default(2000) })
