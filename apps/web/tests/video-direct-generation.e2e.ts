/** Recorded native video cards and direct admission through the shipped Web composition. */
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import type { Page } from 'playwright'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, seedSession, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-tool-generate-video/types'
import { redactSessionSnapshotIds } from '@deepseek-ai/dsh-session-snapshot'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/video-direct-generation/session.v4.jsonl', import.meta.url))
const EXPECTED = fileURLToPath(new URL('../../../snapshots/web/video-direct-generation/ui.expected.md', import.meta.url))
const VIDEO = Uint8Array.of(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d)
const SID = SessionId('native-video-web-test')

describe('native video generation', () => {
  let scaffold: WebScaffold | undefined
  let page: Page
  let received: Record<string, unknown> | undefined
  let cleanupActions: Array<() => Promise<void>> = []

  beforeEach(async ({ task }) => {
    cleanupActions = []
    received = undefined
    const activeServer = createServer((request, response) => {
      void (async () => {
        if (request.method === 'POST') {
          const chunks: Buffer[] = []
          for await (const chunk of request) {
            if (!Buffer.isBuffer(chunk)) throw new Error('video fixture received a non-binary body chunk')
            chunks.push(chunk)
          }
          received = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
          response.setHeader('content-type', 'application/json')
          response.end(JSON.stringify({ results: [{ url: `http://127.0.0.1:${port}/video.mp4` }], status: 'succeeded' }))
        } else {
          response.setHeader('content-type', 'video/mp4')
          response.end(VIDEO)
        }
      })().catch((error: unknown) => { response.destroy(error instanceof Error ? error : new Error(String(error))) })
    })
    cleanupActions.push(async () => {
      if (!activeServer.listening) return
      await new Promise<void>((resolve, reject) => {
        activeServer.close((error) => {
          if (error === undefined) resolve()
          else reject(error)
        })
      })
    })
    await new Promise<void>((resolve, reject) => {
      const onListening = () => {
        activeServer.off('error', onError)
        resolve()
      }
      const onError = (error: Error) => {
        activeServer.off('listening', onListening)
        reject(error)
      }
      activeServer.once('listening', onListening)
      activeServer.once('error', onError)
      activeServer.listen(0, '127.0.0.1')
    })
    const address = activeServer.address()
    if (address === null || typeof address === 'string') throw new Error('video fixture did not bind a TCP port')
    const port = address.port
    const tempRoot = await mkdtemp(join(tmpdir(), 'native-video-web-'))
    cleanupActions.push(() => rmdir(tempRoot))
    const overlayPath = join(tempRoot, 'video.cordis.yml')
    cleanupActions.push(() => rm(overlayPath, { force: true }))
    await writeFile(overlayPath, `- id: tool-generate-video\n  config:\n    baseUrl: http://127.0.0.1:${port}/generate\n    apiKey: fixture-key\n`)
    const activeScaffold = await launchWebScaffold({ extraOverlayPath: overlayPath })
    scaffold = activeScaffold
    cleanupActions.push(() => activeScaffold.close())
    await activeScaffold.ctx.attachments.saveFile({ data: VIDEO, name: 'minimax-h3.mp4' })
    await seedSession(activeScaffold, await readFile(FIXTURE, 'utf8'), SID)
    const activeBrowser = await chromium.launch()
    cleanupActions.push(() => activeBrowser.close())
    page = task.name.includes('Chinese')
      ? await activeBrowser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })
      : await newEnglishPage(activeBrowser)
    await page.goto(activeScaffold.authenticatedUrl)
    await page.locator('[role="treeitem"]').first().click()
    await page.locator('[role="treeitem"]').nth(1).click()
    try {
      await page.locator('[data-video-card][data-state="ready"]').waitFor({ timeout: 10_000 })
    } catch (error) {
      await saveFailureShot(page, 'native-video-start')
      console.error(await page.locator('body').innerText())
      throw error
    }
  })

  afterEach(async () => {
    const errors: unknown[] = []
    for (const cleanup of cleanupActions.reverse()) {
      try {
        await cleanup()
      } catch (error) {
        errors.push(error)
      }
    }
    cleanupActions = []
    if (errors.length > 0) throw new AggregateError(errors, 'video generation e2e cleanup failed')
  })

  it('replays a video-only Session with a durable download and no model turns', async () => {
    const expected: unknown[] = (await readFile(FIXTURE, 'utf8')).trim().split('\n').slice(1)
      .map((line): unknown => JSON.parse(line))
    const checkpoints = scaffold!.ctx.sessions.get(SID)!.snapshotEvents().filter(event => event.type === 'video/generation')
      .map(event => JSON.stringify({ type: event.type, data: event.data })).join('\n')
    const [normalized] = redactSessionSnapshotIds([checkpoints])
    expect(normalized!.split('\n').map((line): unknown => JSON.parse(line))).toEqual(expected)
    expect(await page.getByRole('link', { name: 'Download MP4' }).getAttribute('href')).toContain('/api/session-attachment')
    const resultSnapshot = await captureStableAria(page, '[class*="centerCol"]', scaffold!.workspaceCwd)
    await page.getByRole('button', { name: 'Edit again', exact: true }).click()
    expect(await page.getByRole('checkbox').count()).toBe(0)
    const composerSnapshot = await captureStableAria(page, '[class*="centerCol"]', scaffold!.workspaceCwd, { keepDurations: true })
    await page.getByRole('button', { name: 'Video duration', exact: true }).click()
    const duration = page.getByRole('spinbutton', { name: 'Custom duration' })
    await duration.fill('6')
    expect(await duration.inputValue()).toBe('6')
    const durationSnapshot = await captureStableAria(page, '[role="menu"]', scaffold!.workspaceCwd, { keepDurations: true })
    await page.screenshot({ path: '.playwright-mcp/video-duration-light.png' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: '.playwright-mcp/video-duration-dark.png' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.keyboard.press('Escape')
    expect(await page.getByRole('spinbutton').count()).toBe(0)
    await page.getByRole('button', { name: 'Choose video template', exact: true }).click()
    await page.getByRole('menuitemradio', { name: 'Lifestyle scene', exact: true }).click()
    expect(await page.getByRole('textbox').last().textContent()).toContain('一只纸飞机穿过云层')
    const templatesSnapshot = await captureStableAria(page, '[role="menu"]', scaffold!.workspaceCwd)
    await page.screenshot({ path: '.playwright-mcp/video-templates-light.png' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: '.playwright-mcp/video-templates-dark.png' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 390, height: 720 })
    await expect.poll(async () => {
      const box = await page.getByRole('menu').boundingBox()
      return box !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 720
    }).toBe(true)
    await expect.poll(async () => {
      const box = await page.getByRole('button', { name: 'Exit video generation', exact: true }).boundingBox()
      return box !== null && box.x >= 0 && box.x + box.width <= 390
    }).toBe(true)
    await page.screenshot({ path: '.playwright-mcp/video-templates-narrow.png' })
    await page.getByRole('menuitemradio', { name: 'Lifestyle scene', exact: true }).focus()
    await page.keyboard.press('End')
    expect(await page.getByRole('button', { name: 'Replace description and use', exact: true }).evaluate(el => el === document.activeElement)).toBe(true)
    await page.keyboard.press('Enter')
    expect(await page.getByRole('textbox').last().textContent()).toContain('Show the subject in an everyday setting')
    await page.screenshot({ path: '.playwright-mcp/video-controls-narrow.png' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByRole('button', { name: 'Reference materials', exact: true }).click()
    expect(await page.getByRole('checkbox').isChecked()).toBe(true)
    const referencesSnapshot = await captureStableAria(page, '[role="menu"]', scaffold!.workspaceCwd)
    expect(await page.getByRole('textbox', { name: 'Audio references (optional)' }).count()).toBe(0)
    await page.setViewportSize({ width: 640, height: 720 })
    await expect.poll(async () => {
      const box = await page.getByRole('menu').boundingBox()
      return box !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= 640 && box.y + box.height <= 720
    }).toBe(true)
    await page.getByText('Audio references (optional)', { exact: true }).click()
    await page.getByRole('textbox', { name: 'Audio references (optional)' }).fill('https://example.com/reference.mp3')
    await page.screenshot({ path: '.playwright-mcp/video-references-narrow.png' })
    await page.getByRole('textbox', { name: 'Audio references (optional)' }).press('Escape')
    expect(await page.getByRole('menu').count()).toBe(0)
    const snapshot = [resultSnapshot, composerSnapshot, durationSnapshot, templatesSnapshot, referencesSnapshot].join('\n')
    await compareOrRefreshGolden(EXPECTED, snapshot.split(SID).join('{{seededId}}')
      .split(basename(scaffold!.workspaceCwd)).join('{{workspace}}'), webSnapshotMode())
  })

  it('submits selected parameters directly and hides the chat model selector', async () => {
    await page.getByRole('button', { name: 'Edit again', exact: true }).click()
    expect(await page.getByRole('button', { name: /Choose model/ }).count()).toBe(0)
    await page.getByRole('button', { name: 'Video resolution', exact: true }).click()
    await page.getByRole('menuitem', { name: '480p', exact: true }).click()
    await page.getByRole('textbox').last().fill('A paper plane over clouds')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await expect.poll(async () => page.locator('[data-video-card][data-state="ready"]').count(), { timeout: 10_000 }).toBe(2)
    expect(received).toMatchObject({ prompt: 'A paper plane over clouds', aspectRatio: 'portrait', resolution: '480p', duration: 5 })
    const events = scaffold!.ctx.sessions.get(SID)!.snapshotEvents()
    expect(events.some(event => event.type === 'request/header' || event.type === 'turn/start')).toBe(false)
    const jobs = events.filter(event => event.type === 'video/generation')
    expect(jobs).toHaveLength(4)
    await page.reload()
    await expect.poll(() => page.locator('[data-video-card][data-state="ready"]').count(), { timeout: 10_000 }).toBe(2)
    const download = page.getByRole('link', { name: 'Download MP4' }).last()
    const source = await download.getAttribute('href')
    expect(source).toContain('/api/session-attachment')
    const response = await scaffold!.hostFetch(source!)
    expect(response.status).toBe(200)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(VIDEO)
  })

  it('shows Chinese templates, duration choices, and reference guidance', async () => {
    await page.getByRole('button', { name: '重新编辑', exact: true }).click()
    await page.getByRole('button', { name: '选择视频模板', exact: true }).click()
    await page.getByRole('menuitemradio', { name: '商品展示', exact: true }).waitFor()
    await page.getByRole('menu').screenshot({ path: '.playwright-mcp/video-templates-zh.png' })
    await page.getByRole('menuitemradio', { name: '商品展示', exact: true }).focus()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '视频时长', exact: true }).click()
    await page.getByRole('menuitemradio', { name: '10 秒', exact: true }).waitFor()
    await page.getByRole('menu').screenshot({ path: '.playwright-mcp/video-duration-zh.png' })
    await page.getByRole('menuitemradio', { name: '10 秒', exact: true }).click()
    await page.getByRole('button', { name: '参考素材', exact: true }).click()
    await page.getByRole('button', { name: '添加参考图片', exact: true }).waitFor()
    await page.getByRole('menu').screenshot({ path: '.playwright-mcp/video-references-zh.png' })
    await page.locator('[data-video-card]').click()
    expect(await page.getByRole('menu').count()).toBe(0)
  })
})
