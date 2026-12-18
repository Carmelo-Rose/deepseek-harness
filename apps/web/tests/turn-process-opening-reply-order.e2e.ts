/** DOM order of the Turn control and the group holding its coalesced opening reply. */
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { Context } from '@deepseek-ai/cordis'
import { createUnpublishedSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { ToolCallId, createAssistantMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, type SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-user-questions/types'
import { launchWebScaffold, seedSession, watchConsole, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const REPLY_CALL_ID = ToolCallId('order-question')
const TOOL_CALL_ID = ToolCallId('order-tool')

/**
 * Rows whose document order carries the rule, keyed by their flow discriminant; a process
 * group root has no `data-chat-flow-kind`, so it reports as `group`.
 */
const FLOW_ROWS = [
  '[data-chat-flow-kind="turn-process"]',
  '[data-chat-flow-kind="question-reply"]',
  '[data-chat-flow-kind="tool-call"]',
  '[data-chat-flow-kind="assistant-step"]',
  '[data-step-process]',
].join(', ')

/**
 * One Turn opened by a late question reply, as the durable log records it: the next-turn
 * claim marks the reply as the opening trigger, so `question-reply` and `turn-trigger`
 * project the same message id, and the Tool call is the process evidence the Turn control
 * anchors on. The control therefore sorts after the opening reply, which is the exact
 * input `conversation-nodes/README.md#process-grouping` orders as control, then group.
 */
async function orderFixture(): Promise<string> {
  const reply = createUserMessage({
    content: [{
      type: 'text',
      text: JSON.stringify({
        questions: [{ id: 'color', header: 'Pick one', question: 'Which color do you prefer?', options: [{ label: 'Blue' }] }],
        answers: [{ id: 'color', selected: ['Blue'] }],
      }),
    }],
    source: { kind: 'user-question-reply', callId: REPLY_CALL_ID, outcome: 'answered' },
  })
  const argumentsJson = JSON.stringify({ command: 'pwd', description: 'Print the workspace' })
  const ctx = new Context()
  await ctx.plugin(MemorySessionDataService)
  try {
    const session = await createUnpublishedSession(ctx, { id: brandString<SessionId>('turn-process-opening-reply-order') })
    session.append('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [reply] })
    session.append('turn/start', { turn: 1 })
    session.append('agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] })
    session.append('step/start', { turn: 1, step: 1 })
    session.append('user/message', reply, { surfaceOp: 'append' })
    session.append('assistant/message', {
      stream: [], turn: 1, step: 1,
      message: createAssistantMessage({
        content: [{ type: 'tool-call', id: TOOL_CALL_ID, name: 'bash', arguments: argumentsJson }],
        source: { provider: 'fixture', model: 'fixture' },
      }),
    }, { surfaceOp: 'append' })
    const call = session.append('tool/call', {
      turn: 1, step: 1, callId: TOOL_CALL_ID, name: 'bash', arguments: argumentsJson,
    })
    session.append('tool/result', {
      turn: 1, step: 1,
      message: createToolResultMessage({
        callId: TOOL_CALL_ID, content: [{ type: 'text', text: '/tmp/workspace' }], isError: false,
      }),
    }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] })
    session.append('step/end', { turn: 1, step: 1 })
    session.append('step/start', { turn: 1, step: 2 })
    session.append('assistant/message', {
      stream: [], turn: 1, step: 2,
      message: createAssistantMessage({
        content: [{ type: 'text', text: 'ORDER_DONE' }], source: { provider: 'fixture', model: 'fixture' },
      }),
    }, { surfaceOp: 'append' })
    session.append('step/end', { turn: 1, step: 2 })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    return [
      JSON.stringify({ type: 'session', version: SESSION_FORMAT_VERSION, id: '{{sessionId}}', createdAt: 0, cwd: '{{cwd}}', isSeeded: false, delegationDepth: 0 }),
      ...session.snapshotEvents().map(event => JSON.stringify(event)), '',
    ].join('\n')
  } finally { await ctx.fiber.dispose() }
}

describe('web e2e: Turn control before its opening-reply group', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({})
    await seedSession(scaffold, await orderFixture(), 'turn-process-opening-reply-order')
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.locator('[role="treeitem"]').first().click()
    await page.locator('[role="treeitem"]').nth(1).click()
    await page.getByText('ORDER_DONE', { exact: true }).waitFor({ state: 'attached', timeout: 15_000 })
  }, 120_000)

  afterAll(async () => {
    try { await browser?.close() } finally { await scaffold?.close() }
  })

  it('keeps the Turn control above the group that contains the opening reply', async () => {
    onTestFailed(() => saveFailureShot(page, 'turn-process-opening-reply-order'))
    const flowOrder = () => page.locator(FLOW_ROWS).evaluateAll(rows => rows.map((row) => {
      const element = row as HTMLElement
      return element.hasAttribute('data-step-process')
        ? 'group' : element.dataset.chatFlowKind ?? 'unknown'
    }))
    // Document order of every flow row the Turn owns: the control first, then the group
    // root with the rows it folds, then the finalized answer.
    await expect.poll(flowOrder, { timeout: 15_000, message: 'Chat flow rows kept the wrong order' })
      .toEqual(['turn-process', 'group', 'question-reply', 'tool-call', 'assistant-step'])
    const placement = await page.locator('[data-chat-flow-kind="turn-process"]').evaluate((control) => {
      const reply = document.querySelector<HTMLElement>('[data-chat-flow-kind="question-reply"]')
      const group = reply === null ? null : reply.closest('[data-step-process]')
      return {
        openingReplyInGroup: group !== null,
        controlPrecedesOpeningReply: reply !== null
          && (control.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      }
    })
    expect(placement).toEqual({ openingReplyInGroup: true, controlPrecedesOpeningReply: true })
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  })
})
