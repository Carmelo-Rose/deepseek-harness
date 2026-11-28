/**
 * Wire and file types for one catalogued interface action.
 * @module @deepseek-ai/dsh-ui-action-log/types
 */

/** One click the browser asks the tenant backend to append. */
export interface UiActionRecordRequest {
  /** Stable feature id from the catalog, never an npm package name. */
  readonly plugin: string
  /** Stable action id inside `plugin`. */
  readonly action: string
  /** Short task or image id. Omitted when the click has no such id. */
  readonly target?: string
  /** Click time in Unix milliseconds. The backend uses its clock when this is omitted. */
  readonly at?: number
}

/** One stored line. `target` is omitted when the click has none. */
export interface UiActionLine {
  /** Line format version. Always 1. */
  readonly v: 1
  /** Event time in Unix milliseconds. */
  readonly at: number
  /** Stable feature id. */
  readonly plugin: string
  /** Stable action id. */
  readonly action: string
  /** Short task or image id. */
  readonly target?: string
}
