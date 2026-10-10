/** Shipped Web UI with test-owned Host entitlement declarations, not a deployed role-management flow. */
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
  try {
    const overlay = join(root, 'entitlements.yml')
    await writeFile(overlay, JSON.stringify([{ insert: [{
      id: 'image2-test-entitlements', name: '@deepseek-ai/dsh-entitlement-policy',
      config: { resetTimezone: 'Etc/UTC' },
    }] }]))
    const scaffold = await launchWebScaffold({
      extraOverlayPath: overlay,
      extraInstallAnchors: [resolve('packages/interaction/entitlement-policy/package.json')],
    })
    try {
      const policy = scaffold.ctx.get('entitlementPolicy')
      if (policy === undefined) throw new Error('fixture entitlement policy was not mounted')
      // Declarations supply the projected permission sets in this isolated fixture.
      // The management console and its role-configuration transport are outside this test.
      let dispose = policy.declare('image2.referenceModel', ['nano-banana-2.1'])
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
        await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
        await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
        const modelMenu = async (): Promise<void> => {
          const engage = page.getByRole('button', { name: '打开生成图片模式', exact: true })
          const model = page.getByRole('button', { name: '模型', exact: true })
          await engage.or(model).first().waitFor()
          if (await engage.isVisible()) await engage.click()
          await model.click()
        }
        await modelMenu()
        await page.getByRole('menuitem', { name: '同时出参考 · +1', exact: true }).click()
        await expect.poll(() => referenceFlags(page)).toEqual([true])
        await screenshot(page, '01-authorized-selected', '参考权限：Nano Banana 2.1；已选中 +1')

        dispose()
        dispose = policy.declare('image2.referenceModel', [])
        await page.reload({ waitUntil: 'load' })
        await modelMenu()
        await expect.poll(() => referenceFlags(page)).toEqual([false])
        expect(await page.getByRole('menuitem', { name: /同时出参考/ }).count()).toBe(0)
        await screenshot(page, '02-all-references-disabled', '参考权限：空列表；旧选中已清除，入口隐藏')

        dispose()
        dispose = policy.declare('image2.referenceModel', ['nano-banana-2.1'])
        await page.reload({ waitUntil: 'load' })
        await modelMenu()
        await page.getByRole('menuitem', { name: '同时出参考 · +1', exact: true }).waitFor()
        await expect.poll(() => referenceFlags(page)).toEqual([false])
        await screenshot(page, '03-permission-restored', '参考权限恢复：Nano Banana 2.1；入口恢复，未自动选中')

        await page.getByRole('menuitem', { name: '同时出参考 · +1', exact: true }).click()
        await page.getByRole('menuitem', { name: /^Nano Banana 2.1/ }).click()
        await modelMenu()
        expect(await page.getByRole('menuitem', { name: /同时出参考/ }).count()).toBe(0)
        await expect.poll(() => referenceFlags(page)).toEqual([false])
        await screenshot(page, '04-primary-excludes-reference', '主模型：Nano Banana 2.1；无适用参考，旧选中清除')
      } finally {
        dispose()
        await browser.close()
      }
    } finally {
      await scaffold.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/** Persisted reference toggles in the fixture's single Session. */
async function referenceFlags(page: Page): Promise<readonly boolean[]> {
  return page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith('dsh.image2.mode.v8.'))
    .map((key) => {
      const value = localStorage.getItem(key)
      return value !== null && (JSON.parse(value) as { includeReferenceModels: boolean }).includeReferenceModels
    }))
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
