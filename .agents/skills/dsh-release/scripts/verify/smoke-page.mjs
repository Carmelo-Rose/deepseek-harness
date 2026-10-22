// smoke-page.mjs <login link> <out dir> <expect.json> - headless login + page health check. ASCII output, last line = RESULT.
import { readFileSync, mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [link, outDir, expectFile] = process.argv.slice(2)
if (!link || !outDir) throw new Error('usage: smoke-page.mjs <login link> <out dir> [expect.json]')
mkdirSync(outDir, { recursive: true })
const expect = existsSync(expectFile ?? '') ? JSON.parse(readFileSync(expectFile, 'utf8')) : { entries: [] }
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
if (pageErrors.length) problems.push('uncaught page errors: ' + pageErrors.slice(0, 3).join(' | '))
if (consoleErrors.length) console.log('console errors (info): ' + [...new Set(consoleErrors)].slice(0, 5).join(' | '))
await browser.close()
for (const p of problems) console.log('FAIL  ' + p.replace(/[^\x20-\x7E]/g, '?'))
if ((expect.entries ?? []).length === 0) console.log('NOTE  no expected entries configured yet (discovery run); see labels.json')
console.log('RESULT: ' + (problems.length === 0 ? 'PASS' : `FAIL (${problems.length})`))
process.exit(problems.length === 0 ? 0 : 1)
