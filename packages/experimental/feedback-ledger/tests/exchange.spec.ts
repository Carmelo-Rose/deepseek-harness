import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUnpublishedSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createAssistantMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import { PROMPT_MAX_CHARS, isOwnFeedback, ledgerLines } from '../src/exchange.ts'

async function session(id: string): Promise<Session> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(MemorySessionDataService)
  return createUnpublishedSession(ctx, { id: SessionId(id) })
}

describe('ledger lines derived from a stored log', () => {
  it('copies the human prompt, tool names, and model of the rated exchange', async () => {
    const log = await session('s1')
    log.append('turn/start', { turn: 1 })
    log.append('step/start', { turn: 1, step: 1 })
    log.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'p'.repeat(PROMPT_MAX_CHARS + 5) }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    log.append('tool/call', { turn: 1, step: 1, callId: ToolCallId('c1'), name: 'read', arguments: '{}' })
    log.append('tool/call', { turn: 1, step: 1, callId: ToolCallId('c2'), name: 'grep', arguments: '{}' })
    log.append('tool/call', { turn: 1, step: 1, callId: ToolCallId('c3'), name: 'read', arguments: '{}' })
    const answer = createAssistantMessage({ content: [{ type: 'text', text: 'done' }], source: { provider: 'p', model: 'm' } })
    log.append('assistant/message', { stream: [], turn: 1, step: 1, message: answer }, { surfaceOp: 'append' })
    log.append('feedback/message-put', {
      sessionId: log.id,
      item: { messageId: answer.id, rating: 'negative', note: 'n', version: '00000000-0000-4000-8000-000000000000' as never, createdAt: 5, updatedAt: 6 },
    })
    const [line] = ledgerLines({ header: log.header, inheritedEventCount: 0, events: log.snapshotEvents() })
    expect(line).toMatchObject({
      op: 'put', kind: 'message', id: `m:s1:${answer.id}`, at: 6, rating: 'negative', note: 'n',
      response: 'done', provider: 'p', model: 'm', tools: ['read', 'grep'], promptTruncated: true,
    })
    expect(line?.op === 'put' ? line.prompt?.length : undefined).toBe(PROMPT_MAX_CHARS)
  })

  it("ignores a fork parent's feedback carried in the inherited prefix", async () => {
    const log = await session('child')
    log.append('feedback/record', { text: 'parent remark' })
    log.append('feedback/message-delete', { sessionId: SessionId('parent'), messageId: 'm1' as never })
    log.append('feedback/record', { text: 'own remark' })
    const events = log.snapshotEvents()
    const own = events.at(-1)!
    const stored = { header: log.header, inheritedEventCount: own.seq, events }
    expect(events.slice(-3).map(event => isOwnFeedback(stored, event))).toEqual([false, false, true])
    expect(ledgerLines(stored)).toMatchObject([{ kind: 'session', id: `s:child:${String(own.seq)}`, note: 'own remark' }])
  })
})
