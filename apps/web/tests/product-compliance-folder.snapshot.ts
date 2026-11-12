/** Recorded folder-only admission through the real composer, uploads, and Session writer. */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { expect, it, onTestFailed, onTestFinished, vi } from 'vitest'
import type { Session } from '@deepseek-ai/dsh-session'
import { fixtureContext, normalizeSessionSnapshots } from '@deepseek-ai/dsh-session-snapshot'
import type {} from '@deepseek-ai/dsh-product-compliance'
import {
  acknowledgeReloadConnectionLoss, assertFixtureInventory, fixtureUserPrompts, launchWebScaffold,
  normalizeWebSessionVolatiles, rawSessionLog, readPersistedEvents, recordFixture, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspaceZh, saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const DIRECTORY = fileURLToPath(new URL('../../../snapshots/web/product-compliance-folder', import.meta.url))
const FIXTURE = join(DIRECTORY, 'session.v4.jsonl')
const OVERLAY = join(DIRECTORY, 'cordis.snapshot.yml')
const COPY = 'MINISO 围巾，柔软面料'
const PREFIX = '请检测以下商品是否违规：'
const PROMPT = `${PREFIX}${COPY}`

it('records one folder product with its copy and restores collapsed original-image occurrences', async () => {
  const mode = webSnapshotMode()
  const qaParent = fileURLToPath(new URL('../../../.artifacts/folder-intake/', import.meta.url))
  await mkdir(qaParent, { recursive: true })
  const qaRoot = await mkdtemp(join(qaParent, 'run-'))
  const bootstrap = !existsSync(FIXTURE)
  if (bootstrap && mode !== 'refresh') throw new Error('Record the folder Session with DSH_SNAPSHOT=refresh before replay')
  const resources: { scaffold?: WebScaffold; browser?: Browser; page?: Page } = {}
  onTestFinished(async () => {
    try { await resources.browser?.close() } finally {
      try { await resources.scaffold?.close() } finally { vi.unstubAllEnvs() }
    }
  })
  vi.stubEnv('COMPLIANCE_FOLDER_SNAPSHOT_KEY', 'snapshot-only-key')
  const scaffold = await launchWebScaffold({
    extraOverlayPath: OVERLAY,
    ...bootstrap ? {} : { replayFixture: FIXTURE, replayProvidersOnly: true },
  })
  resources.scaffold = scaffold
  let submitted: Session | undefined
  let completed = false
  const publications: unknown[] = []
  const off = scaffold.ctx.on('session/event', (session, event) => {
    if (event.type === 'user/message' && event.data.source.kind === 'user'
      && 'toolFeature' in event.data.source && event.data.source.toolFeature === 'product-compliance') submitted = session
    if (event.type === 'productCompliance/report-published') {
      publications.push(event.data)
      if (event.data.state === 'completed') completed = true
    }
  })
  onTestFinished(() => { off() })
  const browser = await chromium.launch()
  resources.browser = browser
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: ZH_BROWSER_LOCALE, timezoneId: 'Asia/Shanghai' })
  resources.page = page
  onTestFailed(() => saveFailureShot(page, 'product-compliance-folder'))
  const tripwire = watchConsole(page)
  const binaryUploads: string[] = []
  page.context().on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname.endsWith('/api/session/uploadFileBinary')) binaryUploads.push(url.searchParams.get('name') ?? '')
  })
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  const composer = page.locator('[data-composer-card]')
  const input = composer.locator('[data-composer-input][contenteditable="true"]')
  await composer.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('menuitem', { name: '商品违禁检测', exact: true }).click()
  await page.locator('input[type="file"][webkitdirectory]').setInputFiles(join(DIRECTORY, 'workspace', '商品A'))
  await composer.getByText('商品A', { exact: true }).waitFor()
  expect(await composer.locator('img').count()).toBe(0)
  expect(binaryUploads).toEqual([])
  const prompt = bootstrap ? PROMPT : fixtureUserPrompts(await readFile(FIXTURE, 'utf8'))[0]
  if (prompt === undefined) throw new Error('The recorded folder prompt is missing')
  await expect.poll(() => input.textContent()).toBe(PREFIX)
  await input.press('ControlOrMeta+End')
  await page.keyboard.insertText(prompt.slice(PREFIX.length))
  await expect.poll(() => input.textContent()).toBe(prompt)
  await page.screenshot({ path: join(qaRoot, '01-draft-collapsed.png'), fullPage: true })
  await composer.getByRole('button', { name: '查看内容', exact: true }).click()
  await expect.poll(() => composer.locator('img')
    .evaluateAll(images => images.length === 2 && images.every(image => image instanceof HTMLImageElement
      && image.complete && image.naturalWidth > 0))).toBe(true)
  await page.screenshot({ path: join(qaRoot, '02-draft-expanded.png'), fullPage: true })
  await composer.getByRole('button', { name: '收起内容', exact: true }).click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.screenshot({ path: join(qaRoot, '03-draft-dark.png'), fullPage: true })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 820 })
  await page.screenshot({ path: join(qaRoot, '04-draft-mobile.png'), fullPage: true })
  await page.setViewportSize({ width: 1280, height: 900 })
  expect(binaryUploads).toEqual([])
  await composer.getByRole('button', { name: '发送消息', exact: true }).click()
  try { await expect.poll(() => completed, { timeout: 30_000 }).toBe(true) }
  catch (error) {
    await page.screenshot({ path: join(qaRoot, 'failure.png'), fullPage: true })
    await writeFile(join(qaRoot, 'failure.txt'), `${JSON.stringify(publications, null, 2)}\n${await page.locator('body').innerText()}`)
    process.stdout.write(`Folder snapshot failure evidence: ${qaRoot}\n`)
    throw error
  }
  expect(await page.getByRole('dialog', { name: '确认商品分组', exact: true }).count()).toBe(0)
  expect(binaryUploads.sort()).toEqual(['01.png', '02.png'])
  if (submitted === undefined) throw new Error('The folder submission did not record its user message')
  const session: Session = submitted
  await scaffold.ctx.sessions.flush(session)
  const stored = await readPersistedEvents(scaffold, session.id)
  const message = stored.find(event => event.type === 'user/message')
  if (message?.type !== 'user/message') throw new Error('The stored folder message is missing')
  expect(message.data.content[0]).toEqual({ type: 'text', text: prompt })
  expect(stored.some(event => event.type === 'turn/start' || event.type === 'request/header')).toBe(false)
  const images = message.data.content.filter(block => block.type === 'image')
  expect(images).toHaveLength(2)
  const first = images[0]
  const second = images[1]
  if (first === undefined || second === undefined) throw new Error('The submitted folder images are missing')
  expect(first.attachment.attachmentId).toBe(second.attachment.attachmentId)
  const folders = 'folders' in message.data.source ? message.data.source.folders : undefined
  expect(folders).toMatchObject([{ name: '商品A', bytes: 2 * (await readFile(join(DIRECTORY, 'workspace', '商品A', '01.png'))).length,
    materials: [
      { contentIndex: 1, attachmentId: first.attachment.attachmentId },
      { contentIndex: 2, attachmentId: second.attachment.attachmentId },
    ],
  }])
  const folder = folders?.[0]
  if (folder === undefined || folders?.length !== 1) throw new Error('The folder origins are missing')
  expect(folder.materials.map(material => material.relativePath).sort()).toEqual(['商品A/01.png', '商品A/02.png'])
  for (const material of folder.materials) {
    const block = message.data.content[material.contentIndex]
    if (block?.type !== 'image') throw new Error('The folder occurrence does not address an image')
    expect(material.relativePath).toBe(`商品A/${block.attachment.name}`)
  }
  const reports = stored.filter(event => event.type === 'productCompliance/report-published')
  const result = reports.at(-1)
  expect(result?.data).toMatchObject({ state: 'completed', products: 1, items: [{ name: '商品A', state: 'completed' }] })
  await page.getByRole('button', { name: '查看内容', exact: true }).waitFor()
  expect(await page.locator('[data-message-attachments] img').count()).toBe(0)
  const warningsBeforeReload = tripwire.warnings.length
  await page.reload({ waitUntil: 'load' })
  await page.getByRole('button', { name: '查看内容', exact: true }).waitFor()
  acknowledgeReloadConnectionLoss(tripwire, warningsBeforeReload)
  expect(await page.locator('[data-message-attachments] img').count()).toBe(0)
  await page.screenshot({ path: join(qaRoot, '05-history-collapsed.png'), fullPage: true })
  await page.getByRole('button', { name: '查看内容', exact: true }).click()
  await expect.poll(() => page.locator('[data-message-attachments] img').count()).toBe(2)
  await expect.poll(() => page.locator('[data-message-attachments] img')
    .evaluateAll(images => images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true)
  await page.screenshot({ path: join(qaRoot, '06-history-expanded.png'), fullPage: true })
  await page.getByRole('button', { name: '收起内容', exact: true }).click()
  expect(await page.locator('[data-message-attachments] img').count()).toBe(0)
  if (mode === 'refresh') await recordFixture(scaffold, session.id, FIXTURE)
  const expectedSession = await readFile(FIXTURE, 'utf8')
  const actual = normalizeSessionSnapshots([normalizeWebSessionVolatiles(rawSessionLog(session))], {
    sessionIds: [session.id], cwd: session.header.cwd ?? scaffold.workspaceCwd,
  })[0]?.split(scaffold.harnessHome).join('{{harnessHome}}')
  const expected = normalizeSessionSnapshots([normalizeWebSessionVolatiles(expectedSession)], fixtureContext(expectedSession))[0]
    ?.split(scaffold.harnessHome).join('{{harnessHome}}')
  expect(actual, 'the complete folder Session survives keyless replay').toBe(expected)
  await assertFixtureInventory(DIRECTORY, ['session.v4.jsonl', 'cordis.snapshot.yml', 'workspace'])
  expect(tripwire.warnings).toEqual([])
  expect(tripwire.pageErrors).toEqual([])
  process.stdout.write(`Folder QA screenshots: ${qaRoot}\n`)
})
