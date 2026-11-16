/**
 * REAL-composition coverage for the report delivery Host route: a vendored
 * Loader mounts this plugin beside the real WebServer, Session store,
 * projection registry, and JSONL persistence; HTTP publication is checked in
 * both the live event log and the durable Session artifact.
 */

import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionTitleService from '@deepseek-ai/dsh-session-title'
import Storage from '@deepseek-ai/dsh-storage'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as LuopanReport from '../src/index.ts'
import {
  emptyLaneFeedbackState,
  luopanCandidatesDomainSpec,
  rankRecommendationsForTenant,
  toCandidateLiveCheck,
} from '../src/candidates.ts'
import { luopanReportsOf, setLuopanReportProjection } from '../src/report-projection.ts'
import {
  CANDIDATES_LIST_PATH,
  CANDIDATES_OUTCOME_PATH,
  CANDIDATES_PREFERENCES_PATH,
  CANDIDATES_PUT_PATH,
  CANDIDATES_REMOVE_PATH,
  REPORT_BOARD_PATH,
  REPORT_EVENTS_PATH,
  REPORT_META_PATH,
  REPORT_RECOMMENDATIONS_PATH,
} from '../src/report-api.ts'

const TOKEN = 'luopan-test-token'
const BATCH_ID = 'batch-test-1'
const RUN_ID = '2026-09-22T01:00:00+08:00'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

/** Start the real WebServer and report plugin with one frozen SQLite batch. */
async function boot(options: {
  lane?: string
  workspaceRegistry?: object
  created?: unknown[]
  storage?: boolean
  tools?: boolean
  requestRejection?: () => number | undefined
} = {}): Promise<{
  base: string
  flush: ReturnType<typeof vi.fn>
}> {
  root = await mkdtemp(join(tmpdir(), 'dsh-luopan-report-'))
  const tokenFile = join(root, 'token')
  const dbPath = join(root, 'compass.db')
  const configPath = join(root, 'cordis.yml')
  const persistenceRoot = join(root, 'sessions')
  await writeFile(tokenFile, `${TOKEN}\n`)
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE report_delivery (
      batch_id TEXT PRIMARY KEY, lane TEXT, run_id TEXT, beijing_time TEXT,
      event_count INTEGER, summary_json TEXT, dsh_status TEXT, dsh_report_id TEXT,
      dsh_session_id TEXT, dsh_url TEXT, wecom_status TEXT
    );
    CREATE TABLE report_delivery_run (batch_id TEXT, run_id TEXT);
    CREATE TABLE report_delivery_event (batch_id TEXT, event_id INTEGER);
  `)
  db.prepare(`
    INSERT INTO report_delivery VALUES (?, ?, ?, ?, 3, ?, 'pending', '', '', '', 'pending')
  `).run(BATCH_ID, options.lane ?? 'main', RUN_ID, RUN_ID, JSON.stringify({
    event_count: 3,
    l1_counts: { 配饰: 2 },
    categories_collected: 4,
    failed_count: 1,
    baseline_count: 2,
    no_event_count: 0,
    includes_backlog: false,
    scope_prefix: 'video_order',
  }))
  db.prepare('INSERT INTO report_delivery_run VALUES (?, ?)').run(BATCH_ID, RUN_ID)
  db.close()

  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-typert-registry'",
    "- name: '@deepseek-ai/dsh-session'",
    "- name: '@deepseek-ai/dsh-session-projection'",
    "- name: '@deepseek-ai/dsh-agent'",
    "- name: '@deepseek-ai/dsh-session-persistence-jsonl'",
    '  config:',
    `    root: '${persistenceRoot.replaceAll('\\', '/')}'`,
    "    compression: 'none'",
    "- name: '@deepseek-ai/dsh-session-title'",
    '  config:',
    '    fallbackMaxWords: 8',
    '    fallbackMaxBytes: 128',
    '    maxTitleBytes: 128',
    "- name: '@deepseek-ai/dsh-host-webserver'",
    '  config:',
    "    host: '127.0.0.1'",
    '    port: 0',
    ...options.storage === true
      ? [
        "- name: '@deepseek-ai/dsh-storage'",
        "- name: '@deepseek-ai/dsh-storage-json'",
        '  config:',
        `    root: '${join(root, 'storages').replaceAll('\\', '/')}'`,
        "- name: '@deepseek-ai/dsh-storage-domain'",
        '  config:',
        "    backend: 'json'",
      ]
      : [],
    ...options.tools === true
      ? ["- name: '@deepseek-ai/dsh-system-prompt'", "- name: '@deepseek-ai/dsh-tools'"]
      : [],
    "- name: '@deepseek-ai/dsh-experimental-luopan-report'",
    '  config:',
    `    tokenFile: '${tokenFile.replaceAll('\\', '/')}'`,
    `    dbPath: '${dbPath.replaceAll('\\', '/')}'`,
    '',
  ].join('\n'))

  const ctx = new Context()
  context = ctx
  ctx.baseUrl = pathToFileURL(root).href + '/'
  const sessionController = {
    create: async (request: { sessionId: string; workspaceId?: string }) => {
      const { sessionId } = request
      options.created?.push(request)
      if (ctx.sessions.get(SessionId(sessionId)) === undefined) {
        const session = ctx.sessions.create(SessionId(sessionId))
        // The production agent loop acquires this write handle before publishing
        // a Session. The test façade has no agent loop, so acquire the same real
        // persistence ownership at the Session Controller seam.
        await ctx.sessionPersistence.create(session.header)
      }
      return { sessionId: SessionId(sessionId) }
    },
    resolveAgent: async (sessionId: string) => {
      const session = ctx.sessions.get(SessionId(sessionId))
      if (session === undefined) throw new Error(`session ${sessionId} was not found`)
      return { agent: { session } }
    },
    rename: async ({ sessionId, title }: { sessionId: string; title: string }) => {
      const session = ctx.sessions.get(SessionId(sessionId))
      if (session === undefined) throw new Error(`session ${sessionId} was not created`)
      ctx.sessionTitle.rename(session, title)
    },
  }

  ctx.provide('connection', { requestRejection: () => options.requestRejection?.() } as never)
  ctx.provide('sessionController', sessionController as never)
  ctx.provide('workspaceRegistry', (options.workspaceRegistry ?? { get: () => undefined, resolveByPath: async () => undefined }) as never)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-typert-registry', TypertRegistry],
    ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-session-persistence-jsonl', JsonlSessionPersistence],
    ['@deepseek-ai/dsh-session-title', SessionTitleService],
    ['@deepseek-ai/dsh-host-webserver', WebServer],
    ['@deepseek-ai/dsh-storage', Storage],
    ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-tools', ToolRuntime],
    ['@deepseek-ai/dsh-experimental-luopan-report', LuopanReport],
  ])
  // The Loader reads this table only through `import`; the other module-loader
  // members belong to Node's private loader.
  const internalModules: Pick<ModuleLoaderV2, 'version' | 'import'> = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  }
  ctx.loader.internal = internalModules as NonNullable<typeof ctx.loader.internal>
  await ctx.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(configPath).href },
  })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
  const flush = vi.spyOn(ctx.sessions, 'flush')
  return { base: `http://127.0.0.1:${String(ctx.webServer.port)}`, flush }
}

/** Read published events from the live Session's append-only event log. */
function publishedEvents(sessionId: string): readonly { type: string; data: unknown }[] {
  const session = context?.sessions.get(SessionId(sessionId))
  if (session === undefined) return []
  return session.snapshotEvents().filter(event => event.type === 'luopan/report-published')
}

function makeReportPoster(base: string, sessionId: string) {
  return (path: string, body: object) => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, reportId: '1', ...body }),
  })
}

