/** Shipped Web UI with test-owned Host entitlement configuration, not a deployed role-management flow. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright'
import { expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-entitlement-policy'
import { launchWebScaffold } from './scaffold.ts'
import { connectFreshWorkspaceZh, ZH_BROWSER_LOCALE } from './support.ts'

it('hides revoked references, restores the option, and clears it when the primary excludes the permitted model', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-image2-reference-ui-'))
  const overlay = async (name: string, referenceModels: readonly string[]): Promise<string> => {
    const path = join(root, `${name}.yml`)
    await writeFile(path, JSON.stringify([{ insert: [{
      id: 'image2-test-entitlements', name: '@deepseek-ai/dsh-entitlement-policy',
      config: {
        resetTimezone: 'Etc/UTC',
        // The policy narrows the vocabulary its consumers declare; the
        // management console and its role-configuration transport are outside
        // this test.
        allow: { 'image2.referenceModel': referenceModels },
      },
    }] }]))
    return path
  }
  const grantedOverlay = await overlay('granted', ['nano-banana-2.1'])
  const revokedOverlay = await overlay('revoked', [])
  try {
    const browser = await chromium.launch()
    try {
      const withScaffold = async (overlayPath: string, run: (page: Page) => Promise<void>): Promise<void> => {
        const scaffold = await launchWebScaffold({
          extraOverlayPath: overlayPath,
          extraInstallAnchors: [resolve('packages/interaction/entitlement-policy/package.json')],
        })
        try {
          const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
          try {
            await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
            await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
            await run(page)
          } finally {
            await page.close()
          }
        } finally {
          await scaffold.close()
        }
      }

      await withScaffold(grantedOverlay, async (page) => {
        await openModelMenu(page)
        await page.getByRole('menuitem', { name: '同时出参考 · +1', exact: true }).click()
        await expect.poll(() => storedIncludeReferenceModels(page)).toBe(true)
        await screenshot(page, '01-authorized-selected', '参考权限：Nano Banana 2.1；已选中 +1')
      })

      await withScaffold(revokedOverlay, async (page) => {
        await ensureEngaged(page)
        // Persisting any setting writes the whole composer state, which gives
        // this fixture a stored selection to revoke.
        await page.getByRole('button', { name: '生成张数', exact: true }).click()
        await page.getByRole('menuitem', { name: '2 张', exact: true }).click()
        await expect.poll(() => storedIncludeReferenceModels(page)).toBe(false)
        await storeIncludedReferenceToggle(page)
        await page.reload({ waitUntil: 'load' })
        await expect.poll(() => storedIncludeReferenceModels(page)).toBe(false)
        await openModelMenu(page)
        expect(await page.getByRole('menuitem', { name: /同时出参考/ }).count()).toBe(0)
        await screenshot(page, '02-all-references-disabled', '参考权限：空列表；旧选中已清除，入口隐藏')
      })

      await withScaffold(grantedOverlay, async (page) => {
        await openModelMenu(page)
        await page.getByRole('menuitem', { name: '同时出参考 · +1', exact: true }).waitFor()
        await page.getByRole('menuitem', { name: '同时出参考 · +1', exact: true }).click()
        // The click turns the toggle on only if a restored permission does not
        // auto-select it.
        await expect.poll(() => storedIncludeReferenceModels(page)).toBe(true)
        await screenshot(page, '03-permission-restored', '参考权限恢复：Nano Banana 2.1；入口恢复，未自动选中')

        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await openModelMenu(page)
        await page.getByRole('menuitem', { name: 'Nano Banana 2.1', exact: true }).click()
        await expect.poll(() => storedIncludeReferenceModels(page)).toBe(false)
        await openModelMenu(page)
        expect(await page.getByRole('menuitem', { name: /同时出参考/ }).count()).toBe(0)
        await screenshot(page, '04-primary-excludes-reference', '主模型：Nano Banana 2.1；无适用参考，旧选中清除')
      })
    } finally {
      await browser.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/** Open the Image2 mode (when the composer is idle) and its primary model menu. */
async function openModelMenu(page: Page): Promise<void> {
  await ensureEngaged(page)
  await page.getByRole('button', { name: '模型', exact: true }).click()
}

/** Engage the Image2 composer mode unless a reload restored it already. */
async function ensureEngaged(page: Page): Promise<void> {
  const engage = page.getByRole('button', { name: '打开生成图片模式', exact: true })
  const model = page.getByRole('button', { name: '模型', exact: true })
  await engage.or(model).first().waitFor()
  if (await engage.isVisible()) await engage.click()
}

/** The persisted reference toggle of the fixture's single Session. */
async function storedIncludeReferenceModels(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find(candidate => /^dsh\.image2\.mode\.v\d+\./.test(candidate))
    if (key === undefined) return false
    const value = localStorage.getItem(key)
    if (value === null) return false
    return (JSON.parse(value) as { includeReferenceModels?: boolean }).includeReferenceModels === true
  })
}

/** Rewrite the persisted composer state as if the user had enabled references. */
async function storeIncludedReferenceToggle(page: Page): Promise<void> {
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(candidate => /^dsh\.image2\.mode\.v\d+\./.test(candidate))
    if (key === undefined) throw new Error('image2 mode composer state was not persisted')
    const value = localStorage.getItem(key)
    if (value === null) throw new Error('image2 mode composer state was not persisted')
    const state = JSON.parse(value) as Record<string, unknown>
    localStorage.setItem(key, JSON.stringify({ ...state, includeReferenceModels: true }))
  })
}

/** Optional annotated screenshots for a human review of this test fixture. */
async function screenshot(page: Page, name: string, state: string): Promise<void> {
  const directory = process.env.DSH_IMAGE2_REFERENCE_SCREENSHOTS
  if (directory === undefined) return
  await mkdir(directory, { recursive: true })
  await page.evaluate((label) => {
    let banner = document.getElementById('image2-test-fixture-label')
    if (banner === null) {
      banner = document.createElement('div')
      banner.id = 'image2-test-fixture-label'
      banner.style.cssText = 'position:fixed;top:10px;left:24px;z-index:2147483647;padding:12px 18px;background:#fff3c4;color:#372b00;border:1px solid #ba941d;border-radius:8px;font:14px sans-serif;pointer-events:none'
      document.body.append(banner)
    }
    banner.textContent = `Issue #66 · 测试 fixture（非线上管理台）· ${label}`
  }, state)
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true })
}
