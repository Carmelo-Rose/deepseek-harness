/** Unified product-compliance intake through the shipped Web composer. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, fixtureIdentity,
  launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/product-compliance-input', import.meta.url))
const FIXTURE = fileURLToPath(new URL('../../../snapshots/session/product-compliance-materials/session.v4.jsonl', import.meta.url))
const OVERLAY = fileURLToPath(new URL('./product-compliance-input.overlay.yml', import.meta.url))
const EXPECTED = join(SNAPSHOT_DIR, 'ui.expected.md')
const PREFIX = '请检测以下商品是否违规：'
const IMAGE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')

it('selects multiple folders and reviews folded originals and mixed product groups', async () => {
  const materialRoot = await mkdtemp(join(tmpdir(), 'dsh-product-compliance-input-'))
  const resources: { browser?: Browser; page?: Page; scaffold?: WebScaffold } = {}
  onTestFinished(async () => {
    try {
      await resources.browser?.close()
    } finally {
      try {
        await resources.scaffold?.close()
      } finally {
        await rm(materialRoot, { recursive: true, force: true })
      }
    }
  })

  const folder = join(materialRoot, '待检商品')
  await mkdir(join(folder, '详情'), { recursive: true })
  await writeFile(join(folder, '主图.png'), IMAGE)
  await writeFile(join(folder, '详情', '细节.png'), IMAGE)
  await writeFile(join(folder, '商品标题.txt'), '秋冬帽子\n')
  await writeFile(join(folder, '详情', '参数.csv'), '尺寸,颜色\nM,红\n')
  await writeFile(join(folder, 'Thumbs.db'), 'cache')
  await writeFile(join(folder, '设计稿.psd'), 'design')
  const batch = join(materialRoot, '批量商品')
  const products = ['01 围巾', '02 帽子', '03 手套', '04 袜子']
  for (const product of products) {
    await mkdir(join(batch, product), { recursive: true })
    await writeFile(join(batch, product, '主图.png'), IMAGE)
  }

  const scaffold = await launchWebScaffold({ extraOverlayPath: OVERLAY })
  resources.scaffold = scaffold
  await seedSession(scaffold, await readFile(FIXTURE, 'utf8'), fixtureIdentity('id', 1))
  const browser = await chromium.launch()
  resources.browser = browser
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 }, locale: ZH_BROWSER_LOCALE, timezoneId: 'Asia/Shanghai',
  })
  resources.page = page
  const tripwire = watchConsole(page)
  const uploadedNames: string[] = []
  page.context().on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.endsWith('/api/session/uploadFileBinary')) uploadedNames.push(url.searchParams.get('name') ?? '')
  })
  onTestFailed(() => saveFailureShot(page, 'product-compliance-input'))

  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.locator('[role="treeitem"]').first().click()
  await page.locator('[role="treeitem"]').nth(1).click()
  const composer = page.locator('[data-composer-card]')
  const input = composer.locator('[data-composer-input][contenteditable="true"]')
  const send = composer.getByRole('button', { name: '发送消息', exact: true })
  await input.waitFor({ timeout: 15_000 })
  await composer.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('menuitem', { name: '商品违禁检测', exact: true }).click()

  await expect.poll(() => input.textContent()).toBe(PREFIX)
  expect(await page.getByRole('button', { name: /选择模型/ }).count()).toBe(0)
  const activated = await captureStableAria(page, '[data-composer-card]', scaffold.workspaceCwd)

  const directoryInput = page.locator('input[type="file"][webkitdirectory]')
  await directoryInput.setInputFiles(batch)
  const picker = page.getByRole('dialog', { name: '选择子文件夹', exact: true })
  const options = picker.getByRole('option')
  await options.nth(0).click()
  await options.nth(2).click({ modifiers: ['Shift'] })
  const selectedOptions = picker.getByRole('option', { selected: true })
  expect(await selectedOptions.allTextContents()).toEqual(products.slice(0, 3))
  await options.nth(1).click({ modifiers: ['ControlOrMeta'] })
  expect(await selectedOptions.allTextContents()).toEqual([products[0], products[2]])
  const folderPicker = await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd)
  await page.setViewportSize({ width: 390, height: 700 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const addSelected = picker.getByRole('button', { name: '添加所选文件夹', exact: true })
  const pickerAction = await addSelected.boundingBox()
  expect(pickerAction).not.toBeNull()
  expect(pickerAction!.x + pickerAction!.width).toBeLessThanOrEqual(390)
  expect(pickerAction!.y + pickerAction!.height).toBeLessThanOrEqual(700)
  await addSelected.click()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect.poll(() => picker.count()).toBe(0)
  await composer.getByText('01 围巾', { exact: true }).waitFor()
  await composer.getByText('03 手套', { exact: true }).waitFor()
  expect(await composer.getByRole('button', { name: '移除', exact: true }).count()).toBe(2)
  expect(uploadedNames).toEqual([])
  const remove = composer.getByRole('button', { name: '移除', exact: true })
  await remove.first().click()
  await remove.first().click()

  await directoryInput.setInputFiles(folder)
  const folderButton = page.getByRole('button', { name: '选择整个文件夹', exact: true })
  await expect.poll(() => folderButton.textContent()).toContain('文件夹 2 个文件')
  await composer.getByText('待检商品', { exact: true }).waitFor()
  expect(await composer.locator('img').count()).toBe(0)
  await input.fill('')
  expect(await send.isEnabled()).toBe(true)
  await input.fill(PREFIX)
  for (const name of ['商品标题.txt', '参数.csv', 'Thumbs.db', '设计稿.psd']) {
    expect(await page.getByTitle(name, { exact: true }).count()).toBe(0)
  }
  const folderSelected = await captureStableAria(page, '[data-composer-card]', scaffold.workspaceCwd)

  await composer.getByRole('button', { name: '调整分组', exact: true }).click()
  const organizer = page.getByRole('dialog', { name: '确认商品分组', exact: true })
  await organizer.getByRole('button', { name: '开始检测 1 个商品', exact: true }).waitFor()
  await organizer.getByRole('button', { name: '返回编辑', exact: true }).click()
  await expect.poll(() => organizer.count()).toBe(0)
  await composer.getByRole('button', { name: '查看内容', exact: true }).click()
  await expect.poll(() => composer.locator('img').count()).toBe(2)
  await expect.poll(() => composer.locator('img')
    .evaluateAll(images => images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true)
  await composer.getByRole('button', { name: '收起内容', exact: true }).click()
  expect(await composer.locator('img').count()).toBe(0)
  expect(uploadedNames).toEqual([])

  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '选择文件或 ZIP', exact: true }).click()
  await (await chooser).setFiles({
    name: '商品素材.zip', mimeType: 'application/zip', buffer: Buffer.from('fixture-zip'),
  })
  await page.getByTitle('商品素材.zip', { exact: true }).waitFor({ timeout: 10_000 })
  await expect.poll(async () => await page.getByTitle('商品素材.zip', { exact: true }).textContent(), { timeout: 10_000 })
    .not.toContain('上传中')
  expect(uploadedNames).toEqual(['商品素材.zip'])
  const selected = await captureStableAria(page, '[data-composer-card]', scaffold.workspaceCwd)

  await send.click()
  await organizer.waitFor()
  await expect.poll(() => organizer.getByRole('textbox', { name: '商品名称', exact: true }).count()).toBe(2)
  for (const name of ['主图.png', '细节.png']) {
    await organizer.locator('li').filter({ hasText: name }).waitFor()
  }
  for (const name of ['商品标题.txt', '参数.csv', 'Thumbs.db', '设计稿.psd']) {
    expect(await organizer.locator('li').filter({ hasText: name }).count()).toBe(0)
  }
  await organizer.getByRole('button', { name: '开始检测 2 个商品', exact: true }).waitFor()
  await organizer.getByRole('button', { name: '返回编辑', exact: true }).click()
  await expect.poll(() => page.getByRole('dialog', { name: '确认商品分组', exact: true }).count()).toBe(0)
  await expect.poll(() => input.textContent()).toBe(PREFIX)
  await expect.poll(() => folderButton.textContent()).toContain('文件夹 2 个文件')
  await page.getByTitle('商品素材.zip', { exact: true }).waitFor()

  for (let index = 0; index < 36; index++) {
    await writeFile(join(folder, `素材${index}.png`), IMAGE)
  }
  await composer.getByRole('button', { name: '移除', exact: true }).click()
  await expect.poll(() => folderButton.textContent()).toBe('选择文件夹')
  await directoryInput.setInputFiles(folder)
  await expect.poll(() => folderButton.textContent()).toContain('文件夹 38 个文件')
  await send.click()
  await organizer.waitFor()
  const start = organizer.getByRole('button', { name: '开始检测 2 个商品', exact: true })
  const buttonGeometry = () => start.evaluate((button) => {
    const dialog = button.closest('[role="dialog"]')!
    const buttonRect = button.getBoundingClientRect()
    const dialogRect = dialog.getBoundingClientRect()
    return { buttonBottom: buttonRect.bottom, dialogBottom: dialogRect.bottom, viewportBottom: window.innerHeight }
  })
  const geometry = await buttonGeometry()
  expect(geometry.buttonBottom).toBeLessThanOrEqual(geometry.dialogBottom)
  expect(geometry.dialogBottom).toBeLessThanOrEqual(geometry.viewportBottom)
  const lastMaterial = organizer.locator('li').filter({ hasText: '素材35.png' })
  await lastMaterial.scrollIntoViewIfNeeded()
  await expect.poll(() => lastMaterial.isVisible()).toBe(true)
  expect((await buttonGeometry()).buttonBottom).toBeLessThanOrEqual(geometry.dialogBottom)
  await page.setViewportSize({ width: 390, height: 700 })
  const mobileGeometry = await buttonGeometry()
  expect(mobileGeometry.buttonBottom).toBeLessThanOrEqual(mobileGeometry.dialogBottom)
  expect(mobileGeometry.dialogBottom).toBeLessThanOrEqual(mobileGeometry.viewportBottom)
  await organizer.getByRole('button', { name: '返回编辑', exact: true }).click()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    const bounds = await send.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
    expect(await composer.locator('img').count()).toBe(0)
  }
  expect(uploadedNames).toEqual(['商品素材.zip'])

  await compareOrRefreshGolden(EXPECTED, [
    '# Product compliance unified input',
    '',
    '## Activated',
    '',
    activated,
    '',
    '## Choose subfolders',
    '',
    folderPicker,
    '',
    '## Folder only',
    '',
    folderSelected,
    '',
    '## Files and folder',
    '',
    selected,
  ].join('\n'), webSnapshotMode())
  await assertFixtureInventory(SNAPSHOT_DIR, ['ui.expected.md'])
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
}, 120_000)
