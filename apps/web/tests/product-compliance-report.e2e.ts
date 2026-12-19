/** Render a saved compliance report from a recorded Session and its retained evidence. */
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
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
const publication = z.object({ type: z.literal('productCompliance/report-published'), data: z.object({ reportId: z.string() }) })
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
  const evidenceParent = fileURLToPath(new URL('../../../.artifacts/compliance-report/', import.meta.url))
  await mkdir(evidenceParent, { recursive: true })
  const evidenceRoot = await mkdtemp(join(evidenceParent, 'run-'))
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
      findings: product.findings.map((item, index) => {
        let id: string
        if (item.ruleId === 'other-brand') id = fixtureIdentity('id', 7)
        else if (item.ruleId === 'exaggerated-claim') id = fixtureIdentity('id', 8)
        else if (item.ruleId === 'japanese') id = fixtureIdentity('id', 9)
        else id = `finding-${index}`
        return { ...item, id }
      }),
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
  // A saved product with 31 reading records can still have one unavailable rule judgment.
  const singleAssets = Array.from({ length: 31 }, (_, index) => ({
    id: fixtureIdentity('id', 100 + index), relativePath: `MINISO-62608156/${index === 0 ? '主图' : '详情'}/${index + 1}.png`,
    part: index === 0 ? 'main' : 'detail', kind: 'image', file: image, mediaType: 'image/png', width: mainAsset.width, height: mainAsset.height,
  }))
  const secondPublication = events.map(line => publication.safeParse(JSON.parse(line)))
    .find(event => event.success && event.data.data.reportId !== recorded.reportId)
  if (secondPublication === undefined || !secondPublication.success) throw new Error('The second recorded report card is missing')
  const single = complianceReportSchema.parse({ ...stored, id: secondPublication.data.data.reportId, updatedAt: 3, model: 'previous-fixture-model', products: [{
    ...stored.products[1], name: 'MINISO-62608156', retryable: true, assets: singleAssets,
    coverage: [{ part: 'main', status: 'complete' }, { part: 'detail', status: 'complete' }],
    recognition: singleAssets.map(asset => ({ key: asset.id, assetId: asset.id, text: '', observations: [], uncertain: false })),
    findings: [{ id: 'watermark-uncertain', ruleId: 'person-ai-watermark', status: 'unchecked',
      summary: '人物照片右下角水印无法判定，请重试识别', suggestion: '补充清晰完整的素材或修复模型配置后补查',
      evidence: { assetId: singleAssets[5]!.id, quote: '人物照片右下角“AI生成”水印无法确认', location: singleAssets[5]!.relativePath } }],
  }] })

  const domain = await scaffold.ctx.storageDomain.open(complianceDomain)
  try {
    await domain.table('reports').put(stored.id, stored)
    await domain.table('reports').put(single.id, single)
  } finally { await domain.close() }

  const browser = await chromium.launch()
  resources.browser = browser
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: ZH_BROWSER_LOCALE, timezoneId: 'Asia/Shanghai' })
  resources.page = page
  const tripwire = watchConsole(page)
  try {
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.locator('[role="treeitem"]').first().click()
    await page.locator('[role="treeitem"]').nth(1).click()
    const originalCard = page.locator(`[data-product-compliance-report="${recorded.reportId}"]`)
    await originalCard.getByRole('button', { name: '查看结果', exact: true }).click()
    const panel = page.locator('div[data-sidebar-right-tab]:visible').filter({ has: page.getByRole('heading', { name: '商品检测报告' }) })
    const currentProduct = panel.getByRole('region', { name: '当前商品' })
    const textSummary = currentProduct.getByRole('button', { name: /标题素材出现其他品牌NIKE/ })
    await textSummary.waitFor()
    expect(await currentProduct.getByRole('region', { name: '问题详情' }).count()).toBe(0)
    await originalCard.getByRole('button', { name: /标题素材出现其他品牌NIKE/ }).click()
    await currentProduct.getByRole('region', { name: '问题详情' }).waitFor()
    expect(await textSummary.getAttribute('aria-expanded')).toBe('true')
    const uncheckedSummary = currentProduct.locator('summary').filter({ hasText: /^\d+ 类检查暂无法判定$/ })
    const uncheckedDetails = uncheckedSummary.locator('..')
    const retryChecks = currentProduct.getByRole('button', { name: '重试', exact: true })
    expect(await uncheckedDetails.evaluate(element => element instanceof HTMLDetailsElement && element.open)).toBe(false)
    await retryChecks.waitFor({ state: 'visible' })
    expect(await retryChecks.evaluate(element => element.closest('details') === null)).toBe(true)
    const textEvidence = await captureStableAria(page, 'div[data-sidebar-right-tab]:visible:has(h2)', scaffold.workspaceCwd)
    await currentProduct.getByRole('button', { name: /人物照片右下角缺少AI生成水印/ }).first().click()
    const findingDetails = currentProduct.getByRole('region', { name: '问题详情' })
    const preview = findingDetails.getByRole('button', { name: '查看原图' })
    await expect.poll(() => preview.locator('img')
      .evaluate(image => image instanceof HTMLImageElement ? image.naturalWidth : 0)).toBeGreaterThan(0)
    const marker = preview.locator('span[style]')
    expect(await marker.count()).toBe(1)
    expect(await marker.evaluate(element => ({ left: element.style.left, width: element.style.width })))
      .toEqual({ left: '50%', width: '50%' })
    const imageEvidence = await captureStableAria(page, 'div[data-sidebar-right-tab]:visible:has(h2)', scaffold.workspaceCwd)
    await preview.click()
    await page.getByRole('img', { name: '1.png' }).waitFor()
    const original = await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })

    await uncheckedSummary.click()
    await uncheckedDetails.locator('summary').filter({ hasText: '详细信息' }).first().waitFor()
    const missingImage = uncheckedDetails.locator('li').filter({ hasText: /截图.png/ }).first()
    await missingImage.getByRole('button', { name: '查看原图', exact: true }).click()
    await page.getByRole('img', { name: '截图.png' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await uncheckedSummary.click()
    await currentProduct.locator('summary').filter({ hasText: /^检测范围$/ }).click()
    await currentProduct.getByText('已读取 1/2 张图片', { exact: true }).waitFor()
    await currentProduct.locator('summary').filter({ hasText: /^检测范围$/ }).click()

    await page.locator('[data-sidebar-right-mode="fullscreen"]').click()
    await page.locator('[data-sidebar-right-panel="fullscreen"]').waitFor()
    await page.setViewportSize({ width: 1280, height: 550 })
    await panel.getByRole('listbox', { name: '商品列表' }).waitFor({ state: 'visible' })
    const approvalSummary = currentProduct.getByRole('button', { name: /上架/ })
    await approvalSummary.click()
    expect(await approvalSummary.getAttribute('aria-expanded')).toBe('true')
    await findingDetails.scrollIntoViewIfNeeded()
    expect(await panel.getByRole('complementary', { name: '问题详情' }).count()).toBe(0)
    await page.setViewportSize({ width: 390, height: 700 })
    await panel.getByRole('button', { name: '筛选商品', exact: true }).waitFor({ state: 'visible' })
    await panel.getByRole('listbox', { name: '商品列表' }).waitFor({ state: 'hidden' })
    await findingDetails.scrollIntoViewIfNeeded()
    const mobileBounds = await findingDetails.boundingBox()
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
    await uncheckedSummary.focus()
    await page.keyboard.press('Tab')
    expect(await retryChecks.evaluate(element => element === document.activeElement)).toBe(true)
    await page.setViewportSize({ width: 1280, height: 900 })
    await panel.getByRole('option', { name: /MINISO-62609132/ }).click()
    await currentProduct.getByText('已检查的内容未发现问题', { exact: true }).waitFor()
    expect(await currentProduct.getByText(/检查结果将陆续|无法确认完整检测范围/).count()).toBe(0)
    expect(await currentProduct.getByRole('region', { name: '问题详情' }).count()).toBe(0)
    await currentProduct.locator('summary').filter({ hasText: /^13 类检查未发现问题/ }).click()
    await currentProduct.locator('summary').filter({ hasText: /^检测范围$/ }).click()
    await currentProduct.getByText('不适用：本次未提交主图', { exact: true }).waitFor()
    await currentProduct.locator('summary').filter({ hasText: /^表格核对依据$/ }).click()
    await currentProduct.getByText('cm', { exact: true }).waitFor()
    expect(await currentProduct.getByText(/标题未完整取得|SKU未完整取得/).count()).toBe(0)
    const folderEvidence = await captureStableAria(page, 'div[data-sidebar-right-tab]:visible:has(h2)', scaffold.workspaceCwd)

    const singleCard = page.locator(`[data-product-compliance-report="${single.id}"]`)
    await page.locator('[data-sidebar-right-mode="push"]').click()
    await singleCard.getByRole('button', { name: '查看结果', exact: true }).click()
    await currentProduct.getByRole('heading', { name: 'MINISO-62608156', exact: true }).waitFor()
    await singleCard.getByText('检测完成 · 1 个商品', { exact: true }).waitFor()
    await singleCard.getByText('13 类检查未发现问题', { exact: true }).waitFor()
    await currentProduct.getByText('检测完成', { exact: true }).waitFor()
    await currentProduct.getByText('已检查的内容未发现问题', { exact: true }).waitFor()
    expect(await panel.getByRole('listbox', { name: '商品列表' }).count()).toBe(0)
    expect(await panel.getByRole('button', { name: '筛选商品', exact: true }).count()).toBe(0)
    expect(await panel.getByRole('tab', { name: '全部', exact: true }).count()).toBe(0)
    await currentProduct.locator('summary').filter({ hasText: /^13 类检查未发现问题/ }).waitFor()
    const singleGapSummary = currentProduct.locator('summary').filter({ hasText: /^1 类检查暂无法判定$/ })
    const singleGap = singleGapSummary.locator('..')
    expect(await singleGap.evaluate(element => element instanceof HTMLDetailsElement && element.open)).toBe(false)
    expect(await currentProduct.getByText('还不能确定这张图有没有 AI 水印', { exact: true }).isVisible()).toBe(false)
    await currentProduct.getByRole('button', { name: '重试', exact: true }).waitFor({ state: 'visible' })
    const singleEvidence = await captureStableAria(page, 'div[data-sidebar-right-tab]:visible:has(h2)', scaffold.workspaceCwd)
    await page.screenshot({ path: join(evidenceRoot, '01-single-completed.png'), fullPage: true })
    await singleGapSummary.focus()
    await page.keyboard.press('Enter')
    await singleGap.getByText('还不能确定这张图有没有 AI 水印', { exact: true }).waitFor({ state: 'visible' })
    const diagnostics = singleGap.locator('summary').filter({ hasText: /^详细信息$/ }).locator('..')
    expect(await diagnostics.evaluate(element => element instanceof HTMLDetailsElement && element.open)).toBe(false)
    await singleGap.getByRole('button', { name: '查看原图', exact: true }).click()
    await page.getByRole('img', { name: '1.png' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await currentProduct.locator('summary').filter({ hasText: /^检测范围$/ }).click()
    await currentProduct.getByText('已读取 31/31 张图片', { exact: true }).waitFor()
    await currentProduct.locator('summary').filter({ hasText: /^检测范围$/ }).click()
    const singleExpanded = await captureStableAria(page, 'div[data-sidebar-right-tab]:visible:has(h2)', scaffold.workspaceCwd)
    await page.screenshot({ path: join(evidenceRoot, '02-unavailable-check.png'), fullPage: true })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: join(evidenceRoot, '03-dark-unavailable-check.png'), fullPage: true, animations: 'disabled' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.locator('[data-sidebar-right-mode="fullscreen"]').click()
    await page.setViewportSize({ width: 390, height: 700 })
    await singleGapSummary.scrollIntoViewIfNeeded()
    const singleMobile = await currentProduct.boundingBox()
    expect(singleMobile).not.toBeNull()
    expect(singleMobile!.x).toBeGreaterThanOrEqual(0)
    expect(singleMobile!.x + singleMobile!.width).toBeLessThanOrEqual(390)
    await page.screenshot({ path: join(evidenceRoot, '04-mobile-unavailable-check.png'), fullPage: true, animations: 'disabled' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.locator('[data-sidebar-right-mode="push"]').click()
    // A different saved model rejects resume before launching work; the visible result remains intact.
    await currentProduct.getByRole('button', { name: '重试', exact: true }).click()
    await page.getByText('这份报告暂时无法继续，请重新检测或联系管理员', { exact: true }).waitFor()
    expect(await singleGap.evaluate(element => element instanceof HTMLDetailsElement && element.open)).toBe(true)
    expect(await currentProduct.getByText('已检查的内容未发现问题', { exact: true }).isVisible()).toBe(true)
    expect(await currentProduct.getByRole('button', { name: '重试', exact: true }).isEnabled()).toBe(true)
    await compareOrRefreshGolden(join(OUTPUT, 'ui.expected.md'), ['# Product compliance report', '', '## Text finding', '', textEvidence,
      '', '## Image evidence', '', imageEvidence, '', '## Original image', '', original, '', '## Folder material scope', '', folderEvidence,
      '', '## Completed product with one unavailable check', '', singleEvidence, '', '## Unavailable image check', '', singleExpanded].join('\n'), webSnapshotMode())
    await assertFixtureInventory(OUTPUT, ['ui.expected.md'])
    expect(tripwire.warnings).toEqual([])
    expect(tripwire.pageErrors).toEqual([])
    process.stdout.write(`Compliance report QA screenshots: ${evidenceRoot}\n`)
  } catch (error) {
    await saveFailureShot(page, 'product-compliance-report')
    throw error
  }
})
