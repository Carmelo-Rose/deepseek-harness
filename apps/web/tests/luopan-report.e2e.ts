// The external delivery route publishes a Session card without a model turn;
// the web snapshot records that route output and replays the stored Session.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as LuopanReport from '@deepseek-ai/dsh-experimental-luopan-report'
import { REPORT_META_PATH } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, launchWebScaffold,
  recordFixture, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/luopan-report', import.meta.url))
const FIXTURE = join(SNAPSHOT_DIR, 'session.v4.jsonl')
const UI_EXPECTED = join(SNAPSHOT_DIR, 'ui.expected.md')
const PANEL_EXPECTED = join(SNAPSHOT_DIR, 'panel.expected.md')
const DRAFT_EXPECTED = join(SNAPSHOT_DIR, 'draft.expected.md')
const FIXTURE_BUNDLE = fileURLToPath(new URL('./fixtures/luopan-report-web-bundle/package.json', import.meta.url))
const HOST_PACKAGE = fileURLToPath(new URL('../../../packages/experimental/luopan-report/package.json', import.meta.url))
const UI_PACKAGE = fileURLToPath(new URL('../../../packages/experimental/ui-luopan-report/package.json', import.meta.url))
const STORAGE_PACKAGES = [
  fileURLToPath(new URL('../../../packages/storage/storage/package.json', import.meta.url)),
  fileURLToPath(new URL('../../../packages/storage/storage-json/package.json', import.meta.url)),
  fileURLToPath(new URL('../../../packages/storage/storage-domain/package.json', import.meta.url)),
]
const TOKEN = 'luopan-web-snapshot-token'
const BATCH_ID = 'luopan-web-snapshot-batch'
const RUN_ID = '2026-09-22T01:00:00+08:00'
const SESSION_ID = 'luopan-main-2026-09-22'
const SESSION_TITLE = '大盘 · 2026-09-22'
const MODE = webSnapshotMode()

let root: string | undefined
let scaffold: WebScaffold | undefined
let browser: Browser | undefined
let page: Page
let tripwire: ReturnType<typeof watchConsole>
let deliveryResult: Awaited<ReturnType<typeof publishReport>> | undefined

/** Create the collector's frozen batch and the Host route's private overlay. */
async function prepareDelivery(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'dsh-web-luopan-report-'))
  const tokenFile = join(root, 'token')
  const dbPath = join(root, 'compass.db')
  const overlayPath = join(root, 'luopan-report.overlay.yml')
  await writeFile(tokenFile, `${TOKEN}\n`)
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE report_delivery (
        batch_id TEXT PRIMARY KEY, lane TEXT, run_id TEXT, beijing_time TEXT,
        event_count INTEGER, summary_json TEXT, dsh_status TEXT, dsh_report_id TEXT,
        dsh_session_id TEXT, dsh_url TEXT, wecom_status TEXT
      );
      CREATE TABLE report_delivery_run (batch_id TEXT, run_id TEXT);
      CREATE TABLE report_delivery_event (batch_id TEXT, event_id INTEGER);
      CREATE TABLE products_snapshot (run_id TEXT, scope_key TEXT, rank INTEGER);
      CREATE TABLE ranking_event (
        id INTEGER PRIMARY KEY, run_id TEXT, scope_key TEXT, event_type TEXT, product_id TEXT,
        product_title TEXT, shop_info TEXT, product_url TEXT, rank_current INTEGER,
        rank_previous INTEGER, rank_delta INTEGER, image TEXT, pay_amount TEXT, price TEXT,
        leaf_category_name TEXT, category_l3_name TEXT, category_name TEXT, industry_name TEXT
      );
    `)
    db.prepare(`
      INSERT INTO report_delivery VALUES (?, 'main', ?, ?, 3, ?, 'pending', '', '', '', 'pending')
    `).run(BATCH_ID, RUN_ID, RUN_ID, JSON.stringify({
      event_count: 3,
      l1_counts: { 配饰: 2 },
      categories_collected: 4,
      failed_count: 1,
      baseline_count: 2,
      no_event_count: 0,
      includes_backlog: true,
      scope_prefix: 'video_order_',
    }))
    db.prepare('INSERT INTO report_delivery_run VALUES (?, ?)').run(BATCH_ID, RUN_ID)
    db.prepare('INSERT INTO products_snapshot VALUES (?, ?, ?)').run(RUN_ID, 'video_order_配饰', 1)
    db.prepare('INSERT INTO products_snapshot VALUES (?, ?, ?)').run(RUN_ID, 'video_order_帽子', 12)
    const insertEvent = db.prepare(`
      INSERT INTO ranking_event VALUES (?, ?, ?, ?, ?, ?, '示例店铺', ?, ?, ?, ?, '', '2500~5000', '¥99', '配饰', '配饰', '配饰', '服饰内衣')
    `)
    for (const [index, eventType] of ['NEW_ENTRY', 'RANK_UP_50', 'RANK_UP_100'].entries()) {
      const eventId = index + 1
      const scopeKey = eventId === 3 ? 'video_order_帽子' : 'video_order_配饰'
      const productId = String(100_000 + eventId)
      insertEvent.run(eventId, RUN_ID, scopeKey, eventType, productId, `示例商品 ${String(eventId)}`,
        eventId === 1 ? `https://example.test/product/${productId}` : '', eventId, eventId + 50, 50)
      db.prepare('INSERT INTO report_delivery_event VALUES (?, ?)').run(BATCH_ID, eventId)
    }
  } finally {
    db.close()
  }
  await writeFile(overlayPath, [
    '- insert:',
    '    - id: storage',
    "      name: '@deepseek-ai/dsh-storage'",
    '    - id: storage-json',
    "      name: '@deepseek-ai/dsh-storage-json'",
    '      config:',
    `        root: ${JSON.stringify(join(root, 'storages').replaceAll('\\', '/'))}`,
    '    - id: storage-domain',
    "      name: '@deepseek-ai/dsh-storage-domain'",
    '      config:',
    "        backend: 'json'",
    '    - id: luopan-report',
    "      name: '@deepseek-ai/dsh-experimental-luopan-report'",
    '      config:',
    `        tokenFile: ${JSON.stringify(tokenFile.replaceAll('\\', '/'))}`,
    `        dbPath: ${JSON.stringify(dbPath.replaceAll('\\', '/'))}`,
    '',
  ].join('\n'))
  return overlayPath
}

