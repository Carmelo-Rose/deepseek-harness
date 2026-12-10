/** Persistent cards for the designated video remake operator. */
import type {} from '@deepseek-ai/dsh-session-projection/types'
import { z } from 'zod'

/** Internal record visible in the operator's daily Session. */
export const operatorRecordType = 'plugin:video-remake/operator-v1'

const job = {
  jobId: z.string().regex(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu),
  mode: z.enum(['product', 'person', 'both']),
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
  files: z.array(z.object({ role: z.enum(['source', 'product', 'person']), name: basename })).min(2).max(16),
}

/** Accepted callback and replay payloads for operator task cards. */
export const operatorRecordSchema = z.discriminatedUnion('stage', [
  z.object({ ...taskFields, stage: z.literal('waiting') }),
  z.object({ ...taskFields, stage: z.literal('ready') }),
  z.object({ ...job, stage: z.literal('delivered'), filename: basename.regex(/\.mp4$/iu), directory }),
  z.object({ ...job, stage: z.literal('rejected') }),
  z.object({
    ...job,
    stage: z.literal('reply'),
    replyId: z.string().min(1).max(128),
    message: z.string().trim().min(1).max(2000),
    repliedAt: z.iso.datetime({ offset: true }),
    sender: z.string().min(1).max(128).optional(),
  }),
])

/** A new task, an operator reply, or its settled delivery reference. */
export type OperatorRecord = z.infer<typeof operatorRecordSchema>

/** One operator message sent back to the submitter for a job. */
export type OperatorReply = Extract<OperatorRecord, { stage: 'reply' }>

/**
 * Count distinct operator jobs awaiting delivery or rejection.
 * @param records - replayed operator job records for one daily Session.
 * @returns number of distinct job IDs without a terminal record.
 */
export function pendingOperatorJobs(records: readonly OperatorRecord[]): number {
  const seen = new Set<string>()
  const settled = new Set<string>()
  for (const record of records) {
    if (record.stage !== 'reply') seen.add(record.jobId)
    if (record.stage === 'delivered' || record.stage === 'rejected') settled.add(record.jobId)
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
