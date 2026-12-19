/**
 * REAL-composition coverage for the report delivery Host route: a vendored
 * Loader mounts this plugin beside the real WebServer, Session store,
 * projection registry, and JSONL persistence; HTTP publication is checked in
 * both the live event log and the durable Session artifact.
 */

import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import { createLiveSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { PICKS_RECORD, REPORT_RECORD, readPicksRecord, readReportRecord } from '../src/records.ts'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionTitleService from '@deepseek-ai/dsh-session-title'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as LuopanReport from '../src/index.ts'
import * as PicksAccess from '../src/picks-access.ts'
import {
  CANDIDATES_LIST_PATH,
  CANDIDATES_PUT_PATH,
  CANDIDATES_REMOVE_PATH,
  PICKS_ITEMS_PATH,
  PICKS_LIBRARY_PUT_PATH,
  PICKS_LIBRARY_REMOVE_PATH,
  PICKS_LIBRARY_RESULT_PATH,
  REPORT_BOARD_PATH,
  REPORT_EVENTS_PATH,
  REPORT_META_PATH,
  type PicksItemsReply,
} from '../src/report-api.ts'
import { importPicks } from '../src/picks-import.ts'
import { getPickBatch, insertPickBatch, listPickItems, openPicksDatabaseForWrite } from '../src/picks-db.ts'
import { registerPicks } from '../src/picks.ts'
import { PICK_ROWS, pickCsv } from './fixtures/picks.ts'

// Delivery flush takes the session write lock. Lease tests own flock; this file
// checks publication, and the host addon is not built by a vitest-only run.
vi.mock('@deepseek-ai/node-addon-system/flock', () => ({ tryLockExclusive: async () => {} }))

const TOKEN = 'luopan-test-token'
const PEER_COOKIE = 'test-session=authenticated'
const BATCH_ID = 'batch-test-1'
const RUN_ID = '2026-09-22T01:00:00+08:00'

let root: string | undefined
let context: Context | undefined
const roots: string[] = []
const contexts: Context[] = []

/** Send a request with the test browser's credential. */
function fetchAsPeer(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set('cookie', PEER_COOKIE)
  return globalThis.fetch(url, { ...init, headers })
}

afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  context = undefined
  for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true })
  root = undefined
})

/** Start the real WebServer and report plugin with one frozen SQLite batch. */
async function boot(options: {
  lane?: string
  workspaceRegistry?: object
  created?: unknown[]
  storage?: boolean
  storageRoot?: string
  requirePicksAccess?: boolean
  grantPicksAccess?: boolean
} = {}): Promise<{
  base: string
  flush: ReturnType<typeof vi.fn>
}> {
  root = await mkdtemp(join(tmpdir(), 'dsh-luopan-report-'))
  roots.push(root)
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
    "- name: '@deepseek-ai/dsh-session-store'",
    "- name: '@deepseek-ai/dsh-session-data-persisted'",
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
    "- name: '@deepseek-ai/dsh-client-connection'",
    ...options.storage === true
      ? [
        "- name: '@deepseek-ai/dsh-storage'",
        "- name: '@deepseek-ai/dsh-storage-json'",
        '  config:',
        `    root: '${(options.storageRoot ?? join(root, 'storages')).replaceAll('\\', '/')}'`,
        "- name: '@deepseek-ai/dsh-storage-domain'",
        '  config:',
        "    backend: 'json'",
      ]
      : [],
    "- name: '@deepseek-ai/dsh-experimental-luopan-report'",
    '  config:',
    `    tokenFile: '${tokenFile.replaceAll('\\', '/')}'`,
    `    dbPath: '${dbPath.replaceAll('\\', '/')}'`,
    `    picksDbPath: '${join(root, 'picks.db').replaceAll('\\', '/')}'`,
    `    requirePicksAccess: ${String(options.requirePicksAccess ?? false)}`,
    ...options.grantPicksAccess === true ? [
      '- id: luopan-picks-access',
      "  name: '@deepseek-ai/dsh-experimental-luopan-report/picks-access'",
    ] : [],
    '',
  ].join('\n'))

  const ctx = new Context()
  contexts.push(ctx)
  context = ctx
  ctx.baseUrl = pathToFileURL(root).href + '/'
  const sessionController = {
    create: async (request: { sessionId: string; workspaceId?: string }) => {
      const { sessionId } = request
      options.created?.push(request)
      if (ctx.sessions.get(SessionId(sessionId)) === undefined) {
        await createLiveSession(ctx, { id: SessionId(sessionId) })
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

  ctx.inject(['connection', 'connection.authentication'], (scope) => {
    scope['connection.authentication'].register({
      authenticate(request) {
        const cookie = request.headers instanceof Headers ? request.headers.get('cookie') : request.headers.cookie
        return cookie === PEER_COOKIE ? scope.connection.browserPeer : undefined
      },
    })
  })
  ctx.provide('sessionController', sessionController as never)
  ctx.provide('workspaceRegistry', (options.workspaceRegistry ?? { get: () => undefined, resolveByPath: async () => undefined }) as never)
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-typert-registry', TypertRegistry],
    ['@deepseek-ai/dsh-session-store', SessionStore],
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionDataService],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-session-persistence-jsonl', JsonlSessionPersistence],
    ['@deepseek-ai/dsh-session-title', SessionTitleService],
    ['@deepseek-ai/dsh-host-webserver', WebServer],
    ['@deepseek-ai/dsh-client-connection', Connection],
    ['@deepseek-ai/dsh-storage', Storage],
    ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain],
    ['@deepseek-ai/dsh-experimental-luopan-report', LuopanReport],
    ['@deepseek-ai/dsh-experimental-luopan-report/picks-access', PicksAccess],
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
  return session.snapshotEvents().filter(event => readReportRecord(event) !== undefined)
}

