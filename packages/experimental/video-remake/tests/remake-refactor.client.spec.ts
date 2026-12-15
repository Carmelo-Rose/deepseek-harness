import { describe, expect, it } from 'vitest'
import type { SessionEventLike } from '@deepseek-ai/dsh-api-session-controller/client'
import type {
  ConversationContextReader,
  ConversationMatch,
  ConversationNodeContext,
  ConversationStartMatch,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { deliveryDefinition, statusDefinition } from '../src/client/definition.ts'
import { operatorDefinition } from '../src/client/operator-definition.ts'
import { operatorRecordType, type OperatorRecord } from '../src/operator-record.ts'
import { remakeRecordType, type RemakeRecord } from '../src/record.ts'

const jobId = '51111111-2222-4333-8444-555555555555'

function makePluginEvent(type: string, data: RemakeRecord | OperatorRecord, seq: number): SessionEventLike {
  return {
    type,
    seq: SessionSeq(seq),
    time: 1_700_000_000_000 + seq,
    ignorable: true,
    data,
  } as SessionEventLike
}

const fakeReader: ConversationContextReader = {
  previous: () => undefined,
}

function makeStartMatch(event: SessionEventLike): ConversationStartMatch {
  return { event, role: 'start', location: { kind: 'session' } }
}

function makeUpdateMatch(event: SessionEventLike): ConversationMatch {
  return { event, role: 'update', location: { kind: 'session' } }
}

function makeContext<State>(
  kind: string,
  state: State,
): ConversationNodeContext<State> & { readonly state: State } {
  return {
    key: `${kind}:${jobId}`,
    kind,
    id: jobId,
    matches: [],
    start: undefined,
    state,
    current: new Map(),
  }
}

describe('remake and operator card definitions', () => {
  it('replays edits and start on the original card while keeping earlier replies', () => {
    const definition = statusDefinition()
    const submitted = makePluginEvent(remakeRecordType, { jobId, mode: 'product', stage: 'submitted', revision: 1 }, 1)
    const reply = makePluginEvent(remakeRecordType, {
      jobId, mode: 'product', stage: 'reply', revision: 1, replyId: 'r-1', message: 'Checking the materials',
      repliedAt: '2026-12-08T12:01:00.000Z',
    }, 2)
    const updated = makePluginEvent(remakeRecordType, { jobId, mode: 'both', stage: 'updated', revision: 2 }, 3)
    const started = makePluginEvent(remakeRecordType, { jobId, mode: 'both', stage: 'started', revision: 2 }, 4)
    const oldStart = makePluginEvent(remakeRecordType, { jobId, mode: 'product', stage: 'started', revision: 1 }, 5)
    const start = makeStartMatch(submitted)

    let state = definition.start(makeContext(definition.kind, undefined), start, fakeReader)
    for (const event of [reply, updated, started, oldStart]) {
      expect(definition.match(event)).toEqual({ id: jobId, role: 'update' })
      state = definition.update(makeContext(definition.kind, state), makeUpdateMatch(event))
    }
    const node = definition.buildViewNode!({ ...makeContext(definition.kind, state), start })
    expect(node).toMatchObject({ id: jobId, anchorSeq: submitted.seq, data: {
      record: { jobId, mode: 'both', stage: 'started', revision: 2 },
      replies: [{ replyId: 'r-1', message: 'Checking the materials' }],
    } })
  })

  it('folds replies without duplicates into both status and operator card definitions', () => {
    const statusDef = statusDefinition()
    const deliveryDef = deliveryDefinition()
    const submitted = makePluginEvent(remakeRecordType, { jobId, mode: 'both', stage: 'submitted' }, 1)
    const reply1 = makePluginEvent(remakeRecordType, {
      jobId, mode: 'both', stage: 'reply', replyId: 'r-1', message: 'Started', repliedAt: '2026-12-08T12:01:00.000Z',
    }, 2)
    const delivered = makePluginEvent(remakeRecordType, {
      jobId, mode: 'both', stage: 'delivered', filename: 'final.mp4', directory: 'P:\\out',
    }, 3)

    expect(statusDef.match(submitted)).toEqual({ id: jobId, role: 'start' })
    expect(statusDef.match(reply1)).toEqual({ id: jobId, role: 'update' })
    expect(deliveryDef.match(submitted)).toBeNull()
    expect(deliveryDef.match(reply1)).toBeNull()
    expect(deliveryDef.match(delivered)).toEqual({ id: jobId, role: 'start' })

    const s0 = statusDef.start(makeContext(statusDef.kind, undefined), makeStartMatch(submitted), fakeReader)
    const s1 = statusDef.update(makeContext(statusDef.kind, s0), makeUpdateMatch(reply1))
    const s1Dup = statusDef.update(makeContext(statusDef.kind, s1), makeUpdateMatch(reply1))
    const s2 = statusDef.update(makeContext(statusDef.kind, s1Dup), makeUpdateMatch(delivered))
    expect(s1Dup.replies).toHaveLength(1)
    expect(s2.record).toEqual({ jobId, mode: 'both', stage: 'delivered', filename: 'final.mp4', directory: 'P:\\out' })

    const opReady = makePluginEvent(operatorRecordType, {
      jobId, mode: 'both', stage: 'ready', workDirectory: 'P:\\w', deliveryDirectory: 'P:\\d',
      submittedAt: '2026-12-08T12:00:00.000Z', submitter: 'alice', notes: '',
      files: [{ role: 'source', name: 's.mp4' }, { role: 'product', name: 'p.png' }],
    }, 1)
    const opReply = makePluginEvent(operatorRecordType, {
      jobId, mode: 'both', stage: 'reply', replyId: 'r-op-1', message: 'Checking lighting', repliedAt: '2026-12-08T12:02:00.000Z', sender: 'jalen',
    }, 2)
    const op0 = operatorDefinition.start(makeContext(operatorDefinition.kind, undefined), makeStartMatch(opReady), fakeReader)
    const op1 = operatorDefinition.update(makeContext(operatorDefinition.kind, op0), makeUpdateMatch(opReply))
    const op1Dup = operatorDefinition.update(makeContext(operatorDefinition.kind, op1), makeUpdateMatch(opReply))
    expect(op1Dup.replies).toHaveLength(1)
    expect(op1Dup.replies[0]?.message).toBe('Checking lighting')
  })

  it('aggregates repair rounds and replies on the root status card and keeps the newest delivered version', () => {
    const statusDef = statusDefinition()
    const deliveryDef = deliveryDefinition()
    const root = { jobId, mode: 'product' as const }
    const repairJob = '61111111-2222-4333-8444-555555555555'
    const repair = { rootJobId: jobId, baseJobId: jobId, baseVersion: 1, feedback: 'Fix the shadow.' }
    const primarySubmitted = makePluginEvent(remakeRecordType, { ...root, stage: 'submitted', revision: 1 }, 1)
    const primaryDelivered = makePluginEvent(remakeRecordType, {
      ...root, stage: 'delivered', revision: 1, deliveryVersion: 1, filename: 'v1.mp4', directory: 'P:\\out',
    }, 2)
    const firstReply = makePluginEvent(remakeRecordType, {
      ...root, stage: 'reply', revision: 1, replyId: 'root-reply', message: 'We will adjust the shadow.', repliedAt: '2026-12-08T12:01:00.000Z',
    }, 3)
    const repairSubmitted = makePluginEvent(remakeRecordType, {
      jobId: repairJob, mode: 'product', repair, stage: 'submitted', revision: 1,
    }, 4)
    const repairReply = makePluginEvent(remakeRecordType, {
      jobId: repairJob, mode: 'product', repair, stage: 'reply', revision: 1,
      replyId: 'repair-reply', message: 'The revised render is in progress.', repliedAt: '2026-12-08T12:02:00.000Z',
    }, 5)
    const repairCancelled = makePluginEvent(remakeRecordType, {
      jobId: repairJob, mode: 'product', repair, stage: 'cancelled', revision: 1,
    }, 6)
    const retryJob = '71111111-2222-4333-8444-555555555555'
    const retryRepair = { ...repair, baseVersion: 1, feedback: 'Lift the shadows slightly.' }
    const retrySubmitted = makePluginEvent(remakeRecordType, {
      jobId: retryJob, mode: 'product', repair: retryRepair, stage: 'submitted', revision: 1,
    }, 7)
    const retryDelivered = makePluginEvent(remakeRecordType, {
      jobId: retryJob, mode: 'product', repair: retryRepair, stage: 'delivered', revision: 1,
      deliveryVersion: 2, filename: 'v2.mp4', directory: 'P:\\out',
    }, 8)

    expect(statusDef.match(primarySubmitted)).toEqual({ id: jobId, role: 'start' })
    for (const event of [primaryDelivered, firstReply, repairSubmitted, repairReply, repairCancelled, retrySubmitted, retryDelivered]) {
      expect(statusDef.match(event)).toEqual({ id: jobId, role: 'update' })
    }
    expect(deliveryDef.match(primaryDelivered)).toEqual({ id: jobId, role: 'start' })
    expect(deliveryDef.match(retryDelivered)).toEqual({ id: jobId, role: 'start' })

    const start = makeStartMatch(primarySubmitted)
    let state = statusDef.start(makeContext(statusDef.kind, undefined), start, fakeReader)
    for (const event of [primaryDelivered, firstReply, repairSubmitted, repairReply, repairCancelled, retrySubmitted, retryDelivered]) {
      state = statusDef.update(makeContext(statusDef.kind, state), makeUpdateMatch(event))
    }
    expect(state.rounds.map(round => round.record.jobId)).toEqual([jobId, repairJob, retryJob])
    expect(state.record).toMatchObject({ jobId: retryJob, stage: 'delivered', repair: retryRepair })
    expect(state.replies.map(reply => reply.replyId)).toEqual(['root-reply', 'repair-reply'])

    let receipt = deliveryDef.start(makeContext(deliveryDef.kind, undefined), makeStartMatch(primaryDelivered), fakeReader)
    receipt = deliveryDef.update(makeContext(deliveryDef.kind, receipt), makeUpdateMatch(retryDelivered))
    const stale = makePluginEvent(remakeRecordType, {
      jobId: repairJob, mode: 'product', repair, stage: 'delivered', revision: 1,
      deliveryVersion: 2, filename: 'stale.mp4', directory: 'P:\\out',
    }, 9)
    receipt = deliveryDef.update(makeContext(deliveryDef.kind, receipt), makeUpdateMatch(stale))
    expect(receipt).toMatchObject({ jobId: retryJob, deliveryVersion: 2, filename: 'v2.mp4' })
    expect(deliveryDef.buildViewNode?.({ ...makeContext(deliveryDef.kind, receipt), start: makeStartMatch(primaryDelivered) }))
      .toMatchObject({ id: jobId, data: { jobId: retryJob, filename: 'v2.mp4' } })
  })
})
