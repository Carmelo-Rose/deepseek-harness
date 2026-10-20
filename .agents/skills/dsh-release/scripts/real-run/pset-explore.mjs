// pset-explore.mjs <login link> <out dir> - READ-ONLY look at the product-set panel as a logged-in user. Sends nothing to the model.
// Logs in with the one-time link, closes the release-notes dialog, opens the panel, saves screenshots and the visible labels.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [link, outDir] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
const corePath = 'D:/hyk_sort/apps/dsh-dev/node_modules/.pnpm/playwright-core@1.61.1/node_modules/playwright-core/index.mjs'
const { chromium } = await import(pathToFileURL(corePath).href)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const log = m => console.log(String(m).replace(/[^\x20-\x7E]/g, '?'))

await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 60000 })
if (/__gw\/link/.test(page.url())) {
  await Promise.all([
    page.waitForURL(u => !/__gw\/link/.test(u.toString()), { timeout: 60000 }).catch(() => {}),
    page.locator('button').first().click({ timeout: 15000 }).catch(e => log('could not click sign-in: ' + e.message.slice(0, 80))),
  ])
}
await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
await page.waitForTimeout(8000)
for (let i = 0; i < 3; i++) {
  const dialog = page.locator('[role=dialog], div[role=presentation]').filter({ has: page.locator('h1,h2,h3,h4') }).first()
  if (!await dialog.isVisible().catch(() => false)) break
  log('NOTE closing a dialog on first open')
  await page.keyboard.press('Escape'); await page.waitForTimeout(800)
  if (await dialog.isVisible().catch(() => false)) { await dialog.locator('button').last().click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(800) }
}
log('url: ' + page.url().replace(/\?.*$/, ''))
await page.screenshot({ path: join(outDir, '1-home.png') })

const labelsOf = () => page.evaluate(() => {
  const out = new Set()
  for (const el of document.querySelectorAll('button,a,[role=tab],[role=menuitem],[role=option],[role=radio],[role=textbox],textarea,[aria-label]')) {
    const t = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ')
    if (t && t.length <= 60) out.add(`${el.getAttribute('role') || el.tagName.toLowerCase()}: ${t}`)
  }
  return [...out]
})
writeFileSync(join(outDir, 'labels-home.json'), JSON.stringify(await labelsOf(), null, 1), 'utf8')

const opener = page.getByRole('button', { name: '打开商品套图设置', exact: true })
if (!await opener.isVisible().catch(() => false)) {
  log('FAIL product-set entry button is not visible on the home screen (see 1-home.png / labels-home.json)')
} else {
  await opener.click()
  const panel = page.getByRole('dialog', { name: '商品套图设置', exact: true })
  await panel.waitFor({ state: 'visible', timeout: 15000 }).catch(() => log('FAIL panel did not open'))
  await page.waitForTimeout(3000)
  await page.screenshot({ path: join(outDir, '2-panel.png') })
  writeFileSync(join(outDir, 'panel-text.txt'), await panel.innerText().catch(() => ''), 'utf8')
  writeFileSync(join(outDir, 'labels-panel.json'), JSON.stringify(await labelsOf(), null, 1), 'utf8')
  log('panel opened; saved 2-panel.png, panel-text.txt, labels-panel.json')
}
await browser.close()
log('RESULT: explore done')
