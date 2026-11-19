// Web e2e scenario: a recorded generate_video result resolves its durable MP4
// through the authenticated Session attachment route and the keyed video card.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, fixtureUserPrompts,
  launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/session/generate-video-tool-result/session.v3.jsonl', import.meta.url))
const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/generate-video-tool-result', import.meta.url))
const UI_EXPECTED = fileURLToPath(new URL('../../../snapshots/web/generate-video-tool-result/ui.expected.md', import.meta.url))
const MODE = webSnapshotMode()
const SEED_ID = 'generate-video-row-web-e2e'
const PROMPT = '生成一个竖屏视频：一只纸飞机穿过云层，6 秒，768p。'
const VIDEO = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d)

describe.skipIf(MODE === 'record')('web e2e: generate_video result card', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    const fixture = await readFile(FIXTURE, 'utf8')
    expect(fixtureUserPrompts(fixture)).toEqual([PROMPT])
    scaffold = await launchWebScaffold({ extraOverlayPath: fileURLToPath(new URL('./video-models.overlay.yml', import.meta.url)) })
    const ref = await scaffold.ctx.attachments.saveFile({ data: VIDEO, name: 'minimax-h3.mp4' })
    expect(ref).toEqual({
      attachmentId: 'sha256:c43403fe022af967a0b859d3e14ea12d6633f4c8ad475816b0c55d85896e8e35',
      name: 'minimax-h3.mp4',
      bytes: VIDEO.byteLength,
    })
    await seedSession(scaffold, fixture, SEED_ID)
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })

    const groupRow = page.locator('[role="treeitem"]').first()
    await groupRow.waitFor({ timeout: 15_000 })
    await groupRow.click()
    const sessionRow = page.locator('[role="treeitem"]').nth(1)
    await sessionRow.waitFor({ timeout: 10_000 })
    await sessionRow.click()
    const videoRow = page.locator('[data-video-card]')
    await videoRow.waitFor({ timeout: 15_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('renders a playable result and keeps a durable download fallback', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-generate-video-row'))
    const row = page.locator('[data-video-card]')
    await row.getByText('Generated', { exact: true }).waitFor()
    const video = row.locator('video')
    await expect.poll(() => video.getAttribute('controls')).not.toBeNull()
    const source = await video.getAttribute('src')
    expect(source).toContain(`/api/session-attachment?sessionId=${SEED_ID}&attachmentId=sha256%3Ac43403fe`)
    const download = row.getByRole('link', { name: 'Download MP4' })
    expect(await download.getAttribute('download')).toBe('minimax-h3.mp4')
    expect(await download.getAttribute('href')).toBe(source)
    await row.getByText('View full prompt', { exact: true }).click()
    await row.locator('details p').getByText('一只纸飞机穿过云层', { exact: true }).waitFor()

    const response = await scaffold.hostFetch(source as string)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('video/mp4')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(VIDEO)

    // Keep the chosen duration literal; only the measured run time is tokenized.
    const snapshot = (await captureStableAria(page, '[class*="centerCol"]', scaffold.workspaceCwd, { keepDurations: true }))
      .replace(/(Completed in )[^"\n]+/g, '$1{{duration}}')
      .replace(/\b\d{1,2}\/\d{1,2}(?= \{\{clock\}\})/g, '{{date}}')
      .replace(/\{\{date\}\} (?=\{\{clock\}\} Ran for)/g, '')
      .split(SEED_ID).join('{{seededId}}')
    await compareOrRefreshGolden(UI_EXPECTED, snapshot, MODE)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it('restores historical settings and exposes H3’s ten-second 1080p limit', async () => {
    const row = page.locator('[data-video-card]')
    await row.getByRole('button', { name: 'Edit again', exact: true }).click()
    await page.getByRole('button', { name: 'Video model', exact: true }).click()
    await page.getByRole('button', { name: /MiniMax H3/u }).click()
    expect(await page.getByRole('textbox').last().textContent()).toContain('一只纸飞机穿过云层')
    await page.getByRole('button', { name: 'Video generation settings', exact: true }).click()
    await page.getByRole('button', { name: '15s', exact: true }).click()
    await page.getByRole('combobox', { name: 'Video resolution', exact: true }).selectOption('1080p')
    const duration = page.getByRole('spinbutton', { name: 'Custom duration', exact: true })
    expect(await duration.getAttribute('aria-invalid')).toBe('true')
    expect(await duration.getAttribute('max')).toBe('10')
    await duration.fill('10')
    expect(await duration.getAttribute('aria-invalid')).toBe('false')
    expect(await page.getByRole('button', { name: '15s', exact: true }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Exit video generation', exact: true }).click()
    expect(await page.getByRole('textbox').last().textContent()).toContain('一只纸飞机穿过云层')
    expect(tripwire.pageErrors).toEqual([])
  })

  it('keeps its snapshot inventory closed', async () => {
    await assertFixtureInventory(SNAPSHOT_DIR, ['ui.expected.md'])
  })
})
