import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import sharp from 'sharp'
import { camera, type Camera } from './camera.ts'
import { digest, fingerprint, product, verifiedResults, type Options, type Receipt } from './recipe.ts'

async function showResults(page: Page, source: string, run: string, files: Receipt[]) {
  const cards = []
  for (const [dir, label] of [['主图/', '主图'], ['SKU/', 'SKU 图'], ['images/', '详情图']] as const) {
    const file = files.find(f => f.path.startsWith(dir))
    if (!file) throw Error('缺少结果 ' + label)
    const image = await readFile(join(source, 'output', product.code, file.path))
    if (digest(image) !== file.sha256) throw Error('成品在录制期间发生变化')
    const data = await sharp(image).rotate().resize(640, 900, { fit: 'inside' }).jpeg({ quality: 94 }).toBuffer()
    cards.push({ label, src: 'data:image/jpeg;base64,' + data.toString('base64') })
  }
  if (source !== run) {
    for (const file of files) {
      const dest = join(run, 'output', product.code, file.path)
      await mkdir(join(dest, '..'), { recursive: true })
      const bytes = await readFile(join(source, 'output', product.code, file.path))
      if (digest(bytes) !== file.sha256) throw Error('复用期间成品已变更')
      await writeFile(dest, bytes)
    }
  }
  await page.evaluate(async (items) => {
    const panel = document.createElement('section')
    panel.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#f0f3f8;color:#142139;display:flex;gap:22px;padding:68px 48px 115px;align-items:stretch'
    for (const { label, src } of items) {
      const card = document.createElement('div')
      card.style.cssText = 'flex:1;min-width:0;border-radius:20px;background:white;padding:16px;display:flex;flex-direction:column;align-items:center;gap:12px;font:600 23px system-ui'
      const img = new Image()
      img.src = src
      img.style.cssText = 'width:100%;min-height:0;flex:1;object-fit:contain;border-radius:12px'
      await img.decode()
      card.append(img, label)
      panel.append(card)
    }
    document.body.append(panel)
  }, cards)
}

async function configure(page: Page, cam: Camera) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  cam.shot('打开「商品套图」', 1.3, 730, 420)
  await cam.pause(650)
  const direct = page.getByRole('button', { name: /打开商品套图设置|编辑商品套图设置/ })
  if (await direct.isVisible()) await cam.click('商品套图', direct)
  else {
    await cam.click('更多', button('更多'))
    await cam.click('商品套图', page.getByRole('menuitem', { name: '商品套图' }))
  }
  const dialog = page.getByRole('dialog', { name: '商品套图设置' })
  await dialog.waitFor()
  cam.shot('选好货号，一次配置主图、SKU 图和详情图', 1.29, 640, 340)
  await cam.click('货号', dialog.getByRole('radio', { name: product.code, exact: true }))
  await cam.click('整套', dialog.getByText('整套', { exact: true }))
  const preview = button('放大预览：' + product.label)
  const start = cam.now()
  await preview.scrollIntoViewIfNeeded()
  await preview.locator('img').evaluate(async (img: HTMLImageElement) => img.decode())
  cam.timeline.events.push({ action: 'templates-ready', time: cam.now(), target: String(cam.now() - start) + ' ms', x: 0, y: 0 })
  cam.shot('点击缩略图，放大查看详情模板', 1.32, 654, 448)
  await cam.pause(400)
  await cam.click('放大预览', preview)
  await page.getByRole('dialog', { name: '模板预览' }).locator('img').first().evaluate(async (img: HTMLImageElement) => img.decode())
  cam.shot('预览模板中的构图和佩戴效果')
  await cam.move(1040, 470)
  cam.timeline.poster = cam.now()
  await cam.pause(1150)
  await cam.click('关闭预览', button('关闭预览'))
  cam.shot('选中模板，填入套图需求', 1.23, 690, 466)
  await cam.click('选择模板', dialog.getByRole('radio', { name: new RegExp(product.label) }))
  await cam.click('填入输入框', button('填入输入框'))
  await dialog.waitFor({ state: 'hidden' })
  const composer = page.locator('[data-composer-input][contenteditable=true]')
  await composer.getByText(/请制作商品套图/).first().waitFor()
  const prompt = await composer.innerText()
  if (![product.code, 'range=all', 'workflowId=' + product.template, JSON.stringify(product.parameters)]
    .every(value => prompt.includes(value))) throw Error('输入框与商品套图脚本不一致，已停止')
  return prompt
}

export async function record(page: Page, input: string, run: string, options: Options) {
  const { mode } = options
  const cam = await camera(page, run)
  try {
    const prompt = await configure(page, cam)
    const key = await fingerprint(input, prompt)
    await writeFile(join(run, 'request.json'), JSON.stringify({ mode: mode.kind, key }, null, 2))
    cam.shot(mode.kind === 'live' ? '核对需求，提交生成' : '核对货号、生成范围和模板', 1.35, 730, 427)
    await cam.move(998, 560)
    await cam.pause(1350)
    if (mode.kind !== 'draft') {
      let jobId: string | undefined
      if (mode.kind === 'live') {
        const card = page.locator('[data-product-result]')
        if (await card.count() || await page.locator('[data-composer-input]').innerText() !== prompt) throw Error('会话已发生变化')
        await cam.click('发送消息', page.getByRole('button', { name: '发送消息', exact: true }))
        const from = cam.timeline.events.at(-1)!.time + 70
        await card.first().waitFor({ timeout: 45 * 60_000 })
        if (await card.count() !== 1 || await card.locator('[data-outcome]').count()) throw Error('套图任务未成功或存在多个任务')
        const id = await card.getAttribute('data-product-result')
        if (!id) throw Error('缺少任务编号')
        jobId = id
        cam.timeline.cut = { from, to: cam.now() }
      }
      const beforeResults = cam.now()
      const source = mode.kind === 'reuse' ? mode.source : run
      const result = await verifiedResults(source, key, jobId)
      await showResults(page, source, run, result.files)
      await writeFile(join(run, 'result.json'), JSON.stringify(result, null, 2))
      await cam.pause(250)
      const at = await cam.still()
      if (cam.timeline.cut) cam.timeline.cut.to = at
      else cam.timeline.cut = { from: beforeResults, to: at }
      cam.shot(mode.kind === 'live' ? '已省略等待 · 本次生成结果' : '预先生成的示例结果')
      cam.timeline.poster = at + 500
      await cam.pause(3250)
    } else await cam.pause(500)
  } finally { await cam.finish() }
  return cam.timeline
}
