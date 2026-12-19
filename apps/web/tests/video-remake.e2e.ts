/** Manual video remake intake and delivery through the tenant Web composition. */
import { createHmac } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { expect, it, vi } from 'vitest'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-workspace'
import { captureStableAria, compareOrRefreshGolden, launchWebScaffold, recordFixture, seedSession, webSnapshotMode } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const workspacePackage = fileURLToPath(new URL('../../../packages/experimental/video-remake/package.json', import.meta.url))
const snapshot = fileURLToPath(new URL('../../../snapshots/web/video-remake/', import.meta.url))
const imageFixture = fileURLToPath(new URL('../../../snapshots/session/read-image/workspace/red.png', import.meta.url))
const videoFixture = fileURLToPath(new URL('./fixtures/video-remake-preview.mp4', import.meta.url))
const fixtureSession = SessionId('baoluo-video-remake-test')
const title = 'Remake request test'
const filename = '07-换产品-15秒.mp4'
const directory = 'P:\\团队空间\\包罗\\【Agent生成导出-待审】\\视频复刻'
const primaryJob = 'f0ba0101-2ac4-4c5d-81a2-893f53cf3047'
const revisedFilename = '08-返修完成.mp4'
const remakeTitle = /^视频复刻 - \d{4}$/u
const generationPrompt = 'Keep this prompt for video generation.'
const notes = '/help with making the new product match the reference'
const revisedNotes = 'Match the person and product references together.'
const probeToken = 'local-fixture-token'
const bearer = `Bearer ${createHmac('sha256', probeToken).update('video-remake-event-v1').digest('hex')}`

