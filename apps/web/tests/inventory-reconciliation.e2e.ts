/** Inventory workbook import and download through the assembled Web plugin. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'
import { chromium, type Browser } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, launchWebScaffold, readPersistedEvents, seedSession, watchConsole,
  webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, ZH_BROWSER_LOCALE } from './support.ts'

const inventoryPatch = fileURLToPath(new URL('../../cli/config/examples/inventory-reconciliation.cordis.yml', import.meta.url))
const pickerPatch = fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/inventory-reconciliation.xlsx', import.meta.url))
const pricedFixture = fileURLToPath(new URL('./fixtures/inventory-reconciliation-priced.xlsx', import.meta.url))
const snapshotDir = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation/', import.meta.url))
const recordedSession = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation/session.v4.jsonl', import.meta.url))
const expectedChat = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation/ui.expected.md', import.meta.url))
const turnSnapshotDir = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation-turn/', import.meta.url))
const turnSession = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation-turn/session.v4.jsonl', import.meta.url))
const turnExpectedChat = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation-turn/ui.expected.md', import.meta.url))
const commandSnapshotDir = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation-command/', import.meta.url))

it('replays a saved reconciliation in the Chat timeline', async () => {
  const owned: { scaffold?: WebScaffold; browser?: Browser } = {}
  onTestFinished(async () => {
    try { await owned.browser?.close() } finally { await owned.scaffold?.close() }
  })
  const scaffold = owned.scaffold = await launchWebScaffold({ extraOverlayPath: [inventoryPatch, pickerPatch] })
  await seedSession(scaffold, await readFile(recordedSession, 'utf8'), 'inventory-recorded-web')
  const browser = owned.browser = await chromium.launch()
  const page = await newEnglishPage(browser)
  await page.goto(scaffold.authenticatedUrl)
  await page.locator('[role="treeitem"]').first().click()
  await page.locator('[role="treeitem"]').nth(1).click()
  await page.locator('[data-inventory-status="ready"]').waitFor()
  const rendered = await captureStableAria(page, '[data-inventory-status="ready"]', scaffold.workspaceCwd)
  await compareOrRefreshGolden(expectedChat, rendered, webSnapshotMode())
  await assertFixtureInventory(snapshotDir, ['session.v4.jsonl', 'ui.expected.md'])
})

it('replays an ordinary inventory conversation and its unavailable download', async () => {
  const owned: { scaffold?: WebScaffold; browser?: Browser } = {}
  onTestFinished(async () => {
    try { await owned.browser?.close() } finally { await owned.scaffold?.close() }
  })
  const scaffold = owned.scaffold = await launchWebScaffold({ extraOverlayPath: [inventoryPatch, pickerPatch] })
  await seedSession(scaffold, await readFile(turnSession, 'utf8'), 'inventory-turn-recorded-web')
  const browser = owned.browser = await chromium.launch()
  const page = await newEnglishPage(browser)
  await page.goto(scaffold.authenticatedUrl)
  await page.locator('[role="treeitem"]').first().click()
  await page.locator('[role="treeitem"]').nth(1).click()
  await page.getByRole('paragraph').filter({ hasText: /^Inventory reconciliation completed\.$/u }).waitFor()
  const rendered = await captureStableAria(page, '[data-chat-flow]', scaffold.workspaceCwd)
  await compareOrRefreshGolden(turnExpectedChat, rendered, webSnapshotMode())
  await assertFixtureInventory(turnSnapshotDir, ['session.v4.jsonl', 'ui.expected.md'])
})

it('replays a completed inventory command with its saved totals', async () => {
  const owned: { scaffold?: WebScaffold; browser?: Browser } = {}
  onTestFinished(async () => {
    try { await owned.browser?.close() } finally { await owned.scaffold?.close() }
  })
  const scaffold = owned.scaffold = await launchWebScaffold({ extraOverlayPath: [inventoryPatch, pickerPatch] })
  await seedSession(scaffold, await readFile(join(commandSnapshotDir, 'session.v4.jsonl'), 'utf8'), 'inventory-command-web')
  const browser = owned.browser = await chromium.launch()
  const page = await newEnglishPage(browser)
  await page.goto(scaffold.authenticatedUrl)
  await page.locator('[role="treeitem"]').first().click()
  await page.locator('[role="treeitem"]').nth(1).click()
  await page.locator('[data-inventory-status="ready"]').waitFor()
  await page.getByRole('treeitem').getByText('库存核对-0918', { exact: true }).waitFor()
  const rendered = await captureStableAria(page, '[data-chat-flow]', scaffold.workspaceCwd)
  await compareOrRefreshGolden(join(commandSnapshotDir, 'ui.expected.md'), rendered, webSnapshotMode())
  await assertFixtureInventory(commandSnapshotDir, ['session.v4.jsonl', 'ui.expected.md'])

  const chinesePage = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: ZH_BROWSER_LOCALE })
  await chinesePage.goto(scaffold.authenticatedUrl)
  await chinesePage.getByRole('treeitem').first().click()
  await chinesePage.getByRole('treeitem').nth(1).click()
  const shortcuts = chinesePage.locator('[data-composer-shortcuts]')
  await shortcuts.getByRole('button', { name: '更多', exact: true }).click()
  const [picker] = await Promise.all([
    chinesePage.waitForEvent('filechooser'),
    chinesePage.getByRole('menuitem', { name: '库存核对', exact: true }).click(),
  ])
  await picker.setFiles(fixture)
  const chip = shortcuts.getByRole('button', { name: '库存核对', exact: true })
  await chip.waitFor()
  expect(await chip.innerText()).toBe('库存核对')
})

it('records the workbook command and offers a download without starting a model turn', async () => {
  const owned: { scaffold?: WebScaffold; browser?: Browser } = {}
  onTestFinished(async () => {
    try { await owned.browser?.close() } finally { await owned.scaffold?.close() }
  })
  const scaffold = owned.scaffold = await launchWebScaffold({ extraOverlayPath: [inventoryPatch, pickerPatch] })
  const events: SessionEvent[] = []
  let sessionId: SessionId | undefined
  scaffold.ctx.on('session/event', (session, event) => {
    if (event.type === 'command/run' && event.data.name === 'inventory-reconciliation') sessionId = session.id
    events.push(event)
  })
  const browser = owned.browser = await chromium.launch()
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  const uploads: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/api/session/uploadFileBinary')) uploads.push(request.url())
  })
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const scrollport = page.locator('[data-conversation-scroll]')
  const welcome = scrollport.locator('[data-conversation-hero]')
  await welcome.waitFor({ state: 'visible' })
  await page.locator('[data-composer-shortcuts]').getByRole('button', { name: 'More', exact: true }).click()
  const pendingPicker = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Inventory reconciliation', exact: true }).click()
  await (await pendingPicker).setFiles(fixture)
  const composer = scrollport.locator('[data-composer-seat]')
  await composer.getByText('inventory-reconciliation.xlsx', { exact: true }).waitFor()
  const activities = scrollport.getByRole('region', { name: 'Inventory reconciliation' })
  expect(await activities.count()).toBe(0)
  await composer.getByRole('button', { name: 'Send message', exact: true }).click()
  const activity = activities.first()
  await activity.getByText('Reconciliation complete. Transfers: 5 · Units: 98 · No units to review.', { exact: true }).waitFor()
  const sessionTitle = page.getByRole('treeitem').getByText(/^库存核对-\d{4}$/u)
  await sessionTitle.waitFor()
  const firstTitle = await sessionTitle.innerText()
  const commandText = 'Inventory reconciliation: inventory-reconciliation.xlsx'
  expect(await scrollport.locator('[data-message-bubble]').innerText()).toBe(commandText)
  expect(await welcome.isVisible()).toBe(false)
  const [scrollBounds, composerBounds, activityBounds] = await Promise.all([
    scrollport.boundingBox(), composer.boundingBox(), activity.boundingBox(),
  ])
  if (scrollBounds === null || composerBounds === null || activityBounds === null) {
    throw new Error('The scrollport, composer, and activity must all be visible')
  }
  const composerBottomGap = scrollBounds.y + scrollBounds.height - (composerBounds.y + composerBounds.height)
  expect(Math.abs(composerBottomGap)).toBeLessThanOrEqual(1)
  expect(activityBounds.y + activityBounds.height).toBeLessThanOrEqual(composerBounds.y)
  expect(await page.getByRole('dialog', { name: 'Inventory reconciliation' }).count()).toBe(0)
  const pending = page.waitForEvent('download')
  await activity.getByRole('button', { name: 'Download result', exact: true }).click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('inventory-reconciliation-库存核对.xlsx')
  expect(download.url()).toMatch(/^blob:/u)
  const parts = unzipSync(await readFile(await download.path()))
  function part(name: string): string {
    const bytes = parts[name]
    if (bytes === undefined) throw new Error(`Workbook part is missing: ${name}`)
    return strFromU8(bytes)
  }
  expect([...part('xl/workbook.xml').matchAll(/<sheet\s+[^>]*name="([^"]+)"/gu)].map(match => match[1]))
    .toEqual(['最终', '往来明细', '待核差额', '库存结余', '进货表', '出库表'])
  const finalSheet = part('xl/worksheets/sheet1.xml')
  expect(finalSheet).toContain('tabSelected="1"')
  expect(finalSheet).toContain('<autoFilter ref="A15:F20"/>')
  expect(part('xl/worksheets/sheet2.xml')).toContain('<autoFilter ref="A1:D6"/>')
  expect(part('xl/worksheets/sheet3.xml')).toContain('<autoFilter ref="A1:C1"/>')
  expect(part('xl/worksheets/sheet4.xml')).toContain('<autoFilter ref="A1:C2"/>')
  expect(part('xl/worksheets/sheet5.xml')).toContain('<f>SUM(E2:I2)</f>')
  expect(part('xl/worksheets/sheet6.xml')).toContain('<f>SUM(E2:I2)</f>')
  expect(part('xl/sharedStrings.xml')).toContain('应收合计')
  expect(part('xl/sharedStrings.xml')).toContain('<t>单价</t>')
  expect(part('xl/sharedStrings.xml')).toContain('<t>金额</t>')
  expect(part('xl/sharedStrings.xml')).toContain('结余数量（件）')
  expect(part('xl/sharedStrings.xml')).toContain('0002')
  expect(part('xl/sharedStrings.xml')).not.toContain('fixture-excluded')
  expect(uploads).toEqual([])
  await activity.locator(':scope[data-inventory-status="ready"]').waitFor()
  await page.locator('[data-composer-shortcuts]').getByRole('button', { name: 'More', exact: true }).click()
  const nextPicker = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Inventory reconciliation', exact: true }).click()
  await (await nextPicker).setFiles(pricedFixture)
  expect(await activities.count()).toBe(1)
  await activity.getByText('The result is unavailable. Choose the workbook to run it again.', { exact: true }).waitFor()
  await composer.getByRole('button', { name: 'Send message', exact: true }).click()
  const secondActivity = activities.nth(1)
  await secondActivity.getByText('Reconciliation complete. Transfers: 5 · Units: 83 · No units to review.', { exact: true }).waitFor()
  const priceWarning = secondActivity.getByText(
    'Check the source workbook for product codes with missing or invalid unit prices (2) or conflicting unit prices (1).',
    { exact: true },
  )
  await priceWarning.waitFor()
  await secondActivity.locator(':scope[data-inventory-status="ready"]').waitFor()
  const [pricedDownload] = await Promise.all([
    page.waitForEvent('download'),
    secondActivity.getByRole('button', { name: 'Download result', exact: true }).click(),
  ])
  const pricedParts = unzipSync(await readFile(await pricedDownload.path()))
  expect(strFromU8(pricedParts['xl/workbook.xml'] ?? new Uint8Array())).toContain('name="期初库存"')
  expect(strFromU8(pricedParts['xl/workbook.xml'] ?? new Uint8Array())).toContain('name="单价表"')
  expect(strFromU8(pricedParts['xl/worksheets/sheet1.xml'] ?? new Uint8Array())).toMatch(
    /<c r="F16"[^>]*><f>[^<]*D16\*E16[^<]*<\/f><v>100<\/v><\/c>/u,
  )
  expect(uploads).toEqual([])
  expect(events.filter(event => event.type === 'command/run')).toHaveLength(2)
  expect(events.filter(event => event.type === 'command/done')).toHaveLength(2)
  expect(events.filter(event => event.type === 'turn/start' || event.type === 'assistant/message'
    || event.type === 'inventory/reconciliation')).toEqual([])
  if (sessionId === undefined) throw new Error('The command did not identify its session')
  const persisted = await readPersistedEvents(scaffold, sessionId)
  expect(persisted.filter(event => event.type === 'command/done')).toHaveLength(2)
  expect(persisted.filter(event => event.type === 'session/title').map(event => event.data.title)).toEqual([firstTitle])
  expect(persisted.some(event => event.type === 'inventory/reconciliation')).toBe(false)
  await page.reload()
  await sessionTitle.waitFor()
  await scrollport.getByText('Inventory reconciliation: inventory-reconciliation-priced.xlsx', { exact: true }).waitFor()
  expect(await scrollport.getByText(commandText, { exact: true }).count()).toBe(1)
  expect(await priceWarning.count()).toBe(0)
  expect(await activity.getByText('The result is unavailable. Choose the workbook to run it again.', { exact: true }).isVisible()).toBe(true)
  expect(await activity.getByRole('button', { name: 'Download result', exact: true }).count()).toBe(0)
  expect(await activities.count()).toBe(2)
  expect(tripwire.pageErrors).toEqual([])
})
