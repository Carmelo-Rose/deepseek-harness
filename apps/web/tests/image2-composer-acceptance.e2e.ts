/** Image2 acceptance and concurrent drafts through the shipped Web composition. */
import { once } from 'node:events'
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, vi } from 'vitest'
import { compareOrRefreshGolden, launchWebScaffold, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspaceZh, writeComposerDraft, ZH_BROWSER_LOCALE } from './support.ts'

const EXPECTED = fileURLToPath(new URL('./expected/image2-composer-acceptance/acceptance.expected.md', import.meta.url))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAGUlEQVQokWMIqNhCEmIY1VAxGkoBwzVpAAChG3wQLeLk1gAAAABJRU5ErkJggg==', 'base64')

it('accepts another draft while images and reference models are still running', async () => {
  const vendor = Promise.withResolvers<undefined>()
  const received: string[] = []
  let port = 0
  const server = createServer((request, response) => {
    void (async () => {
      if (request.method === 'POST' && request.url === '/v1/api/generate') {
        const chunks: Buffer[] = []
        for await (const chunk of request) {
          if (!Buffer.isBuffer(chunk)) throw new Error('image fixture received a non-binary body chunk')
          chunks.push(chunk)
        }
        const body = JSON.parse(Buffer.concat(chunks).toString()) as { prompt: string; model: string }
        received.push(body.prompt)
        if (body.model !== 'gpt-image-2.6') await vendor.promise
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ results: [{ url: `http://127.0.0.1:${String(port)}/image.png` }] }))
      } else if (request.method === 'GET' && request.url === '/image.png') {
        response.writeHead(200, { 'content-type': 'image/png' })
        response.end(PNG)
      } else {
        response.writeHead(404).end()
      }
    })().catch((error: unknown) => { response.destroy(error instanceof Error ? error : new Error(String(error))) })
  })
  const root = await mkdtemp(join(tmpdir(), 'dsh-image2-composer-'))
  const overlay = join(root, 'image2.cordis.yml')
  vi.stubEnv('DSH_IMAGE2_COMPOSER_FIXTURE_KEY', 'fixture-key')
  let scaffold: Awaited<ReturnType<typeof launchWebScaffold>> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('image fixture did not bind a TCP port')
    port = address.port
    await writeFile(overlay, JSON.stringify([{
      id: 'image-generation',
      config: { baseUrl: `http://127.0.0.1:${String(port)}`, apiKeyEnv: 'DSH_IMAGE2_COMPOSER_FIXTURE_KEY', maxAttempts: 1 },
    }]))
    scaffold = await launchWebScaffold({ extraOverlayPath: overlay })
    browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: ZH_BROWSER_LOCALE })
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
    await page.getByRole('button', { name: '打开生成图片模式', exact: true }).click()
    await page.getByRole('button', { name: '模型', exact: true }).click()
    await page.getByRole('menuitem', { name: '同时出参考 · +5', exact: true }).click()
    await page.getByRole('button', { name: '模型', exact: true }).click()
    await page.getByRole('button', { name: '生成张数', exact: true }).click()
    await page.getByRole('menuitem', { name: '1 张', exact: true }).click()

    const input = page.locator('[data-composer-input]')
    const observations = ['# Image2 composer acceptance', '']
    for (const [index, prompt] of ['First image', 'Second image'].entries()) {
      await writeComposerDraft(page, input, prompt)
      await page.getByRole('button', { name: '发送消息', exact: true }).click()
      await expect.poll(() => page.locator('[data-image2-job][data-state="running"]').count()).toBe(index + 1)
      await expect.poll(() => input.getAttribute('contenteditable')).toBe('true')
      expect(await input.textContent()).toBe('')
      observations.push(`- job ${String(index + 1)} is running; the composer is editable and its sent draft is cleared`)
    }
    await expect.poll(() => received.length).toBe(12)
    await expect.poll(() => page.locator('[data-image2-tile="committed"]').count()).toBe(2)
    expect(await page.locator('[data-image2-job][data-state="running"]').count()).toBe(2)
    observations.push('- both primary images appear while their reference models are still running')
    await writeComposerDraft(page, input, 'Next draft')
    vendor.resolve(undefined)
    await expect.poll(() => page.locator('[data-image2-job][data-state="ok"]').count(), { timeout: 15_000 }).toBe(2)
    expect(await input.textContent()).toBe('Next draft')
    observations.push('- both jobs finish without clearing the next draft')
    await compareOrRefreshGolden(EXPECTED, observations.join('\n'), webSnapshotMode())
  } finally {
    vendor.resolve(undefined)
    const errors: unknown[] = []
    for (const cleanup of [
      async () => { await browser?.close() },
      async () => { await scaffold?.close() },
      async () => {
        if (server.listening) await new Promise<void>((resolve, reject) => {
          server.close((error) => { if (error) reject(error); else resolve() })
        })
      },
      async () => { await rm(overlay, { force: true }) },
      async () => { await rmdir(root) },
    ]) {
      try { await cleanup() } catch (error: unknown) { errors.push(error) }
    }
    vi.unstubAllEnvs()
    if (errors.length > 0) throw new AggregateError(errors, 'image2 composer e2e cleanup failed')
  }
})
