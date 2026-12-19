/** Validated script-cut files shared by task storage and Python outputs. */
import { z } from 'zod'

const range = z.tuple([z.number().nonnegative(), z.number().positive()]).refine(([a, b]) => b > a)
const retake = z.enum(['both', 'later', 'earlier', 'off'])

function expectedRecommendation(talkRatio: number, overlap: number | null): 'pick' | 'trim' | 'ask' {
  if (talkRatio < 0.2) return 'pick'
  if (overlap === null) return 'ask'
  if (overlap >= 0.15) return 'trim'
  return 'ask'
}
const rangeString = z.string().regex(/^\d+(?:\.\d+)?-\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?-\d+(?:\.\d+)?)*$/u)
  .refine(value => value.split(',').every((part) => {
    const [start, end] = part.split('-').map(Number)
    return start !== undefined && end !== undefined && Number.isFinite(start) && Number.isFinite(end) && end > start
  }), 'ranges must contain increasing nonnegative intervals')
/** Calculator options validated before subprocess admission. */
export const trimRequestSchema = z.object({
  retake: retake.optional(), keep: rangeString.optional(), drop: rangeString.optional(),
  noiseDb: z.number().max(0).optional(), pauseSeconds: z.number().positive().optional(),
}).strict()
/** Machine-readable speech probe emitted by trim_pauses.py --probe --json. */
export const probeSchema = z.object({
  duration: z.number().positive(), talkRatio: z.number().min(0).max(1), speech: z.array(range),
  transcript: z.array(z.string()).nullable(), overlap: z.number().min(0).max(1).nullable(),
  recommendation: z.enum(['pick', 'trim', 'ask']), transcriptionAvailable: z.boolean(),
}).strict().refine(value => value.transcriptionAvailable === (value.transcript !== null)
  && (value.transcript === null || value.transcript.length === value.speech.length)
  && (value.transcript !== null || value.overlap === null)
  && value.recommendation === expectedRecommendation(value.talkRatio, value.overlap)
  && value.speech.every(([a, b]) => a < value.duration && b <= value.duration + 0.001), 'probe speech and transcription disagree')
/** Persisted pause-trimming output, including safe filenames and each variant's removed intervals. */
export const segmentsSchema = z.object({
  source: z.string().min(1), duration: z.number().positive(),
  params: z.object({
    noise: z.number().max(0), min_silence: z.number().positive(), pause: z.number().positive(),
    head: z.number().nonnegative(), tail: z.number().nonnegative(), end_tail: z.number().nonnegative(), retake,
  }).strict(),
  keep: z.array(range), drop: z.array(range), speech: z.array(range), transcript: z.array(z.string()).nullable(),
  retakes: z.array(z.object({
    earlier: range, later: range, similarity: z.number().min(0).max(1), auto: z.boolean(),
  }).strict()),
  variants: z.partialRecord(z.enum(['去停顿', '去停顿_留第一遍']), z.object({
    file: z.enum(['去停顿.mp4', '去停顿_留第一遍.mp4']), sheet: z.enum(['切点.jpg', '切点_留第一遍.jpg']),
    keep: z.enum(['later', 'earlier', 'off']), segments: z.array(range).min(1),
    cuts: z.array(z.object({
      from: z.number().nonnegative(), to: z.number().positive(), reason: z.string().min(1),
    }).strict().refine(value => value.to > value.from)),
    length: z.number().positive(), rendered: z.number().positive(),
  }).strict()),
}).strict().superRefine((value, ctx) => {
  const entries = Object.entries(value.variants)
  if (!entries.some(([name]) => name === '去停顿')) ctx.addIssue({ code: 'custom', message: 'trim output requires its main variant' })
  for (const [name, variant] of entries) {
    if (variant.file !== `${name}.mp4` || variant.sheet !== `${name.replace('去停顿', '切点')}.jpg`) ctx.addIssue({ code: 'custom', message: 'trim variant filenames disagree' })
    if (variant.segments.some(([a, b], i) => b > value.duration + 0.1 || (i > 0 && a < (variant.segments[i - 1]?.[1] ?? 0)))
      || variant.cuts.some(cut => cut.to > value.duration + 0.1)) ctx.addIssue({ code: 'custom', message: 'trim intervals exceed source duration or overlap' })
    if (Math.abs(variant.length - variant.segments.reduce((sum, [a, b]) => sum + b - a, 0)) > 0.01) ctx.addIssue({ code: 'custom', message: 'trim length disagrees with kept intervals' })
  }
})
/** One selected action and its visible support for the sentence. */
export const beatSchema = z.object({
  id: z.number().int().positive(), text: z.string().min(1),
  state: z.string(), state_after: z.string(),
  src: range.nullable(), core: range.nullable(),
  action: z.string(), support: z.enum(['', '清楚', '示意', '弱']), gap: z.string().default(''), reason: z.string(),
  keys: z.array(z.tuple([z.string(), z.number().nonnegative()])).default([]),
  alt: z.array(z.tuple([z.number().nonnegative(), z.number().positive(), z.string()])).default([]),
  jump: z.string().optional(), extend: z.number().min(-0.8).max(0.8).optional(),
  pause_after: z.number().nonnegative().optional(), desc: z.string().optional(), extra: z.string().optional(),
}).strict()
/** The existing Python EDL format; selected ranges remain nullable during intake. */
export const edlSchema = z.object({
  source: z.string().min(1), shotlog: z.string().optional(), script: z.string().min(1),
  states: z.record(z.string(), z.string()), free_states: z.array(z.string()).optional(),
  voice: z.object({ engine: z.literal('edge-tts'), name: z.string(), rate: z.string(), gap: z.number().nonnegative() }).strict(),
  beats: z.array(beatSchema).min(1),
}).strict()
/**
 * Machine checks emitted by selfcheck.py.
 * `sync` lists keyword timings outside the tolerance; `must` marks offsets that block publication until fixed or explained.
 * Each entry carries the bounds that stopped automatic alignment (`limits`) and the remaining edits (`options`).
 * `align` lists the src and extend values render_cut.py changed before rendering to bring keywords onto the voice.
 * Check files written before these fields existed parse with empty lists.
 */
