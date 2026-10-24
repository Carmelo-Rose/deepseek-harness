/** Replayed lifecycle events retain one report card at its original conversation position. */
import { describe, expect, it } from 'vitest'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import {
  ConversationNodeAssembler, type ConversationNodeContext, type ConversationStartMatch,
  type ConversationViewDefinition, type ConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { CompliancePublished, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import { reportDefinition } from '../src/client/report-definition.ts'
import { PRODUCT, REPORT } from './fixtures.client.ts'

function publication(seq: number, state: CompliancePublished['state'], reportId = REPORT): SessionEvent<'productCompliance/report-published'> {
  return {
    seq: SessionSeq(seq), time: seq, type: 'productCompliance/report-published',
    data: { reportId, state, products: 2, findings: state === 'completed' ? 3 : 0 },
  }
}

function conversation() {
  const view: ConversationViewDefinition<ConversationViewNode, readonly ConversationViewNode[]> = {
    target: 'chat',
    create: () => {
      let current: readonly ConversationViewNode[] = []
      return {
        empty: current,
        replace: ({ nodes }) => { current = nodes; return current },
        apply: ({ upserts }) => {
          const values = new Map(current.map(node => [node.key, node]))
          for (const node of upserts) values.set(node.key, node)
          current = [...values.values()]
          return current
        },
      }
    },
  }
  const assembler = new ConversationNodeAssembler(
    { entries: () => [reportDefinition], fallbackEntry: () => undefined },
    { entries: () => [view] },
  )
  assembler.activateTarget('chat')
  return assembler
}

describe('durable report publication', () => {
  it('places an admitted report after its submitted user message and keeps that position through completion', () => {
    const assembler = conversation()
    const queued = { ...publication(1, 'running'), data: { ...publication(1, 'running').data,
      items: [{ productId: PRODUCT, name: '商品 A', state: 'queued' as const, issues: 0, confirm: 0 }],
    } }
    assembler.replaceWindow([{ type: 'event', event: queued }], false)
    assembler.flush()
    expect(assembler.snapshot('chat')).toEqual([])
    assembler.append({ type: 'event', event: { ...publication(3, 'running'), data: {
      ...queued.data, items: [{ ...queued.data.items[0]!, state: 'running' }],
    } } })
    assembler.append({ type: 'event', event: publication(4, 'completed') })
    assembler.flush()
    expect(assembler.snapshot('chat')).toMatchObject([{ id: REPORT, anchorSeq: 3, data: { state: 'completed' } }])
  })

  it('updates an older item-less card with per-product progress without changing its position', () => {
    const assembler = conversation()
    assembler.replaceWindow([{ type: 'event', event: publication(1, 'running') }], false)
    assembler.flush()
    const completed = publication(2, 'completed')
    const items: CompliancePublished['items'] = [{ productId: PRODUCT, name: '商品 A', state: 'completed', issues: 1, confirm: 2 }]
    assembler.append({ type: 'event', event: { ...completed, data: { ...completed.data, items } } })
    assembler.flush()
    expect(assembler.snapshot('chat')).toMatchObject([{
      id: REPORT, anchorSeq: 1, data: { state: 'completed', items },
    }])
  })

  it('replays running, verification, and completed updates into one report identity', () => {
    const assembler = conversation()
    assembler.replaceWindow([
      publication(1, 'running'), publication(2, 'awaiting-user'), publication(3, 'completed'),
    ].map(event => ({ type: 'event' as const, event })), false)
    assembler.flush()
    expect(assembler.snapshot('chat')).toMatchObject([{
      kind: 'product-compliance', id: REPORT, target: 'chat', anchorSeq: 1,
      location: { kind: 'session' }, visibility: 'visible', groupTree: 'turn', data: { reportId: REPORT, state: 'completed', products: 2, findings: 3 },
    }])
  })

  it('updates a cancelled batch in place while keeping another report separate', () => {
    const assembler = conversation()
    const other = 'report-two' as ComplianceReportId
    assembler.replaceWindow([{ type: 'event', event: publication(1, 'running') }], false)
    assembler.flush()
    assembler.append({ type: 'event', event: publication(2, 'running', other) })
    assembler.append({ type: 'event', event: publication(3, 'cancelled') })
    assembler.flush()
    const nodes = assembler.snapshot('chat') as readonly ConversationViewNode[]
    expect(nodes).toHaveLength(2)
    expect(nodes[0]).toMatchObject({ id: REPORT, anchorSeq: 1, data: { state: 'cancelled' } })
    expect(nodes[1]).toMatchObject({ id: other, anchorSeq: 2, data: { state: 'running' } })
  })
  it('ignores unrelated events and withholds incomplete report contexts', () => {
    const unrelated: SessionEvent<'turn/start'> = { seq: SessionSeq(1), time: 1, type: 'turn/start', data: { turn: 1 } }
    const match: ConversationStartMatch = { event: unrelated, role: 'start', location: { kind: 'session' } }
    const context: ConversationNodeContext<CompliancePublished> = { key: 'report', kind: 'product-compliance', id: REPORT,
      matches: [], start: undefined, state: undefined, current: new Map(),
    }
    expect(reportDefinition.match(unrelated)).toBeNull()
    expect(reportDefinition.buildViewNode?.(context)).toBeNull()
    expect(reportDefinition.buildViewNode?.({ ...context, start: match })).toBeNull()
    expect(() => reportDefinition.start(context, match, { previous: () => undefined })).toThrow('unexpected publication')
    const state = publication(2, 'completed').data
    expect(reportDefinition.update({ ...context, state }, match)).toBe(state)
  })

})