it('updates a submitted remake in its original conversation until the operator starts and then reopens delivery', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-web-video-remake-'))
  const overlay = join(root, 'video-remake.overlay.yml')
  const fixture = join(snapshot, 'session.v4.jsonl')
  const mode = webSnapshotMode()
  vi.stubEnv('DSH_GATEWAY_SHARE_TOKEN', probeToken)
  try {
    await writeFile(overlay, '- insert:\n    - id: video-remake\n      name: "@deepseek-ai/dsh-video-remake"\n')
    const videoModels = fileURLToPath(new URL('./video-models.overlay.yml', import.meta.url))
    const scaffold = await launchWebScaffold({ extraOverlayPath: [overlay, videoModels], extraInstallAnchors: [workspacePackage] })
    try {
      const browser = await chromium.launch()
      try {
        let page = await newEnglishPage(browser)
        let jobId = ''
        let sessionId = fixtureSession
        let jobRevision = 1
        let jobMode: 'product' | 'both' = 'product'
        let jobStage: 'pending' | 'claimed' | 'delivered' | 'rejected' | 'cancelled' = 'pending'
        let jobRepair: { rootJobId: string; baseJobId: string; baseVersion: number; feedback: string } | undefined
        const repairJobIds: string[] = []
        let sendingFirstOwnerView = true
        let jobNotes = notes
        let jobFiles: Array<{ role: 'source' | 'product' | 'person'; name: string; size: number; mediaType: string }> = []
        let editId: string | undefined
        let editedFiles: typeof jobFiles = []
        const uploadedReplacements: number[] = []
        let unread: { jobId: string; sessionId: SessionId; seq: number } | undefined
        let previewAvailable = true
        let classificationFails = false
        let classificationRole: 'person' | 'product' = 'person'
        let holdClassification = false
        let classificationHeld = false
        let releaseClassification = (): void => {}
        let watched = 0
        const clip = await readFile(videoFixture)
        const pixel = await readFile(imageFixture)
        const attempts: string[] = []
        const errors: string[] = []
        page.on('pageerror', (error) => { errors.push(error.message) })
        page.on('console', (line) => { if (line.type() === 'error') errors.push(line.text()) })
        await page.route('**/api/remake-image-classification', async (route) => {
          if (holdClassification) await new Promise<void>((resolve) => { classificationHeld = true; releaseClassification = resolve })
          if (classificationFails) await route.fulfill({ status: 503, json: { error: 'unavailable' } })
          else await route.fulfill({ json: { role: classificationRole } }).catch(() => { /* The user may cancel the request. */ })
        })
        const notify = (
          stage: 'submitted' | 'updated' | 'started' | 'delivered' | 'rejected' | 'cancelled' | 'reply',
          authorization = bearer,
          extra: Record<string, string> = {},
        ) => {
          let delivery: { filename: string; directory: string; deliveryVersion: number } | undefined
          if (stage === 'delivered') {
            delivery = {
              filename: jobRepair === undefined ? filename : revisedFilename,
              directory, deliveryVersion: jobRepair === undefined ? 1 : jobRepair.baseVersion + 1,
            }
          }
          return scaffold.hostFetch('/api/internal/video-remake/events', {
            method: 'POST', headers: { 'content-type': 'application/json', authorization },
            body: JSON.stringify({
              jobId, sessionId, mode: jobId === primaryJob || jobRepair !== undefined ? jobMode : 'product', stage,
              revision: jobRevision,
              ...(jobRepair === undefined ? {} : { repair: jobRepair }),
              ...(delivery === undefined ? {} : delivery),
              ...extra,
            }),
          })
        }
        const routeGateway = (browserPage: Page) => browserPage.route('**/api/video-remake/**', async (route) => {
          const path = new URL(route.request().url()).pathname
          const method = route.request().method()
          const editBase = `/api/video-remake/jobs/${primaryJob}/edit`
          const editView = (viewJobId: string) => ({
            jobId: viewJobId, revision: jobRevision, stage: jobStage, mode: jobMode,
            editable: viewJobId === primaryJob && jobStage === 'pending',
            notes: viewJobId === primaryJob ? jobNotes : jobRepair?.feedback ?? '', files: jobFiles,
          })
          if (method === 'GET' && path.startsWith(`/api/video-remake/jobs/${primaryJob}/files/`)) {
            const index = Number(path.split('/').at(-1))
            const params = new URL(route.request().url()).searchParams
            const material = jobFiles[index]
            if (material === undefined || params.get('revision') !== String(jobRevision) || params.get('inline') !== '1') {
              await route.fulfill({ status: 404 })
              return
            }
            const video = material.role === 'source'
            await route.fulfill({ contentType: video ? 'video/mp4' : 'image/png', body: video ? clip : pixel })
            return
          }
          attempts.push(path)
          if (path.endsWith('/deliveries')) { await route.fulfill({ json: { jobs: unread === undefined ? [] : [unread] } }); return }
          if (path.endsWith('/seen')) {
            expect(path).toBe(`/api/video-remake/jobs/${unread?.jobId}/seen`)
            expect(route.request().method()).toBe('POST')
            unread = undefined
            watched++
            await route.fulfill({ status: 204 })
            return
          }
          if (path.endsWith('/preview')) {
            if (!previewAvailable) { await route.fulfill({ status: 404 }); return }
            const range = /^bytes=(\d+)-(\d*)$/u.exec(route.request().headers()['range'] ?? '')
            const start = Number(range?.[1] ?? 0)
            const end = range?.[2] ? Number(range[2]) : clip.length - 1
            await route.fulfill({
              status: range === null ? 200 : 206, contentType: 'video/mp4',
              headers: { 'accept-ranges': 'bytes', ...(range === null ? {} : { 'content-range': `bytes ${start}-${end}/${clip.length}` }) },
              body: clip.subarray(start, end + 1),
            })
            return
          }
          if (path.endsWith('/access')) { await route.fulfill({ json: { submit: true } }); return }
          if (path.endsWith('/edit') && method === 'GET') {
            const viewJobId = path.split('/').at(-2) ?? ''
            const view = editView(viewJobId)
            if (viewJobId === primaryJob && sendingFirstOwnerView) {
              sendingFirstOwnerView = false
              await route.fulfill({ json: { ...view, stage: 'submitting', editable: false } })
            } else await route.fulfill({ json: view })
            return
          }
          if (path.endsWith('/repair') && method === 'POST') {
            const body = route.request().postDataJSON() as { jobId: string; deliveryVersion: number; feedback: string }
            const baseJobId = repairJobIds[2] ?? primaryJob
            expect(path).toBe(`/api/video-remake/jobs/${baseJobId}/repair`)
            expect(body).toMatchObject({ deliveryVersion: baseJobId === primaryJob ? 1 : 2 })
            expect(body.jobId).not.toBe(primaryJob)
            expect(body.jobId).toMatch(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu)
            expect(repairJobIds).not.toContain(body.jobId)
            repairJobIds.push(body.jobId)
            jobId = body.jobId
            jobRevision = 1
            jobStage = 'pending'
            jobRepair = { rootJobId: primaryJob, baseJobId, baseVersion: body.deliveryVersion, feedback: body.feedback }
            const callback = await notify('submitted')
            expect(callback.status, await callback.text()).toBe(200)
            await route.fulfill({ json: { id: jobId, stage: 'pending' } })
            return
          }
          if (path.endsWith('/feedback') && method === 'POST') {
            const body = route.request().postDataJSON() as { revision: number; feedback: string }
            expect(body.revision).toBe(jobRevision)
            jobRevision++
            if (jobRepair !== undefined) jobRepair = { ...jobRepair, feedback: body.feedback }
            const callback = await notify('updated')
            expect(callback.status, await callback.text()).toBe(200)
            await route.fulfill({ json: { id: jobId, stage: 'pending', revision: jobRevision } })
            return
          }
          if (path.endsWith('/cancel') && method === 'POST') {
            const body = route.request().postDataJSON() as { revision?: number }
            if (body.revision !== undefined) expect(body.revision).toBe(jobRevision)
            jobStage = 'cancelled'
            const callback = await notify('cancelled')
            expect(callback.status, await callback.text()).toBe(200)
            await route.fulfill({ json: { id: jobId, stage: 'cancelled' } })
            return
          }
          if (path === editBase && method === 'POST') {
            const body = route.request().postDataJSON() as { editId: string; files: typeof jobFiles }
            expect(body).toMatchObject({ revision: 1, mode: 'both', notes: revisedNotes, files: [
              { role: 'source', name: 'original.mp4' },
              { role: 'product', name: 'product.png', previousIndex: 1 },
              { role: 'person', name: 'person.png' },
            ] })
            editId = body.editId
            editedFiles = body.files
            await route.fulfill({ json: { editId, committed: false } })
            return
          }
          if (path.startsWith(`${editBase}/${editId}/files/`) && method === 'PUT') {
            const index = Number(path.split('/').at(-1))
            if (index === 0) expect(route.request().postDataBuffer()).toEqual(Buffer.from('replacement video'))
            uploadedReplacements.push(index)
            await route.fulfill({ json: { index } })
            return
          }
          if (path === `${editBase}/${editId}/commit` && method === 'POST') {
            expect(uploadedReplacements).toEqual([0, 2])
            jobRevision = 2
            jobMode = 'both'
            jobNotes = revisedNotes
            jobFiles = editedFiles
            const callback = await notify('updated')
            expect(callback.status, await callback.text()).toBe(200)
            await route.fulfill({ json: editView(primaryJob) })
            return
          }
          if (path.endsWith('/jobs')) {
            const body = route.request().postDataJSON() as { jobId: string; sessionId: string; files: typeof jobFiles }
            expect(body).toMatchObject({ mode: 'product', notes, revision: 1, files: [
              { role: 'source', name: 'original.mp4' }, { role: 'product', name: 'product.png' },
            ] })
            expect(body.jobId).toMatch(/^[a-f\d-]{36}$/u)
            jobId = primaryJob
            sessionId = SessionId(body.sessionId)
            jobFiles = body.files
          }
          if (path.endsWith('/submit')) {
            const callback = await notify('submitted')
            expect(callback.status, await callback.text()).toBe(200)
          }
          await route.fulfill({ json: { id: jobId, stage: path.endsWith('/submit') ? 'pending' : 'staging' } })
        })
        await routeGateway(page)
        const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, 'Video workspace')
        const expectListed = async (): Promise<void> => {
          const { items } = await scaffold.ctx.sessionController.list({}, new AbortController().signal)
          expect(items.find(item => item.sessionId === sessionId)).toMatchObject({ blank: false })
        }
        const openOriginal = async (expectedTitle: string | RegExp, beforeOpen?: () => Promise<void>): Promise<void> => {
          await page.addInitScript((workspaceId) => {
            localStorage.setItem('dsh.workspace.view.v6', JSON.stringify({
              groupBy: 'workspace', orderBy: 'updated', groupExpansion: { [workspaceId]: true },
              sessionOrderByAccount: {}, archivedFilter: 'default',
            }))
          }, workspace.id)
          const baseline = page.waitForResponse(response => response.url().endsWith('/api/video-remake/deliveries') && response.ok())
          await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
          await baseline
          await beforeOpen?.()
          await page.getByRole('treeitem').filter({ has: page.getByText(expectedTitle, { exact: true }) }).click({ timeout: 15_000 })
        }
        await page.goto(scaffold.authenticatedUrl)
        const tools = page.locator('[data-composer-shortcuts]')
        await tools.waitFor({ timeout: 15_000 })
        const enableVideo = page.getByRole('button', { name: 'Open video generation', exact: true })
        const more = tools.getByRole('button', { name: 'More', exact: true })
        expect(await tools.locator('[data-tool-id="video-remake"]').count()).toBe(0)
        await more.click()
        expect(await page.getByRole('menuitem', { name: 'Video remake', exact: true }).count()).toBe(0)
        if (await enableVideo.isVisible()) {
          await page.keyboard.press('Escape')
          await enableVideo.click()
        } else await page.getByRole('menuitem', { name: 'Generate video', exact: true }).click()
        const generation = page.getByRole('button', { name: 'Generate video', exact: true })
        await generation.waitFor()
        expect(await page.getByRole('button', { name: 'Material settings', exact: true }).count()).toBe(0)
        const output = page.getByRole('button', { name: 'Video generation settings', exact: true })
        const model = page.getByRole('button', { name: 'Video model', exact: true })
        const editor = page.locator('[data-composer-input][contenteditable="true"]').last()
        await editor.fill(generationPrompt)
        const menu = page.getByRole('menu')
        await expect.poll(() => output.innerText()).toContain('9:16')
        await output.click()
        // Parameter menu owns ratio/resolution; hat remake must not leak into generation controls.
        expect(await menu.getByText('Hat video remake', { exact: true }).count()).toBe(0)
        await menu.getByRole('button', { name: '16:9', exact: true }).click()
        await expect.poll(() => output.innerText()).toContain('16:9')
        await page.keyboard.press('Escape')
        const chooserPromise = page.waitForEvent('filechooser')
        await page.getByRole('button', { name: 'Upload attachment', exact: true }).click()
        await (await chooserPromise).setFiles({ name: 'generation.png', mimeType: 'image/png', buffer: pixel })
        const generationImage = page.getByRole('group', { name: 'Pending attachments' }).getByRole('img', { name: 'generation.png', exact: true })
        await generationImage.waitFor()
        await page.keyboard.press('Escape')
        await expect.poll(() => page.getByRole('menu').count()).toBe(0)
        const studio = page.locator('[data-remake-studio]')
        const studioSlot = (role: 'source' | 'product' | 'person') => studio.locator(`[data-remake-role="${role}"]`)
        const selectStudioMode = async (label: 'Replace product' | 'Replace person' | 'Replace person and product'): Promise<void> => {
          await studio.getByRole('tab', { name: label, exact: true }).click()
        }
        const uploadStudioSlot = async (role: 'source' | 'product' | 'person', name: string, type: string, buffer: Buffer): Promise<void> => {
          await studioSlot(role).locator('input[type="file"]').setInputFiles({ name, mimeType: type, buffer })
        }
        const chooseRemake = async (): Promise<void> => {
          await generation.click()
          await menu.getByRole('menuitem', { name: 'Video remake', exact: true }).click({ timeout: 8_000 }).catch((error: unknown) => {
            throw new Error(`video remake action did not mount. Requests: ${attempts.join(', ')}. Browser errors: ${errors.join('\n')}`, { cause: error })
          })
          await studio.waitFor({ state: 'visible' })
        }
        await generation.click()
        await menu.getByRole('menuitem', { name: 'Video remake', exact: true }).waitFor()
        expect(await menu.getByRole('menuitem').allTextContents()).toEqual(['Generate video', 'Video remake'])
        await menu.getByRole('menuitem', { name: 'Video remake', exact: true }).click()
        await studio.waitFor({ state: 'visible' })
        const remakeMode = page.getByRole('button', { name: 'Video remake', exact: true })
        const backToRemake = async (): Promise<void> => {
          await studio.getByRole('button', { name: 'Back to conversation', exact: true }).click()
          await studio.waitFor({ state: 'hidden' })
          await remakeMode.waitFor()
          expect(await generation.count()).toBe(0)
        }
        await backToRemake()
        await remakeMode.click()
        await menu.getByRole('menuitem', { name: 'Generate video', exact: true }).click()
        await model.waitFor()
        expect(await generation.getAttribute('aria-expanded')).toBe('false')
        expect(await editor.innerText()).toBe(generationPrompt)
        expect(await output.innerText()).toContain('16:9')
        await chooseRemake()
        await selectStudioMode('Replace person')
        await studioSlot('person').getByRole('button', { name: 'Person photos', exact: true }).waitFor()
        expect(await studioSlot('product').count()).toBe(0)
        await uploadStudioSlot('person', 'person-only.png', 'image/png', pixel)
        await expect.poll(() => studioSlot('person').getByRole('button', { name: 'Person photos', exact: true }).getAttribute('title')).toContain('person-only.png')
        await selectStudioMode('Replace product')
        expect(await studioSlot('person').count()).toBe(0)
        await selectStudioMode('Replace person and product')
        const product = await studio.getByRole('tab', { name: 'Replace product', exact: true }).boundingBox()
        const both = await studio.getByRole('tab', { name: 'Replace person and product', exact: true }).boundingBox()
        expect(product?.height).toBe(both?.height)
        await studioSlot('person').getByRole('button', { name: 'Person photos', exact: true }).waitFor()
        await uploadStudioSlot('source', 'picked-video.mp4', 'video/mp4', Buffer.from('video'))
        await uploadStudioSlot('person', 'picked-person.png', 'image/png', pixel)
        await expect.poll(() => studioSlot('source').getByRole('button', { name: 'Original video', exact: true }).getAttribute('title')).toContain('picked-video.mp4')
        await expect.poll(() => studioSlot('person').getByRole('button', { name: 'Person photos', exact: true }).getAttribute('title')).toContain('picked-person.png')
        expect(await page.getByRole('group', { name: 'Pending attachments' }).count()).toBe(0)
        await studioSlot('person').getByRole('button', { name: 'Remove Person photos', exact: true }).click()
        const dropFile = async (target: ReturnType<Page['locator']>, name: string, type: string): Promise<void> => {
          await target.evaluate((element, file) => {
            const transfer = new DataTransfer()
            transfer.items.add(new File(['file'], file.name, { type: file.type }))
            for (const event of ['dragenter', 'dragover', 'drop']) {
              element.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: transfer }))
            }
          }, { name, type })
        }
        await dropFile(studioSlot('product'), 'drop-product.png', 'image/png')
        await expect.poll(() => studioSlot('product').getByRole('button', { name: 'Product images', exact: true }).getAttribute('title')).toContain('drop-product.png')
        await dropFile(studio, 'drop-video.mp4', 'video/mp4')
        await expect.poll(() => studioSlot('source').getByRole('button', { name: 'Original video', exact: true }).getAttribute('title')).toContain('drop-video.mp4')
        classificationFails = true
        await dropFile(studio, 'drop-person.png', 'image/png')
        await studio.locator('[data-status="failed"] [title="drop-person.png"]').waitFor()
        classificationFails = false
        await studio.getByRole('button', { name: 'Retry identification' }).click()
        await expect.poll(() => studioSlot('person').getByRole('button', { name: 'Person photos', exact: true }).getAttribute('title')).toContain('drop-person.png')
        await studio.getByRole('button', { name: 'Swap product and person images', exact: true }).click()
        expect(await studioSlot('product').getByRole('button', { name: 'Product images', exact: true }).getAttribute('title')).toContain('drop-person.png')
        expect(await studioSlot('person').getByRole('button', { name: 'Person photos', exact: true }).getAttribute('title')).toContain('drop-product.png')
        await studio.getByRole('button', { name: 'Swap product and person images', exact: true }).click()
        expect(await studioSlot('product').getByRole('button', { name: 'Product images', exact: true }).getAttribute('title')).toContain('drop-product.png')
        expect(await studioSlot('person').getByRole('button', { name: 'Person photos', exact: true }).getAttribute('title')).toContain('drop-person.png')

        await studio.locator('[data-remake-track="image"]').getByRole('button', { name: 'Pick from Library', exact: true }).click()
        const libraryPicker = page.getByRole('dialog', { name: 'Library', exact: true })
        await libraryPicker.waitFor({ state: 'visible' })
        const uploadChooser = page.waitForEvent('filechooser')
        await libraryPicker.getByRole('button', { name: 'Upload files', exact: true }).click()
        await (await uploadChooser).setFiles({ name: 'library-product.png', mimeType: 'image/png', buffer: pixel })
        const libraryAsset = libraryPicker.getByRole('button', { name: 'library-product.png', exact: true })
        await libraryAsset.waitFor({ state: 'visible' })
        classificationRole = 'product'
        await libraryAsset.click()
        await libraryPicker.getByRole('button', { name: 'Add to remake', exact: true }).click()
        await expect.poll(() => studioSlot('product').getByRole('button', { name: 'Product images', exact: true }).getAttribute('title')).toContain('library-product.png')
        expect(await studioSlot('source').getByRole('button', { name: 'Original video', exact: true }).getAttribute('title')).toContain('drop-video.mp4')
        expect(await studioSlot('person').getByRole('button', { name: 'Person photos', exact: true }).getAttribute('title')).toContain('drop-person.png')
        classificationRole = 'person'
        holdClassification = true
        await dropFile(studio, 'cancelled.png', 'image/png')
        await studio.locator('[data-status="classifying"] [title="cancelled.png"]').waitFor()
        await expect.poll(() => classificationHeld).toBe(true)
        await studio.getByRole('button', { name: 'Cancel', exact: true }).click()
        releaseClassification()
        holdClassification = false
        expect(await studio.locator('[title="cancelled.png"]').count()).toBe(0)
        expect(await page.getByRole('group', { name: 'Pending attachments' }).count()).toBe(0)
        expect((await editor.innerText()).trim()).toBe('')
        expect(await generationImage.count()).toBe(0)
        await page.setViewportSize({ width: 390, height: 681 })
        const cards = await studio.locator('[data-remake-studio-slots]').boundingBox()
        expect(cards !== null && cards.x >= 0 && cards.x + cards.width <= 390).toBe(true)
        await page.setViewportSize({ width: 1100, height: 720 })
        await selectStudioMode('Replace product')
        await uploadStudioSlot('source', 'original.mp4', 'video/mp4', Buffer.from('original'))
        await uploadStudioSlot('product', 'product.png', 'image/png', pixel)
        expect(await studioSlot('source').getByRole('button', { name: 'Original video', exact: true }).getAttribute('title')).toContain('original.mp4')
        expect(await studioSlot('person').count()).toBe(0)
        const studioNotes = studio.getByRole('textbox', { name: 'Additional instructions (optional)', exact: true })
        await studioNotes.fill(notes)
        expect(await studioNotes.inputValue()).toBe(notes)
        await backToRemake()
        await remakeMode.click()
        await menu.getByRole('menuitem', { name: 'Video remake', exact: true }).click()
        await studio.waitFor({ state: 'visible' })
        await selectStudioMode('Replace product')
        await expect.poll(() => studio.getByRole('textbox', { name: 'Additional instructions (optional)', exact: true }).inputValue()).toBe(notes)
        await expect.poll(() => studioSlot('source').getByRole('button', { name: 'Original video', exact: true }).getAttribute('title')).toContain('original.mp4')
        expect(attempts.filter(path => path.includes('/jobs'))).toHaveLength(0)
        const startRemake = studio.getByRole('button', { name: 'Start remake', exact: true })
        expect(await startRemake.count()).toBe(1)
        await startRemake.click()
        const statusCard = page.locator('[data-video-remake-status]')
        await statusCard.getByText('Awaiting start', { exact: true }).waitFor()
        await statusCard.getByText('Submitted', { exact: true }).waitFor()
        await statusCard.getByText('In progress', { exact: true }).waitFor()
        expect((await notify('reply', bearer, {
          jobId: 'bbbbbbbb-2222-4333-8444-555555555555',
          replyId: 'r-pre', message: 'Too early', repliedAt: '2026-12-08T12:00:00.000Z',
        })).status).toBe(409)
        const replyPayload = {
          replyId: 'r-tenant-1', message: 'Matching lighting now',
          repliedAt: '2026-12-08T12:05:00.000Z', sender: 'jalen',
        }
        const replyResponse = await notify('reply', bearer, replyPayload)
        expect(replyResponse.status).toBe(200)
        const replyBody = await replyResponse.json() as { ok: true; seq: number }
        expect(await (await notify('reply', bearer, replyPayload)).json()).toEqual(replyBody)
        expect((await notify('reply', bearer, { ...replyPayload, message: 'Different' })).status).toBe(409)
        await statusCard.getByText('Matching lighting now', { exact: true }).waitFor()
        await statusCard.getByText('jalen', { exact: true }).waitFor()
        await expect.poll(() => editor.innerText()).toBe(generationPrompt)
        await generationImage.waitFor()
        expect(attempts.filter(path => path.includes('/files/'))).toHaveLength(2)
        const sourceGroup = statusCard.getByRole('group', { name: 'Original video', exact: true })
        await sourceGroup.locator('video[controls]').waitFor()
        expect(await sourceGroup.locator('video').getAttribute('src')).toContain('/files/0?revision=1&inline=1')
        const productPreview = statusCard.getByRole('img', { name: 'product.png' })
        await productPreview.waitFor()
        expect(await productPreview.getAttribute('src')).toContain('/files/1?revision=1&inline=1')
        await expectListed()
        await statusCard.getByRole('button', { name: 'Edit order' }).click()
        let orderEditor = statusCard.getByRole('form', { name: 'Edit order' })
        await orderEditor.getByRole('radio', { name: 'Replace person and product', exact: true }).check()
        await orderEditor.getByRole('textbox', { name: 'Additional instructions (optional)' }).fill(revisedNotes)
        await orderEditor.getByRole('group', { name: 'Original video', exact: true }).locator('input[type="file"]')
          .setInputFiles({ name: 'original.mp4', mimeType: 'video/mp4', buffer: Buffer.from('replacement video') })
        await orderEditor.getByRole('group', { name: 'Person photos', exact: true }).locator('input[type="file"]')
          .setInputFiles({ name: 'person.png', mimeType: 'image/png', buffer: pixel })
        await orderEditor.getByRole('button', { name: 'Save changes' }).click()
        await statusCard.getByText('Changes saved.').waitFor()
        await statusCard.getByText(revisedNotes, { exact: true }).waitFor()
        await openOriginal(remakeTitle)
        await statusCard.getByText('Replace person and product', { exact: true }).waitFor()
        await statusCard.getByText('person.png', { exact: true }).waitFor()
        expect(await statusCard.getByRole('img', { name: 'person.png' }).getAttribute('src'))
          .toContain('/files/2?revision=2&inline=1')
        expect(await statusCard.count()).toBe(1)
        await statusCard.getByRole('button', { name: 'Edit order' }).click()
        orderEditor = statusCard.getByRole('form', { name: 'Edit order' })
        const unsaved = orderEditor.getByRole('textbox', { name: 'Additional instructions (optional)' })
        await unsaved.fill('Keep the pose.')
        jobStage = 'claimed'
        expect((await notify('started')).status).toBe(200)
        await orderEditor.getByRole('alert').getByText('This order is locked. Your unsaved changes are still here.').waitFor()
        expect(await unsaved.inputValue()).toBe('Keep the pose.')
        expect(await orderEditor.getByRole('button', { name: 'Save changes' }).isDisabled()).toBe(true)
        expect(await orderEditor.getByRole('radio', { name: 'Replace product', exact: true }).isDisabled()).toBe(true)
        await orderEditor.getByRole('button', { name: 'Close editor' }).click()
        expect(await statusCard.getByRole('button', { name: 'Edit order' }).count()).toBe(0)
        await page.setViewportSize({ width: 1100, height: 720 })
        await page.getByRole('treeitem').filter({ has: page.getByText(remakeTitle) }).waitFor()
        await page.context().close()
        expect((await notify('delivered', 'Bearer invalid')).status).toBe(401)
        jobStage = 'delivered'
        const received = await notify('delivered')
        expect(received.status).toBe(200)
        const acknowledgement = await received.json() as { ok: true; seq: number }
        expect(acknowledgement).toEqual({ ok: true, seq: expect.any(Number) as number })
        expect(await (await notify('delivered')).json()).toEqual(acknowledgement)
        unread = { jobId, sessionId, seq: acknowledgement.seq }
        page = await newEnglishPage(browser)
        await routeGateway(page)
        const marker = page.locator('[data-video-remake-unread]')
        const toast = page.getByRole('button', { name: 'View delivery', exact: true })
        await openOriginal(remakeTitle, async () => {
          await marker.waitFor()
          expect(await marker.innerText()).toBe('Delivered')
          await expect.poll(() => page.title()).toMatch(/^\(1\) /u)
          expect(await toast.count()).toBe(0)
        })
        await page.getByText(filename, { exact: true }).waitFor()
        expect(await page.getByText(filename, { exact: true }).count()).toBe(1)
        await expect.poll(() => watched).toBe(1)
        await marker.waitFor({ state: 'detached' })
        await expect.poll(() => page.title()).not.toMatch(/^\(\d+\) /u)
        if (mode === 'replay') {
          sessionId = fixtureSession
          jobRevision = 1
          jobMode = 'product'
          jobStage = 'delivered'
          jobRepair = undefined
          jobNotes = ''
          jobFiles = []
          unread = undefined
          await seedSession(scaffold, await readFile(fixture, 'utf8'), sessionId)
          const restored = await scaffold.ctx.sessionController.resolveAgent(sessionId)
          if ('error' in restored) throw restored.error
          await workspace.attachSession(sessionId)
          await expectListed()
          await openOriginal(title)
        } else {
          await scaffold.ctx.sessionController.rename({ sessionId, title })
          await recordFixture(scaffold, sessionId, fixture)
        }
        await page.getByText(filename, { exact: true }).waitFor()
        await page.getByText(directory, { exact: true }).waitFor()
        expect(await page.getByText(filename, { exact: true }).count()).toBe(1)
        expect(await page.getByRole('button', { name: 'Copy path' }).count()).toBe(1)
        const deliveredPreview = page.locator('[data-video-remake-delivery] [data-video-remake-preview]')
        await deliveredPreview.scrollIntoViewIfNeeded()
        await deliveredPreview.getByRole('button', { name: 'Play preview' }).waitFor()
        await expect.poll(() => deliveredPreview.locator('video').evaluate(video => (video as HTMLVideoElement).readyState))
          .toBeGreaterThanOrEqual(2)
        const readyPreviewHeight = (await deliveredPreview.boundingBox())?.height ?? 0
        await compareOrRefreshGolden(join(snapshot, 'delivery.expected.md'),
          await captureStableAria(page, '[data-video-remake-delivery]', scaffold.workspaceCwd), mode)

        const original = sessionId
        const deliveredMode = jobMode
        const fixtureText = await readFile(fixture, 'utf8')
        const other = await seedSession(scaffold, fixtureText, 'baoluo-video-remake-other')
        await workspace.attachSession(other)
        await scaffold.ctx.sessionController.rename({ sessionId: other, title: 'Other conversation' })
        await openOriginal('Other conversation')
        sessionId = original
        jobId = 'a0ba0101-2ac4-4c5d-81a2-893f53cf3047'
        jobRevision = 1
        jobMode = 'product'
        jobStage = 'pending'
        jobRepair = undefined
        previewAvailable = false
        expect((await notify('submitted')).status).toBe(200)
        const second = await notify('delivered')
        expect(second.status).toBe(200)
        const { seq } = await second.json() as { seq: number }
        unread = { jobId, sessionId, seq }
        await toast.waitFor()
        await marker.waitFor()
        expect(await marker.innerText()).toBe('Delivered')
        await expect.poll(() => page.title()).toMatch(/^\(1\) /u)
        await toast.click()
        const card = page.locator('[data-video-remake-delivery]').last()
        await card.getByText('Video remake delivered').waitFor()
        await expect.poll(() => watched).toBe(2)
        await marker.waitFor({ state: 'detached' })
        await expect.poll(() => page.title()).not.toMatch(/^\(\d+\) /u)
        await card.locator('[data-video-remake-preview]').scrollIntoViewIfNeeded()
        await card.getByText('Preview is unavailable. Copy the path to open the finished video.').waitFor()
        expect((await card.locator('[data-video-remake-preview]').boundingBox())?.height).toBeLessThan(readyPreviewHeight / 2)
        expect(await card.getByRole('button', { name: 'Copy path' }).isEnabled()).toBe(true)
        await compareOrRefreshGolden(join(snapshot, 'delivery-unavailable.expected.md'),
          await captureStableAria(page, `[data-video-remake-delivery="${jobId}"]`, scaffold.workspaceCwd), mode)
        previewAvailable = true
        await card.getByRole('button', { name: 'Retry preview' }).click()
        const player = card.locator('video')
        await expect.poll(() => player.evaluate(element => (element as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2)
        expect(await player.evaluate(element => (element as HTMLVideoElement).paused)).toBe(true)
        await card.getByRole('button', { name: 'Play preview' }).click()
        await expect.poll(() => player.evaluate(element => (element as HTMLVideoElement).paused)).toBe(false)
        expect(await player.getAttribute('controlsList')).toBe('nodownload')
        const seekTime = await player.evaluate(async (element) => {
          const video = element as HTMLVideoElement
          video.pause()
          const sought = new Promise<void>((resolve) => { video.addEventListener('seeked', () => { resolve() }, { once: true }) })
          video.currentTime = 2
          await sought
          return video.currentTime
        }, undefined, { timeout: 5000 })
        expect(seekTime).toBeCloseTo(2, 1)
        await page.reload()
        await page.locator('[data-video-remake-delivery]').last().waitFor()
        expect(await marker.count()).toBe(0)
        expect(await toast.count()).toBe(0)
        jobMode = deliveredMode
        const rootStatus = page.locator(`[data-video-remake-status][data-root-job-id="${primaryJob}"]`)
        await rootStatus.getByRole('button', { name: 'Request a revision', exact: true }).click()
        let repairForm = rootStatus.getByRole('form', { name: 'Request a revision' })
        await repairForm.getByRole('textbox', { name: 'Specific corrections' }).fill('Reduce the product shadow.')
        await repairForm.getByText('To change the product, person, or source video, submit a new video remake request.', { exact: false }).waitFor()
        await repairForm.getByRole('button', { name: 'Submit revision', exact: true }).click()
        await expect.poll(() => repairJobIds.length).toBe(1)
        const firstRepairJob = repairJobIds[0]
        if (firstRepairJob === undefined) throw new Error('the first repair request did not create a job')
        await expect.poll(() => rootStatus.getAttribute('data-current-job-id')).toBe(firstRepairJob)
        const firstRepairReply = {
          replyId: 'repair-reply-1', message: 'We will soften the product shadow.',
          repliedAt: '2026-12-08T12:06:00.000Z', sender: 'jalen',
        }
        expect((await notify('reply', bearer, firstRepairReply)).status).toBe(200)
        await rootStatus.getByText(firstRepairReply.message, { exact: true }).waitFor()
        await rootStatus.getByRole('button', { name: 'Add correction details', exact: true }).click()
        repairForm = rootStatus.getByRole('form', { name: 'Add correction details' })
        await repairForm.getByRole('textbox', { name: 'Specific corrections' }).fill('Reduce the shadow and keep the product label sharp.')
        await repairForm.getByRole('button', { name: 'Save corrections', exact: true }).click()
        await rootStatus.getByText('Reduce the shadow and keep the product label sharp.', { exact: true }).waitFor()
        await rootStatus.getByRole('button', { name: 'Withdraw revision', exact: true }).click()
        await rootStatus.getByText('Withdrawn', { exact: true }).waitFor()
        expect(await rootStatus.getByRole('button', { name: 'Request a revision', exact: true }).count()).toBe(1)

        await rootStatus.getByRole('button', { name: 'Request a revision', exact: true }).click()
        repairForm = rootStatus.getByRole('form', { name: 'Request a revision' })
        await repairForm.getByRole('textbox', { name: 'Specific corrections' }).fill('Keep the item centered.')
        await repairForm.getByRole('button', { name: 'Submit revision', exact: true }).click()
        await expect.poll(() => repairJobIds.length).toBe(2)
        const secondRepairJob = repairJobIds[1]
        if (secondRepairJob === undefined) throw new Error('the second repair request did not create a job')
        await expect.poll(() => rootStatus.getAttribute('data-current-job-id')).toBe(secondRepairJob)
        jobStage = 'rejected'
        expect((await notify('rejected')).status).toBe(200)
        await rootStatus.getByText('Declined', { exact: true }).waitFor()
        expect(await rootStatus.getByRole('button', { name: 'Request a revision', exact: true }).count()).toBe(1)

        await rootStatus.getByRole('button', { name: 'Request a revision', exact: true }).click()
        repairForm = rootStatus.getByRole('form', { name: 'Request a revision' })
        await repairForm.getByRole('textbox', { name: 'Specific corrections' }).fill('Keep the item centered and brighten the label.')
        await repairForm.getByRole('button', { name: 'Submit revision', exact: true }).click()
        await expect.poll(() => repairJobIds.length).toBe(3)
        const thirdRepairJob = repairJobIds[2]
        if (thirdRepairJob === undefined) throw new Error('the third repair request did not create a job')
        await expect.poll(() => rootStatus.getAttribute('data-current-job-id')).toBe(thirdRepairJob)
        jobStage = 'claimed'
        expect((await notify('started')).status).toBe(200)
        await rootStatus.locator('header').getByText('Revision in progress', { exact: true }).waitFor()
        expect(await rootStatus.getByRole('button', { name: 'Add correction details', exact: true }).count()).toBe(0)
        expect(await rootStatus.getByRole('button', { name: 'Withdraw revision', exact: true }).count()).toBe(0)
        jobStage = 'delivered'
        const v2 = await notify('delivered')
        expect(v2.status).toBe(200)
        const v2Receipt = await v2.json() as { seq: number }
        unread = { jobId: thirdRepairJob, sessionId, seq: v2Receipt.seq }
        await rootStatus.getByText('Latest video · V2', { exact: true }).waitFor()
        await rootStatus.getByText('Matching lighting now', { exact: true }).waitFor()
        await rootStatus.getByText(firstRepairReply.message, { exact: true }).waitFor()
        const latestDelivery = page.locator(`[data-video-remake-delivery="${thirdRepairJob}"]`)
        await latestDelivery.getByText(revisedFilename, { exact: true }).waitFor()
        expect(await latestDelivery.getByText(filename, { exact: true }).count()).toBe(0)
        expect(await page.locator(`[data-video-remake-delivery="${primaryJob}"]`).count()).toBe(0)
        await latestDelivery.scrollIntoViewIfNeeded()
        expect(await latestDelivery.locator('video').getAttribute('src')).toContain(`/jobs/${thirdRepairJob}/preview`)
        await expect.poll(() => watched, { timeout: 10_000 }).toBe(3)
        await rootStatus.getByRole('button', { name: 'Request a revision', exact: true }).click()
        const nextForm = rootStatus.getByRole('form', { name: 'Request a revision' })
        await nextForm.getByRole('textbox', { name: 'Specific corrections' }).fill('Lower the volume at the end.')
        await nextForm.getByRole('button', { name: 'Submit revision', exact: true }).click()
        await rootStatus.locator('header').getByText('Revision pending', { exact: true }).waitFor()
        await latestDelivery.getByText(revisedFilename, { exact: true }).waitFor()

        jobId = 'a0ba0101-2ac4-4c5d-81a2-893f53cf3048'
        jobRepair = undefined
        jobRevision = 1
        jobMode = 'product'
        jobStage = 'pending'
        expect((await notify('rejected')).status).toBe(409)
        expect((await notify('submitted')).status).toBe(200)
        expect((await notify('rejected')).status).toBe(200)
        expect((await notify('rejected')).status).toBe(200)
        expect((await notify('delivered')).status).toBe(409)
        await page.locator('[data-video-remake-status][data-stage="rejected"]').getByText('Declined', { exact: true }).waitFor()
        await expect.poll(() => page.title()).not.toMatch(/^\(\d+\) /u)
      } finally {
        await browser.close()
      }
    } finally {
      await scaffold.close()
    }
  } finally {
    vi.unstubAllEnvs()
    await rm(root, { force: true, recursive: true })
  }
}, 120_000)

