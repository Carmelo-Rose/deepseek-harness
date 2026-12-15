/** Read-only browser probe for the existing smoke account. Never invoke a feature. */
import { ok } from 'node:assert/strict'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
const tools = existsSync(join(import.meta.dirname, 'release-media.mjs')) ? './' : '../release/'
const { verifyInstalled } = await import(tools + 'release-media.mjs')
const { files, types } = await import(tools + 'publication.mjs')

function label(date) {
  const [year, month, day] = date.split('-').map(Number)
  const english = new Intl.DateTimeFormat('en', { month:'long', timeZone:'UTC' }).format(new Date(date))
  return new RegExp(year + ' 年 ' + month + ' 月 ' + day + ' 日|' + english + ' ' + day + ', ' + year)
}
const button = (root, name) => root.getByRole('button', { name, exact:true })
const watch = /^(查看演示|Watch demo)$/
const close = /^(关闭|Close)$/

async function play(page, demo, replay) {
  const viewer = page.locator(replay || demo.mode === 'dialog' ? '[role=dialog]' : 'aside')
    .filter({ has:page.locator('[aria-live=polite] h3') }).last()
  for (const [i, item] of demo.pages.entries()) {
    if (i) await button(viewer, /^(下一项|Next)$/).click({ timeout:5000 })
    const path = '/release-media/' + demo.date + '/' + item.id + '/' + item.video
    const player = viewer.locator('video,img').filter({ visible:true }).first()
    await player.waitFor({ timeout:8000 })
    await page.waitForFunction(suffix => Array.from(document.querySelectorAll('video,img')).some(node =>
      node.src.endsWith(suffix) && node.getClientRects().length &&
      (node.tagName === 'IMG' ? node.naturalWidth > 0 : node.readyState >= 2 && node.muted && node.loop && !node.paused)),
    path, { timeout:15000 })
    const title = await viewer.locator('[aria-live=polite] h3').innerText()
    ok([item.title.zh, item.title.en].includes(title), 'Unexpected demo title ' + item.id)
  }
  return viewer
}

export async function smokeReleaseMedia(page, runtime, out) {
  if (!existsSync(join(runtime, 'release-media.json'))) return
  const { demos, latest } = verifyInstalled(runtime)
  if (!latest) return
  const current = demos.find(d => d.date === latest)
  if (current) {
    const viewer = await play(page, current, false)
    await page.screenshot({ path:join(out, 'announcement.png') })
    await button(viewer, /^(查看全部更新|View all updates)$/).click()
  } else {
    const prompt = page.getByRole('dialog').filter({ hasText:label(latest) }).last()
    await button(prompt, /^(知道了|Got it)$/).click({ timeout:8000 })
    if (!demos.length) return
    await button(page, /^(设置|Settings)$/).click({ timeout:8000 })
    await button(page, /^(更新日志|Release notes)$/).click({ timeout:8000 })
  }
  const history = page.getByRole('dialog', { name:/^(更新日志|Release notes)$/ })
  await history.waitFor({ timeout:8000 })
  for (const demo of demos) {
    for (const item of demo.pages) {
      for (const name of files(item)) {
        const url = new URL('./release-media/' + demo.date + '/' + item.id + '/' + name, page.url())
        const response = await page.request.get(url.href, { headers:{ Range:'bytes=0-0' }, maxRedirects:0, timeout:15000 })
        try {
          const headers = response.headers()
          ok(response.status() === 206 && /^bytes 0-0\/[1-9]\d*$/.test(headers['content-range']) &&
            headers['content-type']?.split(';')[0] === types[name.split('.')[1]] &&
            headers['cache-control']?.includes('private') && (await response.body()).length === 1,
          'Release media range or type mismatch: ' + url.pathname)
        } finally { await response.dispose() }
      }
    }
    const toggle = history.locator('button[aria-expanded]').filter({ hasText:label(demo.date) })
    if (demo.date !== latest) await toggle.click({ timeout:5000 })
    await button(history, watch).last().click({ timeout:5000 })
    const replay = await play(page, demo, true)
    await button(replay, close).first().click({ timeout:5000 })
    await history.waitFor({ timeout:5000 })
  }
  await button(history, /^(知道了|Got it)$/).click({ timeout:5000 })
  if (!current) await page.keyboard.press('Escape')
  console.log('PASS  release demos and history:', demos.map(d => d.date).join(', '))
}
