import { z } from 'zod'

/** Session records for manually fulfilled video remake requests. */
export const remakeRecordType = 'plugin:video-remake/status-v1'

const modeSchema = z.enum(['product', 'person', 'both'])

/** Replacement requested by the submitter. */
export type RemakeMode = z.infer<typeof modeSchema>

const jobId = z.string().regex(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu)
const revision = z.number().int().positive()
const message = z.string().trim().min(1).max(2000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/u)

/** The original order and the delivered video targeted by one repair round. */
export const repairSchema = z.object({
  rootJobId: jobId,
  baseJobId: jobId,
  baseVersion: revision,
  feedback: message,
})

const job = { jobId, mode: modeSchema, repair: repairSchema.optional() }
const directory = z.string().max(512).regex(/^[a-z]:\\[^\\]/iu).regex(/^[^\u0000-\u001f]*$/u)

/** Status payloads shared by the Session reader and the projection checkpoint. */
export const remakeStatusSchema = z.discriminatedUnion('stage', [
  z.object({ ...job, stage: z.literal('submitted'), revision: z.literal(1).optional() }),
  z.object({ ...job, stage: z.literal('updated'), revision: revision.min(2) }),
  z.object({ ...job, stage: z.literal('started'), revision }),
  z.object({ ...job, stage: z.literal('cancelled'), revision: revision.optional() }),
  z.object({ ...job, stage: z.literal('rejected'), revision: revision.optional() }),
  z.object({
    ...job,
    stage: z.literal('delivered'),
    deliveryVersion: revision.optional(),
    revision: revision.optional(),
    filename: z.string().max(240).regex(/^.+\.mp4$/iu).regex(/^[^\\/:*?"<>|\u0000-\u001f]+$/u),
    directory,
  }),
]).refine((record) => {
  const { repair } = record
  if (repair === undefined) return record.stage !== 'delivered' || (record.deliveryVersion ?? 1) === 1
  if (record.revision === undefined || record.jobId === repair.rootJobId || record.jobId === repair.baseJobId) return false
  return record.stage !== 'delivered' || record.deliveryVersion === repair.baseVersion + 1
})

/** Reply payloads shared by the Session reader and the projection checkpoint. */
export const remakeReplySchema = z.object({
  ...job,
  stage: z.literal('reply'),
  revision: revision.optional(),
  replyId: z.string().min(1).max(128).regex(/^[^\u0000-\u001f\u007f]+$/u),
  message,
  repliedAt: z.iso.datetime({ offset: true }),
  sender: z.string().max(128).regex(/^[^\u0000-\u001f\u007f]+$/u).refine(value => value.trim() !== '').optional(),
})

const remakeRecordSchema = z.union([remakeStatusSchema, remakeReplySchema])

/** User-visible state of a single video remake job. */
export type RemakeStatusRecord = Readonly<z.infer<typeof remakeStatusSchema>>

/** Settled delivery record for a video remake task. */
export type RemakeDeliveryRecord = Extract<RemakeStatusRecord, { stage: 'delivered' }>

/** Operator reply message synced back to the submitter's conversation. */
export type RemakeReplyRecord = Readonly<z.infer<typeof remakeReplySchema>>

/** User-visible status, operator reply, or delivery location. */
export type RemakeRecord = RemakeStatusRecord | RemakeReplyRecord

/** Result of comparing an incoming job record with previously accepted state. */
export type RecordDisposition = 'append' | 'repeat' | 'stale' | 'conflict'

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** A manually fulfilled video remake status, reply, or delivery location. */
    'plugin:video-remake/status-v1': RemakeRecord
  }
}

/** Check a callback or previously stored record before displaying its data.
 * @param value - JSON received from the gateway or session log.
 * @returns recognized status, reply, or undefined for unsupported or invalid data.
 */
export function readRemakeRecord(value: unknown): RemakeRecord | undefined {
  return remakeRecordSchema.safeParse(value).data
}

function isSettled(record: RemakeStatusRecord): boolean {
  return record.stage === 'delivered' || record.stage === 'rejected' || record.stage === 'cancelled'
}

function isEditable(record: RemakeStatusRecord): boolean {
  return record.stage === 'submitted' || record.stage === 'updated'
}

/** Classify a status record for the same job without moving its original submission.
 * @param current - latest accepted status, if the job has been submitted.
 * @param incoming - status to append, acknowledge, or reject.
 * @returns whether the record advances, repeats, precedes, or conflicts with the current state.
 */
export function decideRemakeStatus(current: RemakeStatusRecord | undefined, incoming: RemakeStatusRecord): RecordDisposition {
  if (current === undefined) return incoming.stage === 'submitted' ? 'append' : 'conflict'
  if (!sameRequest(current, incoming)) return 'conflict'
  const currentRevision = current.revision ?? 0
  const incomingRevision = incoming.revision ?? 0
  if (incomingRevision < currentRevision) return isSettled(incoming) ? 'conflict' : 'stale'
  if (incomingRevision > currentRevision) {
    return currentRevision > 0 && isEditable(current) && incoming.stage === 'updated' ? 'append' : 'conflict'
  }
  if (current.mode !== incoming.mode || current.repair?.feedback !== incoming.repair?.feedback) return 'conflict'
  if (current.stage === incoming.stage) return JSON.stringify(current) === JSON.stringify(incoming) ? 'repeat' : 'conflict'
  if (isEditable(incoming)) return 'stale'
  if (isSettled(current)) return isSettled(incoming) ? 'conflict' : 'stale'
  if (current.stage === 'started' && incoming.stage === 'cancelled') return 'conflict'
  return 'append'
}

interface JobRevision {
  readonly jobId: string
  readonly mode: RemakeMode
  readonly revision?: number | undefined
  readonly repair?: z.infer<typeof repairSchema> | undefined
}

/** Compare the immutable identifiers across revisions of an order or repair.
 * @param current - latest recorded revision.
 * @param incoming - callback or replayed revision.
 * @returns whether both refer to the same request and, for repairs, the same video.
 */
export function sameRequest(current: JobRevision, incoming: JobRevision): boolean {
  return current.jobId === incoming.jobId && current.repair?.rootJobId === incoming.repair?.rootJobId
    && current.repair?.baseJobId === incoming.repair?.baseJobId && current.repair?.baseVersion === incoming.repair?.baseVersion
    && (current.repair === undefined || current.mode === incoming.mode)
}

/** Check a reply's relation to the current job revision. Replies from prior revisions remain visible.
 * @param current - the job's most recently accepted mode and revision.
 * @param reply - the mode and revision carried by the reply.
 * @returns whether the reply can belong to the current or a previous revision.
 */
export function acceptsRemakeReply(current: JobRevision, reply: JobRevision): boolean {
  if (!sameRequest(current, reply)) return false
  if (current.revision === reply.revision) return current.mode === reply.mode && current.repair?.feedback === reply.repair?.feedback
  return current.revision !== undefined && reply.revision !== undefined && reply.revision < current.revision
}
