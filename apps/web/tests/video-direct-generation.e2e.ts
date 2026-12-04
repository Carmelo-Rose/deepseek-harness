/** Direct video generation through the shipped Web composition and a local provider. */
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import type { Page } from 'playwright'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, seedSession, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { newEnglishPage } from './support.ts'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-tool-generate-video/types'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/video-direct-generation/session.v4.jsonl', import.meta.url))
const EXPECTED = fileURLToPath(new URL('../../../snapshots/web/video-direct-generation/ui.expected.md', import.meta.url))
const VIDEO = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d)
const SID = SessionId('native-video-web-test')

describe('native video generation', () => {
  let scaffold: WebScaffold
  let page: Page
  let received: Record<string, unknown> | undefined
  let cleanupActions: Array<() => Promise<void>> = []

  beforeEach(async () => {
    cleanupActions = []
    received = undefined
    const server = createServer((request, response) => {
      void (async () => {
        if (request.method === 'POST') {
          const chunks: Buffer[] = []
          for await (const chunk of request) {
            if (!Buffer.isBuffer(chunk)) throw new Error('video fixture received a non-binary chunk')
            chunks.push(chunk)
          }
          received = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
          response.setHeader('content-type', 'application/json')
          response.end(JSON.stringify({ results: [{ url: `http://127.0.0.1:${port}/video.mp4` }], status: 'succeeded' }))
        } else { response.setHeader('content-type', 'video/mp4'); response.end(VIDEO) }
      })().catch((error: unknown) => { response.destroy(error instanceof Error ? error : new Error(String(error))) })
    })
    cleanupActions.push(async () => {
      if (!server.listening) return
      await new Promise<void>((resolve, reject) => { server.close((error) => { if (error) reject(error); else resolve() }) })
    })
    await new Promise<void>((resolve, reject) => {
      const listening = () => { server.off('error', failed); resolve() }
      const failed = (error: Error) => { server.off('listening', listening); reject(error) }
      server.once('error', failed)
      server.once('listening', listening)
      server.listen(0, '127.0.0.1')
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('video fixture did not bind a port')
    const port = address.port
    const root = await mkdtemp(join(tmpdir(), 'native-video-web-'))
    cleanupActions.push(() => rmdir(root))
    const overlay = join(root, 'video.cordis.yml')
    cleanupActions.push(() => rm(overlay, { force: true }))
    await writeFile(overlay, `- id: tool-generate-video\n  config:\n    baseUrl: http://127.0.0.1:${port}/generate\n    apiKey: fixture-key\n    registerTool: false\n`)
    const host = await launchWebScaffold({ extraOverlayPath: overlay })
    scaffold = host
    cleanupActions.push(() => host.close())
    await host.ctx.attachments.saveFile({ data: VIDEO, name: 'minimax-h3.mp4' })
    await seedSession(host, await readFile(FIXTURE, 'utf8'), SID)
    const browser = await chromium.launch()
    cleanupActions.push(() => browser.close())
    page = await newEnglishPage(browser)
    await page.goto(host.authenticatedUrl)
    await page.getByRole('treeitem').first().click()
    await page.getByRole('treeitem').nth(1).click()
    await page.locator('[data-video-card][data-state="ready"]').waitFor()
  })

  afterEach(async () => {
    const errors: unknown[] = []
    for (const cleanup of cleanupActions.reverse()) {
      try { await cleanup() } catch (error) { errors.push(error) }
    }
    cleanupActions = []
    if (errors.length) throw new AggregateError(errors, 'video e2e cleanup failed')
  })

  async function chooseModel(name: 'MiniMax H3' | 'Wan 3.0'): Promise<void> {
    await page.getByRole('button', { name: 'Video model', exact: true }).click()
    await page.getByRole('menuitem', { name: new RegExp(name.replace('.', '\\.')) }).click()
    expect(await page.getByRole('menu').count()).toBe(0)
  }

  async function openMaterialSettings(): Promise<void> {
    await page.getByRole('button', { name: 'Material settings', exact: true }).click()
  }

  it('replays historical video and shows compact, viewport-fitting model and parameter menus', async () => {
    const snapshots = [await captureStableAria(page, '[class*="centerCol"]', scaffold.workspaceCwd)]
    await page.getByRole('button', { name: 'Edit again', exact: true }).click()
    await chooseModel('MiniMax H3')
    snapshots.push(await captureStableAria(page, '[class*="centerCol"]', scaffold.workspaceCwd, { keepDurations: true }))
    const parameters = page.getByRole('button', { name: 'Video generation settings', exact: true })
    await parameters.click()
    const horizontal = page.getByRole('button', { name: '16:9', exact: true })
    await horizontal.click()
    expect(await horizontal.getAttribute('aria-pressed')).toBe('true')
    await expect.poll(async () => {
      const anchor = await parameters.boundingBox()
      const panel = await page.getByRole('menu').boundingBox()
      return anchor !== null && panel !== null && panel.y + panel.height <= anchor.y
    }).toBe(true)
    await page.getByRole('combobox', { name: 'Video duration' }).selectOption('6')
    snapshots.push(await captureStableAria(page, '[role="menu"]', scaffold.workspaceCwd, { keepDurations: true }))
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 720 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await parameters.click()
    const attachmentTrigger = page.getByRole('button', { name: 'Add materials', exact: true })
    await expect.poll(async () => {
      const box = await page.getByRole('menu').boundingBox()
      const parameterBox = await parameters.boundingBox()
      const attachmentBox = await attachmentTrigger.boundingBox()
      return box !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 720
        && parameterBox !== null && attachmentBox !== null && Math.abs(parameterBox.y - attachmentBox.y) < 1
    }).toBe(true)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Generate video', exact: true }).click()
    expect(await page.getByRole('menu').innerText()).toBe('Hat video remake')
    await page.keyboard.press('Escape')
    await openMaterialSettings()
    snapshots.push(await captureStableAria(page, '[role="menu"]', scaffold.workspaceCwd))
    await page.keyboard.press('Escape')
    expect(await page.getByRole('menu').count()).toBe(0)
    await compareOrRefreshGolden(EXPECTED, snapshots.join('\n').split(SID).join('{{seededId}}')
      .split(basename(scaffold.workspaceCwd)).join('{{workspace}}'), webSnapshotMode())
  })

  it.each(['MiniMax H3', 'Wan 3.0'] as const)('submits a new %s video and preserves downloadable history after reload', async (model) => {
    await page.locator('[data-composer-shortcuts]').getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Generate video', exact: true }).click()
    await expect.poll(() => page.getByRole('button', { name: 'Video generation settings', exact: true }).innerText()).toContain('9:16')
    await chooseModel(model)
    await page.getByRole('button', { name: 'Video generation settings', exact: true }).click()
    await page.getByRole('combobox', { name: 'Video resolution', exact: true }).selectOption('480p')
    await page.getByRole('combobox', { name: 'Video duration' }).selectOption('15')
    await page.keyboard.press('Escape')
    await page.getByRole('textbox').last().fill('A paper plane over clouds')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await expect.poll(() => page.locator('[data-video-card][data-state="ready"]').count(), { timeout: 10_000 }).toBe(2)
    expect(received).toMatchObject({ model: model === 'Wan 3.0' ? 'wan-3.0' : 'minimax-h3',
      prompt: 'A paper plane over clouds', aspectRatio: model === 'Wan 3.0' ? '9:16' : 'portrait', resolution: '480p', duration: 15 })
    const events = scaffold.ctx.sessions.get(SID)!.snapshotEvents()
    expect(events.some(event => event.type === 'request/header' || event.type === 'turn/start')).toBe(false)
    expect(events.filter(event => event.type === 'video/generation-v2')).toHaveLength(2)
    await page.reload()
    await expect.poll(() => page.locator('[data-video-card][data-state="ready"]').count(), { timeout: 10_000 }).toBe(2)
    const source = await page.getByRole('link', { name: 'Download MP4' }).last().getAttribute('href')
    expect(source).toContain('/api/session-attachment')
    const response = await scaffold.hostFetch(source!)
    expect(response.status).toBe(200)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(VIDEO)
  })

  it('uploads a Wan reference MP4 and keeps it distinct from generated output', async () => {
    await page.getByRole('button', { name: 'Edit again', exact: true }).click()
    await chooseModel('Wan 3.0')
    await openMaterialSettings()
    await page.getByRole('combobox', { name: 'Material mode' }).selectOption('video-reference')
    await page.keyboard.press('Escape')
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Add materials', exact: true }).click()
    await (await chooser).setFiles({ name: 'reference.mp4', mimeType: 'video/mp4', buffer: Buffer.from(VIDEO) })
    await page.getByRole('textbox').last().fill('Follow the reference movement')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await expect.poll(() => page.locator('[data-video-card][data-state="ready"]').count(), { timeout: 10_000 }).toBe(2)
    expect(received).toMatchObject({ model: 'wan-3.0', videos: [{ url: `data:video/mp4;base64,${Buffer.from(VIDEO).toString('base64')}`, startSeconds: 0, requireAudio: false }] })
    const last = scaffold.ctx.sessions.get(SID)!.snapshotEvents().filter(event => event.type === 'video/generation-v2').at(-1)
    expect(last?.data).toMatchObject({ status: 'succeeded', input: { kind: 'video-reference', video: { name: 'reference.mp4' } }, output: { name: 'wan-3.0.mp4' } })
  })
})
