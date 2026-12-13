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
  const submitted = { jobId, mode: 'product', stage: 'submitted', revision: 1 } as const satisfies RemakeStatusRecord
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

  it('settles a cancellation once and never lets cancellation overtake a start', () => {
    for (const order of [submitted, { ...submitted, revision: undefined }] as const) {
      const cancelled = { ...order, stage: 'cancelled' } as const
      expect(readRemakeRecord(cancelled)).toEqual(cancelled)
      expect(decideRemakeStatus(order, cancelled)).toBe('append')
      expect(decideRemakeStatus(cancelled, cancelled)).toBe('repeat')
      expect(decideRemakeStatus(cancelled, order)).toBe('stale')
    }
    const cancelled = { ...updated, stage: 'cancelled' } as const
    expect(decideRemakeStatus(started, cancelled)).toBe('conflict')
    expect(decideRemakeStatus(cancelled, started)).toBe('stale')
    expect(decideRemakeStatus(cancelled, { ...updated, revision: 3 })).toBe('conflict')
  })

  it('keeps the target fixed while feedback changes and locks the accepted revision on start', () => {
    const repair = { rootJobId: jobId, baseJobId: jobId, baseVersion: 1, feedback: '字幕提前半秒' }
    const request = { ...submitted, jobId: secondJobId, repair } as const
    const supplement = {
      ...request, stage: 'updated', revision: 2, repair: { ...repair, feedback: '字幕提前半秒，片尾降低音量' },
    } as const
    const active = { ...supplement, stage: 'started' } as const
    expect(readRemakeRecord(request)).toEqual(request)
    expect(decideRemakeStatus(undefined, request)).toBe('append')
    expect(decideRemakeStatus(request, supplement)).toBe('append')
    expect(decideRemakeStatus(supplement, request)).toBe('stale')
    expect(acceptsRemakeReply(supplement, request)).toBe(true)
    expect(acceptsRemakeReply(supplement, { ...request, repair: { ...repair, baseVersion: 2 } })).toBe(false)
    expect(acceptsRemakeReply(supplement, { ...supplement, repair })).toBe(false)
    expect(decideRemakeStatus(request, { ...supplement, repair: { ...repair, baseVersion: 2 } })).toBe('conflict')
    expect(decideRemakeStatus(request, { ...supplement, mode: 'person' })).toBe('conflict')
    expect(decideRemakeStatus(supplement, { ...active, repair })).toBe('conflict')
    expect(decideRemakeStatus(supplement, active)).toBe('append')
    expect(decideRemakeStatus(active, { ...supplement, revision: 3 })).toBe('conflict')
    expect(decideRemakeStatus(active, { ...active, stage: 'rejected' })).toBe('append')
    expect(decideRemakeStatus(supplement, { ...supplement, stage: 'cancelled' })).toBe('append')
    const video = { ...active, stage: 'delivered', filename: 'v2.mp4', directory: 'P:\\delivery', deliveryVersion: 2 } as const
    expect(readRemakeRecord(video)).toEqual(video)
    expect(decideRemakeStatus(active, video)).toBe('append')
    expect(decideRemakeStatus(video, video)).toBe('repeat')
    expect(readRemakeRecord({ ...video, deliveryVersion: 3 })).toBeUndefined()
    expect(readRemakeRecord({ ...request, jobId })).toBeUndefined()
    for (const feedback of ['  ', 'x'.repeat(2001), 'bad\u0007text']) {
      expect(readRemakeRecord({ ...request, repair: { ...repair, feedback } })).toBeUndefined()
    }
  })

  it('allows a first delivery version independently of the original order revision', () => {
    const receipt = { jobId, mode: 'product', stage: 'delivered', filename: 'v1.mp4', directory: 'P:\\delivery' }
    expect(readRemakeRecord(receipt)).toEqual(receipt)
    expect(readRemakeRecord({ ...receipt, deliveryVersion: 1 })).toEqual({ ...receipt, deliveryVersion: 1 })
    expect(readRemakeRecord({ ...receipt, revision: 5, deliveryVersion: 1 })).toMatchObject({ revision: 5, deliveryVersion: 1 })
    expect(readRemakeRecord({ ...receipt, deliveryVersion: 0 })).toBeUndefined()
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
