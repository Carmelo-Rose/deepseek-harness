/** Recorded native video cards and direct admission through the shipped Web composition. */
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
  let browser: Browser | undefined
  let server: Server | undefined
  let page: Page
  let root: string | undefined
  let overlay: string | undefined
  let received: Record<string, unknown> | undefined

  beforeAll(async () => {
    server = createServer((request, response) => {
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
    await new Promise<void>((resolve) => { server!.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('video fixture did not bind a TCP port')
    const port = address.port
    root = await mkdtemp(join(tmpdir(), 'native-video-web-'))
    overlay = join(root, 'video.cordis.yml')
    await writeFile(overlay, `- id: tool-generate-video\n  config:\n    baseUrl: http://127.0.0.1:${port}/generate\n    apiKey: fixture-key\n`)
    scaffold = await launchWebScaffold({ extraOverlayPath: overlay })
    await scaffold.ctx.attachments.saveFile({ data: VIDEO, name: 'minimax-h3.mp4' })
    await seedSession(scaffold, await readFile(FIXTURE, 'utf8'), SID)
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    await page.goto(scaffold.authenticatedUrl)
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

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
    if (server !== undefined) await new Promise<void>((resolve, reject) => {
      server!.close((error) => {
        if (error === undefined) resolve()
        else reject(error)
      })
    })
    if (overlay !== undefined) await unlink(overlay)
    if (root !== undefined) await rmdir(root)
  })

  it('replays a video-only Session with a durable download and no model turns', async () => {
    const expected: unknown[] = (await readFile(FIXTURE, 'utf8')).trim().split('\n').slice(1)
      .map((line): unknown => JSON.parse(line))
    const checkpoints = scaffold!.ctx.sessions.get(SID)!.snapshotEvents().filter(event => event.type === 'video/generation')
      .map(event => JSON.stringify({ type: event.type, data: event.data })).join('\n')
    const [normalized] = redactSessionSnapshotIds([checkpoints])
    expect(normalized!.split('\n').map((line): unknown => JSON.parse(line))).toEqual(expected)
    expect(await page.getByRole('link', { name: 'Download MP4' }).getAttribute('href')).toContain('/api/session-attachment')
    const snapshot = await captureStableAria(page, '[class*="centerCol"]', scaffold!.workspaceCwd)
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
})
