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

it('calculates and downloads a three-sheet workbook from the composer More menu', async () => {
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
  await page.locator('[data-composer-shortcuts]').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Inventory reconciliation', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Inventory reconciliation' })
  await dialog.locator('input[type=file]').setInputFiles(fixture)
  await dialog.getByRole('button', { name: 'Calculate', exact: true }).click()
  await dialog.getByText('Transfers: 5 · Units: 98', { exact: true }).waitFor()
  await dialog.getByText('Units to review: 0', { exact: true }).waitFor()
  const pending = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download result', exact: true }).click()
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
    .toEqual(['进货表', '出库表', '最终'])
  expect(part('xl/worksheets/sheet1.xml')).toContain('<f>SUM(E2:I2)</f>')
  expect(part('xl/worksheets/sheet2.xml')).toContain('<f>SUM(E2:I2)</f>')
  expect(part('xl/sharedStrings.xml')).toContain('其他项目欠马克华菲')
  expect(part('xl/sharedStrings.xml')).toContain('库存结余')
  expect(part('xl/sharedStrings.xml')).toContain('0002')
  expect(part('xl/sharedStrings.xml')).not.toContain('fixture-excluded')
  expect(tripwire.pageErrors).toEqual([])
})
