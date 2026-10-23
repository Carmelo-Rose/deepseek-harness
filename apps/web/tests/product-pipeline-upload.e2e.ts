/** Browser upload and published-set download through the real Web Host. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden, fixtureIdentity,
  launchWebScaffold, seedSession, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import {
  newEnglishPage, pinBrowserClock, pinHostClock, REPO_ROOT, saveFailureShot, WEB_FIXTURE_TIME,
} from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/product-pipeline-upload', import.meta.url))
const FIXTURE = fileURLToPath(new URL('../../../snapshots/session/product-template-range/session.v4.jsonl', import.meta.url))
const UI_EXPECTED = join(SNAPSHOT_DIR, 'ui.expected.md')
const IMAGE_FIXTURE = fileURLToPath(new URL('../../../snapshots/session/read-image/workspace/red.png', import.meta.url))
const UPLOAD_FOLDER = '上传/商品'

it('uploads originals, selects the product and downloads a published set', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-product-pipeline-upload-web-'))
  const resources: {
    browser?: Browser
    page?: Page
    scaffold?: WebScaffold
    restoreHostClock?: ReturnType<typeof pinHostClock>
  } = {}
  onTestFinished(async () => {
    resources.restoreHostClock?.mockRestore()
    try {
      await resources.browser?.close()
    } finally {
      try {
        await resources.scaffold?.close()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  })

  const sourceRoot = join(root, 'source')
  const detailRoot = join(root, 'detail')
  const previousOriginals = join(sourceRoot, ...UPLOAD_FOLDER.split('/'), 'existing', '原图')
  await mkdir(previousOriginals, { recursive: true })
  await writeFile(join(previousOriginals, 'old.jpg'), 'original')
  const publishedMain = join(detailRoot, 'existing-AI', '主图')
  await mkdir(publishedMain, { recursive: true })
  await writeFile(join(publishedMain, '01.jpg'), 'published')

  const overlayPath = join(root, 'product-pipeline-upload.cordis.yml')
  await writeFile(overlayPath, JSON.stringify([
    { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs', disabled: false },
    {
      id: 'ui-conversation',
      name: '@deepseek-ai/dsh-client-ui-conversation',
      config: { pinnedToolIds: ['product-pipeline', 'generate-video'] },
    },
    { insert: [
      {
        id: 'product-pipeline',
        name: '@deepseek-ai/dsh-product-pipeline',
        config: {
          sourceRoot,
          detailRoot,
          browseFolders: [UPLOAD_FOLDER],
          uploadFolder: UPLOAD_FOLDER,
          outputFolderLayout: 'flat',
          maxUploadBytes: 1024,
          maxUploadFiles: 3,
          testMode: true,
        },
      },
      { id: 'tool-product-pipeline', name: '@deepseek-ai/dsh-tool-product-pipeline' },
      { id: 'ui-product-pipeline', name: '@deepseek-ai/dsh-ui-product-pipeline' },
    ] },
  ]))

  resources.restoreHostClock = pinHostClock()
  const scaffold = await launchWebScaffold({
    extraOverlayPath: overlayPath,
    extraInstallAnchors: [
      join(REPO_ROOT, 'packages/media/product-pipeline/package.json'),
      join(REPO_ROOT, 'packages/media/tool-product-pipeline/package.json'),
      join(REPO_ROOT, 'packages/media/ui-product-pipeline/package.json'),
    ],
  })
  resources.scaffold = scaffold
  await seedSession(
    scaffold,
    await readFile(FIXTURE, 'utf8'),
    fixtureIdentity('id', 1),
    undefined,
    { createdAt: WEB_FIXTURE_TIME },
  )
  const browser = await chromium.launch()
  resources.browser = browser
  const page = await newEnglishPage(browser, 900)
  resources.page = page
  await page.setViewportSize({ width: 1280, height: 900 })
  await pinBrowserClock(page)
  const tripwire = watchConsole(page)
  onTestFailed(() => saveFailureShot(page, 'product-pipeline-upload'))
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await page.locator('[role="treeitem"]').first().click()
  await page.locator('[role="treeitem"]').nth(1).click()

  const settingsButton = page.getByRole('button', { name: /Open product-set settings|Edit product-set settings/ })
  const videoButton = page.getByRole('button', { name: 'Open video generation', exact: true })
  await videoButton.waitFor({ state: 'visible' })
  const assertToolButtonsDoNotOverlap = async (): Promise<boolean> => {
    const [settings, video] = await Promise.all([settingsButton.boundingBox(), videoButton.boundingBox()])
    if (settings === null || video === null) throw new Error('composer tool chip is not visible')
    return settings.x + settings.width <= video.x || video.x + video.width <= settings.x
      || settings.y + settings.height <= video.y || video.y + video.height <= settings.y
  }
  await expect.poll(assertToolButtonsDoNotOverlap).toBe(true)
  await page.setViewportSize({ width: 900, height: 900 })
  await expect.poll(assertToolButtonsDoNotOverlap).toBe(true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await settingsButton.click()
  expect(await page.getByRole('button', { name: 'Create template', exact: true }).count()).toBe(0)
  await page.getByRole('button', { name: '上传', exact: true }).click()
  await page.getByRole('button', { name: '商品', exact: true }).click()
  const form = page.getByRole('group', { name: 'Upload originals', exact: true })
  await form.getByRole('textbox', { name: 'Product code', exact: true }).fill('p9')
  const original = await readFile(IMAGE_FIXTURE)
  await form.getByLabel('Choose images', { exact: true }).setInputFiles({
    name: 'original.png',
    mimeType: 'image/png',
    buffer: original,
  })
  await form.getByRole('button', { name: 'Upload', exact: true }).click()
  await expect.poll(async () => await form.getByRole('status').textContent(), { timeout: 15_000 })
    .toBe('Uploaded 1 originals')
  await expect.poll(async () => await page.getByRole('radio', { name: /p9/ }).isChecked(), { timeout: 10_000 })
    .toBe(true)
  expect(await readFile(join(sourceRoot, ...UPLOAD_FOLDER.split('/'), 'p9', '原图', 'original.png'))).toEqual(original)

  const download = page.getByRole('link', { name: 'Download the finished set of existing as a ZIP', exact: true })
  const downloadHref = await download.getAttribute('href')
  if (downloadHref === null) throw new Error('published product download has no href')
  const response = await scaffold.hostFetch(downloadHref)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-disposition')).toContain('existing-AI.zip')
  expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0)

  const ranges = page.getByRole('radiogroup', { name: 'Deliverables', exact: true }).getByRole('radio')
  expect(await ranges.count()).toBe(3)
  expect(await page.getByRole('radiogroup', { name: 'Main image source', exact: true }).count()).toBe(0)

  await compareOrRefreshGolden(
    UI_EXPECTED,
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd),
    webSnapshotMode(),
  )
  await assertFixtureInventory(SNAPSHOT_DIR, ['ui.expected.md'])
  expect(tripwire.pageErrors).toEqual([])
})
