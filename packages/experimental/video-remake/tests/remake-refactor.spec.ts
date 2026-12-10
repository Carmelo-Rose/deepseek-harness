import { describe, expect, it } from 'vitest'
import { pendingOperatorJobs, type OperatorRecord } from '../src/operator-record.ts'
import { readRemakeRecord } from '../src/record.ts'

const jobId = '51111111-2222-4333-8444-555555555555'
const secondJobId = '61111111-2222-4333-8444-555555555555'

describe('remake and operator reply records', () => {
  it('reads person-only status records', () => {
    expect(readRemakeRecord({ jobId, mode: 'person', stage: 'submitted' })).toEqual({ jobId, mode: 'person', stage: 'submitted' })
  })
  it('validates reply records in readRemakeRecord and rejects malformed payloads', () => {
    expect(readRemakeRecord({
      jobId,
      mode: 'product',
      stage: 'reply',
      replyId: 'r-1',
      message: '  Rendering shot 2  ',
      repliedAt: '2026-12-08T12:00:00.000Z',
      sender: 'jalen',
    })).toEqual({
      jobId,
      mode: 'product',
      stage: 'reply',
      replyId: 'r-1',
      message: 'Rendering shot 2',
      repliedAt: '2026-12-08T12:00:00.000Z',
      sender: 'jalen',
    })

    expect(readRemakeRecord({ jobId, mode: 'product', stage: 'reply', replyId: '', message: 'ok', repliedAt: '2026-12-08T12:00:00.000Z' })).toBeUndefined()
    expect(readRemakeRecord({ jobId, mode: 'product', stage: 'reply', replyId: 'r-1', message: '   ', repliedAt: '2026-12-08T12:00:00.000Z' })).toBeUndefined()
    expect(readRemakeRecord({ jobId, mode: 'product', stage: 'reply', replyId: 'r-1', message: 'ok', repliedAt: 'not-iso' })).toBeUndefined()
    expect(readRemakeRecord({ jobId, mode: 'product', stage: 'reply', replyId: 'r-1', message: 'bad\u0007bell', repliedAt: '2026-12-08T12:00:00.000Z' })).toBeUndefined()
  })

  it('ignores reply records when computing pendingOperatorJobs', () => {
    const baseReady: OperatorRecord = {
      jobId,
      mode: 'product',
      stage: 'ready',
      workDirectory: 'P:\\work\\job1',
      deliveryDirectory: 'P:\\delivery',
      submittedAt: '2026-12-08T12:00:00.000Z',
      submitter: 'xuwenwu',
      notes: '',
      files: [{ role: 'source', name: 'a.mp4' }, { role: 'product', name: 'b.png' }],
    }
    const orphanReply: OperatorRecord = {
      jobId: secondJobId,
      mode: 'both',
      stage: 'reply',
      replyId: 'r-orphan',
      message: 'note',
      repliedAt: '2026-12-08T12:05:00.000Z',
    }
    const jobReply: OperatorRecord = { ...orphanReply, jobId, replyId: 'r-1' }
    const delivered: OperatorRecord = {
      jobId,
      mode: 'product',
      stage: 'delivered',
      filename: 'out.mp4',
      directory: 'P:\\delivery',
    }
    expect(pendingOperatorJobs([baseReady, jobReply, orphanReply])).toBe(1)
    expect(pendingOperatorJobs([baseReady, jobReply, delivered])).toBe(0)
  })
})
