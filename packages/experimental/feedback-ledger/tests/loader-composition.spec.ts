/**
 * REAL-composition coverage for the feedback ledger: a vendored Loader mounts
 * the plugin beside the real Session store, JSONL persistence, and message
 * feedback service; ledger lines are checked for the history import, cold
 * and live ratings, a Session-level remark, and a removal.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { recordFeedback } from '@deepseek-ai/dsh-command-feedback'
import { createAssistantMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import MessageFeedbackService from '@deepseek-ai/dsh-message-feedback'
import SessionStore, { SessionId, type Session } from '@deepseek-ai/dsh-session'
import JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as FeedbackLedger from '../src/index.ts'
import type { FeedbackLedgerBackfillMarker, FeedbackLedgerLine } from '../src/types.ts'

let root: string | undefined
const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function compose(dir: string, withLedger: boolean): Promise<Context> {
  const configPath = join(dir, withLedger ? 'ledger.yml' : 'plain.yml')
  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-session'",
    "- name: '@deepseek-ai/dsh-session-persistence-jsonl'",
    '  config:',
    `    root: ${JSON.stringify(join(dir, 'sessions'))}`,
    '    compression: none',
    "- name: '@deepseek-ai/dsh-message-feedback'",
    '  config:',
    '    maxNoteBytes: 256',
    ...withLedger
      ? [
        "- name: '@deepseek-ai/dsh-experimental-feedback-ledger'",
        '  config:',
        `    path: ${JSON.stringify(join(dir, 'storages', 'feedback_ledger.jsonl'))}`,
      ]
      : [],
    '',
  ].join('\n'))
  const ctx = new Context()
  contexts.push(ctx)
  ctx.baseUrl = pathToFileURL(dir).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-session-persistence-jsonl', JsonlSessionPersistence],
    ['@deepseek-ai/dsh-message-feedback', MessageFeedbackService],
    ['@deepseek-ai/dsh-experimental-feedback-ledger', FeedbackLedger],
  ])
  ctx.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as unknown as NonNullable<typeof ctx.loader.internal>
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
  return ctx
}

async function close(ctx: Context): Promise<void> {
  contexts.splice(contexts.indexOf(ctx), 1)
  await ctx.fiber.dispose()
}

/** One turn: a human prompt, then two assistant messages with text. */
function appendTurn(session: Session): { first: string; second: string } {
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: '帮我写一段商品文案' }],
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  const first = createAssistantMessage({
    content: [{ type: 'text', text: '第一版文案' }],
    source: { provider: 'deepseek', model: 'deepseek-chat' },
  })
  session.append('assistant/message', { stream: [], turn: 1, step: 1, message: first }, { surfaceOp: 'append' })
  const second = createAssistantMessage({
    content: [{ type: 'text', text: '第二版文案' }],
    source: { provider: 'deepseek', model: 'deepseek-chat' },
  })
  session.append('assistant/message', { stream: [], turn: 1, step: 1, message: second }, { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  return { first: first.id, second: second.id }
}

async function lines(dir: string): Promise<FeedbackLedgerLine[]> {
  const text = await readFile(join(dir, 'storages', 'feedback_ledger.jsonl'), 'utf8')
  return text.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as FeedbackLedgerLine)
}

/** The documented reader fold: greatest `at` wins, later line on ties. */
function fold(all: readonly FeedbackLedgerLine[]): Map<string, FeedbackLedgerLine> {
  const current = new Map<string, FeedbackLedgerLine>()
  for (const line of all) {
    const previous = current.get(line.id)
    if (previous === undefined || line.at >= previous.at) current.set(line.id, line)
  }
  return current
}

