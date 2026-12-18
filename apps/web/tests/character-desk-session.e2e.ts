/** Keyless Chromium replay: the character desk belongs to the Session that opened it. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold, seedSession } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const SEED = fileURLToPath(new URL('../../../snapshots/web/seeded-history/session.v3.jsonl', import.meta.url))

it('keeps the workbench with its owning Session while navigating away and back', async () => {
  const scaffold = await launchWebScaffold()
  const browser = await chromium.launch()
  onTestFinished(async () => {
    try { await browser.close() } finally { await scaffold.close() }
  })

  const recorded = await readFile(SEED, 'utf8')
  const sessionA = await seedSession(scaffold, recorded, 'character-desk-session-a')
  const sessionB = await seedSession(scaffold, recorded, 'character-desk-session-b')
  const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd)
  await workspace.attachSession(sessionA)
  await workspace.attachSession(sessionB)

  const page = await newEnglishPage(browser)
  const localOrigin = new URL(scaffold.authenticatedUrl).origin
  const blockedExternal: string[] = []
  await page.route('**/*', (route) => {
    const requestUrl = route.request().url()
    if (new URL(requestUrl).origin === localOrigin) return route.continue()
    blockedExternal.push(requestUrl)
    return route.abort()
  })
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  const rowA = page.locator('[data-row-key="session:character-desk-session-a"]')
  const rowB = page.locator('[data-row-key="session:character-desk-session-b"]')
  await rowA.waitFor()
  await rowA.click()
  await page.locator('[data-composer-seat]').waitFor({ state: 'visible' })

  const shortcuts = page.locator('[data-composer-shortcuts]')
  await shortcuts.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Hero image workbench', exact: true }).click()
  await page.locator('html[data-character-desk]').waitFor({ state: 'attached' })
  await page.locator('[data-composer-seat]').waitFor({ state: 'hidden' })

  await rowB.click()
  await page.getByText('Use the read tool twice in one assistant message:', { exact: false }).waitFor({ state: 'visible' })
  await page.locator('html[data-character-desk]').waitFor({ state: 'detached' })
  await page.locator('[data-composer-seat]').waitFor({ state: 'visible' })

  await rowA.click()
  await page.locator('html[data-character-desk]').waitFor({ state: 'attached' })
  await page.locator('[data-composer-seat]').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Back to home', exact: true }).click()
  await page.locator('html[data-character-desk]').waitFor({ state: 'detached' })
  await page.locator('[data-composer-seat]').waitFor({ state: 'visible' })
  expect(blockedExternal).toEqual([])
})