/** Select the exact workspace whose registry record owns the report Session. */
async function connectReportWorkspace(page: Page, path: string): Promise<void> {
  await page.getByRole('textbox', { name: '选择工作区' }).click()
  const dialog = page.getByRole('dialog', { name: '选择工作区目录' })
  await dialog.waitFor({ timeout: 10_000 })
  await dialog.getByRole('button', { name: '编辑路径' }).click()
  const pathInput = dialog.getByRole('textbox', { name: '编辑路径' })
  await pathInput.fill(path)
  await pathInput.press('Enter')
  await dialog.getByRole('button', { name: '打开', exact: true }).click()
  await page.locator('[data-composer-input][contenteditable="true"][data-placeholder="描述你想要构建的内容, / 调用指令, @ 文件或对话"]')
    .waitFor({ timeout: 15_000 })
}

/** Publish the batch through the same authenticated Host route used by the collector. */
async function publishReport(workspaceId: string): Promise<{ reportId: string; sessionId: string; url: string; duplicate: boolean }> {
  const response = await scaffold!.hostFetch(LuopanReport.DELIVERIES_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [LuopanReport.TOKEN_HEADER]: TOKEN },
    body: JSON.stringify({
      version: 1,
      lane: 'main',
      batchId: BATCH_ID,
      user: 'tenant',
      workspace: workspaceId,
      scopePrefixes: ['video_order_'],
    }),
  })
  expect(response.status).toBe(200)
  const result = await response.json() as {
    reportId: string
    sessionId: string
    url: string
    duplicate: boolean
  }
  return result
}