describe('feedback ledger through a real Loader composition', () => {
  it('imports history once and records cold, live, Session-level, and removed feedback', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-feedback-ledger-'))
    const dir = root

    // Feedback that predates the ledger.
    const before = await compose(dir, false)
    const cold = before.sessions.create(SessionId('cold-session'), { meta: { cwd: dir } })
    const coldHandle = await before.sessionPersistence.create(cold.header)
    const coldIds = appendTurn(cold)
    const historic = await before.messageFeedback.put({
      sessionId: cold.id, messageId: coldIds.first, rating: 'positive', note: '文案不错', ifVersion: null,
    })
    if (!historic.ok) throw new Error(historic.error.code)
    await coldHandle.close()
    await close(before)

    const app = await compose(dir, true)
    const edited = await app.messageFeedback.put({
      sessionId: cold.id, messageId: coldIds.first, rating: 'negative', category: 'task-result', ifVersion: historic.value.version,
    })
    if (!edited.ok) throw new Error(edited.error.code)

    const live = app.sessions.create(SessionId('live-session'), { meta: { cwd: dir } })
    const liveHandle = await app.sessionPersistence.create(live.header)
    const liveIds = appendTurn(live)
    const rated = await app.messageFeedback.put({
      sessionId: live.id, messageId: liveIds.second, rating: 'positive', ifVersion: null,
    })
    if (!rated.ok) throw new Error(rated.error.code)
    recordFeedback(live, { text: '整体流程太慢', category: 'service-stability' })
    await app.messageFeedback.delete({ sessionId: live.id, messageId: liveIds.first, ifVersion: null })
    const removedRating = await app.messageFeedback.put({
      sessionId: live.id, messageId: liveIds.first, rating: 'negative', ifVersion: null,
    })
    if (!removedRating.ok) throw new Error(removedRating.error.code)
    await app.messageFeedback.delete({ sessionId: live.id, messageId: liveIds.first, ifVersion: removedRating.value.version })
    await liveHandle.close()
    await close(app)

    const written = await lines(dir)
    const current = fold(written)
    const exchange = {
      prompt: '帮我写一段商品文案', provider: 'deepseek', model: 'deepseek-chat', cwd: dir,
    }
    expect(current.get(`m:cold-session:${coldIds.first}`)).toMatchObject({
      op: 'put', kind: 'message', rating: 'negative', category: 'task-result', response: '第一版文案', ...exchange,
    })
    expect(current.get(`m:cold-session:${coldIds.first}`)).not.toHaveProperty('note')
    expect(written.find(line => line.op === 'put' && line.kind === 'message' && line.note === '文案不错'))
      .toMatchObject({ rating: 'positive', response: '第一版文案', ...exchange })
    expect(current.get(`m:live-session:${liveIds.second}`)).toMatchObject({
      op: 'put', rating: 'positive', response: '第二版文案', ...exchange,
    })
    expect(current.get(`m:live-session:${liveIds.first}`)).toMatchObject({ op: 'delete' })
    expect([...current.values()].find(line => line.kind === 'session')).toMatchObject({
      op: 'put', sessionId: 'live-session', note: '整体流程太慢', category: 'service-stability',
      response: '第二版文案', ...exchange,
    })

    const marker = JSON.parse(await readFile(join(dir, 'storages', 'feedback_ledger.jsonl.backfill.json'), 'utf8')) as FeedbackLedgerBackfillMarker
    expect(marker).toMatchObject({ v: 1, failed: [] })
    expect(marker.lines).toBeGreaterThanOrEqual(1)

    // A later start finds the marker and writes nothing new.
    const again = await compose(dir, true)
    await close(again)
    expect(await lines(dir)).toHaveLength(written.length)
  })

  it('cuts a long response and marks it truncated', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-feedback-ledger-'))
    const app = await compose(root, true)
    const session = app.sessions.create(SessionId('long-session'))
    const handle = await app.sessionPersistence.create(session.header)
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
    session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'q' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    const answer = createAssistantMessage({
      content: [{ type: 'text', text: 'x'.repeat(FeedbackLedger.RESPONSE_MAX_CHARS + 1) }],
      source: { provider: 'p', model: 'm' },
    })
    session.append('assistant/message', { stream: [], turn: 1, step: 1, message: answer }, { surfaceOp: 'append' })
    session.append('step/end', { turn: 1, step: 1 })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    const put = await app.messageFeedback.put({ sessionId: session.id, messageId: answer.id, rating: 'negative', ifVersion: null })
    if (!put.ok) throw new Error(put.error.code)
    await handle.close()
    await close(app)

    const line = (await lines(root)).find(item => item.kind === 'message')
    expect(line).toMatchObject({ responseTruncated: true })
    expect(line?.op === 'put' ? line.response?.length : undefined).toBe(FeedbackLedger.RESPONSE_MAX_CHARS)
  })
})
