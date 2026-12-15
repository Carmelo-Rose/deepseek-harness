/** Browser Send captures media features and renders their durable reverse-prompt cards. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'
import { chromium } from 'playwright'
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { parseSessionLog } from '@deepseek-ai/dsh-llm-replay'
import { SessionId, type TurnEndReason } from '@deepseek-ai/dsh-session'
import { launchWebScaffold, watchConsole, webSnapshotMode, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, expandTurnProcesses, newEnglishPage, writeComposerDraft } from './support.ts'

const FIXTURE = fileURLToPath(new URL('../../../snapshots/web/media-tool-isolation/session.v4.jsonl', import.meta.url))
const MEDIA_OVERLAY = fileURLToPath(new URL('../../../examples/web-cordis/media-tools.cordis.yml', import.meta.url))
const VIDEO_FIXTURE = fileURLToPath(new URL('./fixtures/video-remake-preview.mp4', import.meta.url))
const MEDIA = new Set(['generate_image', 'generate_video', 'image_to_prompt', 'video_to_prompt'])
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC', 'base64')

/** Submit with the real Send button and observe its public request and durable terminal. */
async function send(page: Page, scaffold: WebScaffold, feature: string | undefined): Promise<void> {
  const settled = Promise.withResolvers<TurnEndReason>()
  const off = scaffold.ctx.on('session/event', (_session, event) => {
    if (event.type === 'turn/end') settled.resolve(event.data.reason)
  })
  const timer = setTimeout(() => { settled.reject(new Error(`Browser Send did not finish its ${feature ?? 'ordinary'} turn`)) }, 30_000)
  try {
    const request = page.waitForRequest(candidate => new URL(candidate.url()).pathname === '/api/session/prompt')
    const [, submitted] = await Promise.all([
      page.getByRole('button', { name: 'Send message', exact: true }).click(),
      request,
    ])
    const envelope = submitted.postDataJSON() as { payload: { args: { request: { toolFeature?: string; sessionId: string } } } }
    expect(envelope.payload.args.request.toolFeature).toBe(feature)
    const response = await submitted.response()
    if (response === null) throw new Error('Browser Send received no public response')
    const answer: unknown = await response.json()
    expect(answer, JSON.stringify(answer)).toMatchObject({ result: { ok: true, value: { accepted: true } } })
    expect(await settled.promise).toEqual({ kind: 'completed' })
    const agent = scaffold.ctx.agents.get(SessionId(envelope.payload.args.request.sessionId))
    if (agent === undefined) throw new Error('Browser Send has no live Agent')
    await agent.whenIdle()
    expect(scaffold.ctx.tools.schemas(agent).map(tool => tool.name).filter(name => MEDIA.has(name))).toEqual([])
  } finally {
    clearTimeout(timer)
    off()
  }
}

/** Attach one PNG image through the ordinary Add -> Upload attachment menu without selecting a chip. */
async function attachOrdinaryPng(page: Page, name = 'cat.png'): Promise<void> {
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Upload attachment', exact: true }).click()
  await (await chooser).setFiles({ name, mimeType: 'image/png', buffer: PNG })
  await page.locator('[data-composer-seat]').getByRole('img', { name, exact: true }).waitFor({ state: 'visible' })
}

/** Attach an image and a video without selecting a tool chip. */
async function attachOrdinaryMedia(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Upload attachment', exact: true }).click()
  await (await chooser).setFiles([
    { name: 'cat.png', mimeType: 'image/png', buffer: PNG },
    { name: 'reference.mp4', mimeType: 'video/mp4', buffer: await readFile(VIDEO_FIXTURE) },
  ])
  const seat = page.locator('[data-composer-seat]')
  await seat.getByRole('img', { name: 'cat.png', exact: true }).waitFor({ state: 'visible' })
  await seat.locator('[title="reference.mp4"]').waitFor({ state: 'visible' })
}

