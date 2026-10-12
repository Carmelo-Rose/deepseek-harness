/** Browser-safe request and result types; no operator identity or secret fields. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Caller-generated identity for one submission, preserved on network retry. */
export type FeatureRequestId = Branded<'FeatureRequestId'>

/** The complete submission accepted from the browser. */
export interface FeatureRequestSubmission {
  readonly id: FeatureRequestId
  readonly title: string
  readonly description: string
}

/** Server-authorized entry availability and input limits. */
export interface FeatureRequestAvailability {
  readonly enabled: boolean
  readonly titleLimit: number
  readonly descriptionLimit: number
  /** Host deadline; browser recovery waits twice this duration. */
  readonly timeoutMs: number
}

/** Safe failure categories; upstream response bodies and credentials are excluded. */
export type FeatureRequestFailure = 'invalid' | 'unavailable' | 'limited' | 'conflict' | 'unknown' | 'upstream' | 'network'

/** A confirmed GitHub issue or a failure with explicitly unknown write status. */
export type FeatureRequestResult =
  | { readonly ok: true; readonly url: string; readonly number: number }
  | { readonly ok: false; readonly code: FeatureRequestFailure }
