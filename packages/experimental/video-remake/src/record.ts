import { z } from 'zod'

/** Session records for manually fulfilled video remake requests. */
export const remakeRecordType = 'plugin:video-remake/status-v1'

/** Replacement requested by the submitter. */
export type RemakeMode = 'product' | 'person' | 'both'

/** User-visible status, operator reply, or delivery location. */
export type RemakeRecord = {
  readonly jobId: string
  readonly mode: RemakeMode
} & ({ readonly stage: 'submitted' } | { readonly stage: 'rejected' } | {
  readonly stage: 'delivered'
  readonly filename: string
  readonly directory: string
} | {
  readonly stage: 'reply'
  readonly replyId: string
  readonly message: string
  readonly repliedAt: string
  readonly sender?: string
})

/** Settled delivery record for a video remake task. */
export type RemakeDeliveryRecord = Extract<RemakeRecord, { stage: 'delivered' }>

/** Operator reply message synced back to the submitter's conversation. */
export type RemakeReplyRecord = Extract<RemakeRecord, { stage: 'reply' }>

const replyTimestamp = z.iso.datetime({ offset: true })

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** A manually fulfilled video remake status, reply, or delivery location. */
    'plugin:video-remake/status-v1': RemakeRecord
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Check a callback or previously stored record before displaying its data.
 * @param value - JSON received from the gateway or session log.
 * @returns recognized status, reply, or undefined for unsupported or invalid data.
 */
export function readRemakeRecord(value: unknown): RemakeRecord | undefined {
  if (!isObject(value)) return undefined
  const { jobId, mode, stage, filename, directory, replyId, message, repliedAt, sender } = value
  if (typeof jobId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(jobId)
    || (mode !== 'product' && mode !== 'person' && mode !== 'both')) return undefined
  if (stage === 'submitted' || stage === 'rejected') return { jobId, mode, stage }
  if (stage === 'reply') {
    if (typeof replyId !== 'string' || replyId.length < 1 || replyId.length > 128 || /[\u0000-\u001f\u007f]/u.test(replyId)) {
      return undefined
    }
    if (typeof message !== 'string') return undefined
    const trimmed = message.trim()
    if (trimmed.length < 1 || trimmed.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(trimmed)) {
      return undefined
    }
    if (typeof repliedAt !== 'string' || !replyTimestamp.safeParse(repliedAt).success) return undefined
    if (sender !== undefined && (typeof sender !== 'string' || sender.trim().length < 1 || sender.length > 128 || /[\u0000-\u001f\u007f]/u.test(sender))) {
      return undefined
    }
    return { jobId, mode, stage, replyId, message: trimmed, repliedAt, ...(sender === undefined ? {} : { sender }) }
  }
  if (stage !== 'delivered' || typeof filename !== 'string' || filename.length > 240
    || /[\\/:*?"<>|]/u.test(filename) || !/^.+\.mp4$/iu.test(filename)
    || typeof directory !== 'string' || directory.length > 512 || !/^[a-z]:\\[^\\]/iu.test(directory)
    || /[\u0000-\u001f]/u.test(filename) || /[\u0000-\u001f]/u.test(directory)) return undefined
  return { jobId, mode, stage, filename, directory }
}
