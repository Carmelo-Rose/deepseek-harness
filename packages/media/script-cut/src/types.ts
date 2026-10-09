/** Browser-safe script-cut request and review data. */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Opaque identity of a persisted edit task. */
export type ScriptCutTaskId = Branded<'ScriptCutTaskId'>
/** Source workflow selected for a task. */
export type ScriptCutMode = 'pick' | 'trim'
/** Retake alternatives requested from the pause trimmer. */
export type ScriptCutRetake = 'both' | 'later' | 'earlier' | 'off'
/** Speech detection and rough transcription; unavailable transcription never selects trim automatically. */
export interface ScriptCutProbe {
  readonly duration: number
  readonly talkRatio: number
  readonly speech: readonly (readonly [number, number])[]
  readonly transcript: readonly string[] | null
  readonly overlap: number | null
  readonly recommendation: 'pick' | 'trim' | 'ask'
  readonly transcriptionAvailable: boolean
}
/** Pause-trimming overrides; omitted values retain the calculator defaults. */
export interface ScriptCutTrimRequest {
  readonly retake?: ScriptCutRetake
  readonly keep?: string
  readonly drop?: string
  readonly noiseDb?: number
  readonly pauseSeconds?: number
}
/** A removed source interval and the reason shown in its cut-point image. */
export interface ScriptCutRemoval {
  readonly from: number
  readonly to: number
  readonly reason: string
}
/** Original-audio results sharing one immutable candidate version. */
export interface ScriptCutTrimResult {
  readonly duration: number
  readonly transcriptionAvailable: boolean
  readonly retake: ScriptCutRetake
  readonly retakes: readonly {
    readonly earlier: readonly [number, number]
    readonly later: readonly [number, number]
    readonly similarity: number
    readonly auto: boolean
  }[]
  readonly variants: readonly {
    readonly id: string
    readonly label: string
    readonly keep: 'later' | 'earlier' | 'off'
    readonly video: string
    readonly download: string
    readonly checkImage: string
    readonly segments: readonly (readonly [number, number])[]
    readonly cuts: readonly ScriptCutRemoval[]
    readonly length: number
    readonly rendered: number
  }[]
}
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
  readonly mode: ScriptCutMode
  readonly trim: ScriptCutTrimResult | null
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
  /** Routes for one published version; pick previews pair cut and voice, while trim cuts retain original audio. */
  readonly media: {
    /** Delivered cut for inline playback; trim cuts retain original audio. */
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
  readonly mode: ScriptCutMode
  readonly directory: string
  readonly segmentsJson: string
  readonly edlJson: string
  readonly timingJson: string
  readonly selfcheckJson: string
  readonly shotlog: string
  readonly catalog: string[]
  readonly checkImages: string[]
}
