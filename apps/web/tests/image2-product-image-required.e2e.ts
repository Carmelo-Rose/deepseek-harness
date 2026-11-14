// Keyless UI interaction through the shipped Web composition.
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspaceZh, ZH_BROWSER_LOCALE } from './support.ts'

const ECOMMERCE = fileURLToPath(new URL('./expected/image2-product-image-required/ecommerce.expected.md', import.meta.url))
const VIRAL_HERO = fileURLToPath(new URL('./expected/image2-product-image-required/viral-hero.expected.md', import.meta.url))

it('holds send on image templates until a product image is attached', async () => {
  const scaffold = await launchWebScaffold({})
  try {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: ZH_BROWSER_LOCALE })
      await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
      await page.getByRole('button', { name: '打开生成图片模式', exact: true }).click()
      const send = page.getByRole('button', { name: '发送消息', exact: true })
      const upload = page.getByRole('button', { name: '上传商品图', exact: true })
      const reason = page.getByRole('status')
      for (const [name, golden] of [
        ['电商详情页', ECOMMERCE],
        ['爆款主图裂变', VIRAL_HERO],
      ] as const) {
        await page.getByRole('button', { name, exact: true }).click()
        await upload.waitFor()
        await expect.poll(() => send.isDisabled()).toBe(true)
        await expect.poll(() => reason.textContent()).toBe('请先上传商品图')
        await compareOrRefreshGolden(
          golden,
          await captureStableAria(page, '[data-composer-card]', scaffold.workspaceCwd),
          webSnapshotMode(),
        )
      }
      expect(await send.isEnabled()).toBe(false)
    } finally {
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
})
