/**
 * REAL-composition coverage for the feedback ledger: a vendored Loader mounts
 * the plugin beside the real Session store, JSONL persistence, and message
 * feedback service; ledger lines are checked for the history import, cold
 * and live ratings, a Session-level remark, and a removal.
 */

import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { recordFeedback } from '@deepseek-ai/dsh-command-feedback'
import { createAssistantMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import MessageFeedbackService from '@deepseek-ai/dsh-message-feedback'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { buildForkSeed, SessionId, SessionLogOffset, type Session } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as FeedbackLedger from '../src/index.ts'
import type { FeedbackLedgerBackfillMarker, FeedbackLedgerLine } from '../src/types.ts'

let root: string | undefined
const contexts: Context[] = []

beforeEach(() => {
  vi.spyOn(Socket.prototype, 'connect').mockImplementation(() => { throw new Error('test forbids network connections') })
  vi.stubGlobal('fetch', () => { throw new Error('test forbids fetch') })
})

afterEach(async () => {
  try {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  } finally {
    try {
      if (root !== undefined) await rm(root, { recursive: true, force: true })
    } finally {
      root = undefined
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  }
})

async function compose(dir: string, withLedger: boolean): Promise<Context> {
  const configPath = join(dir, withLedger ? 'ledger.yml' : 'plain.yml')
  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-session-store'",
    "- name: '@deepseek-ai/dsh-session-data-persisted'",
    "- name: '@deepseek-ai/dsh-session-projection'",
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
  // Feedback mutations resume stored Sessions through the controller.
  ctx.provide('sessionController', {
    async resolveAgent(id: SessionId) {
      const current = ctx.sessions.get(id)
      if (current !== undefined) return { agent: { session: current } }
      const data = await ctx.sessionData.open(id, { mode: 'write' })
      let detach: (() => void) | undefined
      try {
        const session = ctx.sessions.prepare(data, { mode: 'restore' })
        await data.flush()
        detach = ctx.sessions.enter(session)
        ctx.sessions.announce(session)
        const release = detach
        ctx.effect(() => async () => { await data.close(); release() }, 'fixture: resume Session')
        return { agent: { session } }
      } catch (error: unknown) {
        detach?.()
        await data.close()
        throw error
      }
    },
  } as never)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-session-store', SessionStore],
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionDataService],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-session-persistence-jsonl', JsonlSessionPersistence],
    ['@deepseek-ai/dsh-message-feedback', MessageFeedbackService],
    ['@deepseek-ai/dsh-experimental-feedback-ledger', FeedbackLedger],
  ])
  ctx.loader.internal = {
    version: 'v2',
    loadCache: Object.assign(new Map<string, never>(), { set() { throw new Error('unexpected Loader cache write') } }),
    register() { throw new Error('unexpected Loader registration') },
    getOrCreateModuleJob() { throw new Error('unexpected Loader module job') },
    resolveSync() { throw new Error('unexpected Loader resolution') },
    async load() { throw new Error('unexpected Loader load') },
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  }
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
function appendTurn(session: Session): { first: MessageId; second: MessageId } {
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
  it('reconciles history without duplicate rows and records cold, live, Session-level, and removed feedback', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-feedback-ledger-'))
    const dir = root

    // Feedback that predates the ledger.
    const before = await compose(dir, false)
    const cold = await createLiveSession(before, { id: SessionId('cold-session'), meta: { cwd: dir } })
    const coldIds = appendTurn(cold)
    const historic = await before.messageFeedback.put({
      sessionId: cold.id, messageId: coldIds.first, rating: 'positive', note: '文案不错', ifVersion: null,
    })
    if (!historic.ok) throw new Error(historic.error.code)
    await before.sessions.flush(cold)
    await close(before)

    const app = await compose(dir, true)
    expect(app.sessions.get(cold.id)).toBeUndefined()
    const committed = vi.fn()
    app.on('session/event', (_session, event) => { committed(event.type) })
    const edited = await app.messageFeedback.put({
      sessionId: cold.id, messageId: coldIds.first, rating: 'negative', category: 'task-result', ifVersion: historic.value.version,
    })
    if (!edited.ok) throw new Error(edited.error.code)
    expect(committed).toHaveBeenCalledWith('feedback/message-put')
    expect(app.sessions.get(cold.id)?.id).toBe(cold.id)

    const live = await createLiveSession(app, { id: SessionId('live-session'), meta: { cwd: dir } })
    const liveIds = appendTurn(live)
    const rated = await app.messageFeedback.put({
      sessionId: live.id, messageId: liveIds.second, rating: 'positive', ifVersion: null,
    })
    if (!rated.ok) throw new Error(rated.error.code)
    recordFeedback(live, { text: '整体流程太慢', category: 'service-stability' })
    const absent = await app.messageFeedback.delete({
      sessionId: live.id, messageId: liveIds.first, ifVersion: rated.value.version,
    })
    expect(absent).toMatchObject({ ok: true, value: { absent: true } })
    const removedRating = await app.messageFeedback.put({
      sessionId: live.id, messageId: liveIds.first, rating: 'negative', ifVersion: null,
    })
    if (!removedRating.ok) throw new Error(removedRating.error.code)
    await app.messageFeedback.delete({ sessionId: live.id, messageId: liveIds.first, ifVersion: removedRating.value.version })
    await app.sessions.flush(live)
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
    expect(written.filter(line => line.id === `m:live-session:${liveIds.first}` && line.op === 'delete')).toHaveLength(1)
    expect([...current.values()].find(line => line.kind === 'session')).toMatchObject({
      op: 'put', sessionId: 'live-session', note: '整体流程太慢', category: 'service-stability',
      response: '第二版文案', ...exchange,
    })

    const marker = JSON.parse(await readFile(join(dir, 'storages', 'feedback_ledger.jsonl.backfill.json'), 'utf8')) as FeedbackLedgerBackfillMarker
    expect(marker).toMatchObject({ v: 1, failed: [] })
    expect(marker.lines).toBeGreaterThanOrEqual(1)

    // A later reconciliation finds every source sequence already recorded.
    const again = await compose(dir, true)
    await close(again)
    expect(await lines(dir)).toHaveLength(written.length)
  })

  it('keeps cold deletion and rerating authoritative when the wall clock rolls back', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-feedback-ledger-'))
    const dir = root
    const before = await compose(dir, false)
    const session = await createLiveSession(before, { id: SessionId('rollback-cold') })
    const ids = appendTurn(session)
    await before.sessions.flush(session)
    await close(before)
    const app = await compose(dir, true)
    const clock = vi.spyOn(Date, 'now')
    try {
      clock.mockReturnValue(2000)
      const put = await app.messageFeedback.put({ sessionId: session.id, messageId: ids.first, rating: 'positive', ifVersion: null })
      if (!put.ok) throw new Error(put.error.code)
      clock.mockReturnValue(1500)
      const deleted = await app.messageFeedback.delete({ sessionId: session.id, messageId: ids.first, ifVersion: put.value.version })
      expect(deleted.ok).toBe(true)
    } finally {
      clock.mockRestore()
    }
    await expect.poll(async () => fold(await lines(dir)).get(`m:rollback-cold:${ids.first}`)).toMatchObject({
      op: 'delete', at: 2001, deletedAt: 1500,
    })
    const rerateClock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    try {
      const rerated = await app.messageFeedback.put({ sessionId: session.id, messageId: ids.first, rating: 'negative', ifVersion: null })
      expect(rerated.ok).toBe(true)
    } finally {
      rerateClock.mockRestore()
    }
    await close(app)
    expect(fold(await lines(dir)).get(`m:rollback-cold:${ids.first}`)).toMatchObject({
      op: 'put', rating: 'negative', at: 2002, updatedAt: 1000,
    })
    const restarted = await compose(dir, true)
    await close(restarted)
    expect(await lines(dir)).toHaveLength(3)
    expect(fold(await lines(dir)).get(`m:rollback-cold:${ids.first}`)).toMatchObject({ rating: 'negative' })
  })

  it('recovers persisted live feedback after append failure with a preexisting marker', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-feedback-ledger-'))
    const dir = root
    const app = await compose(dir, true)
    const ledgerPath = join(dir, 'storages', 'feedback_ledger.jsonl')
    await expect.poll(async () => {
      const marker: unknown = JSON.parse(await readFile(`${ledgerPath}.backfill.json`, 'utf8'))
      return marker
    }).toMatchObject({ failed: [] })
    const live = await createLiveSession(app, { id: SessionId('failed-live') })
    const ids = appendTurn(live)
    const put = await app.messageFeedback.put({ sessionId: live.id, messageId: ids.first, rating: 'positive', ifVersion: null })
    if (!put.ok) throw new Error(put.error.code)
    await expect.poll(() => lines(dir)).toHaveLength(1)
    const savedPath = `${ledgerPath}.saved`
    await rename(ledgerPath, savedPath)
    await mkdir(ledgerPath)
    const warned = vi.spyOn(app.logger, 'warn')
    const deleted = await app.messageFeedback.delete({ sessionId: live.id, messageId: ids.first, ifVersion: put.value.version })
    expect(deleted.ok).toBe(true)
    await expect.poll(() => warned.mock.calls.some(call => String(call[0]).includes('live record failed'))).toBe(true)
    await app.sessions.flush(live)
    await close(app)
    await rm(ledgerPath, { recursive: true })
    await rename(savedPath, ledgerPath)
    const restarted = await compose(dir, true)
    await close(restarted)
    const recovered = await lines(dir)
    expect(recovered).toHaveLength(2)
    expect(fold(recovered).get(`m:failed-live:${ids.first}`)).toMatchObject({ op: 'delete' })
    const again = await compose(dir, true)
    await close(again)
    expect(await lines(dir)).toHaveLength(2)
  })

  it('omits inherited fork feedback in startup and cold paths while copying the inherited exchange', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-feedback-ledger-'))
    const dir = root
    const before = await compose(dir, false)
    const parent = await createLiveSession(before, { id: SessionId('fork-parent') })
    const ids = appendTurn(parent)
    const parentRating = await before.messageFeedback.put({
      sessionId: parent.id, messageId: ids.first, rating: 'positive', ifVersion: null,
    })
    expect(parentRating.ok).toBe(true)
    recordFeedback(parent, { text: 'parent remark' })
    expect(await before.sessions.flush(parent)).toBe(true)
    const inherited = parent.snapshotEvents()
    const boundary = inherited.at(-1)
    if (boundary === undefined) throw new Error('expected a nonempty fork prefix')
    const seed = buildForkSeed(inherited, boundary.seq)
    const child = await createLiveSession(before, {
      id: SessionId('fork-child'), meta: { isSeeded: true }, seed,
      inheritedEventCount: SessionLogOffset(boundary.seq + 1),
    })
    expect(seed).toHaveLength(child.firstLiveSeq)
    recordFeedback(child, { text: 'child remark' })
    await before.sessions.flush(child)
    await close(before)
    const app = await compose(dir, true)
    const committed = vi.fn()
    app.on('session/event', (session, event) => {
      if (event.type === 'feedback/message-put') committed(session.inheritedEventCount)
    })
    expect(app.sessions.get(child.id)).toBeUndefined()
    const childRating = await app.messageFeedback.put({
      sessionId: child.id, messageId: ids.first, rating: 'negative', ifVersion: null,
    })
    expect(childRating.ok).toBe(true)
    expect(committed).toHaveBeenCalledWith(child.inheritedEventCount)
    await close(app)
    const written = await lines(dir)
    const childLines = written.filter(line => line.sessionId === 'fork-child')
    expect(childLines).toHaveLength(2)
    expect(childLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'session', note: 'child remark', response: '第二版文案' }),
      expect.objectContaining({ kind: 'message', rating: 'negative', response: '第一版文案' }),
    ]))
    expect(written.filter(line => line.kind === 'session' && line.note === 'parent remark')).toHaveLength(1)
    expect(written.filter(line => line.kind === 'message' && line.sessionId === 'fork-parent')).toHaveLength(1)
    const again = await compose(dir, true)
    await close(again)
    expect(await lines(dir)).toHaveLength(written.length)
  })

  it('cuts a long response and marks it truncated', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-feedback-ledger-'))
    const app = await compose(root, true)
    const session = await createLiveSession(app, { id: SessionId('long-session') })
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
    await app.sessions.flush(session)
    await close(app)

    const line = (await lines(root)).find(item => item.kind === 'message')
    expect(line).toMatchObject({ responseTruncated: true })
    expect(line?.op === 'put' ? line.response?.length : undefined).toBe(FeedbackLedger.RESPONSE_MAX_CHARS)
  })
})
