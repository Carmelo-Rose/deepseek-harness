/** Replay the persisted Image2 events for the fixed-logo template. */
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspaceZh, ZH_BROWSER_LOCALE } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/image2-miniso-logo/session.v4.jsonl', import.meta.url))
const OVERLAY = fileURLToPath(new URL('./image2-logo.overlay.yml', import.meta.url))

it('replays one logo result for each input in the persisted session', async () => {
  vi.setSystemTime(new Date(2026, 0, 15, 12))
  let scaffold: Awaited<ReturnType<typeof launchWebScaffold>> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    scaffold = await launchWebScaffold({
      replayFixture: FIXTURE, replayProvidersOnly: true, compareReplaySession: true, extraOverlayPath: OVERLAY,
    })
    browser = await chromium.launch()
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
    await page.getByRole('button', { name: '打开生成图片模式', exact: true }).click()
    await page.getByRole('button', { name: '添加Logo', exact: true }).click()
    const data = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ffffff' } }).png().toBuffer()
    await page.locator('input[type="file"]').first().setInputFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: data },
      { name: 'two.png', mimeType: 'image/png', buffer: data },
    ])
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await expect.poll(() => page.locator('[data-image2-tile="committed"]').count(), { timeout: 30_000 }).toBe(2)
  } finally {
    const errors: unknown[] = []
    await browser?.close().catch((error: unknown) => { errors.push(error) })
    await scaffold?.close().catch((error: unknown) => { errors.push(error) })
    vi.useRealTimers()
    if (errors.length > 0) throw new AggregateError(errors, 'logo session teardown failed')
  }
}, 120_000)