it('keeps the legacy composer snapshot stable while preparing files in Studio', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-web-video-remake-snapshot-'))
  const overlay = join(root, 'video-remake.overlay.yml')
  try {
    await writeFile(overlay, '- insert:\n    - id: video-remake\n      name: "@deepseek-ai/dsh-video-remake"\n')
    const videoModels = fileURLToPath(new URL('./video-models.overlay.yml', import.meta.url))
    const scaffold = await launchWebScaffold({ extraOverlayPath: [overlay, videoModels], extraInstallAnchors: [workspacePackage] })
    try {
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, 'Video workspace')
        await page.goto(scaffold.authenticatedUrl)
        const enableVideo = page.getByRole('button', { name: 'Open video generation', exact: true })
        if (await enableVideo.isVisible()) await enableVideo.click()
        else {
          await page.locator('[data-composer-shortcuts]').getByRole('button', { name: 'More', exact: true }).click()
          await page.getByRole('menuitem', { name: 'Generate video', exact: true }).click()
        }
        await page.getByRole('button', { name: 'Generate video', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Video remake', exact: true }).click()
        const studio = page.locator('[data-remake-studio]')
        await studio.waitFor({ state: 'visible' })
        await studio.getByRole('tab', { name: 'Replace person and product', exact: true }).click()
        const slot = (role: 'source' | 'product' | 'person') => studio.locator(`[data-remake-role="${role}"]`)
        await slot('source').locator('input[type="file"]').setInputFiles({
          name: 'drop-video.mp4', mimeType: 'video/mp4', buffer: Buffer.from('video'),
        })
        await slot('product').locator('input[type="file"]').setInputFiles({
          name: 'drop-product.png', mimeType: 'image/png', buffer: await readFile(imageFixture),
        })
        await slot('person').locator('input[type="file"]').setInputFiles({
          name: 'drop-person.png', mimeType: 'image/png', buffer: await readFile(imageFixture),
        })
        await expect.poll(() => slot('source').getByRole('button').getAttribute('title')).toContain('drop-video.mp4')
        await expect.poll(() => slot('product').getByRole('button').getAttribute('title')).toContain('drop-product.png')
        await expect.poll(() => slot('person').getByRole('button').getAttribute('title')).toContain('drop-person.png')
        const actual = await captureStableAria(page, '[data-composer-card]', scaffold.workspaceCwd)
        await compareOrRefreshGolden(fileURLToPath(new URL('./expected/video-remake-drop.expected.md', import.meta.url)), actual, 'replay')
      } finally {
        await browser.close()
      }
    } finally {
      await scaffold.close()
    }
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

it('submits a person-only remake from the browser', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-web-person-remake-'))
  const overlay = join(root, 'video-remake.overlay.yml')
  vi.stubEnv('DSH_GATEWAY_SHARE_TOKEN', probeToken)
  try {
    await writeFile(overlay, '- insert:\n    - id: video-remake\n      name: "@deepseek-ai/dsh-video-remake"\n')
    const videoModels = fileURLToPath(new URL('./video-models.overlay.yml', import.meta.url))
    const scaffold = await launchWebScaffold({ extraOverlayPath: [overlay, videoModels], extraInstallAnchors: [workspacePackage] })
    try {
      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        const requests: Array<{ path: string; body: unknown }> = []
        let tenantJobId = ''
        let tenantSessionId = ''
        let tenantFiles: Array<{ role: 'source' | 'product' | 'person'; name: string; size: number; mediaType: string }> = []
        await page.route('**/api/video-remake/**', async (route) => {
          const path = new URL(route.request().url()).pathname
          const method = route.request().method()
          if (path.endsWith('/access')) { await route.fulfill({ json: { submit: true } }); return }
          if (path.endsWith('/deliveries')) { await route.fulfill({ json: { jobs: [] } }); return }
          const body = method === 'POST' ? route.request().postDataJSON() as Record<string, unknown> : undefined
          requests.push({ path, body })
          if (path.endsWith('/jobs')) {
            tenantJobId = String(body?.jobId)
            tenantSessionId = String(body?.sessionId)
            tenantFiles = body?.files as typeof tenantFiles
            await route.fulfill({ json: { stage: 'staging' } })
            return
          }
          if (path.endsWith('/edit') && method === 'GET') {
            await route.fulfill({ json: {
              jobId: tenantJobId, revision: 1, stage: 'pending', editable: false, mode: 'person', notes: '', files: tenantFiles,
            } })
            return
          }
          if (path.endsWith('/submit')) {
            const callback = await scaffold.hostFetch('/api/internal/video-remake/events', {
              method: 'POST', headers: { 'content-type': 'application/json', authorization: bearer },
              body: JSON.stringify({ jobId: tenantJobId, sessionId: tenantSessionId, mode: 'person', stage: 'submitted', revision: 1 }),
            })
            expect(callback.status, await callback.text()).toBe(200)
            await route.fulfill({ json: { stage: 'pending' } })
            return
          }
          if (path.endsWith('/cancel')) {
            expect(body).toEqual({ revision: 1 })
            const callback = await scaffold.hostFetch('/api/internal/video-remake/events', {
              method: 'POST', headers: { 'content-type': 'application/json', authorization: bearer },
              body: JSON.stringify({ jobId: tenantJobId, sessionId: tenantSessionId, mode: 'person', stage: 'cancelled', revision: 1 }),
            })
            expect(callback.status, await callback.text()).toBe(200)
            await route.fulfill({ json: { id: tenantJobId, stage: 'cancelled' } })
            return
          }
          await route.fulfill({ json: { stage: path.endsWith('/submit') ? 'pending' : 'staging' } })
        })
        await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, 'Video workspace')
        await page.goto(scaffold.authenticatedUrl)
        const tools = page.locator('[data-composer-shortcuts]')
        await tools.waitFor()
        const enable = page.getByRole('button', { name: 'Open video generation', exact: true })
        if (await enable.isVisible()) await enable.click()
        else {
          await tools.getByRole('button', { name: 'More', exact: true }).click()
          await page.getByRole('menuitem', { name: 'Generate video', exact: true }).click()
        }
        await page.getByRole('button', { name: 'Generate video', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Video remake', exact: true }).click()
        const studio = page.locator('[data-remake-studio]')
        await studio.waitFor({ state: 'visible' })
        await studio.getByRole('tab', { name: 'Replace person', exact: true }).click()
        const sourceSlot = studio.locator('[data-remake-role="source"]')
        const personSlot = studio.locator('[data-remake-role="person"]')
        await sourceSlot.locator('input[type="file"]').setInputFiles({ name: 'source.mp4', mimeType: 'video/mp4', buffer: Buffer.from('video') })
        await personSlot.locator('input[type="file"]').setInputFiles({ name: 'person.png', mimeType: 'image/png', buffer: await readFile(imageFixture) })
        await studio.getByRole('button', { name: 'Start remake', exact: true }).click()
        await expect.poll(() => requests.some(request => request.path.endsWith('/submit'))).toBe(true)
        expect(requests.find(request => request.path.endsWith('/jobs'))?.body).toMatchObject({ mode: 'person', files: [
          { role: 'source', name: 'source.mp4' }, { role: 'person', name: 'person.png' },
        ] })
        expect(requests.filter(request => /\/files\/\d+$/u.test(request.path))).toHaveLength(2)
        const statusCard = page.locator('[data-video-remake-status]')
        await statusCard.getByText('Awaiting start', { exact: true }).waitFor()
        await statusCard.getByRole('button', { name: 'Cancel order', exact: true }).click()
        await statusCard.getByText('Cancelled', { exact: true }).waitFor()
        expect(requests.some(request => request.path.endsWith('/cancel'))).toBe(true)
      } finally {
        await browser.close()
      }
    } finally {
      await scaffold.close()
    }
  } finally {
    vi.unstubAllEnvs()
    await rm(root, { force: true, recursive: true })
  }
}, 120_000)