export const checkSchema = z.object({
  pass: z.boolean(), items: z.array(z.object({ level: z.enum(['PASS', 'WARN', 'FAIL']), check: z.string(), detail: z.string() })),
  weak: z.array(z.string()), review: z.array(z.string()),
  sync: z.array(z.object({
    beat: z.number().int().positive(), word: z.string(), picture: z.number(), voice: z.number(),
    delta: z.number(), shift: z.number(), must: z.boolean(),
    limits: z.array(z.string()).default([]), options: z.array(z.string()).default([]),
  })).default([]),
  align: z.array(z.object({
    beat: z.number().int().positive(), field: z.enum(['src', 'extend']),
    from: z.union([z.number(), z.array(z.number())]), to: z.union([z.number(), z.array(z.number())]),
  })).default([]),
})
/** Exact rendered sentence ranges emitted by render_cut.py. */
export const reportSchema = z.array(z.object({
  id: z.number().int().positive(), text: z.string(), src: range, out: range, vo: range,
  core: range.nullable(), speed: z.number().positive(), note: z.string(),
  support: z.string(), gap: z.string(), state_after: z.string(), action: z.string(), reason: z.string(),
}))
/** Immutable published version and its visual review. */
export const versionSchema = z.object({
  version: z.number().int().positive(), directory: z.string(), review: z.string(), createdAt: z.string(),
})
/** Durable task state; running stages are recovered as interrupted after restart. */
export const taskSchema = z.object({
  id: z.uuid(), sessionId: z.string().min(1), source: z.string(), sourceName: z.string(),
  mode: z.enum(['pick', 'trim']).default('pick'),
  script: z.string(), requirements: z.string(), createdAt: z.string(),
  currentVersion: z.number().int().nonnegative(), nextVersion: z.number().int().positive(),
  versions: z.array(versionSchema),
  stage: z.enum(['created', 'indexing', 'timing', 'selecting', 'rendering', 'checking', 'reviewing', 'ready', 'failed', 'stopped', 'interrupted']),
  error: z.string(), candidate: z.object({
    version: z.number().int().positive(), directory: z.string(), baseVersion: z.number().int().nonnegative(),
    beatId: z.number().int().positive().optional(),
  }).nullable(),
})
/** Validated EDL data accepted by the Python calculators. */
export type Edl = z.infer<typeof edlSchema>
/** Persisted task record. */
export type Task = z.infer<typeof taskSchema>