describe('web snapshot: Luopan report delivery and sidebar', () => {
  beforeAll(async () => {
    const overlayPath = await prepareDelivery()
    scaffold = await launchWebScaffold({
      ...(MODE === 'record' ? {} : { replayFixture: FIXTURE, replayProvidersOnly: true }),
      extraOverlayPath: overlayPath,
      extraInstallAnchors: [HOST_PACKAGE, UI_PACKAGE, ...STORAGE_PACKAGES],
      profile: { packages: [{ dir: join(FIXTURE_BUNDLE, '..'), enabled: true }] },
    })
    browser = await chromium.launch()
    page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 900 } })
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectReportWorkspace(page, scaffold.workspaceCwd)
    const workspace = await scaffold.ctx.workspaceRegistry.resolveByPath(scaffold.workspaceCwd)
    if (workspace === undefined) throw new Error('connected Web workspace was not registered')
    deliveryResult = await publishReport(workspace.id)
    expect(deliveryResult).toEqual({
      reportId: '1',
      sessionId: SESSION_ID,
      url: `/?session=${SESSION_ID}&report=1`,
      duplicate: false,
    })
    expect(await publishReport(workspace.id)).toEqual({ ...deliveryResult, duplicate: true })
    const metadata = await scaffold.hostFetch(REPORT_META_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: deliveryResult.sessionId, reportId: deliveryResult.reportId }),
    })
    const metadataText = await metadata.text()
    expect(metadata.status, metadataText).toBe(200)
    expect(JSON.parse(metadataText)).toMatchObject({ batchId: BATCH_ID, reportId: '1', lane: 'main' })
    if (MODE === 'record') {
      await recordFixture(scaffold, SessionId(deliveryResult.sessionId), FIXTURE)
    }
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await page.getByText(SESSION_TITLE, { exact: true }).click()
    await page.getByLabel('会话层级').getByText(SESSION_TITLE, { exact: true }).waitFor({ timeout: 20_000 })
  }, 120_000)

  afterAll(async () => {
    const failures: unknown[] = []
    await browser?.close().catch((error: unknown) => failures.push(error))
    browser = undefined
    const closing = scaffold
    scaffold = undefined
    await closing?.close().catch((error: unknown) => failures.push(error))
    if (root !== undefined) await rm(root, { recursive: true, force: true }).catch((error: unknown) => failures.push(error))
    root = undefined
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'Luopan web snapshot teardown failed')
  })

  it.skipIf(MODE !== 'record')('records the Session emitted by the internal delivery route', () => {
    expect(deliveryResult).toEqual({
      reportId: '1',
      sessionId: SESSION_ID,
      url: `/?session=${SESSION_ID}&report=1`,
      duplicate: false,
    })
  })

  it.skipIf(MODE === 'record')('renders the persisted delivery summary in the conversation', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-luopan-report'))
    expect(await page.getByText('3 条异动 · 覆盖 4 个二级类目').count()).toBe(1)
    expect(await page.getByText('含此前积压').count()).toBe(0)
    expect(await page.getByRole('table', { name: '一级类目异动分布' }).count()).toBe(1)
    expect(await page.getByText('批次冻结 · 2026-09-22 01:00 · 北京时间').count()).toBe(1)
    expect(await page.getByText('1 个类目采集异常').count()).toBe(1)
    expect(await page.getByRole('button', { name: '查看完整报告' }).count()).toBe(1)

    const card = page.locator('[data-luopan-report="1"]')
    await card.evaluate((element) => { element.style.width = '320px' })
    expect(await card.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const cardBox = await card.boundingBox()
    const actionBox = await card.getByRole('button', { name: '查看完整报告' }).boundingBox()
    expect(cardBox).not.toBeNull()
    expect(actionBox).not.toBeNull()
    expect(actionBox!.x + actionBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width)
    await card.evaluate((element) => { element.style.removeProperty('width') })

    const snapshot = await captureStableAria(page, '[class*="centerCol"]', scaffold!.workspaceCwd)
    await compareOrRefreshGolden(UI_EXPECTED, snapshot, MODE)
    await page.goto(new URL(deliveryResult!.url, scaffold!.baseUrl).toString(), { waitUntil: 'load' })
    await page.getByText('3 条异动 · 覆盖 4 个二级类目', { exact: true }).first().waitFor({ timeout: 20_000 })
    await page.getByText('已加载 3 / 3', { exact: true }).waitFor({ timeout: 20_000 })
    expect(await page.getByRole('alertdialog', { name: '罗盘报告' }).count()).toBe(0)
    expect(await page.getByText('无法读取报告，请确认登录账号或稍后重试。', { exact: true }).count()).toBe(0)

    const panel = page.locator('section:has(> header > div > h2)')
    await panel.waitFor({ timeout: 20_000 })
    const titleLink = page.getByRole('link', { name: '示例商品 1', exact: true })
    await titleLink.waitFor({ timeout: 20_000 })
    expect(await titleLink.getAttribute('href')).toBe('https://example.test/product/100001')
    expect(await titleLink.getAttribute('target')).toBe('_blank')
    await page.getByRole('button', { name: /帽子\s*1/ }).click()
    await page.getByText('已加载 1 / 1', { exact: true }).waitFor({ timeout: 20_000 })
    await expect.poll(async () => await page.getByText('示例商品 3', { exact: true }).count()).toBeGreaterThan(0)
    await page.getByRole('button', { name: '加入候选', exact: true }).click()
    await page.getByText('已加入候选', { exact: true }).waitFor({ state: 'detached', timeout: 20_000 })
    await page.getByRole('button', { name: '管理', exact: true }).click()
    await expect.poll(async () => await page.getByText('1 件候选', { exact: true }).count()).toBe(1)
    await expect.poll(async () => await page.getByText('示例商品 3', { exact: true }).count()).toBeGreaterThan(0)
    const panelSnapshot = await captureStableAria(page, 'section:has(> header > div > h2)', scaffold!.workspaceCwd)
    await compareOrRefreshGolden(PANEL_EXPECTED, panelSnapshot, MODE)

    await page.getByRole('button', { name: '追问 1 件', exact: true }).click()
    const composer = page.locator('[data-composer-input][contenteditable="true"]')
    await expect.poll(async () => await composer.textContent()).toContain('商品 ID 100003')
    await expect.poll(async () => await composer.textContent()).toContain('全文不超过 400 字')
    const draftSnapshot = await captureStableAria(page, '[data-composer-input][contenteditable="true"]', scaffold!.workspaceCwd)
    await compareOrRefreshGolden(DRAFT_EXPECTED, draftSnapshot, MODE)
    await assertFixtureInventory(SNAPSHOT_DIR, [
      'session.v3.jsonl', 'session.v4.jsonl', 'ui.expected.md', 'panel.expected.md', 'draft.expected.md',
    ])
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  })
})
