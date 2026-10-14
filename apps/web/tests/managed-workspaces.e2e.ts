// Keyless browser coverage for the LAN-style managed Workspace composition.
// It exercises the three browser intents, Host-owned directory placement,
// scratch cwd allocation, retirement, archive projection, and retained files.
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, Locator, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  assertFixtureInventory,
  captureStableAria,
  compareOrRefreshGolden,
  launchWebScaffold,
  watchConsole,
  webSnapshotMode,
  type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/managed-workspaces', import.meta.url))
const ADD_FLOW_EXPECTED = join(SNAPSHOT_DIR, 'add-flow.expected.md')
const MODE = webSnapshotMode()

describe('web e2e: LAN managed Workspaces', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  function roots() {
    const value = scaffold.managedWorkspaceRoots
    if (value === undefined) throw new Error('managed Workspace roots were not installed')
    return value
  }

  async function openAddFlow(): Promise<Locator> {
    await page.getByRole('button', { name: 'Add workspace' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Add workspace' })
    const menuItem = page.getByRole('menuitem', { name: 'Add workspace' })
    await expect.poll(async () => {
      const [dialogs, menuItems] = await Promise.all([dialog.count(), menuItem.count()])
      return dialogs + menuItems
    }, { timeout: 10_000 }).toBeGreaterThan(0)
    if (await dialog.count() === 0) {
      await menuItem.click()
    }
    await dialog.waitFor({ timeout: 10_000 })
    return dialog
  }

  async function clickWorkspaceAction(title: string, action: string): Promise<void> {
    const row = page.locator('[role="treeitem"]').filter({ hasText: title }).first()
    const trigger = row.getByRole('button', { name: `Workspace actions for ${title}` })
    await expect.poll(async () => {
      await row.hover()
      return await trigger.isVisible()
    }, { timeout: 10_000 }).toBe(true)
    await trigger.click()
    await page.getByRole('menuitem', { name: action }).click()
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold({ managedWorkspaces: true })
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('shows only the three managed intents and matches the keyless aria golden', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-managed-add-flow'))
    const dialog = await openAddFlow()
    const snapshot = await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd)
    await compareOrRefreshGolden(ADD_FLOW_EXPECTED, snapshot, MODE)
    expect(await dialog.getByLabel('Edit path').count()).toBe(0)
    expect(await dialog.getByText(roots().workspacesRoot).count()).toBe(0)
    await dialog.getByRole('button', { name: 'Close' }).click()
  })

  it('opens a focused scratch composer from New session when no Workspace exists', async () => {
    expect(scaffold.ctx.workspaceRegistry.list()).toHaveLength(0)
    const before = new Set(scaffold.ctx.agents.list().map(agent => agent.id))

    await page.getByRole('button', { name: 'New session', exact: true }).last().click()

    await expect.poll(() => scaffold.ctx.agents.list().find(agent =>
      !before.has(agent.id) && dirname(agent.session.header.cwd ?? '') === roots().scratchRoot,
    )?.session.header.cwd, { timeout: 10_000 }).toBeTruthy()
    const composer = page.locator('[data-composer-input][contenteditable="true"]')
    await composer.waitFor({ timeout: 10_000 })
    await expect.poll(() => composer.evaluate(element => document.activeElement === element)).toBe(true)
  })

  it('creates a named Workspace below the managed root', async () => {
    const dialog = await openAddFlow()
    await dialog.getByRole('button', { name: 'Create blank workspace' }).click()
    await dialog.getByLabel('Workspace name').fill('Managed Project')
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 10_000 })

    const path = join(roots().workspacesRoot, 'managed-project')
    await expect.poll(
      () => scaffold.ctx.workspaceRegistry.list().find(workspace => workspace.title === 'Managed Project')?.path,
      { timeout: 10_000 },
    ).toBe(path)
    expect((await lstat(path)).isDirectory()).toBe(true)
    await writeFile(join(path, 'retained.txt'), 'retained\n')
  })

  it('adopts only a first-level candidate without displaying an absolute path', async () => {
    const candidatePath = join(roots().workspacesRoot, 'existing-project')
    await mkdir(candidatePath, { recursive: true })
    const dialog = await openAddFlow()
    await dialog.getByRole('button', { name: 'Add existing directory' }).click()
    await dialog.getByText('existing-project', { exact: true }).waitFor({ timeout: 10_000 })
    expect(await dialog.textContent()).not.toContain(roots().workspacesRoot)
    await dialog.getByLabel('existing-project').check()
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 10_000 })
    await expect.poll(
      () => scaffold.ctx.workspaceRegistry.list().some(workspace => workspace.path === candidatePath),
      { timeout: 10_000 },
    ).toBe(true)
  })

  it('creates an ungrouped Session in its own persistent scratch directory', async () => {
    const before = new Set(scaffold.ctx.agents.list().map(agent => agent.id))
    const dialog = await openAddFlow()
    await dialog.getByRole('button', { name: 'Continue without a workspace' }).click()
    await dialog.waitFor({ state: 'hidden', timeout: 10_000 })
    // A preceding Workspace selection may still be completing when this test
    // starts. Identify the scratch creation by its Host-owned location instead
    // of assuming it is the first asynchronously published Agent.
    const scratchAgent = () => scaffold.ctx.agents.list().find(agent =>
      !before.has(agent.id) && dirname(agent.session.header.cwd ?? '') === roots().scratchRoot,
    )
    await expect.poll(scratchAgent, { timeout: 10_000 }).toBeDefined()
    const created = scratchAgent()
    expect(created?.session.header.cwd).toBeDefined()
    expect(dirname(created?.session.header.cwd ?? '')).toBe(roots().scratchRoot)
    expect((await lstat(created?.session.header.cwd ?? '')).isDirectory()).toBe(true)
    const composer = page.locator('[data-composer-input]')
    await expect.poll(
      async () => await composer.getAttribute('contenteditable'),
      { timeout: 10_000 },
    ).toBe('true')
    expect(await composer.getAttribute('aria-disabled')).not.toBe('true')
  })

  it('retires a Workspace into administrator retention and archives its Sessions', async () => {
    const workspace = scaffold.ctx.workspaceRegistry.list()
      .find(entry => entry.title === 'Managed Project')
    if (workspace === undefined) throw new Error('created managed Workspace is missing')
    await expect.poll(() => scaffold.ctx.workspaceRegistry.accountedSessionIds(workspace.id)?.length, {
      timeout: 10_000,
    }).toBeGreaterThan(0)
    const sessionIds = scaffold.ctx.workspaceRegistry.accountedSessionIds(workspace.id) ?? []

    await clickWorkspaceAction('Managed Project', 'Delete workspace')
    const dialog = page.getByRole('dialog', { name: 'Delete workspace' })
    expect(await dialog.textContent()).toContain('Files move to administrator retention')
    await dialog.getByRole('button', { name: 'Delete workspace' }).click()
    await expect.poll(() => scaffold.ctx.workspaceRegistry.get(workspace.id), { timeout: 10_000 })
      .toBeUndefined()

    const retained = join(roots().retiredRoot, String(workspace.id), 'workspace')
    expect((await lstat(retained)).isDirectory()).toBe(true)
    expect(await readFile(join(retained, 'retained.txt'), 'utf8')).toBe('retained\n')
    const manifest = JSON.parse(await readFile(
      join(roots().retiredRoot, '.journal', `${String(workspace.id)}.json`),
      'utf8',
    )) as { status: string; sessionIds: string[] }
    expect(manifest).toMatchObject({ status: 'completed', sessionIds })
    expect(scaffold.ctx.workspaceRegistry.archivedSessionIds).toEqual(expect.arrayContaining([...sessionIds]))
    await expect.poll(() => page.getByText('Managed Project', { exact: true }).count(), { timeout: 10_000 })
      .toBe(0)
  }, 90_000)

  it.skipIf(MODE === 'record')('issued zero model calls and stayed clean', async () => {
    expect(tripwire.warnings).toEqual([])
    expect(tripwire.pageErrors).toEqual([])
    await assertFixtureInventory(SNAPSHOT_DIR, ['add-flow.expected.md'])
  })
})
