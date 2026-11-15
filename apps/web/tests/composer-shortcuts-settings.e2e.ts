/** Host-backed shortcut choices, original activation gestures, and responsive overflow. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { chromium } from 'playwright'
import type { Browser, Page } from 'playwright'
import yaml from 'js-yaml'
import { expect, it, onTestFinished } from 'vitest'
import {
  acknowledgeReloadConnectionLoss, captureStableAria, compareOrRefreshGolden,
  launchWebScaffold, watchConsole, webSnapshotMode,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/composer-shortcuts-settings/shortcuts.expected.md', import.meta.url))
const DEFAULTS = ['image2', 'generate-video', 'product-pipeline', 'image-to-prompt', 'video-to-prompt']
const VISIBLE_DEFAULTS = ['image2', 'generate-video', 'image-to-prompt', 'video-to-prompt']

async function settings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await dialog.getByRole('button', { name: 'Preferences', exact: true }).click()
  await dialog.getByRole('button', { name: 'Restore defaults', exact: true }).waitFor()
  return dialog
}

async function visibleTools(page: Page): Promise<string[]> {
  return page.locator('[data-composer-shortcuts] > [data-tool-id]:visible')
    .evaluateAll(entries => entries.map(entry => entry.getAttribute('data-tool-id')!))
}

async function mountedTools(page: Page): Promise<string[]> {
  return page.locator('[data-composer-shortcuts] > [data-tool-id]')
    .evaluateAll(entries => entries.map(entry => entry.getAttribute('data-tool-id')!))
}

async function expectDeniedToolsHidden(page: Page): Promise<void> {
  const row = page.locator('[data-composer-shortcuts]')
  await row.getByRole('button', { name: 'More', exact: true }).click()
  const menu = page.getByRole('menu').last()
  await menu.waitFor()
  for (const label of ['Generate image', 'Reverse video']) {
    expect(await menu.getByRole('menuitem', { name: label, exact: true }).count()).toBe(0)
  }
  expect(await menu.getByRole('menuitem', { name: 'Generate video', exact: true }).count()).toBeGreaterThan(0)
  expect(await menu.getByRole('menuitem', { name: 'Trim spoken pauses', exact: true }).count()).toBeGreaterThan(0)
  await page.keyboard.press('Escape')

  const dialog = await settings(page)
  const labels = await dialog.getByRole('switch').evaluateAll(entries => entries.map(entry => entry.getAttribute('aria-label') ?? ''))
  for (const label of ['Generate image', 'Reverse video']) {
    expect(labels.some(name => name.includes(label))).toBe(false)
    expect(await dialog.getByText(label, { exact: true }).count()).toBe(0)
  }
  expect(await dialog.getByRole('switch', { name: /Reverse prompt/ }).count()).toBe(1)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
}

it.skipIf(webSnapshotMode() === 'record')('persists shortcut choices, keeps original activation, and fits a narrow composer', async () => {
  const scaffold = await launchWebScaffold({ remoteAuthority: 'remote.localhost', extraOverlayPath: fileURLToPath(new URL('./fixtures/member-settings.cordis.yml', import.meta.url)) })
  const resources: { browser?: Browser } = {}
  onTestFinished(async () => {
    try { await resources.browser?.close() } finally { await scaffold.close() }
  })
  const browser = await chromium.launch()
  resources.browser = browser
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  try {
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd, 'shortcut-settings')
    await expect.poll(() => visibleTools(page)).toEqual(VISIBLE_DEFAULTS)
    const row = page.locator('[data-composer-shortcuts]')
    let dialog = await settings(page)
    expect(await dialog.getByRole('button', { name: 'Built-in plugins', exact: true }).count()).toBe(0)
    expect(await dialog.getByRole('button', { name: 'Models', exact: true }).count()).toBe(0)
    await compareOrRefreshGolden(EXPECTED, await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd), webSnapshotMode())
    for (const toggle of await dialog.getByRole('switch').all()) {
      if (await toggle.getAttribute('aria-checked') !== 'true') continue
      await toggle.click()
      await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('false')
      await expect.poll(() => toggle.isEnabled()).toBe(true)
    }
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.poll(() => visibleTools(page)).toEqual([])
    await row.getByRole('button', { name: 'More', exact: true }).click()
    const picker = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: 'Reverse prompt', exact: true }).click()
    await (await picker).setFiles([])
    await page.getByRole('button', { name: 'Exit reverse prompt', exact: true }).waitFor()
    await expect.poll(() => visibleTools(page)).toEqual(['image-to-prompt'])
    const input = page.locator('[data-composer-input][contenteditable="true"]').first()
    expect(await input.innerText()).not.toBe('')
    await page.getByRole('button', { name: 'Exit reverse prompt', exact: true }).click()
    await expect.poll(async () => (await input.innerText()).trim()).toBe('')
    await expect.poll(() => visibleTools(page)).toEqual([])

    const settingsPath = join(scaffold.harnessHome, 'profiles', 'scaffold', 'cordis.patch.yml')
    await expect.poll(() => readFile(settingsPath, 'utf8')).toContain('pinnedToolIds: []')
    const warnings = tripwire.warnings.length
    await page.reload({ waitUntil: 'load' })
    acknowledgeReloadConnectionLoss(tripwire, warnings)
    await page.locator('[data-composer-shortcuts]').waitFor()
    await expect.poll(() => visibleTools(page)).toEqual([])
    const freshPage = await newEnglishPage(browser)
    await freshPage.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await freshPage.locator('[role="treeitem"]').first().click()
    await freshPage.locator('[data-composer-shortcuts]').waitFor()
    await expect.poll(() => visibleTools(freshPage)).toEqual([])

    dialog = await settings(page)
    await dialog.getByRole('button', { name: 'Restore defaults', exact: true }).click()
    await expect.poll(() => dialog.getByRole('switch', { name: 'Remove Generate image from the composer', exact: true }).isChecked()).toBe(true)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.poll(() => visibleTools(page)).toEqual(VISIBLE_DEFAULTS)
    await expect.poll(() => visibleTools(freshPage)).toEqual(VISIBLE_DEFAULTS)
    await freshPage.close()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(async () => {
      const bounds = await row.boundingBox()
      if (bounds === null) return false
      return row.locator(':scope > [data-tool-id]:visible, :scope > [data-tools-more]:visible')
        .evaluateAll((entries, right) => entries.every(entry => entry.getBoundingClientRect().right <= right + 1), bounds.x + bounds.width)
    }).toBe(true)
    const narrow = await visibleTools(page)
    expect(narrow.length).toBeLessThan(VISIBLE_DEFAULTS.length)
    await row.getByRole('button', { name: 'More', exact: true }).click()
    const menu = page.getByRole('menu').last()
    await menu.waitFor()
    const bounds = await menu.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1680, height: 1000 })
    await expect.poll(() => visibleTools(page)).toEqual(VISIBLE_DEFAULTS)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  } catch (error) {
    await saveFailureShot(page, 'composer-shortcuts-settings')
    throw error
  }
})

it.skipIf(webSnapshotMode() === 'record')('keeps tenant-denied default pins out of the composer, More, and Shortcuts list while preserving saved ids', async () => {
  const scaffold = await launchWebScaffold({
    remoteAuthority: 'remote.localhost',
    extraOverlayPath: fileURLToPath(new URL('./fixtures/restricted-shortcuts.cordis.yml', import.meta.url)),
  })
  const resources: { browser?: Browser } = {}
  onTestFinished(async () => {
    try { await resources.browser?.close() } finally { await scaffold.close() }
  })
  const browser = await chromium.launch()
  resources.browser = browser
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  try {
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd, 'restricted-shortcuts')
    await page.locator('[data-composer-shortcuts]').waitFor()
    expect(scaffold.ctx.settings.describe().find(row => row.ns === 'ui-conversation')?.value)
      .toMatchObject({ pinnedToolIds: DEFAULTS })
    await expect.poll(() => mountedTools(page)).not.toContain('image2')
    await expect.poll(() => mountedTools(page)).not.toContain('video-to-prompt')
    await expect.poll(() => visibleTools(page)).toEqual(['generate-video', 'image-to-prompt'])
    await expectDeniedToolsHidden(page)

    let dialog = await settings(page)
    const reversePromptSwitch = dialog.getByRole('switch', { name: /Reverse prompt/ })
    const unpinReversePrompt = reversePromptSwitch
    expect(await unpinReversePrompt.isEnabled()).toBe(true)
    expect(await unpinReversePrompt.getAttribute('aria-checked')).toBe('true')
    await unpinReversePrompt.click()
    await expect.poll(() => reversePromptSwitch.getAttribute('aria-checked')).toBe('false')
    await expect.poll(() => reversePromptSwitch.isEnabled()).toBe(true)

    const settingsPath = join(scaffold.harnessHome, 'profiles', 'scaffold', 'cordis.patch.yml')
    await expect.poll(async () => yaml.load(await readFile(settingsPath, 'utf8'))).toContainEqual(
      expect.objectContaining({
        id: 'ui-conversation',
        config: { pinnedToolIds: ['image2', 'generate-video', 'product-pipeline', 'video-to-prompt'] },
      }),
    )
    expect(scaffold.ctx.settings.describe().find(row => row.ns === 'ui-conversation')?.value)
      .toMatchObject({ pinnedToolIds: ['image2', 'generate-video', 'product-pipeline', 'video-to-prompt'] })
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.poll(() => visibleTools(page)).toEqual(['generate-video'])
    await expectDeniedToolsHidden(page)

    dialog = await settings(page)
    await dialog.getByRole('button', { name: 'Restore defaults', exact: true }).click()
    await expect.poll(() => scaffold.ctx.settings.describe().find(row => row.ns === 'ui-conversation')?.value)
      .toMatchObject({ pinnedToolIds: DEFAULTS })
    await expect.poll(() => dialog.getByRole('switch', { name: /Reverse prompt/ }).getAttribute('aria-checked'))
      .toBe('true')
    await expect.poll(() => dialog.getByRole('switch', { name: /Reverse prompt/ }).isEnabled()).toBe(true)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expectDeniedToolsHidden(page)
    await expect.poll(() => visibleTools(page)).toEqual(['generate-video', 'image-to-prompt'])
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  } catch (error) {
    await saveFailureShot(page, 'composer-shortcuts-restricted')
    throw error
  }
})
