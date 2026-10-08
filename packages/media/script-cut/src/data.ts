/** Validated script-cut files shared by task storage and Python outputs. */
import { z } from 'zod'

const range = z.tuple([z.number().nonnegative(), z.number().positive()]).refine(([a, b]) => b > a)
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
