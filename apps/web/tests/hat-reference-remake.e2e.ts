/** Recorded hat preview and template admission through the shipped Web composition. */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-tool-generate-video/types'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, seedSession, webSnapshotMode,
  type WebScaffold } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const fixturePath = fileURLToPath(new URL('../../../snapshots/session/hat-reference-remake/session.v4.jsonl', import.meta.url))
const expected = fileURLToPath(new URL('../../../snapshots/web/hat-reference-remake/ui.expected.md', import.meta.url))
const sid = SessionId('hat-reference-remake-web')
const bytes = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d)

describe.skipIf(webSnapshotMode() === 'record')('web: hat-reference-remake', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    scaffold = await launchWebScaffold({ extraOverlayPath: fileURLToPath(new URL('./video-models.overlay.yml', import.meta.url)) })
    const output = await scaffold.ctx.attachments.saveFile({ data: bytes, name: 'hat-reference-10s-480p.mp4' })
    const fixture = (await readFile(fixturePath, 'utf8')).replaceAll(`sha256:${'c'.repeat(64)}`, output.attachmentId)
    await seedSession(scaffold, fixture, sid)
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    page.on('pageerror', (error) => { console.error(error.message) })
    page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await page.getByRole('treeitem').first().click()
    await page.getByRole('treeitem').nth(1).click()
    await page.locator('[data-video-card]').waitFor({ timeout: 30_000 })
  }, 120_000)
  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('shows the generated output and review notice after replay', async () => {
    const row = page.locator('[data-video-card]')
    await row.getByRole('note').waitFor()
    expect(await row.getByRole('note').textContent()).toContain('the held item should remain unchanged')
    const download = row.getByRole('link', { name: 'Download MP4' })
    expect(await download.getAttribute('download')).toBe('hat-reference-10s-480p.mp4')
    const response = await scaffold.hostFetch((await download.getAttribute('href'))!)
    expect(response.status).toBe(200)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
    const aria = await captureStableAria(page, '[data-video-card]', scaffold.workspaceCwd)
    await compareOrRefreshGolden(expected, aria, webSnapshotMode())
  })

})
