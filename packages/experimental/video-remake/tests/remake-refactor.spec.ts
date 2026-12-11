import { describe, expect, it } from 'vitest'
import {
  decideOperatorRecord, decideOperatorTask, operatorRecordSchema, pendingOperatorJobs, type OperatorRecord, type OperatorTaskRecord,
} from '../src/operator-record.ts'
import { acceptsRemakeReply, decideRemakeStatus, readRemakeRecord, type RemakeStatusRecord } from '../src/record.ts'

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

describe('versioned video remake records', () => {
  const submitted: RemakeStatusRecord = { jobId, mode: 'product', stage: 'submitted', revision: 1 }
  const updated: RemakeStatusRecord = { jobId, mode: 'both', stage: 'updated', revision: 2 }
  const started: RemakeStatusRecord = { jobId, mode: 'both', stage: 'started', revision: 2 }

  const ready: OperatorTaskRecord = {
    jobId, mode: 'product', stage: 'ready', revision: 1,
    workDirectory: 'P:\\work\\revision-1', deliveryDirectory: 'P:\\delivery',
    submittedAt: '2026-12-08T12:00:00.000Z', submitter: 'owner', notes: 'Original request',
    files: [{ role: 'source', name: 'a.mp4' }, { role: 'product', name: 'b.png' }],
  }
  const revisedWaiting: OperatorTaskRecord = {
    jobId: ready.jobId, stage: 'waiting', mode: 'both', revision: 2,
    workDirectory: 'P:\\work\\revision-2', deliveryDirectory: ready.deliveryDirectory,
    submittedAt: ready.submittedAt, submitter: ready.submitter, notes: 'Add the model',
    files: [...ready.files, { role: 'person', name: 'person.png' }],
  }
  const revisedReady: OperatorTaskRecord = { ...revisedWaiting, stage: 'ready' }
  const operatorStarted: OperatorTaskRecord = { ...revisedReady, started: true }

  it('requires valid revisions for edits and starts while preserving original records', () => {
    expect(readRemakeRecord(submitted)).toEqual(submitted)
    expect(readRemakeRecord(updated)).toEqual(updated)
    expect(readRemakeRecord(started)).toEqual(started)
    expect(readRemakeRecord({ ...started, revision: undefined })).toBeUndefined()
    expect(readRemakeRecord({ ...updated, revision: 1 })).toBeUndefined()
    expect(readRemakeRecord({ ...submitted, revision: 1.5 })).toBeUndefined()
    expect(readRemakeRecord({ jobId, mode: 'product', stage: 'submitted' })).toEqual({ jobId, mode: 'product', stage: 'submitted' })
    expect(operatorRecordSchema.safeParse(operatorStarted).success).toBe(true)
    expect(operatorRecordSchema.safeParse({ ...operatorStarted, revision: undefined }).success).toBe(false)
    expect(operatorRecordSchema.safeParse({ ...revisedWaiting, started: true }).success).toBe(false)
  })

  it('applies edits and starts in order without reopening the tenant job', () => {
    expect(decideRemakeStatus(undefined, updated)).toBe('conflict')
    expect(decideRemakeStatus(submitted, updated)).toBe('append')
    expect(decideRemakeStatus(updated, started)).toBe('append')
    expect(decideRemakeStatus(started, started)).toBe('repeat')
    expect(decideRemakeStatus(started, updated)).toBe('stale')
    expect(decideRemakeStatus(started, submitted)).toBe('stale')
    expect(decideRemakeStatus(started, { ...updated, revision: 3 })).toBe('conflict')
    expect(decideRemakeStatus(updated, { ...updated, mode: 'person' })).toBe('conflict')
    expect(decideRemakeStatus(started, { ...submitted, stage: 'rejected' })).toBe('conflict')
    expect(acceptsRemakeReply(updated, submitted)).toBe(true)
  })

  it('shows the current work package until the matching revision settles', () => {
    expect(decideOperatorTask(ready, revisedWaiting)).toBe('append')
    expect(decideOperatorTask(revisedWaiting, revisedReady)).toBe('append')
    expect(decideOperatorTask(revisedReady, operatorStarted)).toBe('append')
    expect(decideOperatorTask(operatorStarted, revisedReady)).toBe('stale')
    expect(decideOperatorTask(operatorStarted, ready)).toBe('stale')
    expect(decideOperatorTask(operatorStarted, { ...revisedReady, revision: 3 })).toBe('conflict')
    expect(decideOperatorTask(revisedReady, { ...operatorStarted, notes: 'Different work' })).toBe('conflict')

    const history = [ready, revisedWaiting, revisedReady, operatorStarted]
    const delivered: OperatorRecord = {
      jobId, mode: 'both', revision: 2, stage: 'delivered', filename: 'out.mp4', directory: 'P:\\delivery',
    }
    expect(decideOperatorRecord(history, { ...delivered, revision: 1 })).toBe('conflict')
    expect(decideOperatorRecord(history, delivered)).toBe('append')
    expect(decideOperatorRecord([...history, delivered], delivered)).toBe('repeat')
    expect(pendingOperatorJobs(history)).toBe(1)
    expect(pendingOperatorJobs([...history, delivered])).toBe(0)
  })
})