interface MediaComposerBench {
  readonly scaffold: WebScaffold
  readonly page: Page
  readonly requests: string[][]
  readonly received: string[]
  readonly imagePrompt: string
  readonly tripwire: ReturnType<typeof watchConsole>
}

async function openMediaComposerBench(
  cleanup: Array<() => Promise<void>>,
  timeout: number,
): Promise<MediaComposerBench> {
  const fixture = parseSessionLog(await readFile(FIXTURE, 'utf8'))
  const completions = fixture.flatMap((event) => {
    if (event.type !== 'tool/result') return []
    return [event.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('')]
  })
  expect(completions).toHaveLength(2)
  const [imagePrompt, videoAnalysis] = completions
  if (imagePrompt === undefined || videoAnalysis === undefined) throw new Error('Recorded media completions are missing')
  const received: string[] = []
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        if (!Buffer.isBuffer(chunk)) throw new Error('Vision fixture received a non-binary request')
        chunks.push(chunk)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        messages: Array<{ role: string; content: Array<{ type: string }> | string }>
      }
      const user = body.messages.find(message => message.role === 'user')
      const video = Array.isArray(user?.content) && user.content.some(part => part.type === 'video_url')
      received.push(video ? 'video' : 'image')
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ choices: [{ message: { content: video ? videoAnalysis : imagePrompt } }] }))
    })().catch((error: unknown) => { response.destroy(error instanceof Error ? error : new Error(String(error))) })
  })
  cleanup.push(async () => {
    if (!server.listening) return
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve()
        else reject(error)
      })
      server.closeAllConnections()
    })
  })
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => { server.off('listening', onListening); reject(error) }
    const onListening = (): void => { server.off('error', onError); resolve() }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(0, '127.0.0.1')
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Vision fixture has no TCP port')
  const root = await mkdtemp(join(tmpdir(), 'dsh-media-composer-'))
  cleanup.unshift(() => rm(root, { recursive: true, force: true }))
  const overlay = join(root, 'vendor.cordis.yml')
  await writeFile(overlay, yaml.dump([
    { id: 'tool-image-to-prompt', config: { toolFeature: 'image_to_prompt', baseUrl: `http://127.0.0.1:${String(address.port)}/v1`, apiKey: 'fixture-key' } },
    { id: 'tool-video-to-prompt', config: { toolFeature: 'video_to_prompt', baseUrl: `http://127.0.0.1:${String(address.port)}/v1`, apiKey: 'fixture-key' } },
  ]))
  const scaffold = await launchWebScaffold({
    replayFixture: FIXTURE,
    compareReplaySession: false,
    extraOverlayPath: [MEDIA_OVERLAY, overlay],
    agentPresets: {
      default: 'media-composer',
      definitions: [{
        id: 'media-composer',
        plugins: [{ id: 'persona', name: '@deepseek-ai/dsh-persona', config: {
          prefix: 'You are a helpful assistant.', complete: true, includeRuntimeContext: false,
        } }],
      }],
    },
    replayProviders: [{ id: 'deepseek-official', models: [{ id: 'deepseek-v4-flash', contextWindow: 128_000, inputModalities: ['text', 'image'], toolUpdate: 'in-history' }] }],
  })
  cleanup.push(() => scaffold.close())
  const requests: string[][] = []
  scaffold.ctx.on('llm/stream', (options, next) => {
    requests.push((options.tools ?? []).map(tool => tool.name).filter(name => MEDIA.has(name)))
    return next()
  })
  const browser = await chromium.launch({ timeout })
  cleanup.push(() => browser.close())
  const page = await newEnglishPage(browser)
  const tripwire = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await connectFreshWorkspace(page, scaffold.workspaceCwd)
  return { scaffold, page, requests, received, imagePrompt, tripwire }
}