describe('luopan report delivery route (real Loader composition)', () => {
  it('uses an unlabelled lane name for its Session title and card label', async () => {
    const app = await boot({ lane: 'custom' })
    const response = await globalThis.fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'custom', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
      }),
    })

    expect(response.status, await response.clone().text()).toBe(200)
    const sessionId = SessionId('luopan-custom-2026-09-22')
    const session = context?.sessions.get(sessionId)
    expect(session?.snapshotEvents().some(event => event.type === 'session/title'
      && event.data.title === 'custom · 2026-09-22')).toBe(true)
    expect(publishedEvents(sessionId)).toMatchObject([{ data: { laneLabel: 'custom' } }])
  })

  it('publishes one card, flushes it, and returns the same id for a repeated batch', async () => {
    const created: unknown[] = []
    const app = await boot({ created })
    const request = () => globalThis.fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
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
      type: REPORT_RECORD,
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
      expect((await stored.read()).events.some(event => readReportRecord(event) !== undefined)).toBe(true)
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
    const deliver = (batchId = BATCH_ID) => globalThis.fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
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
    const response = await fetchAsPeer(`${app.base}${CANDIDATES_LIST_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '2' }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ candidates: [] })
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
    const response = await globalThis.fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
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
    const response = await globalThis.fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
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
    const response = await globalThis.fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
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
    const delivered = await globalThis.fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video'],
      }),
    })
    expect(delivered.status).toBe(200)
    const post = (path: string, body: object) => fetchAsPeer(`${app.base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '1', ...body }),
    })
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
      .resolves.toEqual({ removed: true })
    await expect(post(CANDIDATES_LIST_PATH, {}).then(response => response.json())).resolves.toEqual({ candidates: [] })
  })

  it('serves no candidate routes when the composition has no storage domain', async () => {
    const app = await boot()
    const response = await fetchAsPeer(`${app.base}${CANDIDATES_LIST_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'luopan-main-2026-09-22', reportId: '1' }),
    })
    expect(response.status).toBe(404)
  })
})

describe('luopan picks lane (real Loader composition)', () => {
  it('refuses delivery before opening picks.db when projection registration fails', async () => {
    const ctx = new Context()
    const picksDatabase = vi.fn(() => { throw new Error('picks.db should stay closed') })
    ctx.provide('sessionProjections', { register: () => Promise.reject(new Error('projection failed')) } as never)
    ctx.provide('webServer', { register: () => () => {} } as never)
    try {
      const lane = registerPicks(ctx, picksDatabase)
      await expect(lane.deliver({ lane: 'picks', batchId: 'picks-x', user: '', workspace: '', scopePrefixes: [] }, ''))
        .rejects.toMatchObject({ status: 503, message: 'picks projection unavailable' })
      expect(picksDatabase).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  /** Import one sheet into the booted plugin's picks.db, imported at 2026-11-24 09:30 Beijing time. */
  async function importSheet(rows: string[][] = PICK_ROWS, category = '围巾', compassPath?: string, now = new Date('2026-11-24T01:30:00Z')): Promise<string> {
    const csvPath = join(root!, `sheet-${String(Math.random()).slice(2)}.csv`)
    await writeFile(csvPath, pickCsv(rows))
    return importPicks({ csvPath, category, dbPath: join(root!, 'picks.db'), now, ...compassPath === undefined ? {} : { compassPath } }).batchId
  }

  function deliverPicks(base: string, batchId: string): Promise<Response> {
    return globalThis.fetch(`${base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'picks', batchId, user: 'tenant', workspace: '', scopePrefixes: [] }),
    })
  }

  function items(base: string, body: object): Promise<Response> {
    return fetchAsPeer(`${base}${PICKS_ITEMS_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  function picksEvents(): readonly { type: string; data: unknown }[] {
    const session = context?.sessions.get(SessionId('luopan-picks-2026-11-24'))
    return session?.snapshotEvents().filter(event => readPicksRecord(event) !== undefined) ?? []
  }

  it('requires the Loader grant for picks while retaining report delivery', async () => {
    const app = await boot({ requirePicksAccess: true, grantPicksAccess: true, storage: true })
    const batchId = await importSheet()
    expect((await deliverPicks(app.base, batchId)).status).toBe(200)
    const coordinates = { sessionId: 'luopan-picks-2026-11-24', pickId: '1' }
    expect((await items(app.base, coordinates)).status).toBe(200)

    const grant = [...context!.loader.entries()].find(entry => entry.options.id === 'luopan-picks-access')?.fiber
    expect(grant).toBeDefined()
    await grant!.dispose()
    expect(context!.get('luopanPicksAccess')).toBeUndefined()
    const denied = await deliverPicks(app.base, batchId)
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual({ error: 'picks access denied' })
    for (const path of [PICKS_ITEMS_PATH, PICKS_LIBRARY_PUT_PATH, PICKS_LIBRARY_REMOVE_PATH, PICKS_LIBRARY_RESULT_PATH]) {
      const response = await fetchAsPeer(`${app.base}${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...coordinates, key: 'existing', result: null }),
      })
      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: 'picks access denied' })
    }
    const report = await globalThis.fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST', headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video_order'] }),
    })
    expect(report.status).toBe(200)
    expect(publishedEvents('luopan-main-2026-09-22')).toHaveLength(1)
  })

  it('denies picks when a required grant was never mounted', async () => {
    const app = await boot({ requirePicksAccess: true })
    expect((await deliverPicks(app.base, 'missing')).status).toBe(403)
    expect((await items(app.base, { sessionId: 'luopan-picks-2026-11-24', pickId: '1' })).status).toBe(403)
  })

  it('publishes a pick card into the daily 推荐 Session once per batch and marks updated sheets', async () => {
    const app = await boot()
    const batchId = await importSheet()

    const first = await deliverPicks(app.base, batchId)
    expect(first.status).toBe(200)
    await expect(first.json()).resolves.toEqual({
      reportId: '1', sessionId: 'luopan-picks-2026-11-24', url: '/?session=luopan-picks-2026-11-24&picks=1', duplicate: false,
    })
    expect(picksEvents()).toMatchObject([{
      data: {
        batchId, pickId: '1', category: '围巾', source: 'grok', date: '2026-11-24', importedAt: '2026-11-24T09:30:00.000+08:00',
        dataWindow: '11/15~11/21（近 7 天）', total: 3, counts: { 推荐: 2, 需要人看: 1 }, revision: 1,
      },
    }])
    const session = context?.sessions.get(SessionId('luopan-picks-2026-11-24'))
    expect(session?.snapshotEvents().some(event => event.type === 'session/title' && event.data.title === '推荐 · 2026-11-24')).toBe(true)
    expect(publishedEvents('luopan-picks-2026-11-24')).toEqual([])

    const repeated = await deliverPicks(app.base, batchId)
    await expect(repeated.json()).resolves.toMatchObject({ reportId: '1', duplicate: true })
    expect(picksEvents()).toHaveLength(1)
    expect(app.flush).toHaveBeenCalledTimes(2)

    const updated = await deliverPicks(app.base, await importSheet(PICK_ROWS.slice(0, 1)))
    await expect(updated.json()).resolves.toMatchObject({ reportId: '2', duplicate: false })
    const hats = await deliverPicks(app.base, await importSheet(PICK_ROWS.slice(0, 1), '帽子'))
    await expect(hats.json()).resolves.toMatchObject({ reportId: '3' })
    expect(picksEvents().map(event => event.data)).toMatchObject([
      { pickId: '1', revision: 1 }, { pickId: '2', category: '围巾', revision: 2 }, { pickId: '3', category: '帽子', revision: 1 },
    ])
  })

  it('answers 404 for a batch picks.db does not hold, without creating a Session', async () => {
    const app = await boot()
    await importSheet()
    const response = await deliverPicks(app.base, 'picks-unknown')
    expect(response.status).toBe(404)
    expect(picksEvents()).toEqual([])
  })

  it('serves a published card’s rows with collector images, and nothing for coordinates it did not publish', async () => {
    const app = await boot()
    const compassPath = join(root!, 'import-compass.db')
    const compass = new DatabaseSync(compassPath)
    compass.exec(`
      CREATE TABLE products_snapshot (run_id TEXT, product_id TEXT, image TEXT, product_url TEXT);
      CREATE TABLE ranking_event (run_id TEXT, product_id TEXT, image TEXT, product_url TEXT);
    `)
    compass.prepare('INSERT INTO products_snapshot VALUES (?, ?, ?, ?)').run('r1', '3851330819125805497', 'https://img.test/new.jpg', 'https://shop.test/1')
    compass.prepare('INSERT INTO ranking_event VALUES (?, ?, ?, ?)').run('r1', '3583464131224860917', 'https://img.test/event.jpg', 'https://shop.test/2')
    compass.close()
    expect((await deliverPicks(app.base, await importSheet(PICK_ROWS, '围巾', compassPath))).status).toBe(200)

    const response = await items(app.base, { sessionId: 'luopan-picks-2026-11-24', pickId: '1' })
    expect(response.status).toBe(200)
    const reply = await response.json() as {
      card: { pickId: string; counts: object }
      items: Array<{ title: string; image: string; productUrl: string; sourceLinks: unknown[] }>
    }
    expect(reply.card).toMatchObject({ pickId: '1', counts: { 推荐: 2, 需要人看: 1 } })
    expect(reply.items.map(item => [item.title, item.image, item.productUrl])).toEqual([
      ['刺绣围巾礼盒四件套', 'https://img.test/new.jpg', 'https://shop.test/1'],
      ['澳洲羊毛小围巾', 'https://img.test/event.jpg', 'https://shop.test/2'],
      ['纯色针织短围脖', '', ''],
    ])
    expect(reply.items[1]?.sourceLinks).toHaveLength(2)

    expect((await items(app.base, { sessionId: 'luopan-picks-2026-11-24', pickId: '2' })).status).toBe(404)
    expect((await items(app.base, { sessionId: 'luopan-picks-2026-11-25', pickId: '1' })).status).toBe(404)
    expect((await items(app.base, { sessionId: 'luopan-main-2026-11-24', pickId: '1' })).status).toBe(404)
    expect((await items(app.base, { sessionId: 'luopan-picks-2026-11-24', reportId: '1' })).status).toBe(400)
    expect(context?.sessions.get(SessionId('luopan-picks-2026-11-25'))).toBeUndefined()
  })

  it('serves rows without images when the import had no collector database', async () => {
    const app = await boot()
    expect((await deliverPicks(app.base, await importSheet())).status).toBe(200)
    const response = await items(app.base, { sessionId: 'luopan-picks-2026-11-24', pickId: '1' })
    expect(response.status).toBe(200)
    const reply = await response.json() as { items: Array<{ image: string }> }
    expect(reply.items.map(item => item.image)).toEqual(['', '', ''])
  })

  it('keeps a tenant selection across dates and backend restarts while another recipient follows independently', async () => {
    const first = await boot({ storage: true })
    const store = join(root!, 'storages')
    const post = (base: string, route: string, body: object) => fetchAsPeer(base + route, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const today = { sessionId: 'luopan-picks-2026-11-24', pickId: '1' }
    const key = 'product:3851330819125805497'
    const request = { ...today, key }
    expect((await deliverPicks(first.base, await importSheet())).status).toBe(200)
    const duplicate = await Promise.all([
      post(first.base, PICKS_LIBRARY_PUT_PATH, request),
      post(first.base, PICKS_LIBRARY_PUT_PATH, request),
    ])
    expect(duplicate.map(response => response.status)).toEqual([200, 200])
    const selected: unknown = await duplicate[0].json()
    expect(await duplicate[1].json()).toEqual(selected)
    const firstView = await (await items(first.base, today)).json() as PicksItemsReply
    expect(firstView.saved).toHaveLength(1)
    expect(firstView.recommendations).toHaveLength(2)
    expect(firstView.items).toHaveLength(3)
    expect((await post(first.base, PICKS_LIBRARY_PUT_PATH, { ...today, key: 'product:missing' })).status).toBe(404)
    expect((await post(first.base, PICKS_LIBRARY_RESULT_PATH, { ...request, result: 'orders' })).status).toBe(200)
    await context!.fiber.dispose()

    const reopened = await boot({ storage: true, storageRoot: store })
    const tomorrow = { sessionId: 'luopan-picks-2026-11-25', pickId: '1' }
    const nextBatch = await importSheet([PICK_ROWS[1]!], '围巾', undefined, new Date('2026-11-25T02:00:00Z'))
    expect((await deliverPicks(reopened.base, nextBatch)).status).toBe(200)
    const reopenedView = await (await items(reopened.base, tomorrow)).json() as PicksItemsReply
    expect(reopenedView.saved).toMatchObject([{ key, result: 'orders', sources: [{ sessionId: today.sessionId }] }])
    expect(reopenedView.recommendations?.some(product => product.key === key)).toBe(false)
    expect((await post(reopened.base, PICKS_LIBRARY_RESULT_PATH, { ...tomorrow, key, result: 'clicks' })).status).toBe(200)
    const another = await boot({ storage: true })
    expect((await deliverPicks(another.base, await importSheet())).status).toBe(200)
    expect(((await (await items(another.base, today)).json()) as PicksItemsReply).saved).toEqual([])
    expect((await post(another.base, PICKS_LIBRARY_PUT_PATH, request)).status).toBe(200)
    expect((await post(reopened.base, PICKS_LIBRARY_REMOVE_PATH, { ...tomorrow, key })).status).toBe(200)
    expect(((await (await items(another.base, today)).json()) as PicksItemsReply).saved).toHaveLength(1)
  })

  it('opens the published original without incorporating a same-day internal buyer handoff', async () => {
    const app = await boot()
    const home = join(root!, 'buyer-test-home')
    const handoffs = join(home, 'buyer-picks')
    await mkdir(handoffs, { recursive: true })
    await writeFile(join(handoffs, '押注_1124.csv'), '日期,标题,商品页,稳或冲,把握%,凭什么会爆\n2026-11-24,试跑专用围巾,https://example.test/1,稳,30%,试跑原因')
    vi.stubEnv('DSH_HOME', home)
    try {
      const coords = { sessionId: 'luopan-picks-2026-11-24', pickId: '1' }
      expect((await items(app.base, coords)).status).toBe(404)
      expect(picksEvents()).toEqual([])
      expect((await deliverPicks(app.base, await importSheet([PICK_ROWS[2]!]))).status).toBe(200)
      const view = await (await items(app.base, coords)).json() as PicksItemsReply
      expect(view.recommendations).toEqual([])
      expect(view.card.total).toBe(1)
      expect(view.items[0]?.verdict).toBe('需要人看')
      expect(JSON.stringify(view)).not.toContain('试跑专用围巾')
      expect(JSON.stringify(picksEvents())).not.toContain('试跑')
      const session = context!.sessions.get(SessionId(coords.sessionId))!
      appendPluginRecord(session, PICKS_RECORD, { ...view.card, pickId: '2', batchId: 'historical-pilot', source: 'pilot-2026' })
      await context!.sessions.flush(session)
      expect((await items(app.base, { ...coords, pickId: '2' })).status).toBe(404)
      expect(((await (await items(app.base, coords)).json()) as PicksItemsReply).latestPickId).toBe('1')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('rejects unscoped algorithm batches and keeps superseded sheet rows in their original report', async () => {
    const app = await boot({ storage: true })
    const coords = { sessionId: 'luopan-picks-2026-11-24', pickId: '1' }
    const sheet = await importSheet()
    const db = openPicksDatabaseForWrite(join(root!, 'picks.db'))
    try {
      const header = getPickBatch(db, sheet)!
      const first = listPickItems(db, sheet)[0]!
      insertPickBatch(db, { ...header, batchId: 'algorithm-first', source: 'algorithm', rowCount: 1 }, [
        { ...first, reason: '连续三轮在榜' },
      ])
    } finally {
      db.close()
    }
    expect((await deliverPicks(app.base, 'algorithm-first')).status).toBe(403)
    expect((await items(app.base, coords)).status).toBe(404)
    expect((await deliverPicks(app.base, sheet)).status).toBe(200)
    const initial = await (await items(app.base, coords)).json() as PicksItemsReply
    expect(initial.recommendations).toHaveLength(2)
    const revised = [...PICK_ROWS[0]!]
    const prior = { ...coords, pickId: '1', key: 'product:3583464131224860917' }
    const write = (path: string, body: object) => fetchAsPeer(app.base + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    expect((await write(PICKS_LIBRARY_PUT_PATH, prior)).status).toBe(200)
    revised[12] = '需要人看'
    expect((await deliverPicks(app.base, await importSheet([revised]))).status).toBe(200)
    const latest = await (await items(app.base, { ...coords, pickId: '1' })).json() as PicksItemsReply
    expect(latest.items).toHaveLength(3)
    expect(latest.recommendations).toHaveLength(0)
    expect((await write(PICKS_LIBRARY_PUT_PATH, prior)).status).toBe(409)
    expect((await write(PICKS_LIBRARY_RESULT_PATH, { ...prior, result: 'clicks' })).status).toBe(200)
    expect((await write(PICKS_LIBRARY_REMOVE_PATH, prior)).status).toBe(200)
    expect((await write(PICKS_LIBRARY_PUT_PATH, prior)).status).toBe(409)
  })

  it('keeps the latest source revision when the tenant receives an earlier sheet late', async () => {
    const app = await boot()
    const earlier = await importSheet([PICK_ROWS[0]!])
    const replacement = await importSheet([PICK_ROWS[1]!])
    expect((await deliverPicks(app.base, replacement)).status).toBe(200)
    expect((await deliverPicks(app.base, earlier)).status).toBe(200)
    const view = await (await items(app.base, { sessionId: 'luopan-picks-2026-11-24', pickId: '2' })).json() as PicksItemsReply
    expect(view.items[0]?.productId).toBe('3851330819125805497')
    expect(view.recommendations?.map(product => product.item.productId)).toEqual(['3583464131224860917'])
  })

  it('applies the Connection source and credential checks before report and card handlers', async () => {
    const app = await boot()
    expect((await deliverPicks(app.base, await importSheet())).status).toBe(200)
    const request = (path: string, headers: Record<string, string>) => globalThis.fetch(`${app.base}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}',
    })
    const requestWithHost = (path: string) => new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(`${app.base}${path}`, {
        method: 'POST', headers: { cookie: PEER_COOKIE, host: 'attacker.example' },
      }, (res) => {
        res.resume()
        res.on('end', () => { resolve(res.statusCode) })
      })
      req.on('error', reject)
      req.end('{}')
    })
    for (const path of [REPORT_META_PATH, REPORT_EVENTS_PATH, REPORT_BOARD_PATH, PICKS_ITEMS_PATH]) {
      expect((await request(path, {})).status).toBe(401)
      expect((await request(path, { cookie: 'test-session=invalid' })).status).toBe(401)
      expect((await request(path, { cookie: PEER_COOKIE, origin: 'https://attacker.example' })).status).toBe(403)
      expect(await requestWithHost(path)).toBe(403)
      expect((await request(path, { cookie: PEER_COOKIE, 'sec-fetch-site': 'cross-site' })).status).toBe(403)
      expect((await request(path, { cookie: PEER_COOKIE })).status).toBe(400)
    }
    expect((await items(app.base, { sessionId: 'luopan-picks-2026-11-24', pickId: '1' })).status).toBe(200)
  })
})
