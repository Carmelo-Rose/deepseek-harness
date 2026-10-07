/** Browser-safe script-cut request and review data. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Opaque identity of a persisted edit task. */
export type ScriptCutTaskId = Branded<'ScriptCutTaskId'>
/** A sentence's source, output and action-core intervals, in seconds. */
export interface ScriptCutBeat {
  readonly id: number
  readonly text: string
  readonly src: readonly [number, number]
  readonly out: readonly [number, number]
  readonly core: readonly [number, number] | null
  readonly speed: number
  readonly action: string
  readonly reason: string
  readonly support: string
  readonly gap: string
  readonly alt: readonly (readonly [number, number, string])[]
}
/** One task's current progress and published review data. */
export interface ScriptCutView {
  readonly id: ScriptCutTaskId
  readonly sourceName: string
  readonly source: string
  readonly script: string
  readonly stage: string
  readonly error: string
  readonly jobId: string | null
  readonly currentVersion: number
  readonly selectedVersion: number
  readonly versions: readonly { readonly version: number; readonly createdAt: string; readonly review: string }[]
  readonly beats: readonly ScriptCutBeat[]
  readonly checks: readonly { readonly level: string; readonly check: string; readonly detail: string }[]
  readonly media: {
    readonly preview: string
    readonly source: string
    readonly reference: string
    readonly report: string
    readonly edl: string
  }
}
/** Compact reusable source and task summary. */
export interface ScriptCutRecent {
  readonly id: ScriptCutTaskId
  readonly sourceName: string
  readonly script: string
  readonly currentVersion: number
  readonly stage: string
  readonly canReview: boolean
}
/** Task-owned documents and timestamped images available for model inspection. */
export interface ScriptCutInspection {
  readonly directory: string
  readonly edlJson: string
  readonly timingJson: string
  readonly selfcheckJson: string
  readonly shotlog: string
  readonly catalog: string[]
  readonly checkImages: string[]
}
