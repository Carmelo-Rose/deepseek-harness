/** The fixed-logo template through the shipped Image2 composer and result gallery. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { unzipSync } from 'fflate'
import { expect, it, vi } from 'vitest'
import { compareOrRefreshGolden, launchWebScaffold, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspaceZh, ZH_BROWSER_LOCALE } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/image2-logo-batch.expected.md', import.meta.url))

it('adds the fixed logo to one, several, and more than six images', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-logo-template-'))
  let scaffold: Awaited<ReturnType<typeof launchWebScaffold>> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    const overlay = join(root, 'overlay.yml')
    vi.stubEnv('DSH_LOGO_FIXTURE_KEY', 'fixture-key')
    await writeFile(overlay, JSON.stringify([{ id: 'image-generation', config: { baseUrl: 'http://127.0.0.1:1', apiKeyEnv: 'DSH_LOGO_FIXTURE_KEY', maxAttempts: 1 } }]))
    scaffold = await launchWebScaffold({ extraOverlayPath: overlay })
    browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: ZH_BROWSER_LOCALE, acceptDownloads: true })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
    await page.getByRole('button', { name: '打开生成图片模式', exact: true }).click()
    await page.getByRole('button', { name: '生成张数', exact: true }).click()
    await page.getByRole('menuitem', { name: '4 张', exact: true }).click()
    await page.getByRole('button', { name: '添加Logo', exact: true }).click()
    expect(await page.getByRole('button', { name: '生成张数', exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: '模型', exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: '画面比例', exact: true }).count()).toBe(0)
    const input = page.locator('input[type="file"]').first()
    const sample = async (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const square = await sample(1440, 1440)
    const wide = await sample(800, 400)
    const tall = await sample(400, 1200)
    const observations = ['# Image2 MINISO logo template', '', '- Selecting the template hides the model, ratio, and image-count controls.']
    let completed = 0
    for (const count of [1, 2, 10]) {
      const files = Array.from({ length: count }, (_, index) => ({
        name: `source-${String(index + 1)}.png`, mimeType: 'image/png', buffer: [square, wide, tall][index % 3]!,
      }))
      await input.setInputFiles(files)
      await expect.poll(() => page.getByText(`已选 ${String(count)} 张，将处理 ${String(count)} 张`, { exact: true }).count()).toBe(1)
      await page.getByRole('button', { name: '发送消息', exact: true }).click()
      await expect.poll(() => page.locator('[data-image2-tile="committed"]').count(), { timeout: 45_000 }).toBe(completed + count)
      const tiles = page.locator('[data-image2-tile="committed"]')
      for (let index = 0; index < count; index += 1) {
        const preview = await tiles.nth(completed + index).locator('[data-image2-open="thumbnail"]').boundingBox()
        expect(preview).not.toBeNull()
        const ratio = [1, 2, 1 / 3][index % 3]!
        expect(Math.abs(preview!.width / preview!.height - ratio)).toBeLessThan(0.02)
      }
      if (count === 1) {
        const tile = tiles.nth(completed)
        await tile.hover()
        const download = page.waitForEvent('download')
        await tile.getByRole('button', { name: /^下载：/ }).click()
        const path = join(root, 'single.png')
        await (await download).saveAs(path)
        expect((await sharp(await readFile(path)).metadata()).width).toBe(1440)
      }
      for (let index = completed; index < completed + count; index += 1) {
        await tiles.nth(index).scrollIntoViewIfNeeded()
        const checkbox = tiles.nth(index).locator('input[type="checkbox"]')
        await expect.poll(() => checkbox.count()).toBe(1)
        await checkbox.check({ force: true })
      }
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: '打包下载', exact: true }).click()
      const path = join(root, `batch-${String(count)}.zip`)
      await (await download).saveAs(path)
      const outputs = Object.values(unzipSync(await readFile(path)))
      expect(outputs).toHaveLength(count)
      for (const bytes of outputs) {
        const output = sharp(bytes)
        const metadata = await output.metadata()
        expect([1440, 800, 400]).toContain(metadata.width)
        const { data, info } = await output.removeAlpha().raw().toBuffer({ resolveWithObject: true })
        const scale = info.width / 1440
        const x = Math.round(55 * scale) + Math.round(20 * scale)
        const y = Math.round(58 * scale) + Math.round(35 * scale)
        const offset = (y * info.width + x) * info.channels
        expect(data[offset]).toBeGreaterThan(180)
        expect(data[offset + 1]).toBeLessThan(100)
        expect(data[offset + 2]).toBeLessThan(100)
        let expectedHeight = 1200
        if (info.width === 1440) expectedHeight = 1440
        else if (info.width === 800) expectedHeight = 400
        expect(info.height).toBe(expectedHeight)
        let minX = info.width
        let minY = info.height
        let maxX = -1
        let maxY = -1
        for (let row = 0; row < info.height; row += 1) {
          for (let col = 0; col < info.width; col += 1) {
            const at = (row * info.width + col) * info.channels
            if (data[at]! > 180 && data[at + 1]! < 100 && data[at + 2]! < 100) {
              minX = Math.min(minX, col)
              minY = Math.min(minY, row)
              maxX = Math.max(maxX, col)
              maxY = Math.max(maxY, row)
            }
          }
        }
        expect(Math.abs(minX - Math.round(55 * scale))).toBeLessThanOrEqual(2)
        expect(Math.abs(minY - Math.round(58 * scale))).toBeLessThanOrEqual(2)
        expect(Math.abs(maxX - (Math.round(55 * scale) + Math.round(317 * scale) - 1))).toBeLessThanOrEqual(2)
        expect(Math.abs(maxY - (Math.round(58 * scale) + Math.round(71 * scale) - 1))).toBeLessThanOrEqual(2)
        expect(data[(info.width * (info.height - 1) + info.width - 1) * info.channels]).toBe(255)
      }
      await page.getByRole('button', { name: '清除选择', exact: true }).click()
      observations.push(`- 已选 ${String(count)} 张，将处理 ${String(count)} 张: ${String(count)} images appear and download in a ZIP.`)
      completed += count
    }
    const pixels = Buffer.alloc(2048 * 2048 * 3)
    let seed = 123456789
    for (let index = 0; index < pixels.length; index += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      pixels[index] = seed >>> 24
    }
    const photo = await sharp(pixels, { raw: { width: 2048, height: 2048, channels: 3 } }).jpeg({ quality: 85 }).toBuffer()
    await input.setInputFiles([{ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: photo }])
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await expect.poll(() => page.locator('[data-image2-tile="committed"]').count(), { timeout: 60_000 }).toBe(completed + 1)
    const largeTile = page.locator('[data-image2-tile="committed"]').nth(completed)
    await largeTile.scrollIntoViewIfNeeded()
    await expect.poll(() => largeTile.locator('input[type="checkbox"]').count()).toBe(1)
    await largeTile.locator('input[type="checkbox"]').check({ force: true })
    const archiveDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: '打包下载', exact: true }).click()
    const largeArchive = join(root, 'large.zip')
    await (await archiveDownload).saveAs(largeArchive)
    const archived = unzipSync(await readFile(largeArchive))
    expect(Object.keys(archived)).toEqual(['1-photo-miniso.png'])
    expect((await sharp(archived['1-photo-miniso.png']).metadata()).format).toBe('png')
    await page.getByRole('button', { name: '清除选择', exact: true }).click()
    observations.push('- A large image is downloaded in the ZIP as PNG.')
    completed += 1
    await page.getByRole('button', { name: '生成模板', exact: true }).click()
    await page.getByRole('menuitem', { name: /电商详情页/ }).click()
    await expect.poll(() => page.getByRole('button', { name: '生成张数', exact: true }).textContent()).toContain('4 张')
    observations.push('- Switching templates restores the previous image-count setting.')
    await page.reload({ waitUntil: 'load' })
    await expect.poll(() => page.locator('[data-image2-tile="committed"]').count(), { timeout: 30_000 }).toBe(completed)
    observations.push(`- Reloading restores all ${String(completed)} displayed results.`)
    await compareOrRefreshGolden(EXPECTED, observations.join('\n'), webSnapshotMode())
  } finally {
    await browser?.close()
    await scaffold?.close()
    await rm(root, { recursive: true, force: true })
    vi.unstubAllEnvs()
  }
}, 240_000)
