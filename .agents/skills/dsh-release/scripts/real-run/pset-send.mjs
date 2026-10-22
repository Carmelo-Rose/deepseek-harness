// pset-send.mjs <login link> <out dir> <mode[:stem]> - drive the REAL product-set UI as the logged-in user and send ONE request.
//   mode "main:<stem>" -> range main-sku, main image limited to ONE original (onlyMain), SKU for its colourways
//   mode "images"      -> range images with the live stable hat template hat-closeup-ulzzang-v2 "年轻人群25-40" (4 paid model pages; counts as one template start)
// Safety: the chat draft is checked BEFORE sending; if range / workflowId / path are not exactly what is expected, nothing is sent.
// After sending it waits for a NEW job row in the tenant's product_jobs.json and prints it; the job itself keeps running server side.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [link, outDir, modeArg] = process.argv.slice(2)
const parts = (modeArg ?? '').split(':')
const mode = parts[0], stem = mode === 'main' ? parts[1] : ''
const DRY = parts.includes('dry') // dry run: everything up to and including the draft check, but the send button is never clicked
if (!['main', 'images'].includes(mode) || (mode === 'main' && !/^[\w.-]+$/.test(stem ?? ''))) { console.log('usage: <link> <out> main:<stem>[:dry]|images[:dry]'); process.exit(2) }
mkdirSync(outDir, { recursive: true })

