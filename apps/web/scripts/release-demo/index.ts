import { mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium, type Browser } from 'playwright'
import type { Timeline } from './camera.ts'
import { archive, render } from './edit.ts'
import { withHost } from './host.ts'
import { record } from './product-set.ts'
import { digest, options, root, viewport, type Options } from './recipe.ts'

async function review(browser: Browser, run: string, timeline: Timeline, settings: Options) {
  const work = await mkdtemp(join(run, 'editing-'))
  const id = 'product-set'
  const dir = join(work, 'release-media', settings.date, id)
  await mkdir(dir, { recursive: true })
  const page = await browser.newPage({ locale: 'zh-CN' })
  const duration = await render(run, work, page, timeline, settings.speed)
  await page.close()
  const hashes: Record<string, string> = {}
  for (const name of ['demo.mp4', 'cover.jpg']) {
    const path = join(work, name)
    const data = await readFile(path)
    if (!data.length) throw Error('成片或封面为空')
    hashes[name] = digest(data)
    await rename(path, join(dir, name))
  }
  const title = { zh: '商品套图', en: 'Product image sets' }
  const summary = settings.mode.kind === 'draft'
    ? { zh: '选择货号和模板，一次填入主图、SKU 图和详情图需求。', en: 'Prepare one request for main images, SKU images and detail pages.' }
    : { zh: '从一组商品原图生成主图、SKU 图和详情图。', en: 'Create main images, SKU images and detail pages from product photos.' }
  const entry = { date: settings.date, mode: settings.layout, pages: [
    { id, title, summary, video: 'demo.mp4', poster: 'cover.jpg', action: { kind: 'open' } },
  ] }
  await writeFile(join(work, 'announcement.json'), JSON.stringify(entry, null, 2))
  await writeFile(join(work, 'review.json'), JSON.stringify({
    status: 'pending', recording: settings.mode.kind, duration, speed: settings.speed, hashes,
    viewport, language: 'zh-CN', createdAt: new Date().toISOString(),
  }, null, 2))
  const dest = join(run, 'review-' + work.slice(-6))
  await rename(work, dest)
  console.log('待审核样片', join(dest, 'release-media', settings.date, id, 'demo.mp4'))
  console.log('公告草稿', join(dest, 'announcement.json'))
}

async function main() {
  const args = process.argv.slice(2)
  const recut = args[0] === '--recut'
  const base = join(root, '.local/release-demos')
  await mkdir(base, { recursive: true })
  if (recut && (!args[1] || args[1].startsWith('--'))) throw Error('请提供完整的录制目录')
  const settings = options(recut ? args.slice(2) : args)
  if (recut && (settings.mode.kind !== 'draft' || settings.input)) throw Error('重新剪辑不能提交生成任务或替换原图')
  const run = recut ? resolve(args[1]!) : await mkdtemp(join(base, 'product-set-'))
  const browser = await chromium.launch()
  try {
    if (recut) {
      const source = JSON.parse(await readFile(join(run, 'recorded.json'), 'utf8'))
      const timeline = await readFile(join(run, 'timeline.json'))
      if (source.timeline !== digest(timeline)) throw Error('录制时间线已改变')
      await review(browser, run, JSON.parse(timeline.toString()), { ...settings, mode: source.mode })
      return
    }
    console.log('本次制作目录', run)
    await withHost(run, settings, async (url, input) => {
      const page = await browser.newPage({ locale: 'zh-CN', viewport, deviceScaleFactor: 1, colorScheme: 'light' })
      page.setDefaultTimeout(20_000)
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: '更多', exact: true }).waitFor()
      await page.evaluate(async () => { await document.fonts.ready })
      const timeline = await record(page, input, run, settings)
      await page.close()
      await archive(run, timeline)
      await writeFile(join(run, 'recorded.json'), JSON.stringify({
        mode: settings.mode, timeline: digest(await readFile(join(run, 'timeline.json'))),
      }))
      await review(browser, run, timeline, settings)
    })
  } finally { await browser.close() }
}
main().catch((error: unknown) => {
  console.error((error instanceof Error ? error.message : String(error)).replace(/token=\S+/gu, 'token=…'))
  process.exitCode = 1
})
