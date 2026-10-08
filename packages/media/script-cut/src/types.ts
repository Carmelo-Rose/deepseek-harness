/** Browser-safe script-cut request and review data. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Opaque identity of a persisted edit task. */
export type ScriptCutTaskId = Branded<'ScriptCutTaskId'>
/** A keyword whose picture arrival misses its voice onset by more than the selfcheck tolerance. */
export interface ScriptCutSync {
  readonly word: string
  /** Picture time minus voice time in seconds; positive means the picture is late. */
  readonly delta: number
  /** True when the offset exceeds the must-fix limit that blocks publication without an explanation. */
  readonly must: boolean
}
/** A sentence's source, output, voice and action-core intervals, in seconds. */
export interface ScriptCutBeat {
  readonly id: number
  readonly text: string
  readonly src: readonly [number, number]
  readonly out: readonly [number, number]
  /** Interval of this sentence in the review voice track and its captions. */
  readonly vo: readonly [number, number]
  readonly core: readonly [number, number] | null
  readonly speed: number
  readonly action: string
  readonly reason: string
  readonly support: string
  readonly gap: string
  readonly alt: readonly (readonly [number, number, string])[]
  readonly sync: readonly ScriptCutSync[]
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
  /** Routes for one published version; `cut` and `voice` play together as the review preview. */
  readonly media: {
    /** Delivered reference cut without captions or voice, for inline playback. */
    readonly cut: string
    /** Review voice track aligned with `cut`. */
    readonly voice: string
    /** Download of the preview with burned-in captions and voice. */
    readonly sample: string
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
  /** ISO creation time, so the menu can tell repeated imports of one video apart. */
  readonly createdAt: string
  /** Session that created the task; only that session may reopen its review. */
  readonly sessionId: string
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