function registerCleanup(test: { onTestFinished: (fn: () => Promise<void>) => void }): Array<() => Promise<void>> {
  const cleanup: Array<() => Promise<void>> = []
  test.onTestFinished(async () => {
    const errors: unknown[] = []
    for (const release of cleanup.reverse()) {
      try { await release() } catch (error) { errors.push(error) }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'media composer cleanup failed')
  })
  return cleanup
}

it.skipIf(webSnapshotMode() === 'record')('captures image and video features through browser Send and restores their cards', async (test) => {
  const cleanup = registerCleanup(test)
  const { scaffold, page, requests, received, imagePrompt, tripwire } = await openMediaComposerBench(cleanup, test.task.timeout)
  const input = page.locator('[data-composer-input]').first()
  await writeComposerDraft(page, input, 'Reply exactly: ORDINARY_BEFORE')
  await send(page, scaffold, undefined)

  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Open reverse prompt', exact: true }).click()
  await (await chooser).setFiles({ name: 'cat.png', mimeType: 'image/png', buffer: PNG })
  await page.getByRole('img', { name: 'cat.png', exact: true }).waitFor({ state: 'visible' })
  await send(page, scaffold, 'image_to_prompt')
  await expandTurnProcesses(page)
  const image = page.locator('[data-tool="image_to_prompt"][data-state="ok"]')
  await image.waitFor({ state: 'visible' })
  await image.getByRole('button', { name: 'Generate with this', exact: true }).waitFor({ state: 'visible' })
  await page.locator('pre').filter({ hasText: imagePrompt }).waitFor({ state: 'visible' })
  await page.getByRole('button', { name: 'Exit reverse prompt', exact: true }).click()
  await writeComposerDraft(page, input, 'Reply exactly: ORDINARY_BETWEEN')
  await send(page, scaffold, undefined)

  await page.getByRole('button', { name: 'Open reverse video', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Paste a share link', exact: true }).click()
  await page.getByRole('textbox', { name: 'Video share link', exact: true }).fill('https://example.com/reference.mp4')
  await page.getByRole('menuitem', { name: 'Use this link', exact: true }).click()
  await send(page, scaffold, 'video_to_prompt')
  await expandTurnProcesses(page)
  const video = page.locator('[data-tool="video_to_prompt"][data-state="ok"]')
  await video.waitFor({ state: 'visible' })
  const videoCard = video.locator('..')
  await videoCard.getByText('Summary', { exact: true }).waitFor({ state: 'visible' })
  await videoCard.getByRole('table', { name: 'Shot breakdown', exact: true }).waitFor({ state: 'visible' })
  await page.getByRole('button', { name: 'Exit reverse video', exact: true }).click()
  await writeComposerDraft(page, input, 'Reply exactly: ORDINARY_AFTER')
  await send(page, scaffold, undefined)
  await page.getByText('ORDINARY_AFTER', { exact: true }).waitFor({ state: 'visible' })
  expect(requests).toEqual([[], ['image_to_prompt'], [], ['video_to_prompt'], []])
  expect(received).toEqual(['image', 'video'])

  await page.reload({ waitUntil: 'load' })
  await page.locator('[data-composer-input]').first().waitFor({ state: 'visible' })
  await expandTurnProcesses(page)
  await image.waitFor({ state: 'visible' })
  await image.getByRole('button', { name: 'Generate with this', exact: true }).waitFor({ state: 'visible' })
  await page.locator('pre').filter({ hasText: imagePrompt }).waitFor({ state: 'visible' })
  await videoCard.getByRole('table', { name: 'Shot breakdown', exact: true }).waitFor({ state: 'visible' })
  await videoCard.getByText('Summary', { exact: true }).waitFor({ state: 'visible' })
  await page.getByText('ORDINARY_AFTER', { exact: true }).waitFor({ state: 'visible' })
  expect(tripwire.pageErrors).toEqual([])
})

it.skipIf(webSnapshotMode() === 'record')('auto-routes unfocused reverse-prompt requests while keeping ambiguous and media-free chats ordinary', async (test) => {
  const cleanup = registerCleanup(test)
  const { scaffold, page, requests, received, imagePrompt, tripwire } = await openMediaComposerBench(cleanup, test.task.timeout)
  const input = page.locator('[data-composer-input]').first()

  // Prompt wording without any image stays ordinary.
  await writeComposerDraft(page, input, 'Write a prompt for a cyberpunk cat')
  await send(page, scaffold, undefined)

  // Unfocused image + explicit prompt request auto-routes to image_to_prompt without taking chip focus.
  await attachOrdinaryPng(page)
  await writeComposerDraft(page, input, 'Reverse-engineer this image into a reusable AI prompt')
  await send(page, scaffold, 'image_to_prompt')
  await page.getByRole('button', { name: 'Open reverse prompt', exact: true }).waitFor({ state: 'visible' })
  await expandTurnProcesses(page)
  const image = page.locator('[data-tool="image_to_prompt"][data-state="ok"]')
  await image.waitFor({ state: 'visible' })
  await page.locator('pre').filter({ hasText: imagePrompt }).waitFor({ state: 'visible' })

  // Attached image with ambiguous wording stays ordinary.
  await attachOrdinaryPng(page, 'cat-ambiguous.png')
  await writeComposerDraft(page, input, 'What is in this image?')
  await send(page, scaffold, undefined)

  // Unfocused video link + explicit prompt request auto-routes to video_to_prompt without taking chip focus.
  await writeComposerDraft(page, input, 'Reverse-engineer this video prompt https://example.com/reference.mp4')
  await send(page, scaffold, 'video_to_prompt')
  await page.getByRole('button', { name: 'Open reverse video', exact: true }).waitFor({ state: 'visible' })
  await expandTurnProcesses(page)
  const video = page.locator('[data-tool="video_to_prompt"][data-state="ok"]')
  await video.waitFor({ state: 'visible' })

  // Following ordinary chat remains ordinary.
  await writeComposerDraft(page, input, 'Reply exactly: ORDINARY_AFTER')
  await send(page, scaffold, undefined)
  await page.getByText('ORDINARY_AFTER', { exact: true }).waitFor({ state: 'visible' })
  expect(requests).toEqual([[], ['image_to_prompt'], [], ['video_to_prompt'], []])
  expect(received).toEqual(['image', 'video'])
  expect(tripwire.pageErrors).toEqual([])
})

it.skipIf(webSnapshotMode() === 'record')('uses the named media target when both image and video are attached', async (test) => {
  const cleanup = registerCleanup(test)
  const { scaffold, page, requests, received, tripwire } = await openMediaComposerBench(cleanup, test.task.timeout)
  const input = page.locator('[data-composer-input]').first()

  await attachOrdinaryMedia(page)
  await writeComposerDraft(page, input, '生成提示词')
  await send(page, scaffold, undefined)

  await attachOrdinaryMedia(page)
  await writeComposerDraft(page, input, '给这张图片生成提示词')
  await send(page, scaffold, 'image_to_prompt')
  await page.getByRole('button', { name: 'Open reverse prompt', exact: true }).waitFor({ state: 'visible' })

  await attachOrdinaryMedia(page)
  await writeComposerDraft(page, input, '分别给图片和视频生成提示词')
  await send(page, scaffold, undefined)

  await attachOrdinaryMedia(page)
  await writeComposerDraft(page, input, '分析这段视频，生成提示词')
  await send(page, scaffold, 'video_to_prompt')
  await page.getByRole('button', { name: 'Open reverse video', exact: true }).waitFor({ state: 'visible' })

  await writeComposerDraft(page, input, 'Reply exactly: ORDINARY_AFTER')
  await send(page, scaffold, undefined)
  expect(requests).toEqual([[], ['image_to_prompt'], [], ['video_to_prompt'], []])
  expect(received).toEqual(['image', 'video'])
  expect(tripwire.pageErrors).toEqual([])
})
