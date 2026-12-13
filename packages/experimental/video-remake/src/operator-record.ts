/** Persistent cards for the designated video remake operator. */
import type {} from '@deepseek-ai/dsh-session-projection/types'
import { z } from 'zod'
import { acceptsRemakeReply, repairSchema, sameRequest, type RecordDisposition } from './record.ts'

/** Internal record visible in the operator's daily Session. */
export const operatorRecordType = 'plugin:video-remake/operator-v1'

const job = {
  jobId: z.string().regex(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu),
  mode: z.enum(['product', 'person', 'both']),
  revision: z.number().int().positive().optional(),
  repair: repairSchema.optional(),
}
const directory = z.string().max(512).regex(/^[a-z]:\\[^\\\u0000-\u001f]+[^\u0000-\u001f]*$/iu)
const basename = z.string().min(1).max(255).regex(/^[^\\/:*?"<>|\u0000-\u001f]+$/u)

const taskFields = {
  ...job,
  workDirectory: directory,
  deliveryDirectory: directory,
  tenantName: z.string().min(1).max(128).optional(),
  requestManifest: directory.optional(),
  deliveryManifest: directory.optional(),
  submittedAt: z.iso.datetime({ offset: true }),
  submitter: z.string().min(1).max(128),
  notes: z.string().max(4000),
  files: z.array(z.object({ role: z.enum(['source', 'product', 'person']), name: basename })).min(2).max(17),
}

/** Accepted callback and replay payloads for operator task cards. */
export const operatorRecordSchema = z.discriminatedUnion('stage', [
  z.object({ ...taskFields, stage: z.literal('waiting'), started: z.literal(false).optional() }),
  z.object({ ...taskFields, stage: z.literal('ready'), started: z.boolean().optional() }),
  z.object({
    ...job,
    stage: z.literal('delivered'),
    filename: basename.regex(/\.mp4$/iu),
    directory,
    deliveryVersion: z.number().int().positive().optional(),
  }),
  z.object({ ...job, stage: z.literal('cancelled') }),
  z.object({ ...job, stage: z.literal('rejected') }),
  z.object({
    ...job,
    stage: z.literal('reply'),
    replyId: z.string().min(1).max(128),
    message: z.string().trim().min(1).max(2000),
    repliedAt: z.iso.datetime({ offset: true }),
    sender: z.string().min(1).max(128).optional(),
  }),
]).refine(record => record.stage !== 'ready' || record.started !== true || record.revision !== undefined,
  { message: 'Started operator tasks require a revision' })
  .refine(record => record.stage !== 'waiting' && record.stage !== 'ready'
    || (record.repair === undefined ? record.files.length <= 16
      : record.files.length >= 3 && record.files.at(-1)?.role === 'source'),
  { message: 'Repair tasks require the base video as their final attachment' })

/** A new task, an operator reply, or its settled delivery reference. */
export type OperatorRecord = z.infer<typeof operatorRecordSchema>

/** The material and path information for the current operator work package. */
export type OperatorTaskRecord = Extract<OperatorRecord, { stage: 'waiting' | 'ready' }>

/** One operator message sent back to the submitter for a job. */
export type OperatorReply = Extract<OperatorRecord, { stage: 'reply' }>

function taskProgress(task: OperatorTaskRecord): number {
  if (task.stage === 'waiting') return 0
  return task.started === true ? 2 : 1
}

/** Classify a work package for the same job as it becomes ready, edited, or started.
 * @param current - latest accepted task, if any.
 * @param incoming - task to append, acknowledge, or reject.
 * @returns whether the task advances, repeats, precedes, or conflicts with the current state.
 */
export function decideOperatorTask(current: OperatorTaskRecord | undefined, incoming: OperatorTaskRecord): RecordDisposition {
  if (current === undefined) return 'append'
  if (!sameRequest(current, incoming)) return 'conflict'
  const currentRevision = current.revision ?? 0
  const incomingRevision = incoming.revision ?? 0
  if (incomingRevision < currentRevision) return 'stale'
  if (incomingRevision > currentRevision) {
    return currentRevision > 0 && taskProgress(current) < 2 ? 'append' : 'conflict'
  }
  if (current.mode !== incoming.mode) return 'conflict'
  const progress = taskProgress(incoming) - taskProgress(current)
  const sameContent = JSON.stringify({ ...current, stage: undefined, started: undefined })
    === JSON.stringify({ ...incoming, stage: undefined, started: undefined })
  if (current.revision !== undefined && !sameContent) return 'conflict'
  if (progress > 0) return 'append'
  if (progress < 0) return 'stale'
  return sameContent ? 'repeat' : 'conflict'
}

function isTask(record: OperatorRecord): record is OperatorTaskRecord {
  return record.stage === 'waiting' || record.stage === 'ready'
}

/** Classify an operator callback against records for the same job.
 * @param records - accepted records for this job in Session order.
 * @param incoming - a task state, reply, or terminal event.
 * @returns whether to append, acknowledge, or reject the incoming record.
 */
export function decideOperatorRecord(records: readonly OperatorRecord[], incoming: OperatorRecord): RecordDisposition {
  const current = records.findLast(isTask)
  const terminal = records.find(record => record.stage === 'delivered' || record.stage === 'rejected' || record.stage === 'cancelled')
  if (current !== undefined && !sameRequest(current, incoming)) return 'conflict'
  if (current !== undefined && incoming.stage !== 'reply' && current.revision === incoming.revision
    && current.repair?.feedback !== incoming.repair?.feedback) return 'conflict'
  if (isTask(incoming)) {
    const next = decideOperatorTask(current, incoming)
    return terminal !== undefined && next === 'append' ? 'conflict' : next
  }
  if (incoming.stage === 'reply') {
    const prior = records.find(record => record.stage === 'reply' && record.replyId === incoming.replyId)
    if (prior !== undefined) return JSON.stringify(prior) === JSON.stringify(incoming) ? 'repeat' : 'conflict'
    return current !== undefined && acceptsRemakeReply(current, incoming) ? 'append' : 'conflict'
  }
  if (terminal !== undefined) return JSON.stringify(terminal) === JSON.stringify(incoming) ? 'repeat' : 'conflict'
  if (current === undefined || current.mode !== incoming.mode || current.revision !== incoming.revision) return 'conflict'
  return incoming.stage === 'cancelled' && current.started === true ? 'conflict' : 'append'
}

/**
 * Count distinct operator jobs that have not been delivered, rejected, or cancelled.
 * @param records - replayed operator job records for one daily Session.
 * @returns number of distinct job IDs without a terminal record.
 */
export function pendingOperatorJobs(records: readonly OperatorRecord[]): number {
  const seen = new Set<string>()
  const settled = new Set<string>()
  for (const record of records) {
    if (record.stage !== 'reply') seen.add(record.jobId)
    if (record.stage === 'delivered' || record.stage === 'rejected' || record.stage === 'cancelled') settled.add(record.jobId)
  }
  let pending = 0
  for (const jobId of seen) {
    if (!settled.has(jobId)) pending++
  }
  return pending
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Job updates in the designated operator's date-based Session. */
    'plugin:video-remake/operator-v1': OperatorRecord
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Jobs in this operator daily Session awaiting delivery or rejection. */
    videoRemakeOperatorJobs: number
  }
}
