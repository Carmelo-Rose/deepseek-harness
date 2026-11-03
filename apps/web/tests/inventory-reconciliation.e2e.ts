/** Inventory workbook import and download through the assembled Web plugin. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'
import { chromium, type Browser } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage } from './support.ts'

const inventoryPatch = fileURLToPath(new URL('../../cli/config/examples/inventory-reconciliation.cordis.yml', import.meta.url))
const pickerPatch = fileURLToPath(new URL('./pin-browse-picker.overlay.yml', import.meta.url))
const fixture = fileURLToPath(new URL('./fixtures/inventory-reconciliation.xlsx', import.meta.url))

it('calculates from the composer More menu and downloads the report in a blank conversation', async () => {
  const owned: { scaffold?: WebScaffold; browser?: Browser } = {}
  onTestFinished(async () => {
    try { await owned.browser?.close() } finally { await owned.scaffold?.close() }
  })
  const scaffold = owned.scaffold = await launchWebScaffold({ extraOverlayPath: [inventoryPatch, pickerPatch] })
  const browser = owned.browser = await chromium.launch()
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  const scrollport = page.locator('[data-conversation-scroll]')
  const welcome = scrollport.locator('[data-conversation-hero]')
  await welcome.waitFor({ state: 'visible' })
  await page.locator('[data-composer-shortcuts]').getByRole('button', { name: 'More', exact: true }).click()
  const pendingPicker = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Inventory reconciliation', exact: true }).click()
  await (await pendingPicker).setFiles(fixture)
  const activity = scrollport.getByRole('region', { name: 'Inventory reconciliation' })
  await activity.getByText('Reconciliation complete. Transfers: 5 · Units: 98 · No units to review.', { exact: true }).waitFor()
  expect(await welcome.isVisible()).toBe(false)
  const composer = scrollport.locator('[data-composer-seat]')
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
  await activity.getByRole('button', { name: 'Dismiss card', exact: true }).click()
  await activity.waitFor({ state: 'detached' })
  await welcome.waitFor({ state: 'visible' })
  expect(tripwire.pageErrors).toEqual([])
})