const TENANT_JOBS = 'D:/hyk_sort/dsh-lan/tenants/jalen/storages/product_jobs.json'
const PRODUCT = '型麦-得物-品牌/【原图】-待制作/测试111棒球帽'
const FOLDER = '测试111棒球帽'
const WORKFLOW = 'hat-closeup-ulzzang-v2' // the stable IT-cap template colleagues actually use (4 paid model pages); hat-62604171-v2 only appears in test jobs
const log = m => console.log(String(m).replace(/[^\x20-\x7E]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
const fail = async (m, page) => { log('FAIL ' + m); if (page) await page.screenshot({ path: join(outDir, 'fail.png') }).catch(() => {}); process.exitCode = 1 }
const readJobs = () => { try { return Object.values(JSON.parse(readFileSync(TENANT_JOBS, 'utf8'))?.tables?.jobs ?? {}) } catch { return [] } }

const corePath = 'D:/hyk_sort/apps/dsh-dev/node_modules/.pnpm/playwright-core@1.61.1/node_modules/playwright-core/index.mjs'
const { chromium } = await import(pathToFileURL(corePath).href)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let curPage
async function run() {
  const page = curPage = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 60000 })
  if (/__gw\/link/.test(page.url())) {
    await Promise.all([page.waitForURL(u => !/__gw\/link/.test(u.toString()), { timeout: 60000 }).catch(() => {}), page.locator('button').first().click({ timeout: 15000 })])
  }
  await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
  await page.waitForTimeout(8000)
  for (let i = 0; i < 3; i++) {
    const dialog = page.locator('[role=dialog], div[role=presentation]').filter({ has: page.locator('h1,h2,h3,h4') }).first()
    if (!await dialog.isVisible().catch(() => false)) break
    await page.keyboard.press('Escape'); await page.waitForTimeout(800)
    if (await dialog.isVisible().catch(() => false)) { await dialog.locator('button').last().click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(800) }
  }

  await page.getByRole('button', { name: '打开商品套图设置', exact: true }).click({ timeout: 15000 })
  const panel = page.getByRole('dialog', { name: '商品套图设置', exact: true })
  await panel.waitFor({ state: 'visible', timeout: 15000 })
  // the panel is a folder tree: brand -> 【原图】-待制作 -> one radio per product folder; the filter only searches the current level
  for (const level of ['型麦-得物-品牌', '【原图】-待制作']) {
    const btn = panel.getByRole('button', { name: new RegExp('^' + level) }).first()
    if (!await btn.isVisible({ timeout: 15000 }).catch(() => false)) return await fail(`tree level button not found: ${level}`, page)
    await btn.click(); await page.waitForTimeout(3000)
  }
  await panel.getByLabel('筛选文件夹或货号').fill(FOLDER)
  await page.waitForTimeout(1500)
  const hit = panel.getByRole('radio', { name: new RegExp(FOLDER) })
  await hit.first().waitFor({ state: 'visible', timeout: 45000 }).catch(async () => {
    const all = await panel.getByRole('radio').evaluateAll(els => els.map(e => (e.getAttribute('aria-label') || e.closest('label')?.textContent || e.textContent || '').trim().replace(/\s+/g, ' ')))
    writeFileSync(join(outDir, 'candidates.json'), JSON.stringify(all, null, 1), 'utf8')
  })
  if (await hit.count() !== 1) return await fail(`expected exactly 1 candidate for the sample folder, found ${await hit.count()} (see candidates.json)`, page)
  await hit.first().click()

  if (mode === 'main') {
    await panel.getByRole('radio', { name: /^主图\s*[+＋]\s*SKU/ }).click()
  } else {
    await panel.getByRole('radio', { name: /^详情图/ }).click()
    await page.waitForTimeout(1500)
    const group = panel.getByRole('radiogroup', { name: '详情模板' })
    await group.waitFor({ state: 'visible', timeout: 30000 })
    // the list says "正在加载模板…" for a while; wait for real options before reading them
    await group.getByRole('radio').first().waitFor({ state: 'visible', timeout: 90000 }).catch(() => {})
    await page.waitForTimeout(1000)
    const names = await group.getByRole('radio').evaluateAll(els => els.map(e => (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ')))
    writeFileSync(join(outDir, 'template-radios.json'), JSON.stringify(names, null, 1), 'utf8')
    writeFileSync(join(outDir, 'template-group.html'), (await group.evaluate(el => el.outerHTML)).slice(0, 6000), 'utf8')
    writeFileSync(join(outDir, 'template-group.txt'), await group.innerText().catch(() => ''), 'utf8')
    log(`template radios: ${names.length}`)
    const pick = group.getByRole("radio", { name: /年轻人群25-40/ })
    if (await pick.count() !== 1) { log('template names: ' + JSON.stringify(names)); return await fail(`expected exactly 1 radio matching the default hat template name, found ${await pick.count()}`, page) }
    await pick.first().click()
  }
  await page.screenshot({ path: join(outDir, '3-selected.png') })
  await panel.getByRole('button', { name: '填入输入框', exact: true }).click({ timeout: 10000 })
  await page.waitForTimeout(1500)

  const box = page.getByRole('textbox', { name: /描述你想要构建的内容/ })
  let draft = (await box.innerText().catch(async () => await box.inputValue())).trim()
  writeFileSync(join(outDir, 'draft-before.txt'), draft, 'utf8')
  const need = mode === 'main' ? [PRODUCT, 'range=main-sku'] : [PRODUCT, 'range=images', WORKFLOW]
  const missing = need.filter(s => !draft.includes(s))
  if (missing.length) return await fail('draft check failed, NOTHING SENT; draft lacks: ' + missing.join(' | '), page)
  if (mode === 'main') {
    await box.click()
    await page.keyboard.press('End')
    // NEVER type a newline here: Enter in the chat box SENDS the message (that sent a real unrestricted job once, 2026-10-20). One line, space separated.
    await page.keyboard.type(` 只用原图 ${stem} 做主图，调用 product_set 时 onlyMain 设为 ["${stem}"]，其他原图一律不要做。`)
  }
  draft = (await box.innerText().catch(async () => await box.inputValue())).trim()
  writeFileSync(join(outDir, 'draft-sent.txt'), draft, 'utf8')
  await page.screenshot({ path: join(outDir, '4-before-send.png') })
  if (DRY) { log('draft ok (checks passed); DRY RUN - the send button was NOT clicked'); log('RESULT: dry run ok, NOTHING SENT'); return }
  log('draft ok; sending')

  const t0 = Date.now()
  await page.getByRole('button', { name: '发送消息', exact: true }).click({ timeout: 10000 })
  let started
  for (let i = 0; i < 60 && !started; i++) {
    await page.waitForTimeout(3000)
    started = readJobs().find(r => typeof r.startedAt === 'number' && r.startedAt >= t0 - 5000)
  }
  await page.screenshot({ path: join(outDir, '5-after-send.png') })
  writeFileSync(join(outDir, 'chat-text.txt'), (await page.locator('body').innerText().catch(() => '')).slice(-4000), 'utf8')
  if (!started) return await fail('no new job row appeared within 180 s of sending (the agent may not have called product_set); see 5-after-send.png / chat-text.txt', page)
  writeFileSync(join(outDir, 'job-start.json'), JSON.stringify(started, null, 1), 'utf8')
  log(`JOB STARTED id=${started.id} status=${started.status} startedAt=${started.startedAt} t0=${t0}`)
  log('job row keys: ' + Object.keys(started).join(','))
  log('RESULT: sent and job admitted')
}
try { await run() } catch (e) { await fail('exception: ' + String(e.message).slice(0, 200), curPage) } finally { await browser.close() }
