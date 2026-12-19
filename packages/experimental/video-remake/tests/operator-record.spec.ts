import { describe, expect, it } from 'vitest'
import {
  decideOperatorRecord, operatorRecordSchema, pendingOperatorJobs, type OperatorRecord,
} from '../src/operator-record.ts'

const jobId = '51111111-2222-4333-8444-555555555555'
const rootJobId = '61111111-2222-4333-8444-555555555555'
const baseJobId = '71111111-2222-4333-8444-555555555555'
const repair = { rootJobId, baseJobId, baseVersion: 2, feedback: 'Tighten the edge mask.' }

function task(repairInfo?: typeof repair): Extract<OperatorRecord, { stage: 'ready' }> {
  return {
    jobId,
    mode: 'product',
    revision: 1,
    ...(repairInfo === undefined ? {} : { repair: repairInfo }),
    stage: 'ready',
    started: false,
    workDirectory: 'P:\\Baoluo\\work\\repair',
    deliveryDirectory: 'P:\\Baoluo\\deliveries',
    submittedAt: '2026-12-08T10:00:00.000Z',
    submitter: 'tester',
    notes: '',
    files: [
      { role: 'source', name: 'original.mp4' },
      { role: 'product', name: 'product.png' },
      ...(repairInfo === undefined ? [] : [{ role: 'source' as const, name: 'base.mp4' }]),
    ],
  }
}

describe('operator repair and cancellation records', () => {
  it('accepts cancellation before start and clears the pending job count', () => {
    const current = task(repair)
    const cancelled: OperatorRecord = { jobId, mode: 'product', revision: 1, repair, stage: 'cancelled' }
    expect(decideOperatorRecord([current], cancelled)).toBe('append')
    expect(pendingOperatorJobs([current, cancelled])).toBe(0)
  })

  it('rejects cancellation after work started and changes to the repair lineage', () => {
    const started = { ...task(repair), started: true }
    const cancelled: OperatorRecord = { jobId, mode: 'product', revision: 1, repair, stage: 'cancelled' }
    expect(decideOperatorRecord([started], cancelled)).toBe('conflict')
    expect(decideOperatorRecord([task(repair)], { ...cancelled, repair: { ...repair, baseJobId: rootJobId } })).toBe('conflict')
  })

  it('accepts updated repair feedback on a new revision through delivery', () => {
    const first = task(repair)
    const updatedRepair = { ...repair, feedback: 'Tighten the edge mask and keep the original framing.' }
    const updated = { ...first, revision: 2, repair: updatedRepair }
    const started = { ...updated, started: true }
    const delivered: OperatorRecord = {
      jobId, mode: 'product', revision: 2, repair: updatedRepair, stage: 'delivered',
      filename: 'final.mp4', directory: 'P:\\Baoluo\\deliveries', deliveryVersion: 3,
    }

    expect(decideOperatorRecord([first], updated)).toBe('append')
    expect(decideOperatorRecord([first, updated], started)).toBe('append')
    expect(decideOperatorRecord([first, updated, started], delivered)).toBe('append')
    expect(decideOperatorRecord([first], { ...first, repair: updatedRepair })).toBe('conflict')
    expect(decideOperatorRecord([first, updated], {
      jobId, mode: 'product', revision: 1, repair, stage: 'reply', replyId: 'old-reply',
      message: 'The earlier mask was too wide.', repliedAt: '2026-12-08T10:00:00.000Z',
    })).toBe('append')
  })

  it('allows the extra base-video attachment only on a repair task and validates delivery versions', () => {
    const files = Array.from({ length: 17 }, (_, index) => {
      const role = index === 16 || index === 0 ? 'source' as const : 'product' as const
      return {
        role,
        name: `asset-${index}.${index < 2 ? 'mp4' : 'png'}`,
      }
    })
    expect(operatorRecordSchema.safeParse({ ...task(), files }).success).toBe(false)
    expect(operatorRecordSchema.safeParse({ ...task(repair), files }).success).toBe(true)
    expect(operatorRecordSchema.safeParse({ ...task(repair), files: task(repair).files.slice(0, 2) }).success).toBe(false)
    expect(operatorRecordSchema.safeParse({
      jobId, mode: 'product', repair, stage: 'delivered', filename: 'final.mp4',
      directory: 'P:\\Baoluo\\deliveries', deliveryVersion: 3,
    }).success).toBe(true)
    expect(operatorRecordSchema.safeParse({
      jobId, mode: 'product', repair, stage: 'delivered', filename: 'final.mp4',
      directory: 'P:\\Baoluo\\deliveries', deliveryVersion: 0,
    }).success).toBe(false)
  })
})
