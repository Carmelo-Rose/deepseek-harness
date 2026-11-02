/** Render a saved compliance report from a recorded Session and its retained evidence. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { z } from 'zod'
import { complianceDomain, complianceReportSchema } from '../../../packages/media/product-compliance/src/schema.ts'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, fixtureIdentity,
  launchWebScaffold, realizeSeedFixture, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const SCENARIO = fileURLToPath(new URL('../../../snapshots/session/product-compliance-materials/', import.meta.url))
const OUTPUT = fileURLToPath(new URL('./expected/product-compliance-report/', import.meta.url))
const OVERLAY = fileURLToPath(new URL('./product-compliance-input.overlay.yml', import.meta.url))
const sessionId = fixtureIdentity('id', 1)
const finding = z.object({ ruleId: z.string(), status: z.enum(['issue', 'suspected', 'needs-evidence', 'unchecked']),
  summary: z.string(), suggestion: z.string(),
  evidence: z.object({ assetId: z.string().optional(), quote: z.string(), location: z.string(),
    box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() }) })
const reportResult = z.object({ type: z.literal('tool/result'), data: z.object({ message: z.object({
  toolCallId: z.literal('call_compliance_report'), content: z.tuple([z.object({ text: z.string() })]),
}) }) })
const recordedReport = z.object({ reportId: z.string(), state: z.literal('completed'), rulesVersion: z.string(),
  products: z.array(z.object({ id: z.string(), name: z.string(), state: z.literal('completed'),
    coverage: z.array(z.object({ part: z.enum(['title', 'main', 'sku', 'detail']), status: z.enum(['complete', 'partial', 'missing']) })),
    findings: z.array(finding) })) })
const assessmentInput = z.object({ type: z.literal('productCompliance/model-input'), data: z.object({
  reportId: z.string(), productId: z.string(), input: z.object({ phase: z.literal('assess'), userText: z.string() }),
}) })
const assessedMaterials = z.object({ assets: z.array(z.object({
  assetId: z.string(), relativePath: z.string(), part: z.enum(['title', 'main', 'sku', 'detail', 'unclassified']),
  width: z.number().optional(), height: z.number().optional(),
  texts: z.array(z.object({ text: z.string(), location: z.string() })),
  observations: z.array(z.object({ kind: z.enum(['brand', 'logo', 'person', 'layout', 'text', 'other']),
    scope: z.enum(['product', 'shop', 'platform', 'uncertain']), description: z.string(),
    box: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional() })),
})) })

it('opens recorded product findings with their retained image and text evidence', async () => {
  const resources: { browser?: Browser; page?: Page; scaffold?: WebScaffold } = {}
  onTestFinished(async () => {
    try { await resources.browser?.close() } finally { await resources.scaffold?.close() }
  })
  const scaffold = await launchWebScaffold({ extraOverlayPath: OVERLAY })
  resources.scaffold = scaffold
  const fixture = await readFile(join(SCENARIO, 'session.v4.jsonl'), 'utf8')
  await seedSession(scaffold, fixture, sessionId)

  const events = realizeSeedFixture(scaffold, fixture, sessionId).trim().split('\n')
  const result = events.map(line => reportResult.safeParse(JSON.parse(line))).find(event => event.success)
  if (result === undefined || !result.success) throw new Error('Recorded report result is missing')
  const recorded = recordedReport.parse(JSON.parse(result.data.data.message.content[0].text))
  const product = recorded.products.find(item => item.name === 'A')!
  const folder = recorded.products.find(item => item.name === 'MINISO-62609132')!
  const imageFinding = product.findings.find(item => item.ruleId === 'person-ai-watermark' && item.evidence.location.startsWith('A/主图/1.png'))!
  const productInput = events.map(line => assessmentInput.safeParse(JSON.parse(line)))
    .find(event => event.success && event.data.data.reportId === recorded.reportId && event.data.data.productId === product.id)
  if (productInput === undefined || !productInput.success) throw new Error('Recorded product assessment is missing')
  const productMaterials = assessedMaterials.parse(JSON.parse(productInput.data.data.input.userText)).assets
  const mainAsset = productMaterials.find(asset => asset.relativePath === 'A/主图/1.png')!
  const screenshotAsset = productMaterials.find(asset => asset.relativePath === 'A/截图.png')!
  const titleAsset = productMaterials.find(asset => asset.relativePath === 'A/标题.txt')!
  expect(imageFinding.evidence.assetId).toBe(mainAsset.assetId)
  const textFinding = product.findings.find(item => item.ruleId === 'other-brand')!
  const image = await scaffold.ctx.attachments.saveFile({ data: await readFile(join(SCENARIO, 'workspace/source/A/主图/1.png')), name: '1.png' })
  const screenshot = await scaffold.ctx.attachments.saveFile({ data: await readFile(join(SCENARIO, 'workspace/source/A/截图.png')), name: '截图.png' })
  const folderInput = events.map(line => assessmentInput.safeParse(JSON.parse(line)))
    .find(event => event.success && event.data.data.reportId === recorded.reportId && event.data.data.productId === folder.id)
  if (folderInput === undefined || !folderInput.success) throw new Error('Recorded folder assessment is missing')
  const folderMaterials = assessedMaterials.parse(JSON.parse(folderInput.data.data.input.userText)).assets
  const sku = folderMaterials.find(asset => asset.part === 'sku')!
  const detail = folderMaterials.find(asset => asset.part === 'detail')!
  const skuFile = await scaffold.ctx.attachments.saveFile({
    data: await readFile(join(SCENARIO, 'workspace/source', sku.relativePath)), name: 'SKU1.png',
  })
  const stored = complianceReportSchema.parse({
    version: 1, id: recorded.reportId, owner: sessionId, createdAt: 1, updatedAt: 2, rulesVersion: recorded.rulesVersion,
    model: 'compliance-fixture', state: recorded.state,
    products: [{ ...product,
      // Recoverability is retained report metadata, absent from the tool projection.
      retryable: true,
      assets: [
        { id: mainAsset.assetId, relativePath: mainAsset.relativePath, part: mainAsset.part, kind: 'image', file: image, mediaType: 'image/png', width: mainAsset.width, height: mainAsset.height },
        { id: screenshotAsset.assetId, relativePath: screenshotAsset.relativePath, part: screenshotAsset.part, kind: 'image', file: screenshot, mediaType: 'image/png', width: screenshotAsset.width, height: screenshotAsset.height },
        { id: textFinding.evidence.assetId, relativePath: titleAsset.relativePath, part: titleAsset.part, kind: 'text', texts: titleAsset.texts },
      ],
      recognition: [{ key: mainAsset.assetId, assetId: mainAsset.assetId, text: '', observations: mainAsset.observations, uncertain: false }],
      findings: product.findings.map((item, index) => ({ ...item, id: item.ruleId === 'other-brand' ? fixtureIdentity('id', 7)
        : item.ruleId === 'exaggerated-claim' ? fixtureIdentity('id', 8)
          : item.ruleId === 'japanese' ? fixtureIdentity('id', 9) : `finding-${index}` })),
    }, {
      ...folder,
      findings: folder.findings.map((item, index) => ({ ...item, id: `folder-finding-${index}` })),
      assets: [
        { id: sku.assetId, relativePath: sku.relativePath, part: sku.part, kind: 'image', file: skuFile,
          mediaType: 'image/png', width: sku.width, height: sku.height },
        { id: detail.assetId, relativePath: detail.relativePath, part: detail.part, kind: 'text', texts: detail.texts },
      ],
      // The tool projection omits the cache and reference row; the profile fixture checks this row before completion.
      recognition: [{ key: sku.assetId, assetId: sku.assetId, text: '', observations: sku.observations, uncertain: false }],
      masterRecord: { sheet: '2026秋冬款', row: 3, code: '62609132', name: '62609132针织帽', composition: '100%棉',
        size: '55-60', sizeDefaultUnit: 'cm', approval: 'checked' },
    }],
  })
  const domain = await scaffold.ctx.storageDomain.open(complianceDomain)
  try { await domain.table('reports').put(stored.id, stored) } finally { await domain.close() }

  const browser = await chromium.launch()
  resources.browser = browser
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: ZH_BROWSER_LOCALE, timezoneId: 'Asia/Shanghai' })
  resources.page = page
  const tripwire = watchConsole(page)
  onTestFailed(() => saveFailureShot(page, 'product-compliance-report'))
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.locator('[role="treeitem"]').first().click()
  await page.locator('[role="treeitem"]').nth(1).click()
  const originalCard = page.locator(`[data-product-compliance-report="${recorded.reportId}"]`)
  await originalCard.getByRole('button', { name: '查看报告', exact: true }).click()
  const panel = page.locator('div[data-sidebar-right-tab]').filter({ has: page.getByRole('heading', { name: '商品检测报告' }) })
  await panel.getByText('标题素材出现其他品牌NIKE', { exact: false }).first().waitFor()
  await panel.getByRole('option', { name: /标题素材出现其他品牌NIKE/ }).click()
  const uncheckedSummary = panel.locator('summary').filter({ hasText: /^\d+ 类检查暂无法判定$/ })
  const uncheckedDetails = uncheckedSummary.locator('..')
  const retryChecks = panel.getByRole('button', { name: '重试未识别图片' })
  await panel.getByText('已识别 1/2 张图片，1 张待补查', { exact: true }).waitFor()
  const remainingImage = panel.getByRole('button', { name: 'A/截图.png', exact: true })
  await remainingImage.waitFor()
  expect(await uncheckedDetails.evaluate(element => element instanceof HTMLDetailsElement && element.open)).toBe(false)
  await retryChecks.waitFor({ state: 'visible' })
  expect(await retryChecks.evaluate(element => element.closest('summary') === null)).toBe(true)
  const textEvidence = await captureStableAria(page, 'div[data-sidebar-right-tab]:has(h2)', scaffold.workspaceCwd)
  await panel.getByRole('option', { name: /人物照片右下角缺少AI生成水印/ }).first().click()
  await expect.poll(() => panel.getByRole('button', { name: '查看原图' }).locator('img')
    .evaluate(image => image instanceof HTMLImageElement ? image.naturalWidth : 0)).toBeGreaterThan(0)
  const preview = panel.getByRole('button', { name: '查看原图' })
  const marker = preview.locator('span[style]')
  expect(await marker.count()).toBe(1)
  expect(await marker.evaluate(element => ({ left: element.style.left, width: element.style.width })))
    .toEqual({ left: '50%', width: '50%' })
  const imageEvidence = await captureStableAria(page, 'div[data-sidebar-right-tab]:has(h2)', scaffold.workspaceCwd)
  await panel.getByRole('button', { name: '查看原图' }).click()
  await page.getByRole('img', { name: '1.png' }).waitFor()
  const original = await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.locator('[data-sidebar-right-mode="fullscreen"]').click()
  await page.locator('[data-sidebar-right-panel="fullscreen"]').waitFor()
  await page.setViewportSize({ width: 1280, height: 550 })
  const inspector = panel.getByRole('complementary', { name: '问题详情' })
  const productScroll = inspector.locator('..')
  const details = inspector.getByText('结论：人物照片右下角缺少AI生成水印')
  const before = await details.boundingBox()
  expect(before).not.toBeNull()
  const scrollDistance = await productScroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight
    return element.scrollTop
  })
  expect(scrollDistance).toBeGreaterThan(50)
  const after = await details.boundingBox()
  expect(after).not.toBeNull()
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2)
  await panel.getByRole('option', { name: /运营可以上架未勾选/ }).click()
  await inspector.getByText(/结论：运营可以上架未勾选/).waitFor({ state: 'visible' })
  const selected = await inspector.getByText(/结论：运营可以上架未勾选/).boundingBox()
  expect(selected).not.toBeNull()
  expect(selected!.y).toBeGreaterThanOrEqual(0)
  expect(selected!.y + selected!.height).toBeLessThanOrEqual(550)
  await page.setViewportSize({ width: 390, height: 700 })
  await expect.poll(() => inspector.evaluate(element => getComputedStyle(element).position)).toBe('static')
  await inspector.scrollIntoViewIfNeeded()
  const mobileBounds = await inspector.boundingBox()
  expect(mobileBounds).not.toBeNull()
  expect(mobileBounds!.x).toBeGreaterThanOrEqual(0)
  expect(mobileBounds!.x + mobileBounds!.width).toBeLessThanOrEqual(390)
  await retryChecks.scrollIntoViewIfNeeded()
  const retryBounds = await retryChecks.boundingBox()
  expect(retryBounds).not.toBeNull()
  expect(retryBounds!.x).toBeGreaterThanOrEqual(0)
  expect(retryBounds!.x + retryBounds!.width).toBeLessThanOrEqual(390)
  const checksWidth = await retryChecks.locator('..').evaluate(element => ({ scroll: element.scrollWidth, client: element.clientWidth }))
  expect(checksWidth.scroll).toBeLessThanOrEqual(checksWidth.client)
  await remainingImage.focus()
  await page.keyboard.press('Tab')
  expect(await retryChecks.evaluate(element => element === document.activeElement)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await productScroll.evaluate((element) => { element.scrollTop = 0 })
  await panel.getByRole('option', { name: /MINISO-62609132/ }).click()
  await panel.getByText('已检内容未发现问题', { exact: true }).first().waitFor()
  expect(await panel.getByText(/检查结果将陆续|无法确认完整检测范围/).count()).toBe(0)
  await panel.getByText('不适用：本次未提交主图', { exact: true }).waitFor()
  expect(await panel.locator('summary').filter({ hasText: '商品信息' }).count()).toBe(0)
  expect(await panel.getByText(/已读取素材：|归属不明的零碎片段/).count()).toBe(0)
  await panel.locator('summary').filter({ hasText: '其余 13 项未发现问题' }).click()
  await panel.locator('summary').filter({ hasText: '表格核对依据' }).click()
  await panel.getByText('cm', { exact: true }).waitFor()
  expect(await panel.getByText(/标题未完整取得|SKU未完整取得/).count()).toBe(0)
  const folderEvidence = await captureStableAria(page, 'div[data-sidebar-right-tab]:has(h2)', scaffold.workspaceCwd)
  await compareOrRefreshGolden(join(OUTPUT, 'ui.expected.md'), ['# Product compliance report', '', '## Text finding', '', textEvidence,
    '', '## Image evidence', '', imageEvidence, '', '## Original image', '', original, '', '## Folder material scope', '', folderEvidence].join('\n'), webSnapshotMode())
  await assertFixtureInventory(OUTPUT, ['ui.expected.md'])
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
})
