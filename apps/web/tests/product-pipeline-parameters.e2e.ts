/** Product configuration uses the real Remote, parameter storage and browser entry without starting generation. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, REPO_ROOT, ZH_BROWSER_LOCALE } from './support.ts'

const expected = fileURLToPath(new URL('./expected/product-pipeline/', import.meta.url))

it('summarizes product facts, preserves editor values and copies only the current brand history', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-product-parameters-web-'))
  const resources: { scaffold?: WebScaffold; browser?: Browser } = {}
  onTestFinished(async () => {
    try { await resources.browser?.close() } finally {
      try { await resources.scaffold?.close() } finally { await rm(root, { recursive: true, force: true }) }
    }
  })
  const sourceRoot = join(root, 'products')
  for (const relative of ['Brand A/Stock/sku-1', 'Brand A/Stock/sku-2', 'Brand B/Stock/sku-3']) {
    await mkdir(join(sourceRoot, relative, '原图'), { recursive: true })
  }
  const overlay = join(root, 'product.yml')
  await writeFile(overlay, JSON.stringify([{ insert: [
    { id: 'product-pipeline', name: '@deepseek-ai/dsh-product-pipeline',
      config: { sourceRoot, detailRoot: join(root, 'output'), browseFolders: ['Brand A/Stock', 'Brand B/Stock'] } },
    { id: 'ui-product-pipeline', name: '@deepseek-ai/dsh-ui-product-pipeline' },
  ] }]))
  const scaffold = await launchWebScaffold({ extraOverlayPath: overlay,
    extraInstallAnchors: [
      join(REPO_ROOT, 'packages/media/product-pipeline/package.json'),
      join(REPO_ROOT, 'packages/media/ui-product-pipeline/package.json'),
    ] })
  resources.scaffold = scaffold
  const browser = await chromium.launch()
  resources.browser = browser
  const page = await newEnglishPage(browser, 800)
  await page.setViewportSize({ width: 1280, height: 800 })
  const evidenceRoot = join(REPO_ROOT, '.playwright-mcp')
  await mkdir(evidenceRoot, { recursive: true })
  const evidence = await mkdtemp(join(evidenceRoot, 'product-parameters-'))
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl)
  await connectFreshWorkspace(page, scaffold.workspaceCwd)

  async function openProductSettings(target: typeof page, language: 'en' | 'zh'): Promise<void> {
    const openButton = target.getByRole('button', { name: language === 'en'
      ? /Open product-set settings|Edit product-set settings/
      : /打开商品套图设置|编辑商品套图设置/ })
    if (await openButton.isVisible()) {
      await openButton.click()
      return
    }
    await target.locator('[data-composer-shortcuts] [data-tools-more]').getByRole('button', { name: language === 'en' ? 'More' : '更多', exact: true }).click()
    await target.getByRole('menuitem', { name: language === 'en' ? 'Product set' : '商品套图', exact: true }).click()
  }

  let previewChecked = false
  async function pick(brand: string, code: string): Promise<void> {
    await openProductSettings(page, 'en')
    const up = page.getByRole('button', { name: 'Go up one folder', exact: true })
    while (await up.isVisible()) await up.click()
    await page.getByRole('button', { name: brand, exact: true }).click()
    await page.getByRole('button', { name: 'Stock', exact: true }).click()
    await expect.poll(() => page.getByText('No originals', { exact: true }).count()).toBe(brand === 'Brand A' ? 2 : 1)
    await page.getByRole('radio', { name: code, exact: true }).check()
    await page.getByRole('radio', { name: 'Detail pages Detail pages only', exact: true }).check()
    await page.getByRole('radio', { name: 'Young Adults 25–40', exact: true }).check()
    if (!previewChecked) {
      const opener = page.getByRole('button', { name: 'Enlarge preview: Young Adults 25–40', exact: true })
      const cardImage = opener.locator('img')
      await expect.poll(() => cardImage.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
      expect(await cardImage.getAttribute('src')).toMatch(/^api\/product-pipeline\/template-preview\?/u)
      expect(await cardImage.getAttribute('src')).toContain('thumb=1')
      await opener.click()
      const preview = page.getByRole('dialog', { name: 'Template preview', exact: true })
      const fullImage = preview.getByRole('img', { name: 'Young Adults 25–40', exact: true })
      await expect.poll(() => fullImage.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
      expect(await fullImage.getAttribute('src')).toMatch(/^api\/product-pipeline\/template-preview\?/u)
      expect(await fullImage.getAttribute('src')).not.toContain('thumb=1')
      await preview.getByRole('button', { name: 'Close the preview', exact: true }).click()
      previewChecked = true
    }
    await page.getByRole('button', { name: 'Edit parameters', exact: true }).click()
    await expect.poll(() => page.getByLabel('Product code', { exact: true }).isEnabled()).toBe(true)
  }

  await pick('Brand A', 'sku-2')
  await page.getByLabel('Product code', { exact: true }).fill('sku-2')
  await page.getByLabel('Material', { exact: true }).fill('Cotton')
  await page.getByRole('button', { name: 'Fill the composer', exact: true }).click()
  await page.getByRole('dialog', { name: 'Product-set settings', exact: true }).waitFor({ state: 'hidden' })
  await pick('Brand B', 'sku-3')
  await page.getByLabel('Product code', { exact: true }).fill('sku-3')
  await page.getByLabel('Material', { exact: true }).fill('Wool')
  await page.getByRole('button', { name: 'Fill the composer', exact: true }).click()
  await page.getByRole('dialog', { name: 'Product-set settings', exact: true }).waitFor({ state: 'hidden' })
  await pick('Brand A', 'sku-1')
  await page.getByLabel('Product code', { exact: true }).fill('sku-1')
  await page.getByLabel('Product name', { exact: true }).fill('Baseball cap')
  await page.getByLabel('Size', { exact: true }).fill('56–60 cm')
  const dialog = page.getByRole('dialog', { name: 'Product-set settings', exact: true })
  await compareOrRefreshGolden(join(expected, 'editor.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
  await page.screenshot({ path: join(evidence, 'editor.png'), animations: 'disabled' })
  const fields = await dialog.locator('input:not([type="radio"]):not([type="checkbox"]):not([type="search"]), textarea').all()
  for (const field of fields) {
    const box = await field.boundingBox(), panel = await dialog.boundingBox()
    expect(box !== null && panel !== null && box.x >= panel.x && box.x + box.width <= panel.x + panel.width).toBe(true)
  }
  await page.getByRole('button', { name: 'Copy from history', exact: true }).click()
  await page.getByRole('button', { name: 'Stock/sku-2', exact: true }).waitFor()
  expect(await dialog.getByRole('button', { name: /sku-3/ }).count()).toBe(0)
  await compareOrRefreshGolden(join(expected, 'copy.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
  await page.getByRole('button', { name: 'Stock/sku-2', exact: true }).click()
  expect(await page.getByLabel('Product code', { exact: true }).inputValue()).toBe('sku-1')
  expect(await page.getByLabel('Material', { exact: true }).inputValue()).toBe('Cotton')
  await page.getByRole('button', { name: 'Back to generation settings', exact: true }).click()
  await compareOrRefreshGolden(join(expected, 'summary.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
  await page.screenshot({ path: join(evidence, 'summary.png'), animations: 'disabled' })
  await page.getByRole('tab', { name: 'Product parameters (optional)', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Include the parameter page in this run', exact: true }).uncheck()
  expect(await page.getByLabel('Material', { exact: true }).isVisible()).toBe(false)
  await page.getByRole('checkbox', { name: 'Include the parameter page in this run', exact: true }).check()
  expect(await page.getByLabel('Material', { exact: true }).inputValue()).toBe('Cotton')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1280, 420]) {
      await page.setViewportSize({ width, height: 800 })
      const box = await dialog.boundingBox()
      expect(box !== null && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 800).toBe(true)
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.getByRole('button', { name: 'Back to generation settings', exact: true }).click()
  await page.getByRole('radio', { name: 'Scarf · Universal', exact: true }).check()
  await page.getByRole('button', { name: 'Edit parameters', exact: true }).click()
  const retainedPage = page.getByRole('checkbox', { name: 'Include the parameter page in this run', exact: true })
  expect(await retainedPage.isChecked()).toBe(true)
  expect(await retainedPage.isEnabled()).toBe(false)
  for (const field of ['Product code', 'Brand', 'Product name', 'Material', 'Size']) {
    await page.getByLabel(field, { exact: true }).fill('')
  }
  await page.getByLabel('Material', { exact: true }).fill('Cotton\nPolyester')
  await expect.poll(() => page.getByRole('button', { name: 'Fill the composer', exact: true }).isEnabled()).toBe(false)
  expect(await page.getByRole('alert').textContent()).toContain('Material')
  await page.getByLabel('Material', { exact: true }).fill('')
  await expect.poll(() => page.getByLabel('Material', { exact: true }).getAttribute('aria-invalid')).toBeNull()
  await expect.poll(() => page.getByRole('button', { name: 'Fill the composer', exact: true }).isEnabled()).toBe(true)
  await compareOrRefreshGolden(join(expected, 'scarf-parameters.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
  await page.screenshot({ path: join(evidence, 'scarf-parameters.png'), animations: 'disabled' })
  await page.getByRole('button', { name: 'Back to generation settings', exact: true }).click()
  await compareOrRefreshGolden(join(expected, 'scarf-summary.expected.md'),
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
  await page.screenshot({ path: join(evidence, 'scarf-summary.png'), animations: 'disabled' })
  const zhPage = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: ZH_BROWSER_LOCALE, timezoneId: 'Asia/Shanghai' })
  await zhPage.emulateMedia({ colorScheme: 'light' })
  await zhPage.goto(scaffold.authenticatedUrl)
  await openProductSettings(zhPage, 'zh')
  await zhPage.getByRole('button', { name: 'Brand A', exact: true }).click()
  await zhPage.getByRole('button', { name: 'Stock', exact: true }).click()
  await expect.poll(() => zhPage.getByText('无原图', { exact: true }).count()).toBe(2)
  await zhPage.getByRole('radio', { name: 'sku-1', exact: true }).check()
  await zhPage.getByRole('radio', { name: '详情图 仅详情图', exact: true }).check()
  await zhPage.getByRole('radio', { name: '年轻人群25-40', exact: true }).check()
  await zhPage.getByRole('button', { name: '编辑参数', exact: true }).click()
  await expect.poll(() => zhPage.getByLabel('商品编号', { exact: true }).isEnabled()).toBe(true)
  await zhPage.getByLabel('商品编号', { exact: true }).fill('62604171')
  await zhPage.getByLabel('商品品牌', { exact: true }).fill('型麦')
  await zhPage.getByLabel('商品名称', { exact: true }).fill('水洗棉棒球帽')
  await zhPage.getByLabel('商品材质', { exact: true }).fill('100% 棉')
  await zhPage.getByLabel('商品尺寸', { exact: true }).fill('头围 56–60 cm')
  await zhPage.screenshot({ path: join(evidence, 'editor-zh.png'), animations: 'disabled' })
  await zhPage.getByRole('button', { name: '返回生成设置', exact: true }).click()
  await zhPage.screenshot({ path: join(evidence, 'summary-zh.png'), animations: 'disabled' })
  expect(tripwire.pageErrors).toEqual([])
})
