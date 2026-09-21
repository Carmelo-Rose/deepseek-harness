// Keyless UI interaction through the shipped Web composition.
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspaceZh, ZH_BROWSER_LOCALE } from './support.ts'

it('selects design-to-photo and preserves the two upload roles', async () => {
  const scaffold = await launchWebScaffold({})
  try {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
      await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
      await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
      await page.getByRole('button', { name: '打开生成图片模式', exact: true }).click()
      await page.getByRole('button', { name: '设计稿转实拍', exact: true }).click()
      const design = page.getByRole('button', { name: '目标设计稿', exact: true })
      await design.waitFor()
      const slots = page.getByText('目标设计稿', { exact: true }).locator('..').locator('..')
      expect(await page.getByRole('button', { name: '同款实拍参考', exact: true }).isDisabled()).toBe(true)
      const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1cAAAAASUVORK5CYII=', 'base64')
      await slots.locator('input[type="file"]').nth(0).setInputFiles({ name: 'design.png', mimeType: 'image/png', buffer })
      await expect.poll(() => page.getByRole('button', { name: '同款实拍参考', exact: true }).isEnabled()).toBe(true)
      await slots.locator('input[type="file"]').nth(1).setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer })
      await expect.poll(() => page.getByRole('img', { name: 'photo.png', exact: true }).count()).toBe(1)
      await page.getByRole('button', { name: '移除', exact: true }).first().click()
      await design.waitFor()
      expect(await page.getByRole('img', { name: 'photo.png', exact: true }).count()).toBe(0)
      expect(await page.getByRole('button', { name: '同款实拍参考', exact: true }).isDisabled()).toBe(true)
    } finally {
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
})
