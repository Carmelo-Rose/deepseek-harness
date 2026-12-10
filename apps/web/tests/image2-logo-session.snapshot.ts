/** Replay persisted batches from both operations of the Image2 logo template. */
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspaceZh, ZH_BROWSER_LOCALE } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/image2-miniso-logo/session.v4.jsonl', import.meta.url))
const REMOVE_FIXTURE = fileURLToPath(new URL('../../../snapshots/web/image2-remove-logo/session.v4.jsonl', import.meta.url))
const OVERLAY = fileURLToPath(new URL('./image2-logo.overlay.yml', import.meta.url))
const REMOVE_OVERLAY = fileURLToPath(new URL('./image2-logo-removal.overlay.yml', import.meta.url))
const PRODUCT_PIPELINE = fileURLToPath(new URL('../../../packages/media/product-pipeline/package.json', import.meta.url))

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
    await page.getByRole('button', { name: '批量 Logo 处理', exact: true }).click()
    await expect.poll(() => page.getByRole('button', { name: 'Logo 操作', exact: true }).textContent()).toBe('加 Logo')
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

it('keeps uncertain logo removals in the Image2 conversation', async () => {
  vi.setSystemTime(new Date(2026, 0, 15, 12))
  let scaffold: Awaited<ReturnType<typeof launchWebScaffold>> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    scaffold = await launchWebScaffold({
      replayFixture: REMOVE_FIXTURE, replayProvidersOnly: true, compareReplaySession: true,
      extraOverlayPath: [OVERLAY, REMOVE_OVERLAY],
      extraInstallAnchors: [PRODUCT_PIPELINE],
    })
    browser = await chromium.launch()
    const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
    await page.getByRole('button', { name: '打开生成图片模式', exact: true }).click()
    await page.getByRole('button', { name: '批量 Logo 处理', exact: true }).click()
    await page.getByRole('button', { name: 'Logo 操作', exact: true }).click()
    await page.getByRole('menuitem', { name: '去 Logo', exact: true }).click()
    const dot = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#dc141e' } }).png().toBuffer()
    const data = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ffffff' } })
      .composite([{ input: dot, top: 8, left: 8 }]).png().toBuffer()
    await page.locator('input[type="file"]').first().setInputFiles([
      { name: 'first.png', mimeType: 'image/png', buffer: data },
      { name: 'second.png', mimeType: 'image/png', buffer: data },
    ])
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await expect.poll(() => page.getByText('Logo location is uncertain; image was not changed', { exact: true }).count(), {
      timeout: 30_000,
    }).toBe(2)
  } finally {
    const errors: unknown[] = []
    await browser?.close().catch((error: unknown) => { errors.push(error) })
    await scaffold?.close().catch((error: unknown) => { errors.push(error) })
    vi.useRealTimers()
    if (errors.length > 0) throw new AggregateError(errors, 'logo removal session teardown failed')
  }
}, 120_000)
