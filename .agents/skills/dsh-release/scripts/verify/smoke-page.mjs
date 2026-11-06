// smoke-page.mjs <login link> <out dir> <expect.json> <gateway dir> - headless login + page health check.
import { readFileSync, mkdirSync, existsSync, writeFileSync, globSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const [link, outDir, expectFile, gatewayDir] = process.argv.slice(2)
if (!link || !outDir || !expectFile || !gatewayDir) throw new Error('usage: smoke-page.mjs <login link> <out dir> <expect.json> <gateway dir>')
mkdirSync(outDir, { recursive: true })
const expect = existsSync(expectFile ?? '') ? JSON.parse(readFileSync(expectFile, 'utf8')) : { entries: [] }
const data = process.env.DSH_GATEWAY_DATA
if (!data) throw new Error('DSH_GATEWAY_DATA is required')
const require = createRequire(join(gatewayDir, 'package.json'))
const yaml = require('js-yaml')
const config = yaml.load(readFileSync(join(data, 'config', 'gateway.config.yaml'), 'utf8'))
const namesFile = join(data, 'state', 'published', 'product-template-names.json')
const renamed = existsSync(namesFile) ? JSON.parse(readFileSync(namesFile, 'utf8')) : { templates: {} }
if (!Array.isArray(expect.formalTemplates) || expect.formalTemplates.length === 0) throw new Error('formalTemplates is not configured')
const templatesById = new Map(expect.formalTemplates.map(id => {
  const template = JSON.parse(readFileSync(join(config.harness.repoRoot, 'node_modules', '@deepseek-ai', 'dsh-product-pipeline', 'templates', id, 'template.json'), 'utf8'))
  return [id, { name: renamed.templates[id]?.zh ?? template.detail.name.zh, release: template.detail.release }]
}))
// known harmless noise (see release notes): manifest fetched without cookies, extension lastError
const noise = [/manifest\.webmanifest/i, /runtime\.lastError/i, /favicon/i]

const corePath = 'D:/hyk_sort/apps/dsh-dev/node_modules/.pnpm/playwright-core@1.61.1/node_modules/playwright-core/index.mjs'
const { chromium } = await import(pathToFileURL(corePath).href)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const problems = [], pageErrors = [], consoleErrors = []
page.on('pageerror', e => pageErrors.push(String(e.message ?? e).slice(0, 200)))
page.on('console', m => { if (m.type() === 'error' && !noise.some(r => r.test(m.text()))) consoleErrors.push(m.text().slice(0, 200)) })
page.on('requestfailed', r => { if (!noise.some(n => n.test(r.url()))) consoleErrors.push('requestfailed ' + r.url().slice(0, 120)) })
page.on('response', r => { if (r.status() >= 400 && !noise.some(n => n.test(r.url()))) consoleErrors.push('http ' + r.status() + ' ' + r.request().method() + ' ' + r.url().replace(/\?.*$/, '').slice(0, 120)) })

const docStatuses = []
page.on('response', r => { if (r.request().resourceType() === 'document') docStatuses.push(r.status()) })
await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 60000 })
// the one-time link lands on a confirm page with a single button ("sign in as <name>"); click it once
if (/__gw\/link/.test(page.url())) {
  await Promise.all([
    page.waitForURL(u => !/__gw\/link/.test(u.toString()), { timeout: 60000 }).catch(() => {}),
    page.locator('button').first().click({ timeout: 15000 }).catch(e => problems.push('could not click the sign-in button: ' + String(e.message).slice(0, 80))),
  ])
}
await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
await page.waitForTimeout(8000) // tenant backend cold start + client hydration
// ui-release-notes (since 2026-10-17) opens a first-open "what's new" dialog that covers the page; close it first
for (let i = 0; i < 3; i++) {
  const dialog = page.locator('[role=dialog], div[role=presentation]').filter({ has: page.locator('h1,h2,h3,h4') }).first()
  if (!await dialog.isVisible().catch(() => false)) break
  if (i === 0) console.log('NOTE  release-notes dialog shown on first open; closing it')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(800)
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.locator('button').last().click({ timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(800)
  }
}
// An account with no selected Session enters through the managed scratch flow.
const choose = page.getByRole('button', { name: '选择工作区', exact: true })
if (await choose.isVisible() && !await page.getByRole('button', { name: '打开生成图片模式', exact: true }).isVisible()) {
  await choose.click()
  await page.getByRole('button', { name: '不使用工作区', exact: true }).click()
  await page.getByRole('button', { name: '打开生成图片模式', exact: true }).waitFor({ state: 'visible', timeout: 30000 })
}
await page.screenshot({ path: join(outDir, 'home.png') })

const url = page.url()
if (/__gw\/(login|link)/.test(url)) problems.push('not signed in: ended on ' + url.replace(/\?.*$/, '') + ' (link rejected, expired or account missing)')
if (docStatuses.some(s => s >= 400)) problems.push('document response status ' + docStatuses.join('>'))
const text = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ')
const labels = await page.evaluate(() => {
  const out = new Set()
  for (const el of document.querySelectorAll('button,a,[role=tab],[role=menuitem],[role=option],[aria-label]')) {
    const t = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ')
    if (t && t.length <= 40) out.add(t)
  }
  return [...out]
})
writeFileSync(join(outDir, 'labels.json'), JSON.stringify({ url, labels }, null, 1))
console.log('url: ' + url.replace(/\?.*$/, ''))
console.log('visible labels: ' + labels.length + ' (saved to labels.json)')
if (text.length < 40) problems.push('page body is nearly empty')
if (/Cannot read properties|missed the module table/.test(text)) problems.push('error text rendered in page')
for (const e of expect.entries ?? []) {
  const found = labels.some(l => l.includes(e)) || text.includes(e)
  console.log((found ? 'PASS  entry present: ' : 'FAIL  entry missing: ') + Buffer.from(e).toString('utf8').replace(/[^\x20-\x7E]/g, '?') + ' [' + (expect.ascii?.[e] ?? '') + ']')
  if (!found) problems.push('missing entry ' + (expect.ascii?.[e] ?? e))
}
// Exercise the real shared-drive listing, not just the product-set entry button.
try {
  if (!Array.isArray(expect.productSetFolders) || expect.productSetFolders.length === 0) throw new Error('productSetFolders is not configured')
  const productEntry = page.getByRole('button', { name: '打开商品套图设置', exact: true })
  if (await productEntry.isVisible()) await productEntry.click({ timeout: 15000 })
  else {
    await page.locator('[data-composer-shortcuts] [data-tools-more]')
      .getByRole('button', { name: '更多', exact: true }).click({ timeout: 15000 })
    await page.getByRole('menu').getByRole('menuitem', { name: '商品套图', exact: true }).click({ timeout: 15000 })
  }
  const panel = page.getByRole('dialog', { name: '商品套图设置', exact: true })
  await panel.waitFor({ state: 'visible', timeout: 15000 })
  for (const folder of expect.productSetFolders) {
    await panel.getByRole('navigation', { name: '选择目录' }).getByRole('button', { name: folder, exact: true }).click({ timeout: 30000 })
  }
  await panel.getByRole('radiogroup', { name: '待生成货号' }).getByRole('radio').first().waitFor({ state: 'visible', timeout: 60000 })
  console.log('PASS  product-set folder tree and product list loaded')
  await panel.getByRole('tab', { name: '生成设置', exact: true }).click()
  await panel.getByRole('radiogroup', { name: '生成范围', exact: true }).getByRole('radio', { name: /^详情图/ }).check()
  const templates = panel.getByRole('radiogroup', { name: '详情模板', exact: true })
  await templates.getByRole('button', { name: /^放大预览：/ }).first().waitFor({ state: 'visible', timeout: 60000 })
  for (const id of expect.formalTemplates) {
    const template = templatesById.get(id)
    if (!template || template.release !== 'stable') throw new Error('formal template missing from installed catalog: ' + id)
    await templates.locator(':scope > div').getByRole('button', { name: '放大预览：' + template.name, exact: true }).click()
    const preview = page.getByRole('dialog', { name: '模板预览', exact: true })
    await preview.waitFor({ state: 'visible' })
    if (await preview.getByRole('button', { name: /^第 \d+ 张$/ }).count() !== 9) throw new Error('template does not offer nine pages: ' + id)
    for (let index = 1; index <= 9; index += 1) {
      await preview.getByRole('button', { name: '第 ' + index + ' 张', exact: true }).click()
      await preview.getByText('第 ' + index + ' / 共 9 张', { exact: true }).waitFor({ state: 'visible' })
      const loaded = await preview.getByRole('img', { name: template.name, exact: true }).evaluate(async element => {
        await element.decode()
        return element.complete && element.naturalWidth > 0
      })
      if (!loaded) throw new Error('template preview failed to load: ' + id + ' page ' + index)
    }
    console.log('PASS  formal template and nine loaded preview pages: ' + id)
    await preview.getByRole('button', { name: '关闭预览', exact: true }).click()
  }
  await page.screenshot({ path: join(outDir, 'templates.png') })
  await panel.getByRole('button', { name: '关闭设置面板', exact: true }).click()
  await page.getByRole('button', { name: '提需求', exact: true }).click()
  const request = page.getByRole('dialog', { name: '提需求', exact: true })
  await request.getByLabel('需求标题', { exact: true }).fill('发布验收：表单可用性检查（不提交）')
  await request.getByLabel('需求描述', { exact: true }).fill('仅核对输入和提交按钮状态，关闭表单，不创建 GitHub Issue。')
  if (await request.getByRole('button', { name: '提交需求', exact: true }).isDisabled()) throw new Error('feature request form remains unavailable')
  await page.screenshot({ path: join(outDir, 'feature-request.png') })
  await request.getByRole('button', { name: '关闭', exact: true }).click()
  console.log('PASS  feature request entry and form usable; nothing submitted')
  // Product compliance folder intake: the real chip must offer the folder picker. No file is chosen, nothing is submitted.
  const complianceEntry = page.getByRole('button', { name: '打开商品违禁检测', exact: true })
  if (await complianceEntry.isVisible()) await complianceEntry.click({ timeout: 15000 })
  else {
    await page.locator('[data-composer-shortcuts] [data-tools-more]')
      .getByRole('button', { name: '更多', exact: true }).click({ timeout: 15000 })
    await page.getByRole('menu').getByRole('menuitem', { name: '商品违禁检测', exact: true }).click({ timeout: 15000 })
  }
  await page.getByText('选择文件夹', { exact: true }).waitFor({ state: 'visible', timeout: 15000 })
  await page.getByText('文件 / ZIP', { exact: true }).waitFor({ state: 'visible', timeout: 15000 })
  if (await page.locator('input[type="file"][webkitdirectory]').count() !== 1) throw new Error('compliance folder input is missing')
  await page.screenshot({ path: join(outDir, 'compliance.png') })
  console.log('PASS  compliance folder and file intake offered; nothing selected')
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
  await page.waitForTimeout(3000)
  // Inventory reconciliation is open to members since 2026-11-06. Run the real path with a fixture workbook: the
  // calculation loads a lazy Worker chunk (client.worker-script.js) that a package `files` omission once left out of
  // the runtime, and the chip alone still rendered. Only the result card proves the chunk is shipped and served.
  const inventoryFixture = expect.inventoryFixture ?? 'C:/Users/AILAB/dsh-tmp/inventory-reconciliation.xlsx'
  if (!existsSync(inventoryFixture)) throw new Error('inventory fixture workbook is missing on this machine: ' + inventoryFixture)
  // The compliance step above leaves its prompt text in the composer draft, which survives the reload; an inventory
  // command must be the only content, so empty the draft first.
  const draftBox = page.locator('[data-composer-seat]').getByRole('textbox').first()
  if (await draftBox.count()) {
    await draftBox.click({ timeout: 15000 })
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Delete')
    await page.waitForTimeout(500)
  }
  const inventoryChip = page.locator('[data-composer-shortcuts]').getByRole('button', { name: '库存核对', exact: true })
  const pickerOpened = page.waitForEvent('filechooser', { timeout: 20000 })
  if (await inventoryChip.isVisible()) await inventoryChip.click({ timeout: 15000 })
  else {
    await page.locator('[data-composer-shortcuts] [data-tools-more]')
      .getByRole('button', { name: '更多', exact: true }).click({ timeout: 15000 })
    await page.getByRole('menu').getByRole('menuitem', { name: '库存核对', exact: true }).click({ timeout: 15000 })
  }
  await (await pickerOpened).setFiles(inventoryFixture)
  const composerSeat = page.locator('[data-composer-seat]')
  await composerSeat.getByText('inventory-reconciliation.xlsx', { exact: true }).waitFor({ state: 'visible', timeout: 15000 })
  await page.screenshot({ path: join(outDir, 'inventory-draft.png') })
  await composerSeat.getByRole('button', { name: /^(发送|Send)/ }).click({ timeout: 15000 })
  const inventoryResult = page.locator('[data-inventory-status]').first()
  await inventoryResult.waitFor({ state: 'visible', timeout: 60000 })
  const inventoryStatus = await page.waitForFunction(
    () => { const s = document.querySelector('[data-inventory-status]')?.getAttribute('data-inventory-status'); return s && s !== 'running' ? s : null },
    undefined, { timeout: 60000 }).then(handle => handle.jsonValue())
  await page.screenshot({ path: join(outDir, 'inventory.png') })
  if (inventoryStatus !== 'ready') throw new Error('inventory reconciliation did not complete, status=' + inventoryStatus)
  console.log('PASS  inventory reconciliation computed the fixture workbook for the member smoke account')
  // Each configured Logo standard is snapshotted when product compliance activates, so a snapshot newer than the
  // backend's latest spawn proves this release loaded it. A gateway directory without the overlay lines fails here.
  const tenant = join(data, 'tenants', 'smoke')
  const spawns = [...readFileSync(join(tenant, 'gateway-backend.log'), 'utf8').matchAll(/^=== (\S+) spawn on port/gmu)]
  const spawned = Date.parse(spawns.at(-1)?.[1] ?? '')
  if (Number.isNaN(spawned)) throw new Error('smoke backend spawn time not found')
  // Snapshots are immutable attachments: their mtime never moves after the first write, so a restart cannot be
  // detected by time. Compare content with the configured standard instead.
  for (const id of expect.logoStandards ?? []) {
    const standard = join(data, '..', 'data', 'product-compliance', 'logo-standards', `${id}.png`)
    const names = globSync(`attachments/v1/files/*/*/logo-standard-${id}.png`, { cwd: tenant })
    const standardBytes = existsSync(standard) ? readFileSync(standard) : undefined
    if (standardBytes === undefined) throw new Error('Logo standard file is missing: ' + id)
    if (!names.some(name => readFileSync(join(tenant, name)).equals(standardBytes))) throw new Error('Logo standard snapshot does not match the configured standard: ' + id)
    console.log('PASS  Logo standard snapshot matches the configured standard: ' + id)
  }
} catch (error) {
  problems.push('business page check failed: ' + String(error.message ?? error).slice(0, 200))
} finally {
  await page.screenshot({ path: join(outDir, 'product-set.png') }).catch(() => {})
}
if (pageErrors.length) problems.push('uncaught page errors: ' + pageErrors.slice(0, 3).join(' | '))
if (consoleErrors.length) console.log('console errors (info): ' + [...new Set(consoleErrors)].slice(0, 5).join(' | '))
await browser.close()
for (const p of problems) console.log('FAIL  ' + p.replace(/[^\x20-\x7E]/g, '?'))
if ((expect.entries ?? []).length === 0) console.log('NOTE  no expected entries configured yet (discovery run); see labels.json')
console.log('RESULT: ' + (problems.length === 0 ? 'PASS' : `FAIL (${problems.length})`))
process.exit(problems.length === 0 ? 0 : 1)
