/**
 * REAL-composition coverage for the report delivery Host route: a vendored
 * Loader mounts this plugin beside the real WebServer, Session store,
 * projection registry, and JSONL persistence; HTTP publication is checked in
 * both the live event log and the durable Session artifact.
 */

import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SessionTitleService from '@deepseek-ai/dsh-session-title'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import * as LuopanReport from '../src/index.ts'
import {
  CANDIDATES_LIST_PATH,
  CANDIDATES_PUT_PATH,
  CANDIDATES_REMOVE_PATH,
  PICKS_ITEMS_PATH,
  PICKS_LIBRARY_PATH,
  type PicksItemsReply,
} from '../src/report-api.ts'
import { PICK_DELIVERIES_PATH, PICK_DELIVERY_TOKEN_HEADER } from '../src/pick-delivery-route.ts'
import { importPicks } from '../src/picks-import.ts'
import { registerPicks } from '../src/picks.ts'
import { PICK_ROWS, pickCsv } from './fixtures/picks.ts'

// Delivery flush takes the session write lock. Lease tests own flock; this file
// checks publication, and the host addon is not built by a vitest-only run.
vi.mock('@deepseek-ai/node-addon-system/flock', () => ({ tryLockExclusive: async () => {} }))

const TOKEN = 'luopan-test-token'
const BUYER_SUBMISSION_TOKEN = 'luopan-buyer-test-token'
const PICK_DELIVERY_TOKEN = 'luopan-source-test-token'
const BATCH_ID = 'batch-test-1'
const NOTION_BUYER = '11111111-1111-4111-8111-111111111111'
const NOTION_1688 = '22222222-2222-4222-8222-222222222222'
const NOTION_PAGE = '33333333-3333-4333-8333-333333333333'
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
  notion?: boolean
  buyerSubmission?: boolean
  pickDelivery?: boolean
  picksAccess?: 'denied' | 'granted'
  buyerSnapshotCsv?: string
} = {}): Promise<{
  base: string
  flush: ReturnType<typeof vi.fn>
}> {
  root = await mkdtemp(join(tmpdir(), 'dsh-luopan-report-'))
  const tokenFile = join(root, 'token')
  const buyerSubmissionTokenFile = join(root, 'buyer-submission-token')
  const pickDeliveryTokenFile = join(root, 'pick-delivery-token')
  const buyerSnapshotPath = join(root, '押注_1124.csv')
  const dbPath = join(root, 'compass.db')
  const configPath = join(root, 'cordis.yml')
  const persistenceRoot = join(root, 'sessions')
  await writeFile(tokenFile, `${TOKEN}\n`)
  if (options.buyerSubmission === true) await writeFile(buyerSubmissionTokenFile, `${BUYER_SUBMISSION_TOKEN}\n`)
  if (options.pickDelivery === true) await writeFile(pickDeliveryTokenFile, `${PICK_DELIVERY_TOKEN}\n`)
  if (options.buyerSnapshotCsv !== undefined) await writeFile(buyerSnapshotPath, options.buyerSnapshotCsv)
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
    "- name: '@deepseek-ai/dsh-experimental-luopan-report'",
    '  config:',
    `    tokenFile: '${tokenFile.replaceAll('\\', '/')}'`,
    `    dbPath: '${dbPath.replaceAll('\\', '/')}'`,
    `    picksDbPath: '${join(root, 'picks.db').replaceAll('\\', '/')}'`,
    ...options.picksAccess === undefined ? [] : ['    requirePicksAccess: true'],
    ...options.buyerSubmission === true
      ? [`    buyerSubmissionTokenFile: '${buyerSubmissionTokenFile.replaceAll('\\', '/')}'`]
      : [],
    ...options.pickDelivery === true
      ? [
        '    pickDeliverySources:',
        '      - sourceId: fixture-source',
        '        legId: fixture-leg',
        '        legLabel: Fixture leg',
        '        producerId: fixture-producer',
        `        tokenFile: '${pickDeliveryTokenFile.replaceAll('\\', '/')}'`,
      ]
      : [],
    ...options.buyerSnapshotCsv === undefined
      ? []
      : [`    buyerSnapshotPath: '${buyerSnapshotPath.replaceAll('\\', '/')}'`],
    ...options.notion === true
      ? [
        '    notionHandoffs:',
        "      tokenFile: '" + tokenFile.replaceAll('\\', '/') + "'",
        "      buyerDataSource: '" + NOTION_BUYER + "'",
        "      sourcingDataSource: '" + NOTION_1688 + "'",
      ]
      : [],
    ...options.picksAccess === undefined
      ? []
      : [
        '- id: luopan-picks-access',
        "  name: '@deepseek-ai/dsh-experimental-luopan-report/picks-access'",
        '  disabled: true',
      ],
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

  ctx.provide('connection', { requestRejection: () => undefined } as never)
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
    ['@deepseek-ai/dsh-experimental-luopan-report', LuopanReport],
  ])
  // The Loader reads this table only through `import`; the other module-loader
  // members belong to Node's private loader.
  const internalModules: Pick<ModuleLoaderV2, 'version' | 'import'> = {
    version: 'v2',
    async import(specifier: string) {
      if (specifier === '@deepseek-ai/dsh-experimental-luopan-report/picks-access') return import('../src/picks-access.ts')
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  }
  ctx.loader.internal = internalModules as NonNullable<typeof ctx.loader.internal>
  await ctx.loader.create({
    name: 'cordis:include',
    config: {
      path: pathToFileURL(configPath).href,
      patches: options.picksAccess === 'granted' ? [{ id: 'luopan-picks-access', disabled: false }] : [],
    },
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
    const post = (path: string, body: object) => fetch(`${app.base}${path}`, {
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
    const response = await fetch(`${app.base}${CANDIDATES_LIST_PATH}`, {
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
  async function importSheet(rows: string[][] = PICK_ROWS, category = '围巾', compassPath?: string): Promise<string> {
    const csvPath = join(root!, `sheet-${String(Math.random()).slice(2)}.csv`)
    await writeFile(csvPath, pickCsv(rows))
    return importPicks({ csvPath, category, dbPath: join(root!, 'picks.db'), now: new Date('2026-11-24T01:30:00Z'), ...compassPath === undefined ? {} : { compassPath } }).batchId
  }

  function deliverPicks(base: string, batchId: string): Promise<Response> {
    return fetch(`${base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'picks', batchId, user: 'tenant', workspace: '', scopePrefixes: [] }),
    })
  }

  function postPickRoute(base: string, path: string, body: object): Promise<Response> {
    return fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  function items(base: string, body: object): Promise<Response> {
    return postPickRoute(base, PICKS_ITEMS_PATH, body)
  }

  function picksEvents(): readonly { type: string; data: unknown }[] {
    const session = context?.sessions.get(SessionId('luopan-picks-2026-11-24'))
    return session?.snapshotEvents().filter(event => event.type === 'luopan/picks-published') ?? []
  }

  const buyerCsvHeader = '日期,标题,商品页,稳或冲,把握%,凭什么会爆,最可能死在哪,认错条件,我亲眼看到的,看了和跳过了什么\n'

  function buyerCsv(title: string): string {
    return `${buyerCsvHeader}2026-11-24,${title},https://example.com/product/123,稳,55%,容易拍,复购低,三天未增长,看了首图,没看直播\n`
  }

  function submitBuyer(base: string, batchId: string, csv: string, token = BUYER_SUBMISSION_TOKEN): Promise<Response> {
    return fetch(`${base}/__luopan/internal/buyer-submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dsh-buyer-token': token },
      body: JSON.stringify({ version: 1, date: '2026-11-24', category: '围巾', batchId, fileName: '押注_1124.csv', csv }),
    })
  }

  function submitPickDelivery(base: string, token = PICK_DELIVERY_TOKEN): Promise<Response> {
    return fetch(`${base}${PICK_DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [PICK_DELIVERY_TOKEN_HEADER]: token },
      body: JSON.stringify({
        version: 2, idempotencyKey: 'fixture-delivery', date: '2026-11-24', category: '围巾',
        fileName: 'fixture.csv', csv: '日期,标题,商品页\n2026-11-24,交件围巾,https://example.com/product/456\n',
      }),
    })
  }

  it('denies picks without a role grant and still delivers ordinary reports', async () => {
    const app = await boot({ picksAccess: 'denied', storage: true, buyerSubmission: true, pickDelivery: true })
    const coordinates = { sessionId: 'luopan-picks-2026-11-24', pickId: '1' }
    const buyer = buyerCsv('买手交件围巾')
    expect((await submitBuyer(app.base, 'buyer-no-grant', buyer, TOKEN)).status).toBe(401)
    expect((await submitPickDelivery(app.base, TOKEN)).status).toBe(401)
    for (const denied of [
      await deliverPicks(app.base, 'picks-missing'),
      await items(app.base, coordinates),
      await postPickRoute(app.base, PICKS_LIBRARY_PATH, { ...coordinates, action: { kind: 'read' } }),
      await submitBuyer(app.base, 'buyer-no-grant', buyer),
      await submitPickDelivery(app.base),
    ]) {
      expect(denied.status, denied.url).toBe(403)
      await expect(denied.json()).resolves.toEqual({ error: 'picks access denied' })
    }
    await expect(stat(join(root!, 'picks.db'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(context?.sessions.get(SessionId(coordinates.sessionId))).toBeUndefined()

    const report = await fetch(`${app.base}${LuopanReport.DELIVERIES_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ version: 1, lane: 'main', batchId: BATCH_ID, user: 'tenant', workspace: '', scopePrefixes: ['video_order'] }),
    })
    expect(report.status).toBe(200)
    expect(publishedEvents('luopan-main-2026-09-22')).toHaveLength(1)
  })

  it('publishes and serves picks when a role enables the grant', async () => {
    const app = await boot({ picksAccess: 'granted', storage: true, buyerSubmission: true, pickDelivery: true })
    expect((await deliverPicks(app.base, await importSheet())).status).toBe(200)
    expect((await submitBuyer(app.base, 'buyer-with-grant', buyerCsv('买手交件围巾'))).status).toBe(200)
    expect((await submitPickDelivery(app.base)).status).toBe(200)

    const coordinates = { sessionId: 'luopan-picks-2026-11-24', pickId: '1' }
    const response = await items(app.base, coordinates)
    expect(response.status).toBe(200)
    const reply = await response.json() as PicksItemsReply
    const titles = reply.items.map(item => item.title)
    expect(titles).toContain('买手交件围巾')
    expect(titles).toContain('交件围巾')
    const action = { kind: 'add', productKey: 'test-product', month: 11, day: 24 }
    const added = await postPickRoute(app.base, PICKS_LIBRARY_PATH, { ...coordinates, action })
    expect(added.status).toBe(200)
    const library = await postPickRoute(app.base, PICKS_LIBRARY_PATH, { ...coordinates, action: { kind: 'read' } })
    expect(library.status).toBe(200)
    await expect(library.json()).resolves.toEqual({
      entries: [{ productKey: 'test-product', month: 11, day: 24, active: true, result: null }],
    })

    const grant = [...context!.loader.entries()].find(entry => entry.options.id === 'luopan-picks-access')?.fiber
    if (grant === undefined) throw new Error('the Loader did not mount the role grant')
    await grant.dispose()
    expect((await items(app.base, coordinates)).status).toBe(403)
    expect((await postPickRoute(app.base, PICKS_LIBRARY_PATH, { ...coordinates, action })).status).toBe(403)
  })

  it('requires the buyer credential and accepts only final buyer sheets', async () => {
    const app = await boot({ buyerSubmission: true })
    const receipt = 'buy-20261124'
    expect((await submitBuyer(app.base, receipt, buyerCsv('待交件的围巾'), TOKEN)).status).toBe(401)
    const sourcingSheet = '状态,标题,商品链接\n入选,货源围巾,https://example.com/1688/1\n'
    expect((await submitBuyer(app.base, receipt, sourcingSheet)).status).toBe(400)
    expect(picksEvents()).toEqual([])
  })

  it('reuses the dated picks card, retains the newest buyer batch on replay, and accepts a no-picks sheet', async () => {
    const app = await boot({ buyerSubmission: true, buyerSnapshotCsv: buyerCsv('历史交件的围巾') })
    const delivery = await deliverPicks(app.base, await importSheet())
    expect(delivery.status).toBe(200)
    const cardAddress = {
      sessionId: 'luopan-picks-2026-11-24', reportId: '1', url: '/?session=luopan-picks-2026-11-24&picks=1',
    }

    const readBuyer = async () => {
      const reply = await items(app.base, { sessionId: cardAddress.sessionId, pickId: cardAddress.reportId })
      expect(reply.status).toBe(200)
      const body = await reply.json() as PicksItemsReply
      return { status: body.sources?.buyer, titles: body.items.filter(item => item.origin === 'buyer').map(item => item.title) }
    }
    expect(await readBuyer()).toEqual({ status: 'ready', titles: ['历史交件的围巾'] })

    const firstBatchId = 'buy-20261124-1'
    const firstCsv = buyerCsv('当天提交的围巾')
    const first = await submitBuyer(app.base, firstBatchId, firstCsv)
    expect(first.status).toBe(200)
    await expect(first.json()).resolves.toMatchObject({ ...cardAddress, batchId: firstBatchId, rowCount: 1, duplicate: false })
    expect(await readBuyer()).toEqual({ status: 'ready', titles: ['当天提交的围巾'] })

    const correctedCsv = buyerCsv('更正后的围巾')
    const conflict = await submitBuyer(app.base, firstBatchId, correctedCsv)
    expect(conflict.status).toBe(409)
    const revision = await submitBuyer(app.base, 'buy-20261124-2', correctedCsv)
    expect(revision.status).toBe(200)
    await expect(revision.json()).resolves.toMatchObject({ ...cardAddress, rowCount: 1, duplicate: false })
    const replay = await submitBuyer(app.base, firstBatchId, firstCsv)
    expect(replay.status).toBe(200)
    await expect(replay.json()).resolves.toMatchObject({ ...cardAddress, batchId: firstBatchId, duplicate: true })
    expect(await readBuyer()).toEqual({ status: 'ready', titles: ['更正后的围巾'] })

    const empty = await submitBuyer(app.base, 'buy-20261124-3', buyerCsvHeader)
    expect(empty.status).toBe(200)
    await expect(empty.json()).resolves.toMatchObject({ ...cardAddress, rowCount: 0, duplicate: false })
    expect(await readBuyer()).toEqual({ status: 'empty', titles: [] })
    expect(picksEvents()).toHaveLength(1)
  })

  it('starts and cancels configured Notion polling with the role grant', async () => {
    const nativeFetch = globalThis.fetch
    const polls: Array<{ signal: AbortSignal; finish: () => void }> = []
    const emptyPage = () => Response.json({ results: [], has_more: false, next_cursor: null })
    let finishing = false
    const mock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.hostname !== 'api.notion.com') return nativeFetch(input, init)
      if (finishing) return Promise.resolve(emptyPage())
      const signal = init?.signal
      if (signal == null) throw new Error('Notion poll did not supply an abort signal')
      return new Promise<Response>((resolve, reject) => {
        const abort = () => { reject(new DOMException('Notion poll was aborted', 'AbortError')) }
        signal.addEventListener('abort', abort, { once: true })
        polls.push({
          signal,
          finish() {
            signal.removeEventListener('abort', abort)
            resolve(emptyPage())
          },
        })
      })
    })
    try {
      await boot({ notion: true, picksAccess: 'denied' })
      const grant = [...context!.loader.entries()].find(entry => entry.options.id === 'luopan-picks-access')
      if (grant === undefined) throw new Error('the Loader omitted the disabled role grant')
      expect(polls).toHaveLength(0)
      await expect(stat(join(root!, 'picks.db'))).rejects.toMatchObject({ code: 'ENOENT' })

      for (const count of [1, 2]) {
        await grant.update({ disabled: false })
        await expect.poll(() => polls.length).toBe(count)
        const disabling = grant.update({ disabled: true })
        await expect.poll(() => polls.at(-1)?.signal.aborted).toBe(true)
        await disabling
        expect(context?.sessions.get(SessionId('luopan-picks-2026-11-24'))).toBeUndefined()
      }
    } finally {
      finishing = true
      for (const poll of polls) poll.finish()
      try {
        await context?.fiber.dispose()
      } finally {
        mock.mockRestore()
      }
    }
  })

  it('publishes a dated buyer handoff from the configured Notion table with a role grant', async () => {
    const nativeFetch = globalThis.fetch
    const result = (results: object[]) => Response.json({ results, has_more: false, next_cursor: null })
    const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.hostname !== 'api.notion.com') return nativeFetch(input, init)
      if (url.pathname === '/v1/data_sources/' + NOTION_1688 + '/query') return result([])
      if (url.pathname === '/v1/data_sources/' + NOTION_BUYER + '/query') {
        return result([{
          id: NOTION_PAGE, last_edited_time: '2026-11-29T10:00:00.000Z', properties: {
            文件名: { title: [{ plain_text: '押注_1124.csv' }] },
            类型: { select: { name: '押注' } }, 类目: { select: { name: '围巾' } },
            日期: { date: { start: '2026-11-24' } },
          },
        }])
      }
      if (url.pathname === '/v1/blocks/' + NOTION_PAGE + '/children') {
        const csv = '日期,标题,商品页,凭什么会爆\n2026-11-24,当天买手围巾,https://example.com/p?id=123,容易拍\n'
        return result([{ type: 'code', code: { rich_text: [{ plain_text: csv }] } }])
      }
      return new Response(null, { status: 404 })
    })
    onTestFinished(() => { mock.mockRestore() })
    const app = await boot({ notion: true, picksAccess: 'granted' })
    await expect.poll(picksEvents).toHaveLength(1)
    const reply = await items(app.base, { sessionId: 'luopan-picks-2026-11-24', pickId: '1' })
    expect(reply.status).toBe(200)
    await expect(reply.json()).resolves.toMatchObject({
      card: { source: 'notion', date: '2026-11-24', category: '围巾' },
      sources: { buyer: 'ready' },
      items: [{ title: '当天买手围巾', origin: 'buyer', productUrl: 'https://example.com/p?id=123' }],
    })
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

  it('rejects the card-data route behind the connection fence', async () => {
    const app = await boot()
    expect((await deliverPicks(app.base, await importSheet())).status).toBe(200)
    vi.spyOn(context!.connection, 'requestRejection').mockReturnValue(403)
    expect((await items(app.base, { sessionId: 'luopan-picks-2026-11-24', pickId: '1' })).status).toBe(403)
  })
})
