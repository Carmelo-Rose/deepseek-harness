/** Browser originals, upload, and published-set download through the real Web Host. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import sharp from 'sharp'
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
const PREVIEW_EXPECTED = join(SNAPSHOT_DIR, 'preview.expected.md')
const IMAGE_FIXTURE = fileURLToPath(new URL('../../../snapshots/session/read-image/workspace/red.png', import.meta.url))
const LANDSCAPE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAQCAIAAAD4YuoOAAAAHUlEQVR4nGN44+1MU8QwasGoBaMWjFowasFQsAAAfmv0Hz1pq9sAAAAASUVORK5CYII=', 'base64')
const PORTRAIT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAgCAIAAACU62+bAAAAHElEQVR4nGNwq95DEmIY1TCqYVTDqIZRDSNBAwBC0/ofwK2D5gAAAABJRU5ErkJggg==', 'base64')
const UPLOAD_FOLDER = '上传/商品'

it('uploads and previews originals, selects a product, and downloads a published set', async () => {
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
  const uploadRoot = join(sourceRoot, ...UPLOAD_FOLDER.split('/'))
  const previousOriginals = join(uploadRoot, 'existing', '原图')
  await mkdir(previousOriginals, { recursive: true })
  await writeFile(join(previousOriginals, '01.png'), await sharp(LANDSCAPE).resize(1200, 600).png().toBuffer())
  await writeFile(join(previousOriginals, '02.png'), await sharp(PORTRAIT).resize(600, 1200).png().toBuffer())
  await mkdir(join(uploadRoot, 'empty', '原图'), { recursive: true })
  await mkdir(join(uploadRoot, 'without-originals'))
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
  const uploadedCode = page.getByRole('radio', { name: /^p9\b/ })
  const existingCode = page.getByRole('radio', { name: /^existing\b/ })
  await expect.poll(() => uploadedCode.isChecked(), { timeout: 10_000 }).toBe(true)
  expect(await readFile(join(uploadRoot, 'p9', '原图', 'original.png'))).toEqual(original)
  expect(await page.getByRole('radio', { name: /^without-originals\b/ }).count()).toBe(0)
  await page.getByRole('radio', { name: /^empty\b/ }).scrollIntoViewIfNeeded()
  await page.getByText('No originals', { exact: true }).waitFor()

  await existingCode.scrollIntoViewIfNeeded()
  const opener = page.getByRole('button', { name: 'View original images: existing', exact: true })
  const thumbnail = opener.locator('img')
  await expect.poll(() => thumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  expect(await thumbnail.getAttribute('src')).toContain('thumb=1')
  await opener.click()
  const preview = page.getByRole('dialog', { name: 'Original images: existing', exact: true })
  const fullImage = preview.getByRole('img')
  await expect.poll(() => fullImage.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([1200, 600])
  expect(await fullImage.getAttribute('src')).not.toContain('thumb=1')
  expect(await uploadedCode.isChecked()).toBe(true)
  let releaseImage = (): void => {}
  const imageGate = new Promise<void>((resolve) => { releaseImage = resolve })
  onTestFinished(() => { releaseImage() })
  const displayRoute = '**/api/product-pipeline/original-preview?*'
  await page.route(displayRoute, async (route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('file') !== '02.png' || url.searchParams.has('thumb')) {
      await route.continue()
      return
    }
    await imageGate
    await route.continue()
  })
  const imageRequested = page.waitForRequest((request) => {
    const url = new URL(request.url())
    return url.pathname.endsWith('/original-preview') && url.searchParams.get('file') === '02.png' && !url.searchParams.has('thumb')
  }, { timeout: 15_000 })
  await preview.getByRole('button', { name: 'Image 2', exact: true }).click()
  await imageRequested
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        resolve()
      })
    })
  }))
  const pendingFrame = await fullImage.evaluate(image => image.parentElement?.getBoundingClientRect().width)
  await page.setViewportSize({ width: 1280, height: 400 })
  const pendingThumb = await preview.getByRole('button', { name: 'Image 2', exact: true }).boundingBox()
  await page.setViewportSize({ width: 1280, height: 900 })
  releaseImage()
  expect(pendingFrame).toBeGreaterThan(300)
  expect(pendingThumb).not.toBeNull()
  if (pendingThumb === null) throw new Error('thumbnail is not visible')
  expect(pendingThumb.y).toBeGreaterThanOrEqual(0)
  expect(pendingThumb.y + pendingThumb.height).toBeLessThanOrEqual(400)
  await expect.poll(() => fullImage.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([600, 1200])
  await expect.poll(async () => (await fullImage.boundingBox())?.height).toBeGreaterThan(300)
  await page.unroute(displayRoute)
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => fullImage.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([1200, 600])
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => fullImage.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([600, 1200])
  await compareOrRefreshGolden(PREVIEW_EXPECTED,
    await captureStableAria(page, '[role="dialog"][aria-label="Original images: existing"]', scaffold.workspaceCwd), webSnapshotMode())
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  await expect.poll(() => opener.evaluate(button => button === document.activeElement)).toBe(true)
  expect(await uploadedCode.isChecked()).toBe(true)

  await page.getByText('Has output', { exact: true }).click()
  expect(await uploadedCode.isChecked()).toBe(true)
  const download = page.getByRole('link', { name: 'Download the finished set of existing as a ZIP', exact: true })
  const [archive] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(archive.suggestedFilename()).toBe('existing-AI.zip')
  expect((await readFile(await archive.path())).byteLength).toBeGreaterThan(0)
  expect(await uploadedCode.isChecked()).toBe(true)
  await page.getByText('existing', { exact: true }).click()
  expect(await existingCode.isChecked()).toBe(true)
  await uploadedCode.check()
  const uploadedPreview = page.getByRole('button', { name: 'View original images: p9', exact: true })
  await uploadedPreview.waitFor()

  const ranges = page.getByRole('radiogroup', { name: 'Deliverables', exact: true }).getByRole('radio')
  expect(await ranges.count()).toBe(3)
  expect(await page.getByRole('radiogroup', { name: 'Main image source', exact: true }).count()).toBe(0)

  await compareOrRefreshGolden(
    UI_EXPECTED,
    await captureStableAria(page, '[role="dialog"]', scaffold.workspaceCwd),
    webSnapshotMode(),
  )

  await form.getByRole('textbox', { name: 'Product code', exact: true }).fill('p9')
  await form.getByLabel('Choose images', { exact: true }).setInputFiles({
    name: 'replacement.png', mimeType: 'image/png', buffer: PORTRAIT,
  })
  await form.getByRole('button', { name: 'Upload', exact: true }).click()
  await expect.poll(() => uploadedPreview.locator('img').getAttribute('src'), { timeout: 15_000 }).toContain('file=replacement.png')
  expect(await uploadedCode.isChecked()).toBe(true)
  await assertFixtureInventory(SNAPSHOT_DIR, ['preview.expected.md', 'ui.expected.md'])
  expect(tripwire.pageErrors).toEqual([])
})
