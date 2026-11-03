/** Inventory workbook import and download through the assembled Web plugin. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'
import { chromium, type Browser } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, launchWebScaffold, seedSession, watchConsole,
  webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage } from './support.ts'

const inventoryPatch = fileURLToPath(new URL('../../cli/config/examples/inventory-reconciliation.cordis.yml', import.meta.url))
const pickerPatch = fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/inventory-reconciliation.xlsx', import.meta.url))
const snapshotDir = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation/', import.meta.url))
const recordedSession = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation/session.v4.jsonl', import.meta.url))
const expectedChat = fileURLToPath(new URL('../../../snapshots/web/inventory-reconciliation/ui.expected.md', import.meta.url))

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

it('submits a local workbook through the composer and records its result in the conversation', async () => {
  const owned: { scaffold?: WebScaffold; browser?: Browser } = {}
  onTestFinished(async () => {
    try { await owned.browser?.close() } finally { await owned.scaffold?.close() }
  })
  const scaffold = owned.scaffold = await launchWebScaffold({ extraOverlayPath: [inventoryPatch, pickerPatch] })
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
  const editor = composer.locator('[contenteditable="true"]')
  expect(await composer.getByText('inventory-reconciliation.xlsx').isVisible()).toBe(true)
  const activities = scrollport.getByRole('region', { name: 'Inventory reconciliation' })
  expect(await activities.count()).toBe(0)
  await editor.press('End')
  await editor.pressSequentially('Please reconcile this workbook')
  await composer.getByRole('button', { name: 'Send message', exact: true }).click()
  const activity = activities.first()
  await activity.getByText('Reconciliation complete. Transfers: 5 · Units: 98 · No units to review.', { exact: true }).waitFor()
  expect(await activity.getByText('Please reconcile this workbook', { exact: true }).isVisible()).toBe(true)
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
  expect(part('xl/worksheets/sheet1.xml')).toContain('tabSelected="1"')
  expect(part('xl/worksheets/sheet2.xml')).toContain('<autoFilter ref="A1:D6"/>')
  expect(part('xl/worksheets/sheet3.xml')).toContain('<autoFilter ref="A1:C1"/>')
  expect(part('xl/worksheets/sheet4.xml')).toContain('<autoFilter ref="A1:C2"/>')
  expect(part('xl/worksheets/sheet5.xml')).toContain('<f>SUM(E2:I2)</f>')
  expect(part('xl/worksheets/sheet6.xml')).toContain('<f>SUM(E2:I2)</f>')
  expect(part('xl/sharedStrings.xml')).toContain('应收合计')
  expect(part('xl/sharedStrings.xml')).toContain('结余数量（件）')
  expect(part('xl/sharedStrings.xml')).toContain('0002')
  expect(part('xl/sharedStrings.xml')).not.toContain('fixture-excluded')
  expect(uploads).toEqual([])
  await activity.locator(':scope[data-inventory-status="ready"]').waitFor()
  await page.locator('[data-composer-shortcuts]').getByRole('button', { name: 'More', exact: true }).click()
  const nextPicker = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Inventory reconciliation', exact: true }).click()
  await (await nextPicker).setFiles(fixture)
  expect(await activities.count()).toBe(1)
  await activity.getByText('The result is unavailable. Choose the workbook to run it again.', { exact: true }).waitFor()
  await composer.getByRole('button', { name: 'Send message', exact: true }).click()
  const secondActivity = activities.nth(1)
  await secondActivity.getByText('Reconciliation complete. Transfers: 5 · Units: 98 · No units to review.', { exact: true }).waitFor()
  await secondActivity.locator(':scope[data-inventory-status="ready"]').waitFor()
  expect(await secondActivity.getByText('Reconcile this inventory workbook', { exact: true }).isVisible()).toBe(true)
  await page.reload()
  await activity.getByText('Reconciliation complete. Transfers: 5 · Units: 98 · No units to review.', { exact: true }).waitFor()
  expect(await activity.getByText('Please reconcile this workbook', { exact: true }).isVisible()).toBe(true)
  expect(await activity.getByText('The result is unavailable. Choose the workbook to run it again.', { exact: true }).isVisible()).toBe(true)
  expect(await activity.getByRole('button', { name: 'Download result', exact: true }).count()).toBe(0)
  expect(await activities.count()).toBe(2)
  expect(tripwire.pageErrors).toEqual([])
})