/** Deliver the seeded batch into the main lane's daily Session. */
async function deliverMainBatch(base: string): Promise<void> {
  const delivered = await fetch(`${base}${LuopanReport.DELIVERIES_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
    body: JSON.stringify({
      version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
    }),
  })
  expect(delivered.status).toBe(200)
}

/** Build a caller that runs one registered tool as the given Session's Agent, or with no Agent. */
function makeToolCaller(sessionId: string) {
  const agent = { session: { id: SessionId(sessionId) } } as never
  return (name: string, args: Record<string, unknown>, withAgent = true): Promise<ToolExecutionResult> =>
    executeToolFixture(context!, {
      signal: new AbortController().signal,
      callId: ToolCallId(`spec-${name}`),
      name,
      arguments: args,
      ...withAgent ? { agent } : {},
    })
}

/** Concatenate the text blocks of one tool result. */
function toolText(result: ToolExecutionResult): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

/** Read the canonical value of a successful tool result. */
function toolValue<T>(result: ToolExecutionResult): T {
  if (result.isError) throw new Error(`tool failed: ${toolText(result)}`)
  return result.value as T
}

/**
 * Seed five frozen events of the delivered batch and three board rounds around it:
 * `r0` before the batch round, the batch round itself, and a newer round the
 * live board checks compare picks against.
 * @returns the batch round id the events and picks are recorded in.
 */
function seedBoardRounds(): string {
  const db = new DatabaseSync(join(root!, 'compass.db'))
  db.exec(`
    CREATE TABLE products_snapshot (
      run_id TEXT, scope_key TEXT, rank INTEGER, product_id TEXT, product_title TEXT,
      shop_info TEXT, product_url TEXT, image TEXT, price_range TEXT, pay_amount TEXT,
      clicks TEXT, card_order_count TEXT, leaf_category_name TEXT, category_l3_name TEXT,
      category_name TEXT, industry_name TEXT
    );
    CREATE TABLE ranking_event (
      id INTEGER PRIMARY KEY, run_id TEXT, scope_key TEXT, event_type TEXT, product_id TEXT,
      product_title TEXT, shop_info TEXT, product_url TEXT, rank_current INTEGER,
      rank_previous INTEGER, rank_delta INTEGER, image TEXT, pay_amount TEXT, price TEXT,
      leaf_category_name TEXT, category_l3_name TEXT, category_name TEXT, industry_name TEXT
    );
  `)
  const r0 = '2026-09-21T17:00:00+08:00'
  const r1 = RUN_ID
  const r2 = '2026-09-22T09:00:00+08:00'
  const insertEvent = db.prepare("INSERT INTO ranking_event VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, '服饰内衣')")
  insertEvent.run(1, r1, 'video_order_丝巾', 'RANK_UP_100', '1001', '真丝小方巾', '梵奇旗舰店', 'https://example.test/1', 8, 120, 112, '5000~7500', '¥59', '丝巾', '丝巾', '配饰')
  insertEvent.run(2, r1, 'video_order_丝巾', 'RANK_UP_50', '1002', '羊毛披肩丝巾', '普通服饰店', 'https://example.test/2', 15, 70, 55, '2500~5000', '¥79', '丝巾', '丝巾', '配饰')
  insertEvent.run(3, r1, 'video_order_丝巾', 'NEW_ENTRY', '1003', '百搭长丝巾', '普通服饰店2', 'https://example.test/3', 22, null, null, '1000~2500', '¥39', '丝巾', '丝巾', '配饰')
  insertEvent.run(4, r1, 'video_order_帽子', 'RANK_UP_150', '1004', '遮阳渔夫帽', '海风专供店', 'https://example.test/4', 12, 180, 168, '2500~5000', '¥45', '帽子', '帽子', '配饰')
  insertEvent.run(5, r1, 'video_order_腰带', 'NEW_ENTRY', '1005', '复古牛皮腰带', '皮具源头店', 'https://example.test/5', 18, null, null, '1000~2500', '¥68', '腰带', '腰带', '配饰')
  for (const id of [1, 2, 3, 4, 5]) {
    db.prepare('INSERT INTO report_delivery_event VALUES (?, ?)').run(BATCH_ID, id)
  }
  const insertSnap = db.prepare("INSERT INTO products_snapshot VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, '500~750', '50~75', ?, ?, ?, '服饰内衣')")
  insertSnap.run(r0, 'video_order_丝巾', 60, '1001', '真丝小方巾', '梵奇旗舰店', 'https://example.test/1', '¥59', '2500~5000', '丝巾', '丝巾', '配饰')
  insertSnap.run(r1, 'video_order_丝巾', 8, '1001', '真丝小方巾', '梵奇旗舰店', 'https://example.test/1', '¥59', '5000~7500', '丝巾', '丝巾', '配饰')
  insertSnap.run(r1, 'video_order_丝巾', 15, '1002', '羊毛披肩丝巾', '普通服饰店', 'https://example.test/2', '¥79', '2500~5000', '丝巾', '丝巾', '配饰')
  insertSnap.run(r1, 'video_order_丝巾', 22, '1003', '百搭长丝巾', '普通服饰店2', 'https://example.test/3', '¥39', '1000~2500', '丝巾', '丝巾', '配饰')
  insertSnap.run(r1, 'video_order_帽子', 12, '1004', '遮阳渔夫帽', '海风专供店', 'https://example.test/4', '¥45', '2500~5000', '帽子', '帽子', '配饰')
  insertSnap.run(r1, 'video_order_腰带', 18, '1005', '复古牛皮腰带', '皮具源头店', 'https://example.test/5', '¥68', '1000~2500', '腰带', '腰带', '配饰')
  // Newer round r2 after r1: 1001 climbs (#8->#2), 1002 slips (#15->#40),
  // 1003 holds (#22->#21), and 1004 drops off video_order_帽子.
  insertSnap.run(r2, 'video_order_丝巾', 2, '1001', '真丝小方巾', '梵奇旗舰店', 'https://example.test/1', '¥59', '5000~7500', '丝巾', '丝巾', '配饰')
  insertSnap.run(r2, 'video_order_丝巾', 40, '1002', '羊毛披肩丝巾', '普通服饰店', 'https://example.test/2', '¥79', '2500~5000', '丝巾', '丝巾', '配饰')
  insertSnap.run(r2, 'video_order_丝巾', 21, '1003', '百搭长丝巾', '普通服饰店2', 'https://example.test/3', '¥39', '1000~2500', '丝巾', '丝巾', '配饰')
  insertSnap.run(r2, 'video_order_帽子', 1, '9999', '另一款帽子', '新帽店', '', '¥35', '1000~2500', '帽子', '帽子', '配饰')
  db.close()
  return r1
}

describe('luopan report delivery route (real Loader composition)', () => {
  it('uses an unlabelled lane name for its Session title and card label', async () => {
    const app = await boot({ lane: 'custom' })
    const response = await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'custom', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
      }),
    })

    expect(response.status).toBe(200)
    const sessionId = SessionId('luopan-custom-2026-09-22')
    const session = context?.sessions.get(sessionId)
    expect(session?.snapshotEvents().some(event => event.type === 'session/title'
      && event.data.title === 'custom · 2026-09-22')).toBe(true)
    expect(publishedEvents(sessionId)).toMatchObject([{ data: { laneLabel: 'custom' } }])
  })

  it('publishes one card, flushes it, and returns the same id for a repeated batch', async () => {
    const created: unknown[] = []
    const app = await boot({ created })
    const request = () => fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
      }),
    })

    const first = await request()
    expect(first.status).toBe(200)
    await expect(first.json()).resolves.toEqual({
      reportId: '1',
      sessionId: 'luopan-main-2026-09-22',
      url: '/?session=luopan-main-2026-09-22&report=1',
      duplicate: false,
    })
    expect(publishedEvents('luopan-main-2026-09-22')).toMatchObject([{
      type: 'luopan/report-published',
      data: {
        batchId: BATCH_ID,
        reportId: '1',
        lane: 'main',
        laneLabel: '大盘',
        date: '2026-09-22',
        executedAt: RUN_ID,
        runIds: [RUN_ID],
        eventCount: 3,
        categoriesCollected: 4,
        failedCount: 1,
        baselineCount: 2,
        noEventCount: 0,
        l1Counts: { 配饰: 2 },
        includesBacklog: false,
        scopePrefixes: ['video'],
      },
    }])
    const sessionId = SessionId('luopan-main-2026-09-22')
    const session = context?.sessions.get(sessionId)
    expect(session).toBeDefined()
    expect(session?.snapshotEvents().some(event => event.type === 'session/title'
      && event.data.title === '大盘 · 2026-09-22')).toBe(true)
    expect(app.flush).toHaveBeenCalledTimes(1)

    const stored = await context?.sessionPersistence.open(sessionId, 'read')
    if (stored === undefined) throw new Error('report Session was not persisted')
    try {
      expect((await stored.read()).events.some(event => event.type === 'luopan/report-published')).toBe(true)
    } finally {
      await stored.close()
    }

    const repeated = await request()
    expect(repeated.status).toBe(200)
    await expect(repeated.json()).resolves.toMatchObject({ reportId: '1', duplicate: true })
    expect(publishedEvents('luopan-main-2026-09-22')).toHaveLength(1)
    expect(app.flush).toHaveBeenCalledTimes(2)
    expect(created).toHaveLength(1)
  })

  it('resumes a stored report for delivery and report access', async () => {
    const created: unknown[] = []
    const app = await boot({ created, storage: true })
    const deliver = (batchId = BATCH_ID) => fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'main', batchId, user: 'tenant', workspace: '', scopePrefixes: ['video'] }),
    })
    expect((await deliver()).status).toBe(200)
    const db = new DatabaseSync(join(root!, 'compass.db'))
    db.exec(`INSERT INTO report_delivery SELECT 'batch-test-2', lane, run_id, beijing_time, event_count,
      summary_json, dsh_status, dsh_report_id, dsh_session_id, dsh_url, wecom_status FROM report_delivery WHERE batch_id = 'batch-test-1'`)
    db.prepare('INSERT INTO report_delivery_run VALUES (?, ?)').run('batch-test-2', RUN_ID)
    db.close()
    const get = vi.spyOn(context!.sessions, 'get')
    get.mockReturnValueOnce(undefined)
    const second = await deliver('batch-test-2')
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ reportId: '2', duplicate: false })
    expect(publishedEvents('luopan-main-2026-09-22')).toHaveLength(2)
    expect(created).toHaveLength(1)

    get.mockReturnValueOnce(undefined)
    const response = await fetch(`${app.base}${CANDIDATES_LIST_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '2' }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ candidates: [], feedbackReminderDays: 3 })
    expect(created).toHaveLength(1)
    get.mockRestore()
  })

  it('creates and registers a configured workspace directory on the first delivery', async () => {
    const registered: Array<{ path: string; title: string | undefined }> = []
    const created: unknown[] = []
    const workspaceRegistry = {
      get: () => undefined,
      resolveByPath: async () => undefined,
      create: async (path: string, title?: string) => {
        registered.push({ path, title })
        return { id: 'ws-report', path, title: title ?? path, attachSession: async () => {} }
      },
    }
    const app = await boot({ workspaceRegistry, created })
    const workspacePath = join(root!, 'workspaces', '罗盘报告')
    const response = await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: workspacePath, scopePrefixes: ['video'],
      }),
    })

    expect(response.status).toBe(200)
    expect((await stat(workspacePath)).isDirectory()).toBe(true)
    expect(registered).toEqual([{ path: workspacePath, title: '罗盘报告' }])
    expect(created).toEqual([{ sessionId: 'luopan-main-2026-09-22', workspaceId: 'ws-report' }])
  })

  it('reports the failing message when delivery throws inside the tenant', async () => {
    const app = await boot()
    app.flush.mockRejectedValueOnce(new Error('disk full'))
    const response = await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
      }),
    })

    expect(response.status).toBe(500)
    await expect(response.json()).resolves.toEqual({
      error: 'internal delivery failure',
      reason: 'Error: disk full',
    })
  })

  it('enforces the internal token before parsing or opening the report database', async () => {
    const app = await boot()
    const response = await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    })

    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ error: 'unauthorized' })
    expect(context?.sessions.get(SessionId('luopan-main-2026-09-22'))).toBeUndefined()
  })

  it('stores, lists, and removes lane candidates, authorizing every call by report', async () => {
    const app = await boot({ storage: true })
    const delivered = await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
      }),
    })
    expect(delivered.status).toBe(200)
    const post = makeReportPoster(app.base, 'luopan-main-2026-09-22')
    const candidate = {
      productId: '3842026839694508335', scopeKey: 'video_order_配饰', title: '网纱蝴蝶结丝巾', shop: '梵奇烈服配',
      category: '丝巾', url: 'https://example.test/p', image: '', rank: 12, payAmount: '5000~7500', price: '¥21-¥44.8',
    }

    const put = await post(CANDIDATES_PUT_PATH, { candidate })
    expect(put.status).toBe(200)
    await expect(post(CANDIDATES_LIST_PATH, {}).then(response => response.json())).resolves.toMatchObject({
      candidates: [{ ...candidate, lane: 'main', source: { sessionId: 'luopan-main-2026-09-22', reportId: '1', date: '2026-09-22' } }],
    })
    expect((await post(CANDIDATES_PUT_PATH, { candidate: { ...candidate, productId: 'not-an-id' } })).status).toBe(400)
    expect((await post(CANDIDATES_LIST_PATH, { reportId: '2' })).status).toBe(404)

    await expect(post(CANDIDATES_REMOVE_PATH, { productId: candidate.productId }).then(response => response.json()))
      .resolves.toMatchObject({ removed: true })
    await expect(post(CANDIDATES_LIST_PATH, {}).then(response => response.json())).resolves.toMatchObject({ candidates: [] })
  })

  it('serves no candidate routes when the composition has no storage domain, while still serving recommendations', async () => {
    const app = await boot({ tools: true })
    const db = new DatabaseSync(join(root!, 'compass.db'))
    db.exec(`
      CREATE TABLE products_snapshot (run_id TEXT, scope_key TEXT, rank INTEGER);
      CREATE TABLE ranking_event (
        id INTEGER PRIMARY KEY, run_id TEXT, scope_key TEXT, event_type TEXT, product_id TEXT,
        product_title TEXT, shop_info TEXT, product_url TEXT, rank_current INTEGER,
        rank_previous INTEGER, rank_delta INTEGER, image TEXT, pay_amount TEXT, price TEXT,
        leaf_category_name TEXT, category_l3_name TEXT, category_name TEXT, industry_name TEXT
      );
    `)
    db.close()
    const delivered = await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
      }),
    })
    expect(delivered.status).toBe(200)
    const response = await fetch(`${app.base}${CANDIDATES_LIST_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '1' }),
    })
    expect(response.status).toBe(404)

    const meta = await fetch(`${app.base}${REPORT_META_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '1' }),
    })
    expect(meta.status).toBe(200)
    expect(await meta.json()).toMatchObject({ candidatesEnabled: false, laneLabel: '大盘' })

    const recs = await fetch(`${app.base}${REPORT_RECOMMENDATIONS_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '1' }),
    })
    expect(recs.status).toBe(200)
    expect(await recs.json()).toMatchObject({ candidatesEnabled: false, items: [], backups: [], totalEligible: 0 })

    // With a tool registry but no storage domain, only the read of recommendations is offered to the model
    const toolNames = context!.tools.schemas().map(schema => schema.name)
    expect(toolNames).toContain('luopan_recommendations')
    expect(toolNames).not.toContain('luopan_candidates')
    expect(toolNames).not.toContain('luopan_feedback')
    const emptyPicks = await makeToolCaller('luopan-main-2026-09-22')('luopan_recommendations', { reportId: '1' })
    expect(toolText(emptyPicks)).toContain('这份报告没有可推荐的商品。')
    expect(toolText(emptyPicks)).not.toContain('测款库：')
  })

  it('serves the selection tools from the panel data: reads match the routes and conversation writes land in the testing pool', async () => {
    const app = await boot({ storage: true, tools: true })
    const r1 = seedBoardRounds()
    // Two products ranked on the batch round without a frozen event: one has no title and no leaf category
    const db = new DatabaseSync(join(root!, 'compass.db'))
    const insertBoardOnly = db.prepare("INSERT INTO products_snapshot VALUES (?, 'video_order_帽子', ?, ?, ?, '', '', '', ?, '', '', '', ?, '', '配饰', '')")
    insertBoardOnly.run(r1, 30, '2001', '', '¥25', '')
    insertBoardOnly.run(r1, 31, '2002', '榜单上的草帽', '¥29', '帽子')
    db.close()

    // Records the panel wrote before the tools existed: no `via`, one skip without a reason, one off-batch product with full facts
    const legacy = {
      lane: 'main', shop: '', url: '', image: '', payAmount: '', outcome: 'pending',
      addedAt: Date.parse('2026-09-18T12:00:00+08:00'),
      source: { sessionId: 'luopan-main-2026-09-18', reportId: '1', date: '2026-09-18' },
    }
    await mkdir(join(root!, 'storages'), { recursive: true })
    await writeFile(join(root!, 'storages', 'luopan_candidates.json'), `${JSON.stringify({
      unit: { name: 'luopan_candidates', version: 2 },
      global: null,
      tables: {
        candidates: {
          'main:8001': {
            ...legacy, productId: '8001', scopeKey: 'video_order_丝巾', title: '老记录丝巾', category: '丝巾',
            price: '¥19', status: 'picked', note: '老记录',
          },
          'main:8002': {
            ...legacy, productId: '8002', scopeKey: 'video_order_丝巾', title: '老跳过款', category: '丝巾',
            price: '¥19', status: 'dismissed',
          },
          'main:8003': {
            ...legacy, productId: '8003', scopeKey: 'video_order_腰带', title: '老记录腰带', category: '腰带',
            price: '¥88', rank: 40, runId: '2026-09-18T01:00:00+08:00', signal: 'steady_climber',
            cautions: ['flagship_shop'], status: 'dismissed', dismissReason: 'other',
          },
        },
      },
    }, null, 2)}\n`)

    await deliverMainBatch(app.base)
    const sessionId = 'luopan-main-2026-09-22'
    const post = makeReportPoster(app.base, sessionId)
    const call = makeToolCaller(sessionId)
    interface Ranked { items: Array<{ productId: string; adjustedScore: number }>; backups: unknown[] }
    const ranking = (value: Ranked) => value.items.map(item => [item.productId, item.adjustedScore])

    expect(context!.tools.schemas().map(schema => schema.name)).toEqual(
      expect.arrayContaining(['luopan_recommendations', 'luopan_candidates', 'luopan_feedback']),
    )

    // Every call is authorized against the calling Session's own reports
    expect((await call('luopan_recommendations', { reportId: '1' }, false)).isError).toBe(true)
    const foreign = await call('luopan_candidates', { reportId: '9' })
    expect(foreign.isError).toBe(true)
    expect(toolText(foreign)).toContain('当前任务里没有报告 #9')
    expect((await call('luopan_recommendations', { reportId: '1', limit: 0 })).isError).toBe(true)

    // The testing pool before any conversation write
    const poolBefore = toolText(await call('luopan_candidates', { reportId: '1' }))
    expect(poolBefore).toContain('老记录丝巾 [productId=8001]')
    expect(poolBefore).toContain('选入 2026-09-18 →')
    expect(poolBefore).toContain('已到回填时间')
    expect(poolBefore).toContain('面板写入')
    expect(poolBefore).toContain('备注：老记录')
    expect(poolBefore).toContain('当前偏好：无')
    expect(poolBefore).toContain('已跳过 2 款（未列出）')
    const skippedBefore = toolText(await call('luopan_candidates', { reportId: '1', includeDismissed: true }))
    expect(skippedBefore).toContain('老跳过款 [productId=8002] · 直接跳过')

    // Recommendations carry the same ranking the panel route serves
    const panelBefore = await (await post(REPORT_RECOMMENDATIONS_PATH, {})).json() as Ranked
    const picksBefore = await call('luopan_recommendations', { reportId: '1' })
    expect(ranking(toolValue<Ranked>(picksBefore))).toEqual(ranking(panelBefore))
    expect(toolText(picksBefore)).toContain('罗盘推荐选品 · 报告 #1')
    expect(toolText(picksBefore)).toContain('测款库：在测 1 款，待回填 1 款')
    expect(toolText(picksBefore)).toContain('真丝小方巾 [productId=1001]')
    expect(toolText(picksBefore)).toContain('较上轮 +')
    expect(toolText(picksBefore)).toContain('核实：')
    expect(toolText(picksBefore)).not.toContain('备选：')
    const narrowed = await call('luopan_recommendations', { reportId: '1', limit: 2 })
    expect(toolValue<Ranked>(narrowed).items).toHaveLength(2)
    expect(toolValue<Ranked>(narrowed).backups.length).toBeGreaterThan(0)
    expect(toolText(narrowed)).toContain('备选：')

    // Writes are refused for malformed input, missing fields, unknown products, and outcomes on products not picked
    expect((await call('luopan_feedback', { reportId: '1', productId: 'abc', action: 'pick' })).isError).toBe(true)
    expect((await call('luopan_feedback', { reportId: '1', productId: '1004', action: 'pick', note: 'x'.repeat(501) })).isError).toBe(true)
    expect((await call('luopan_feedback', { reportId: '1', productId: '1004', action: 'dismiss' })).isError).toBe(true)
    expect((await call('luopan_feedback', { reportId: '1', productId: '1004', action: 'outcome' })).isError).toBe(true)
    const notPicked = await call('luopan_feedback', { reportId: '1', productId: '1002', action: 'outcome', outcome: 'hit' })
    expect(notPicked.isError).toBe(true)
    expect(toolText(notPicked)).toContain('candidate not found')
    const unknownProduct = await call('luopan_feedback', { reportId: '1', productId: '7777', action: 'pick' })
    expect(unknownProduct.isError).toBe(true)
    expect(toolText(unknownProduct)).toContain('不在报告 #1 的榜单里')

    // A pick resolves its facts from the scored batch, not from the model
    const picked = await call('luopan_feedback', { reportId: '1', productId: '1004', action: 'pick', note: '先测一周' })
    expect(toolText(picked)).toContain('已选入测款库：「遮阳渔夫帽」[productId=1004]')
    expect(toolText(picked)).toContain('现在的状态：在测款库 · 测款结果：待回填')
    const flop = toolText(await call('luopan_feedback', { reportId: '1', productId: '1004', action: 'outcome', outcome: 'no_traffic' }))
    expect(flop).toContain('已回填测款结果：「遮阳渔夫帽」')
    expect(flop).toContain('单轮冲榜款扣 8 分')

    // Skip reasons change the lane preferences exactly as a panel skip does
    const skippedCategory = toolText(await call('luopan_feedback', {
      reportId: '1', productId: '1005', action: 'dismiss', dismissReason: 'category_mismatch',
    }))
    expect(skippedCategory).toContain('已跳过：「复古牛皮腰带」')
    expect(skippedCategory).toContain('跳过原因：品类/风格不做')
    expect(skippedCategory).toContain('降权类目 腰带')
    expect(toolText(await call('luopan_feedback', {
      reportId: '1', productId: '1002', action: 'dismiss', dismissReason: 'shop_unfollowable',
    }))).toContain('屏蔽店铺 普通服饰店')

    // A product ranked on the batch board without an event is found there; an untitled one keeps its id as the title
    expect(toolText(await call('luopan_feedback', {
      reportId: '1', productId: '2001', action: 'dismiss', dismissReason: 'other',
    }))).toContain('已跳过：「2001」')
    expect(toolText(await call('luopan_feedback', { reportId: '1', productId: '2002', action: 'pick' })))
      .toContain('已选入测款库：「榜单上的草帽」')

    // A product outside this batch keeps the facts of its stored record
    expect(toolText(await call('luopan_feedback', { reportId: '1', productId: '8003', action: 'pick' })))
      .toContain('已选入测款库：「老记录腰带」')
    expect(toolText(await call('luopan_feedback', {
      reportId: '1', productId: '8001', action: 'dismiss', dismissReason: 'already_selling',
    }))).toContain('跳过原因：已经在售')

    // A hit boosts its category for the next recommendations
    await call('luopan_feedback', { reportId: '1', productId: '1001', action: 'pick' })
    expect(toolText(await call('luopan_feedback', { reportId: '1', productId: '1001', action: 'outcome', outcome: 'hit' })))
      .toContain('加权类目 丝巾')

    // The panel route lists what the conversation wrote, marked as written from chat
    const listed = await (await post(CANDIDATES_LIST_PATH, {})).json() as {
      candidates: Array<{ productId: string; via?: string; rank?: number; runId?: string; note?: string; outcome: string }>
    }
    const stored = (productId: string) => listed.candidates.find(item => item.productId === productId)
    expect(stored('1004')).toMatchObject({ via: 'chat', rank: 12, runId: r1, note: '先测一周', outcome: 'no_traffic' })
    expect(stored('2002')).toMatchObject({ via: 'chat', rank: 31, runId: r1 })
    expect(stored('8003')).toMatchObject({ via: 'chat', rank: 40 })
    expect(stored('8002')?.via).toBeUndefined()

    // Both surfaces still agree after the writes, and the tool states the preferences now in force
    const panelAfter = await (await post(REPORT_RECOMMENDATIONS_PATH, {})).json() as Ranked
    const picksAfter = await call('luopan_recommendations', { reportId: '1' })
    expect(ranking(toolValue<Ranked>(picksAfter))).toEqual(ranking(panelAfter))
    expect(panelAfter.items.map(item => item.productId)).toEqual(['1003'])
    expect(toolText(picksAfter)).toContain('类目加权')
    expect(toolText(picksAfter)).toContain('屏蔽店铺 普通服饰店')

    const poolAfter = toolText(await call('luopan_candidates', { reportId: '1', includeDismissed: true }))
    expect(poolAfter).toContain('真丝小方巾 [productId=1001]')
    expect(poolAfter).toContain('选入 #8 · 2026-09-22 → 现 #2 仍在爬升')
    expect(poolAfter).toContain('测款结果：起量出单')
    expect(poolAfter).toContain('对话写入')
    expect(poolAfter).toContain('· 品牌/专供跟不了')
  })

  it('serves report meta/events/board/recommendations, two-stage feedback, preferences, live board checks, and v1 storage compatibility', async () => {
    const app = await boot({ storage: true })
    const r1 = seedBoardRounds()

    // Seed a v1 luopan_candidates.json file BEFORE opening the domain to cover v1 -> v2 compatibility.
    await mkdir(join(root!, 'storages'), { recursive: true })
    await writeFile(join(root!, 'storages', 'luopan_candidates.json'), `${JSON.stringify({
      unit: { name: 'luopan_candidates', version: 1 },
      global: null,
      tables: {
        candidates: {
          'main:1003': {
            lane: 'main',
            productId: '1003',
            scopeKey: 'video_order_丝巾',
            title: '百搭长丝巾',
            shop: '普通服饰店2',
            category: '丝巾',
            url: 'https://example.test/3',
            image: '',
            rank: 22,
            payAmount: '1000~2500',
            price: '¥39',
            // Picked when its source report was read, before the r0..r2 rounds below
            addedAt: Date.parse('2026-09-18T12:00:00+08:00'),
            source: { sessionId: 'luopan-main-2026-09-18', reportId: '1', date: '2026-09-18' },
          },
        },
      },
    }, null, 2)}\n`)

    const delivered = await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
      }),
    })
    expect(delivered.status).toBe(200)
    const sessionId = 'luopan-main-2026-09-22'
    const post = makeReportPoster(app.base, sessionId)

    // Verify luopanReportAccess provider
    await expect(context!.luopanReportAccess.resolve(SessionId(sessionId), '1')).resolves.toEqual({
      batchId: BATCH_ID,
      runIds: [RUN_ID],
      scopePrefixes: ['video_order'],
    })

    // Meta, events, board routes
    const meta: unknown = await (await post(REPORT_META_PATH, {})).json()
    expect(meta).toMatchObject({
      candidatesEnabled: true,
      scopes: ['video_order_丝巾', 'video_order_帽子', 'video_order_腰带'],
    })
    const eventsPage1: unknown = await (await post(REPORT_EVENTS_PATH, {
      sort: 'rank', runId: RUN_ID, scopeKey: 'video_order_丝巾', eventType: 'RANK_UP_100', category: '丝巾', search: '方巾', limit: 1, cursor: '0',
    })).json()
    expect(eventsPage1).toMatchObject({ total: 1, nextCursor: null })
    const eventsPaged: unknown = await (await post(REPORT_EVENTS_PATH, { limit: 2 })).json()
    expect(eventsPaged).toMatchObject({ total: 5, nextCursor: '2' })
    expect((await post(REPORT_EVENTS_PATH, { scopeKey: 'card_order_bad' })).status).toBe(400)
    expect((await post(REPORT_EVENTS_PATH, { runId: 'bad-run' })).status).toBe(400)

    const boardPage: unknown = await (await post(REPORT_BOARD_PATH, {
      scopeKey: 'video_order_丝巾', category: '丝巾', search: '丝巾', limit: 1, cursor: '0',
    })).json()
    expect(boardPage).toMatchObject({ total: 2, nextCursor: '1', runId: RUN_ID })
    const boardAll: unknown = await (await post(REPORT_BOARD_PATH, {})).json()
    expect(boardAll).toMatchObject({ total: 5, nextCursor: null, runId: RUN_ID })
    expect((await post(REPORT_BOARD_PATH, { scopeKey: 'card_order_bad' })).status).toBe(400)

    // v1 candidate '1003' loaded with status='picked', outcome='pending', followUpDue=true, and holding live status!
    const initialList = await (await post(CANDIDATES_LIST_PATH, {})).json() as {
      candidates: Array<{
        productId: string
        status: string
        outcome: string
        followUpDue?: boolean
        liveCheck?: { status: string; latestRank?: number }
      }>
    }
    expect(initialList.candidates).toMatchObject([{
      productId: '1003',
      status: 'picked',
      outcome: 'pending',
      followUpDue: true,
      liveCheck: { status: 'holding', latestRank: 21 },
    }])

    // Recommendations exclude already-picked '1003' and diversify categories (limit=3, cap=2)
    expect((await post(REPORT_RECOMMENDATIONS_PATH, { limit: 0 })).status).toBe(400)
    const rec1 = await (await post(REPORT_RECOMMENDATIONS_PATH, { limit: 3 })).json() as {
      items: Array<{ productId: string }>
      backups: Array<{ productId: string }>
      pickedCount: number
      dueFollowUpCount: number
    }
    expect(rec1.items.map(item => item.productId)).not.toContain('1003')
    expect(rec1.pickedCount).toBe(1)
    expect(rec1.dueFollowUpCount).toBe(1)

    // Stage 1: Dismiss '1004' with shop_unfollowable -> mutes '海风专供店'
    const skipShop: unknown = await (await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '1004', scopeKey: 'video_order_帽子', title: '遮阳渔夫帽', shop: '海风专供店',
        category: '帽子', url: '', image: '', rank: 12, runId: r1, payAmount: '2500~5000', price: '¥45',
        status: 'dismissed', dismissReason: 'shop_unfollowable',
      },
    })).json()
    expect(skipShop).toMatchObject({
      candidate: { status: 'dismissed', dismissReason: 'shop_unfollowable' },
      preferences: { mutedShops: ['海风专供店'], dismissedCount: 1 },
    })

    // Dismiss '1005' with category_mismatch -> down-weights '腰带'
    const skipCat: unknown = await (await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '1005', scopeKey: 'video_order_腰带', title: '复古牛皮腰带', shop: '皮具源头店',
        category: '腰带', url: '', image: '', rank: 18, runId: r1, payAmount: '1000~2500', price: '¥68',
        status: 'dismissed', dismissReason: 'category_mismatch',
      },
    })).json()
    expect(skipCat).toMatchObject({
      preferences: { mutedShops: ['海风专供店'], downweightedCategories: ['腰带'], dismissedCount: 2 },
    })

    // Pick '1001' (climbs to #2 -> still_climbing), '1002' (slips to #40 -> slipping), and re-pick '1004' (dropped off board!)
    const pick1: unknown = await (await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '1001', scopeKey: 'video_order_丝巾', title: '真丝小方巾', shop: '梵奇旗舰店',
        category: '丝巾', url: '', image: '', rank: 8, runId: r1, payAmount: '5000~7500', price: '¥59',
        signal: 'surging_dark_horse', cautions: ['single_round_spike'],
      },
    })).json()
    expect(pick1).toMatchObject({
      candidate: { status: 'picked', outcome: 'pending', liveCheck: { status: 'still_climbing', latestRank: 2, rankDeltaFromPick: 6 } },
    })
    // Re-putting an already picked item preserves addedAt and updates outcome if supplied
    const pick2: unknown = await (await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '1002', scopeKey: 'video_order_丝巾', title: '羊毛披肩丝巾', shop: '普通服饰店',
        category: '丝巾', url: '', image: '', rank: 15, runId: r1, payAmount: '2500~5000', price: '¥79',
        outcome: 'hit', note: '出单快',
      },
    })).json()
    expect(pick2).toMatchObject({
      candidate: { outcome: 'hit', note: '出单快', liveCheck: { status: 'slipping', latestRank: 40, rankDeltaFromPick: -25 } },
      preferences: { boostedCategories: ['丝巾'] },
    })
    // Re-putting '1002' without outcome keeps existing outcome='hit'
    const pick2Repeat: unknown = await (await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '1002', scopeKey: 'video_order_丝巾', title: '羊毛披肩丝巾', shop: '普通服饰店',
        category: '丝巾', url: '', image: '', rank: 15, payAmount: '2500~5000', price: '¥79',
      },
    })).json()
    expect(pick2Repeat).toMatchObject({ candidate: { outcome: 'hit', note: '出单快' } })

    const repickDropped: unknown = await (await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '1004', scopeKey: 'video_order_帽子', title: '遮阳渔夫帽', shop: '海风专供店',
        category: '帽子', url: '', image: '', rank: 12, runId: r1, payAmount: '2500~5000', price: '¥45',
        status: 'picked', signal: 'surging_dark_horse', cautions: ['single_round_spike'],
      },
    })).json()
    expect(repickDropped).toMatchObject({
      candidate: { status: 'picked', liveCheck: { status: 'dropped' } },
    })

    // Stage 2: Outcome updates & spike penalty
    expect((await post(CANDIDATES_OUTCOME_PATH, { productId: 'bad', outcome: 'hit' })).status).toBe(400)
    expect((await post(CANDIDATES_OUTCOME_PATH, { productId: '1005', outcome: 'hit' })).status).toBe(404)
    expect((await post(CANDIDATES_OUTCOME_PATH, { productId: '1001', outcome: 'hit' })).status).toBe(200)
    const outcomeFlop: unknown = await (await post(CANDIDATES_OUTCOME_PATH, {
      productId: '1004', outcome: 'no_traffic', note: '无曝光',
    })).json()
    expect(outcomeFlop).toMatchObject({
      candidate: { outcome: 'no_traffic', note: '无曝光', liveCheck: { status: 'dropped' } },
      preferences: { spikePenalty: 8 },
    })
    // Updating outcome without note preserves existing note
    const outcomeKeepNote: unknown = await (await post(CANDIDATES_OUTCOME_PATH, {
      productId: '1004', outcome: 'clicks_no_orders',
    })).json()
    expect(outcomeKeepNote).toMatchObject({
      candidate: { outcome: 'clicks_no_orders', note: '无曝光' },
      preferences: { spikePenalty: 0 },
    })

    // Preferences route: unmute one shop, restore one category, and reset
    expect((await post(CANDIDATES_PREFERENCES_PATH, { reset: 'invalid' })).status).toBe(400)
    const unmuted: unknown = await (await post(CANDIDATES_PREFERENCES_PATH, { unmuteShop: '海风专供店' })).json()
    expect(unmuted).toMatchObject({ preferences: { mutedShops: [], downweightedCategories: ['腰带'] } })
    const restored: unknown = await (await post(CANDIDATES_PREFERENCES_PATH, { restoreCategory: '腰带' })).json()
    expect(restored).toMatchObject({ preferences: { mutedShops: [], downweightedCategories: [] } })
    // Calling preferences update when preference record is already deleted is a safe no-op
    expect((await (await post(CANDIDATES_PREFERENCES_PATH, { unmuteShop: '不存在' })).json()))
      .toMatchObject({ preferences: { mutedShops: [] } })

    // Re-add a preference then test full reset: true
    await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '1005', scopeKey: 'video_order_腰带', title: '复古牛皮腰带', shop: '皮具源头店',
        category: '腰带', url: '', image: '', payAmount: '', price: '¥68',
        status: 'dismissed', dismissReason: 'shop_unfollowable',
      },
    })
    const afterReset: unknown = await (await post(CANDIDATES_PREFERENCES_PATH, { reset: true })).json()
    expect(afterReset).toMatchObject({ preferences: { mutedShops: [], downweightedCategories: [] } })

    // Dismiss without shop/category side effects (other reason)
    const skipOther = await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '1005', scopeKey: 'video_order_腰带', title: '复古牛皮腰带', shop: '皮具源头店',
        category: '腰带', url: '', image: '', payAmount: '', price: '¥68',
        status: 'dismissed',
      },
    })
    expect(skipOther.status).toBe(200)
    const finalList = await (await post(CANDIDATES_LIST_PATH, {})).json() as { candidates: Array<{ status: string }> }
    expect(finalList.candidates.some(item => item.status === 'dismissed')).toBe(true)
    expect((await post(CANDIDATES_REMOVE_PATH, { productId: 'bad-id' })).status).toBe(400)

    // Two skips sent at once both land: lane writes are serialized, so neither muted shop is lost
    const concurrentSkip = (productId: string, shop: string) => post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId, scopeKey: 'video_order_腰带', title: `并发跳过${productId}`, shop,
        category: '腰带', url: '', image: '', payAmount: '', price: '¥68',
        status: 'dismissed', dismissReason: 'shop_unfollowable',
      },
    })
    const [skipA, skipB] = await Promise.all([concurrentSkip('7001', '并发店A'), concurrentSkip('7002', '并发店B')])
    expect([skipA.status, skipB.status]).toEqual([200, 200])
    const afterConcurrent = await (await post(CANDIDATES_LIST_PATH, {})).json() as { preferences: { mutedShops: string[] } }
    expect([...afterConcurrent.preferences.mutedShops].sort()).toEqual(['并发店A', '并发店B'])
  })
})

describe('luopan-report config, HTTP guards, and pure ranking helpers', () => {
  it('validates resolveConfig tunables loudly', () => {
    expect(LuopanReport.resolveConfig({})).toMatchObject({
      recommendationLimit: 8,
      recommendationHistoryRounds: 5,
      recommendationCategoryCap: 2,
      surgeDeltaThreshold: 50,
      lowPriceCautionMax: 15,
      highPriceCautionMin: 199,
      ultraLowPriceMax: 9.9,
      dismissCooldownDays: 7,
      feedbackReminderDays: 3,
    })
    expect(() => LuopanReport.resolveConfig({ recommendationLimit: 0 })).toThrow('recommendationLimit')
    expect(() => LuopanReport.resolveConfig({ recommendationHistoryRounds: 0 })).toThrow('recommendationHistoryRounds')
    expect(() => LuopanReport.resolveConfig({ recommendationCategoryCap: 0 })).toThrow('recommendationCategoryCap')
    expect(() => LuopanReport.resolveConfig({ surgeDeltaThreshold: 0 })).toThrow('surgeDeltaThreshold')
    expect(() => LuopanReport.resolveConfig({ lowPriceCautionMax: -1 })).toThrow('lowPriceCautionMax')
    expect(() => LuopanReport.resolveConfig({ lowPriceCautionMax: 100, highPriceCautionMin: 50 })).toThrow('lowPriceCautionMax')
    expect(() => LuopanReport.resolveConfig({ ultraLowPriceMax: -1 })).toThrow('ultraLowPriceMax')
    expect(() => LuopanReport.resolveConfig({ dismissCooldownDays: -1 })).toThrow('dismissCooldownDays')
    expect(() => LuopanReport.resolveConfig({ feedbackReminderDays: -1 })).toThrow('feedbackReminderDays')
  })

  it('ranks tenant recommendations with boosts, down-weights, spike penalties, category caps, and fallbacks', () => {
    const baseItem = {
      scopeKey: 'video_acc_丝巾',
      runId: RUN_ID,
      title: '商品',
      shop: '店铺A',
      url: '',
      image: '',
      price: '¥59',
      payAmount: '1000~2500',
      clicks: '',
      cardOrderCount: '',
      leafCategory: '丝巾',
      category: '配饰',
      industry: '服饰',
      rankCurrent: 10,
      recentRanks: [{ runId: RUN_ID, label: '2026-09-22 01:00', rank: 10 }],
      consecutiveRounds: 2,
      signal: 'steady_climber' as const,
      cautions: [] as Array<'single_round_spike'>,
      baseScore: 70,
    }
    const raw = [
      { ...baseItem, productId: '1', shop: '被屏蔽店', baseScore: 95 },
      { ...baseItem, productId: '2', baseScore: 90 },
      { ...baseItem, productId: '3', baseScore: 85, rankCurrent: 12 },
      { ...baseItem, productId: '4', baseScore: 80, rankCurrent: 15 },
      { ...baseItem, productId: '5', leafCategory: '', category: '腰带', baseScore: 78, cautions: ['single_round_spike' as const] },
      { ...baseItem, productId: '6', leafCategory: '', category: '', scopeKey: 'video_acc_其他', baseScore: 60, rankCurrent: 20 },
      { ...baseItem, productId: '7', leafCategory: '', category: '', scopeKey: 'video_acc_其他', baseScore: 60, rankCurrent: 20 },
      { ...baseItem, productId: '8', leafCategory: '', category: '', scopeKey: 'video_acc_其他', baseScore: 60, rankCurrent: 30 },
      { ...baseItem, productId: '9', baseScore: 99 },
    ]
    const ranked = rankRecommendationsForTenant(raw, {
      candidatesEnabled: true,
      excludedIds: new Set(['9']),
      pickedCount: 1,
      pendingFollowUpCount: 0,
      dueFollowUpCount: 0,
      preferences: {
        mutedShops: ['被屏蔽店'],
        downweightedCategories: ['腰带'],
        boostedCategories: ['丝巾'],
        spikePenalty: 16,
        dismissedCount: 1,
      },
    }, 4, 2)

    expect(ranked.totalEligible).toBe(7)
    // '2' and '3' take the 2 '丝巾' slots (boosted), '6' and '7' take the 2 '其他' slots, while '4' ('丝巾' 3rd) goes to backups!
    expect(ranked.items.map(item => [item.productId, item.categoryAdjustment])).toEqual([
      ['2', 'boosted'],
      ['3', 'boosted'],
      ['6', undefined],
      ['7', undefined],
    ])
    expect(ranked.backups.map(item => item.productId)).toEqual(['4', '8', '5'])
    expect(ranked.backups.find(item => item.productId === '5')).toMatchObject({
      categoryAdjustment: 'downweighted',
      adjustedScore: 44,
    })

    // Single-category fallback fills remaining slots from deferred when fewer categories exist
    const singleCat = rankRecommendationsForTenant([
      { ...baseItem, productId: 'a', baseScore: 80 },
      { ...baseItem, productId: 'b', baseScore: 75 },
      { ...baseItem, productId: 'c', baseScore: 70 },
    ], emptyLaneFeedbackState(), 3, 1)
    expect(singleCat.items.map(item => item.productId)).toEqual(['a', 'b', 'c'])
    expect(singleCat.backups).toEqual([])

    expect(toCandidateLiveCheck(undefined)).toEqual({ status: 'awaiting_next_round' })
    expect(toCandidateLiveCheck({ productId: '1', scopeKey: 's', state: 'on_board' })).toEqual({ status: 'holding' })
    expect(toCandidateLiveCheck({
      productId: '1', scopeKey: 's', state: 'on_board', rankDeltaFromPick: 5,
    })).toEqual({ status: 'still_climbing', rankDeltaFromPick: 5 })
    expect(toCandidateLiveCheck({
      productId: '1', scopeKey: 's', state: 'on_board', rankDeltaFromPick: -15,
    })).toEqual({ status: 'slipping', rankDeltaFromPick: -15 })
    expect(toCandidateLiveCheck({ productId: '1', scopeKey: 's', state: 'dropped' })).toEqual({ status: 'dropped' })
    expect(toCandidateLiveCheck({
      productId: '1', scopeKey: 's', state: 'same_round', latestRunId: 'r', latestLabel: 'l', latestRank: 5, rankDeltaFromPick: 0,
    })).toMatchObject({ status: 'awaiting_next_round', latestRank: 5 })
  })

  it('covers candidate/preference limits, cooldown expiry, workspace resolution, and projection/session error branches', async () => {
    // 1. Test projection registration rejection + disposal before resolution
    const warn = vi.fn()
    const failCtx = new Context()
    failCtx.logger.warn = warn
    let rejectReg!: (reason: unknown) => void
    const regPromise = new Promise<never>((_res, rej) => { rejectReg = rej })
    failCtx.provide('webServer', { register: () => () => {} } as never)
    failCtx.provide('connection', { requestRejection: () => undefined } as never)
    failCtx.provide('sessionController', {} as never)
    failCtx.provide('sessions', {} as never)
    failCtx.provide('workspaceRegistry', {} as never)
    failCtx.provide('sessionProjections', { register: () => regPromise } as never)
    failCtx.provide('sessionPersistence', {} as never)
    const fiber1 = await failCtx.plugin(LuopanReport, { dbPath: '/tmp/unused.db', tokenFile: '/tmp/unused-token' })
    rejectReg(new Error('projection boom'))
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('projection boom'))
    await fiber1.dispose()

    // Also test handle resolving AFTER fiber disposal (`if (live)` false branch)
    const lateCtx = new Context()
    let resolveReg!: (value: unknown) => void
    const latePromise = new Promise((res) => { resolveReg = res })
    lateCtx.provide('webServer', { register: () => () => {} } as never)
    lateCtx.provide('connection', { requestRejection: () => undefined } as never)
    lateCtx.provide('sessionController', {} as never)
    lateCtx.provide('sessions', {} as never)
    lateCtx.provide('workspaceRegistry', {} as never)
    lateCtx.provide('sessionProjections', { register: () => latePromise } as never)
    lateCtx.provide('sessionPersistence', {} as never)
    const fiber2 = await lateCtx.plugin(LuopanReport, { dbPath: '/tmp/unused.db', tokenFile: '/tmp/unused-token' })
    await fiber2.dispose()
    resolveReg({ stateOf: () => ({ reports: [] }) })
    await new Promise(resolve => setTimeout(resolve, 10))

    // 2. Real composition with custom lane, pre-registered workspace id, 500 candidates cap, 200 preferences cap, and session errors
    const existingWs = { id: 'ws-known', path: '/tmp/ws', title: 'ws', attachSession: async () => {} }
    const app = await boot({
      lane: 'custom',
      storage: true,
      workspaceRegistry: { get: (id: string) => (id === 'ws-known' ? existingWs : undefined), resolveByPath: async () => existingWs },
    })
    const dbPath = join(root!, 'compass.db')
    const db = new DatabaseSync(dbPath)
    db.exec(`
      CREATE TABLE products_snapshot (
        run_id TEXT, scope_key TEXT, rank INTEGER, product_id TEXT, product_title TEXT,
        shop_info TEXT, product_url TEXT, image TEXT, price_range TEXT, pay_amount TEXT,
        clicks TEXT, card_order_count TEXT, leaf_category_name TEXT, category_l3_name TEXT,
        category_name TEXT, industry_name TEXT
      );
      CREATE TABLE ranking_event (
        id INTEGER PRIMARY KEY, run_id TEXT, scope_key TEXT, event_type TEXT, product_id TEXT,
        product_title TEXT, shop_info TEXT, product_url TEXT, rank_current INTEGER,
        rank_previous INTEGER, rank_delta INTEGER, image TEXT, pay_amount TEXT, price TEXT,
        leaf_category_name TEXT, category_l3_name TEXT, category_name TEXT, industry_name TEXT
      );
    `)
    db.close()

    // Seed 499 candidates (including a non-spike flop + legacy old dismissed without dismissedAt) and 200 muted shops
    await mkdir(join(root!, 'storages'), { recursive: true })
    const seededCandidates: Record<string, object> = {}
    for (let i = 1; i <= 498; i++) {
      const pid = String(20_000 + i)
      seededCandidates[`custom:${pid}`] = {
        lane: 'custom',
        productId: pid,
        scopeKey: 'video_order_配饰',
        title: `候选${String(i)}`,
        shop: '',
        category: '配饰',
        url: '',
        image: '',
        payAmount: '',
        price: '¥20',
        status: i === 1 ? 'dismissed' : 'picked',
        outcome: i === 2 ? 'no_traffic' : 'pending',
        ...(i === 2 ? { signal: 'steady_climber' } : {}),
        addedAt: Date.now() - 10 * 86_400_000,
        source: { sessionId: 'luopan-custom-2026-09-10', reportId: '1', date: '2026-09-10' },
      }
    }
    const seededShops = Array.from({ length: 200 }, (_, i) => `店铺${String(i)}`)
    await writeFile(join(root!, 'storages', 'luopan_candidates.json'), `${JSON.stringify({
      unit: { name: 'luopan_candidates', version: 2 },
      global: null,
      tables: {
        candidates: seededCandidates,
        preferences: {
          custom: {
            lane: 'custom',
            mutedShops: seededShops,
            downweightedCategories: [],
            updatedAt: Date.now(),
          },
        },
      },
    })}\n`)

    // Deliver with workspace by id AND workspace by path (resolveByPath hit)
    const deliver = (workspace: string, batchId = BATCH_ID) => fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'custom', batchId, user: 'u', workspace, scopePrefixes: ['video'] }),
    })
    expect((await deliver('ws-known')).status).toBe(200)
    const sessionId = 'luopan-custom-2026-09-22'
    // Duplicate event appended directly to session is ignored by projection apply
    const liveSession = context!.sessions.get(SessionId(sessionId))!
    liveSession.append('luopan/report-published', {
      batchId: BATCH_ID, reportId: '1', lane: 'custom', laneLabel: 'custom', date: '2026-09-22',
      executedAt: RUN_ID, runIds: [RUN_ID], eventCount: 0, categoriesCollected: 0, failedCount: 0,
      baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false, scopePrefixes: ['video'],
    })

    const db2 = new DatabaseSync(dbPath)
    db2.prepare('INSERT INTO report_delivery VALUES (\'batch-path\', \'custom\', ?, ?, 0, \'{"scope_prefix":"video_order"}\', \'pending\', \'\', \'\', \'\', \'pending\')').run(RUN_ID, RUN_ID)
    db2.close()
    expect((await deliver(join(root!, 'existing-ws'), 'batch-path')).status).toBe(200)

    const post = makeReportPoster(app.base, sessionId)

    // Custom lane meta + whitespace filter on events
    expect(await (await post(REPORT_META_PATH, {})).json()).toMatchObject({ laneLabel: 'custom' })
    expect((await post(REPORT_EVENTS_PATH, { search: '   ' })).status).toBe(200)

    // 499th candidate: dismiss with duplicate shop (no-op on mutedShops) then new shop (triggers >200 slice)
    expect((await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '99001', scopeKey: 'video_order_配饰', title: '重复店铺款', shop: '店铺0',
        category: '配饰', url: '', image: '', payAmount: '', price: '¥20',
        status: 'dismissed', dismissReason: 'shop_unfollowable',
      },
    })).status).toBe(200)
    // Updating existing 99001 with a 201st shop caps mutedShops at 200
    const put201 = await (await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '99001', scopeKey: 'video_order_配饰', title: '新店铺款', shop: '新超限店铺',
        category: '配饰', url: '', image: '', payAmount: '', price: '¥20',
        status: 'dismissed', dismissReason: 'shop_unfollowable',
      },
    })).json() as { preferences: { mutedShops: string[] } }
    expect(put201.preferences.mutedShops).toHaveLength(200)
    expect(put201.preferences.mutedShops.at(-1)).toBe('新超限店铺')
    // Unmuting one shop while 199 remain writes updated preferences (not delete)
    const afterUnmuteOne = await (await post(CANDIDATES_PREFERENCES_PATH, { unmuteShop: '新超限店铺' })).json() as {
      preferences: { mutedShops: string[] }
    }
    expect(afterUnmuteOne.preferences.mutedShops).toHaveLength(199)

    // 500th candidate succeeds; the 501st evicts the seeded skip whose cooldown lapsed (20001)
    expect((await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '99002', scopeKey: 'video_order_配饰', title: '第500款', shop: '',
        category: '配饰', url: '', image: '', payAmount: '', price: '¥20',
      },
    })).status).toBe(200)
    expect((await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '99003', scopeKey: 'video_order_配饰', title: '超限第501款', shop: '',
        category: '配饰', url: '', image: '', payAmount: '', price: '¥20',
      },
    })).status).toBe(200)
    const afterEvict = await (await post(CANDIDATES_LIST_PATH, {})).json() as { candidates: Array<{ productId: string }> }
    expect(afterEvict.candidates).toHaveLength(500)
    expect(afterEvict.candidates.some(item => item.productId === '20001')).toBe(false)
    // Only picks and an in-cooldown skip (99001) remain, so the next new entry is refused
    expect((await post(CANDIDATES_PUT_PATH, {
      candidate: {
        productId: '99004', scopeKey: 'video_order_配饰', title: '超限第502款', shop: '',
        category: '配饰', url: '', image: '', payAmount: '', price: '¥20',
      },
    })).status).toBe(409)

    // Out-of-scope or deleted batch in authorizeReportAccess returns 404
    const db3 = new DatabaseSync(dbPath)
    db3.prepare('UPDATE report_delivery SET summary_json = \'{"scope_prefix":"card_order"}\' WHERE batch_id = ?').run('batch-path')
    db3.close()
    expect((await post(REPORT_META_PATH, { reportId: '2' })).status).toBe(404)
    const db4 = new DatabaseSync(dbPath)
    db4.prepare('DELETE FROM report_delivery WHERE batch_id = ?').run('batch-path')
    db4.close()
    expect((await post(REPORT_META_PATH, { reportId: '2' })).status).toBe(404)

    // Session controller failure branches (resolveAgent returning { error }, create mismatch 502, unavailable session 502)
    const getSpy = vi.spyOn(context!.sessions, 'get')
    const ctrl = context!.get('sessionController') as {
      resolveAgent: (sid: string) => Promise<unknown>
      create: (req: { sessionId: string }) => Promise<{ sessionId: unknown }>
    }
    getSpy.mockReturnValueOnce(undefined)
    const origResolve = ctrl.resolveAgent
    ctrl.resolveAgent = async () => ({ error: new Error('resume failed') })
    expect((await post(REPORT_META_PATH, {})).status).toBe(500)
    getSpy.mockReturnValueOnce(undefined)
    expect((await deliver('')).status).toBe(500)
    ctrl.resolveAgent = origResolve
    getSpy.mockRestore()

    const db5 = new DatabaseSync(dbPath)
    db5.prepare('INSERT INTO report_delivery VALUES (\'batch-d1\', \'custom\', \'2026-09-23T01:00:00+08:00\', \'2026-09-23T01:00:00+08:00\', 0, \'{"scope_prefix":"video_order"}\', \'pending\', \'\', \'\', \'\', \'pending\')').run()
    db5.prepare('INSERT INTO report_delivery VALUES (\'batch-d2\', \'custom\', \'2026-09-24T01:00:00+08:00\', \'2026-09-24T01:00:00+08:00\', 0, \'{"scope_prefix":"video_order"}\', \'pending\', \'\', \'\', \'\', \'pending\')').run()
    db5.close()
    const origCreate = ctrl.create
    ctrl.create = async () => ({ sessionId: SessionId('wrong-id') })
    expect((await deliver('', 'batch-d1')).status).toBe(502)
    ctrl.create = async req => ({ sessionId: SessionId(req.sessionId) })
    expect((await deliver('', 'batch-d2')).status).toBe(502)
    ctrl.create = origCreate
  })

  it('covers delivery and report HTTP guard branches, projection reader fallback, and domain limits', async () => {
    const bareCtx = new Context()
    const fakeSession = { id: SessionId('s') } as never
    expect(luopanReportsOf(bareCtx, fakeSession)).toEqual([])
    setLuopanReportProjection(bareCtx, undefined)

    let rejectCode: number | undefined
    const app = await boot({ storage: true, requestRejection: () => rejectCode })

    // Delivery method 405, missing token 404, oversized 413, bad JSON/fields 400, missing batch 404, lane 400, scope 403, workspace 400
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, { method: 'GET' })).status).toBe(405)
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN }, body: 'x'.repeat(17_000),
    })).status).toBe(413)
    for (const badBody of [
      '{',
      '[]',
      JSON.stringify({ version: 2 }),
      JSON.stringify({ version: 1, lane: 'BAD_LANE' }),
      JSON.stringify({ version: 1, lane: 'main', batchId: 'bad id' }),
      JSON.stringify({ version: 1, lane: 'main', batchId: 'b', user: 1 }),
      JSON.stringify({ version: 1, lane: 'main', batchId: 'b', user: 'u', workspace: 1 }),
      JSON.stringify({ version: 1, lane: 'main', batchId: 'b', user: 'u', workspace: '', scopePrefixes: [1] }),
    ]) {
      expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
        method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN }, body: badBody,
      })).status).toBe(400)
    }
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'main', batchId: 'absent', user: 'u', workspace: '', scopePrefixes: ['video'] }),
    })).status).toBe(404)
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'acc', batchId: BATCH_ID, user: 'u', workspace: '', scopePrefixes: ['video'] }),
    })).status).toBe(400)
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'main', batchId: BATCH_ID, user: 'u', workspace: '', scopePrefixes: ['card_order'] }),
    })).status).toBe(403)
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'main', batchId: BATCH_ID, user: 'u', workspace: 'relative-unknown', scopePrefixes: ['video'] }),
    })).status).toBe(400)

    // Bad timestamp batch & empty-runIds batch
    const db = new DatabaseSync(join(root!, 'compass.db'))
    db.prepare('INSERT INTO report_delivery VALUES (\'batch-bad-ts\', \'main\', \'bad\', \'not-a-date\', 0, \'{"scope_prefix":"video"}\', \'pending\', \'\', \'\', \'\', \'pending\')').run()
    db.prepare('INSERT INTO report_delivery VALUES (\'batch-no-runs\', \'main\', ?, ?, 0, \'{"scope_prefix":"video"}\', \'pending\', \'\', \'\', \'\', \'pending\')').run(RUN_ID, RUN_ID)
    db.close()
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'main', batchId: 'batch-bad-ts', user: 'u', workspace: '', scopePrefixes: ['video'] }),
    })).status).toBe(400)
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'main', batchId: 'batch-no-runs', user: 'u', workspace: '', scopePrefixes: ['video'] }),
    })).status).toBe(200)

    // Board route with empty runIds returns empty rows cleanly
    const emptyBoard = await fetch(`${app.base}${REPORT_BOARD_PATH}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '1' }),
    })
    expect(await emptyBoard.json()).toEqual({ rows: [], total: 0, nextCursor: null, runId: '' })

    // Report data serve() guards: 405, rejection 403, 413, bad JSON 400, missing coordinates 400, bad sessionId 404, absent 404, 500
    expect((await fetch(`${app.base}${REPORT_META_PATH}`, { method: 'GET' })).status).toBe(405)
    rejectCode = 403
    expect((await fetch(`${app.base}${REPORT_META_PATH}`, { method: 'POST', body: '{}' })).status).toBe(403)
    rejectCode = undefined
    expect((await fetch(`${app.base}${REPORT_META_PATH}`, { method: 'POST', body: 'x'.repeat(17_000) })).status).toBe(413)
    expect((await fetch(`${app.base}${REPORT_META_PATH}`, { method: 'POST', body: '{' })).status).toBe(400)
    expect((await fetch(`${app.base}${REPORT_META_PATH}`, { method: 'POST', body: '[]' })).status).toBe(400)
    expect((await fetch(`${app.base}${REPORT_META_PATH}`, { method: 'POST', body: '{}' })).status).toBe(400)
    expect((await fetch(`${app.base}${REPORT_META_PATH}`, {
      method: 'POST', body: JSON.stringify({ sessionId: 'bad id', reportId: '1' }),
    })).status).toBe(404)
    expect((await fetch(`${app.base}${REPORT_META_PATH}`, {
      method: 'POST', body: JSON.stringify({ sessionId: 'luopan-main-2099-01-01', reportId: '1' }),
    })).status).toBe(404)

    // Failed domain open is not cached and surfaces 500 via serve()
    const openSpy = vi.spyOn(context!.storageDomain, 'open').mockRejectedValueOnce(new Error('io transient'))
    expect((await fetch(`${app.base}${CANDIDATES_LIST_PATH}`, {
      method: 'POST', body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '1' }),
    })).status).toBe(500)
    openSpy.mockRestore()
    expect((await fetch(`${app.base}${CANDIDATES_LIST_PATH}`, {
      method: 'POST', body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '1' }),
    })).status).toBe(200)

    // Empty token file answers 404 on deliveries
    await writeFile(join(root!, 'token'), '   \n')
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN }, body: '{}',
    })).status).toBe(404)
    await rm(join(root!, 'token'))
    expect((await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { [LuopanReport.TOKEN_HEADER]: TOKEN }, body: '{}',
    })).status).toBe(404)
    expect(luopanCandidatesDomainSpec.version).toBe(2)
  })
})
