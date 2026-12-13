/** Daily video remake task cards through the Web profile and private gateway callback. */
import { createHmac } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-workspace'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { chromium } from 'playwright'
import { expect, it, vi } from 'vitest'
import { captureStableAria, compareOrRefreshGolden, fixtureIdentity, launchWebScaffold, recordFixture, seedSession, webSnapshotMode } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const packagePath = fileURLToPath(new URL('../../../packages/experimental/video-remake/package.json', import.meta.url))
const snapshot = fileURLToPath(new URL('../../../snapshots/web/video-remake-operator/', import.meta.url))
const imageFixture = fileURLToPath(new URL('../../../snapshots/session/read-image/workspace/red.png', import.meta.url))
const videoFixture = fileURLToPath(new URL('./fixtures/video-remake-preview.mp4', import.meta.url))
const jobId = '51111111-2222-4333-8444-555555555555'
const secondJobId = '61111111-2222-4333-8444-555555555555'
const thirdJobId = '71111111-2222-0333-0444-555555555555'
const cancelledJobId = '81111111-2222-4333-8444-555555555556'
const revisionJobId = 'a1111111-2222-4333-8444-555555555555'
const revisionEndpoint = '/api/video-remake/jobs/' + revisionJobId
const repairJobId = 'b1111111-2222-4333-8444-555555555555'
const repairEndpoint = '/api/video-remake/jobs/' + repairJobId
const withdrawnJobId = 'c1111111-2222-4333-8444-555555555555'
const date = '2026-12-03'
const nextDate = '2026-12-04'
const filename = 'final.mp4'
const deliveryDirectory = 'P:\\Baoluo\\Remakes'
const folderOpenFailed = 'Could not open the folder. Check the shared drive and retry.'
const ready = {
  jobId, mode: 'product', stage: 'ready', workDirectory: `${deliveryDirectory}\\work\\${jobId}`,
  deliveryDirectory, submitter: 'tester', submittedAt: `${date}T18:30:00.000Z`, notes: 'Keep the original framing.',
  files: [{ role: 'source', name: 'original.mp4' }, { role: 'product', name: 'product.png' }],
}
const delivered = { jobId, mode: 'product', stage: 'delivered', filename, directory: deliveryDirectory }
const initialPackage = {
  ...ready, jobId: revisionJobId, revision: 1, workDirectory: deliveryDirectory + '\\work\\' + revisionJobId + '\\r1',
}
const revisedPackage = {
  ...initialPackage, revision: 2, mode: 'both', workDirectory: deliveryDirectory + '\\work\\' + revisionJobId + '\\r2',
  notes: 'Use the new recording and person photo.',
  files: [...initialPackage.files, { role: 'person', name: 'person.png' }],
}
const repair = {
  rootJobId: jobId, baseJobId: jobId, baseVersion: 1, feedback: 'Reduce the glare near the label.',
}
const repairPackage = {
  ...ready, jobId: repairJobId, revision: 1, repair,
  workDirectory: deliveryDirectory + '\\work\\' + repairJobId,
  files: [...ready.files, { role: 'source', name: 'previous-final.mp4' }],
}
const updatedRepair = { ...repair, feedback: 'Tighten the edge mask around the product.' }
const updatedRepairPackage = {
  ...repairPackage, revision: 2, repair: updatedRepair,
  workDirectory: deliveryDirectory + '\\work\\' + repairJobId + '\\r2',
}
const withdrawnRepair = {
  ...repair, baseJobId: repairJobId, baseVersion: 2, feedback: 'Adjust the closing frame.',
}
const token = 'local-operator-fixture-secret'
const authorization = `Bearer ${createHmac('sha256', token).update('video-remake-event-v1').digest('hex')}`

it('keeps daily legacy deliveries and starts only the current work package of edited tasks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-web-video-operator-'))
  const overlay = join(root, 'operator.overlay.yml')
  const fixture = join(snapshot, 'session.v4.jsonl')
  const mode = webSnapshotMode()
  vi.stubEnv('DSH_GATEWAY_SHARE_TOKEN', token)
  try {
    await writeFile(overlay, '- insert:\n    - id: video-remake\n      name: "@deepseek-ai/dsh-video-remake"\n')
    const scaffold = await launchWebScaffold({ extraOverlayPath: overlay, extraInstallAnchors: [packagePath] })
    try {
      const workspace = await scaffold.ctx.workspaceRegistry.create(scaffold.workspaceCwd, 'Video remake workbench')
      const sessionId = SessionId(`video-remake-${date}`)
      const nextSessionId = SessionId(`video-remake-${nextDate}`)
      const notify = (day: string, record: object, bearer = authorization, workspaceId: string = workspace.id) =>
        scaffold.hostFetch('/api/internal/video-remake/operator-events', {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: bearer },
          body: JSON.stringify({ workspaceId, date: day, record }),
        })
      expect((await notify(date, ready, 'Bearer invalid')).status).toBe(401)
      const probe = (workspaceId: string) => scaffold.hostFetch('/api/internal/video-remake/operator-events', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization },
        body: JSON.stringify({ workspaceId, checkWorkspace: true }),
      })
      expect((await probe('missing-workspace')).status).toBe(404)
      expect(await (await probe(workspace.id)).json()).toEqual({ ok: true })
      expect(scaffold.ctx.sessions.get(sessionId)).toBeUndefined()
      expect((await notify(date, ready, authorization, 'missing-workspace')).status).toBe(404)
      expect((await notify(date, delivered)).status).toBe(409)
      const another = (id: string) => ({ ...ready, jobId: id, workDirectory: `${deliveryDirectory}\\work\\${id}` })
      const tenantReady = { ...another(secondJobId), workDirectory: `${deliveryDirectory}\\work\\测试`,
        tenantName: '测试', requestManifest: `${deliveryDirectory}\\work\\测试\\${secondJobId}-request.json`,
        deliveryManifest: `${deliveryDirectory}\\work\\测试\\${secondJobId}-delivery.json`, deliveryDirectory: `${deliveryDirectory}\\测试` }
      const sameDay = await Promise.all([notify(date, ready), notify(date, ready), notify(date, { ...tenantReady, stage: 'waiting' })])
      for (const response of sameDay) {
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ ok: true, sessionId })
      }
      const nextDay = await notify(nextDate, another(thirdJobId))
      expect(nextDay.status).toBe(200)
      expect(await nextDay.json()).toEqual({ ok: true, sessionId: nextSessionId })
      await scaffold.ctx.workspaceRegistry.archiveSession(nextSessionId)
      expect((await notify(nextDate, another(thirdJobId))).status).toBe(200)
      expect(scaffold.ctx.workspaceRegistry.archivedSessionIds).toContain(nextSessionId)
      expect((await notify(nextDate, another(secondJobId))).status).toBe(200)
      expect(scaffold.ctx.workspaceRegistry.archivedSessionIds).not.toContain(nextSessionId)
      expect((await notify(date, { ...ready, notes: 'changed request' })).status).toBe(409)
      expect(workspace.sessionIds).toEqual(expect.arrayContaining([sessionId, nextSessionId]))
      const { items } = await scaffold.ctx.sessionController.list({}, new AbortController().signal)
      expect(items.find(item => item.sessionId === sessionId)).toMatchObject({ blank: false })
      expect(scaffold.ctx.sessions.get(sessionId)?.ownEvents().find(event => event.type === 'session/title')?.data)
        .toMatchObject({ title: date })

      const browser = await chromium.launch()
      try {
        const page = await newEnglishPage(browser)
        expect((await page.request.get(scaffold.authenticatedUrl)).ok()).toBe(true)
        const pixel = await readFile(imageFixture)
        const clip = await readFile(videoFixture)
        const actions: string[] = []
        let deliveryPrepared = false
        let failDelivery = true
        let shownRevision = 1
        let revisionClaimed = false
        let repairClaimed = false
        const claimRevisions: number[] = []
        const folderRequests: { path: string; payload: unknown }[] = []
        const rejected = { jobId: secondJobId, mode: 'product', stage: 'rejected' }
        await page.route('**/api/video-remake/**', async (route) => {
          const path = new URL(route.request().url()).pathname
          if (path.endsWith('/access')) { await route.fulfill({ json: { submit: false } }); return }
          if (path.endsWith('/deliveries')) { await route.fulfill({ json: { jobs: [] } }); return }
          if (path.includes('/files/')) {
            if (path.endsWith('/0') || path.endsWith('/2')) await route.fulfill({ status: 200, contentType: 'video/mp4', body: clip })
            else await route.fulfill({ status: 200, contentType: 'image/png', body: pixel })
            return
          }
          if (route.request().method() === 'GET') {
            if (path.endsWith(revisionJobId)) {
              await route.fulfill({ json: {
                tenantDisplayName: '测试租户', revision: shownRevision,
                stage: revisionClaimed ? 'claimed' : 'pending', deliveryPrepared: false,
              } })
              return
            }
            await route.fulfill({ json: { tenantDisplayName: '测试租户', deliveryPrepared: path.endsWith(jobId) && deliveryPrepared } })
            return
          }
          if (path.endsWith('/directory-open')) {
            folderRequests.push({ path, payload: route.request().postDataJSON() })
            await route.fulfill({ status: 503 })
            return
          }
          actions.push(path)
          if (path === revisionEndpoint + '/claim') {
            if (claimRevisions.length === 0) {
              expect(route.request().postDataJSON()).toEqual({ revision: 1 })
              claimRevisions.push(1)
              shownRevision = 2
              expect((await notify(date, { ...revisedPackage, stage: 'waiting' })).status).toBe(200)
              await route.fulfill({ status: 409 })
              return
            }
            expect(route.request().postDataJSON()).toEqual({ revision: 2 })
            claimRevisions.push(2)
            revisionClaimed = true
            expect((await notify(date, { ...revisedPackage, started: true })).status).toBe(200)
            await route.fulfill({ json: { id: revisionJobId, stage: 'claimed', revision: 2 } })
            return
          }
          if (path === repairEndpoint + '/claim') {
            expect(route.request().postDataJSON()).toEqual({ revision: 2 })
            repairClaimed = true
            expect((await notify(date, { ...updatedRepairPackage, started: true })).status).toBe(200)
            await route.fulfill({ json: { id: repairJobId, stage: 'claimed', revision: 2 } })
            return
          }
          if (path === repairEndpoint + '/deliver') {
            expect(repairClaimed).toBe(true)
            expect(route.request().postDataJSON()).toEqual({})
            const response = await notify(date, {
              jobId: repairJobId, mode: 'product', revision: 2, repair: updatedRepair, stage: 'delivered',
              filename: 'repaired.mp4', directory: deliveryDirectory, deliveryVersion: 2,
            })
            expect(response.status).toBe(200)
            await route.fulfill({ json: { id: repairJobId, stage: 'delivered', revision: 2 } })
            return
          }
          if (path.endsWith('/reject')) {
            expect(path).toBe(`/api/video-remake/jobs/${secondJobId}/reject`)
            expect((await notify(date, rejected)).status).toBe(200)
            await route.fulfill({ status: 202, json: { id: secondJobId, stage: 'rejected' } })
            return
          }
          if (path.endsWith('/reply')) {
            const payload = route.request().postDataJSON() as { message: string }
            const response = await notify(date, {
              jobId, mode: 'product', stage: 'reply', replyId: 'op-reply-1',
              message: payload.message, repliedAt: `${date}T18:35:00.000Z`, sender: 'jalen',
            })
            expect(response.status).toBe(200)
            await route.fulfill({ json: { ok: true } })
            return
          }
          if (path.endsWith('/deliver')) {
            expect(route.request().postDataJSON()).toEqual({})
            if (failDelivery) {
              failDelivery = false
              await route.fulfill({ status: 503 })
              return
            }
            const response = await notify(date, delivered)
            expect(response.status).toBe(200)
          }
          await route.fulfill({ json: { id: jobId, stage: path.endsWith('/deliver') ? 'delivered' : 'claimed' } })
        })
        await page.addInitScript((workspaceId) => {
          localStorage.setItem('dsh.workspace.view.v6', JSON.stringify({
            groupBy: 'workspace', orderBy: 'updated', groupExpansion: { [workspaceId]: true },
            sessionOrderByAccount: {}, archivedFilter: 'default',
          }))
        }, workspace.id)
        const open = async (id: SessionId): Promise<void> => {
          const url = new URL(scaffold.baseUrl)
          url.searchParams.set('session', id)
          await page.goto(url.href)
          await page.getByRole('region', { name: 'Video remake task' }).first().waitFor({ timeout: 15_000 })
        }
        const openSession = async (expectedTitle: string): Promise<void> => {
          await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
          await page.getByRole('treeitem').filter({ has: page.getByText(expectedTitle, { exact: true }) }).click({ timeout: 15_000 })
        }
        await open(sessionId)
        const dateRow = page.getByRole('treeitem').filter({ has: page.getByText(date, { exact: true }) })
        const pendingTag = dateRow.locator('[data-video-remake-pending]')
        await expect.poll(() => pendingTag.innerText()).toBe('2 to deliver')
        await expect.poll(() => page.title()).toMatch(/^\(4\) /u)
        await scaffold.ctx.workspaceRegistry.archiveSession(nextSessionId)
        await expect.poll(() => page.title()).toMatch(/^\(2\) /u)
        await scaffold.ctx.workspaceRegistry.unarchiveSession(nextSessionId)
        await expect.poll(() => page.title()).toMatch(/^\(4\) /u)
        const cards = page.getByRole('region', { name: 'Video remake task' })
        await expect.poll(() => cards.count()).toBe(2)
        const task = page.locator(`[data-video-remake-operator="${jobId}"]`)
        await task.getByText('Awaiting delivery').waitFor()
        deliveryPrepared = true
        await expect.poll(() => task.getAttribute('data-stage'), { timeout: 25_000 }).toBe('prepared')
        await task.getByText('Ready to deliver').waitFor()
        const bar = page.locator('[data-video-remake-operator-bar]')
        await bar.waitFor()
        await expect.poll(() => bar.innerText()).toContain('2 tasks')
        await expect.poll(() => bar.innerText()).toContain('2 to deliver')
        await expect.poll(() => bar.innerText()).toContain('Delivered 0')
        expect(await task.getByRole('link', { name: 'original.mp4' }).getAttribute('href'))
          .toBe(`api/video-remake/jobs/${jobId}/files/0?inline=1`)
        await task.getByText('测试租户', { exact: true }).waitFor()
        await task.locator('[data-video-remake-preview]').scrollIntoViewIfNeeded()
        const player = task.locator('video')
        await player.waitFor()
        await expect.poll(() => player.evaluate(video => (video as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2)
        expect(await player.evaluate(video => (video as HTMLVideoElement).paused)).toBe(true)
        await task.getByRole('button', { name: 'Play', exact: true }).click()
        await expect.poll(() => player.evaluate(video => (video as HTMLVideoElement).paused)).toBe(false)
        await task.locator('summary').click()
        await player.waitFor({ state: 'detached' })
        await task.locator('summary').click()
        await task.getByRole('button', { name: 'Preview product.png', exact: true }).click()
        const lightbox = page.getByRole('dialog', { name: 'Material preview' })
        await lightbox.waitFor()
        await lightbox.getByRole('button', { name: 'Close', exact: true }).click()
        await lightbox.waitFor({ state: 'detached' })
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
            writeText: async (text: string) => {
              if (window.sessionStorage.getItem('test-deny-remake-clipboard') === 'yes') {
                window.sessionStorage.removeItem('test-deny-remake-clipboard')
                throw new Error('Clipboard unavailable')
              }
              window.sessionStorage.setItem('test-remake-prompt', text)
            },
          } })
        })
        const tenantTask = page.locator(`[data-video-remake-operator="${secondJobId}"]`)
        await tenantTask.getByText('Preparing files').waitFor()
        await tenantTask.locator('summary strong').filter({ hasText: /^测试$/u }).waitFor()
        expect(await tenantTask.getByRole('link').count()).toBe(0)
        expect(await tenantTask.getByRole('button', { name: 'Copy task prompt' }).isDisabled()).toBe(true)
        expect((await notify(date, tenantReady)).status).toBe(200)
        await tenantTask.getByText('Awaiting delivery').waitFor()
        expect(await tenantTask.getByRole('link').count()).toBe(2)
        await tenantTask.getByRole('button', { name: 'Copy task prompt' }).click()
        const tenantPrompt = await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))
        expect(tenantPrompt).toContain('测试')
        expect(tenantPrompt).toContain('--provider grsai')
        expect(tenantPrompt).toContain(tenantReady.requestManifest)
        expect(tenantPrompt).toContain(tenantReady.deliveryManifest)
        expect(tenantPrompt).toContain(tenantReady.deliveryDirectory)
        expect(tenantPrompt).toContain('skills/video-clone/scripts/baoluo_delivery.py')
        expect(tenantPrompt).toContain('After I approve the video and say Deliver')
        expect(tenantPrompt).toContain('I will choose Deliver in the workspace')
        expect(tenantPrompt).toContain('VC_ERASE_BACKEND=server')
        expect(tenantPrompt).not.toContain('video_edit_learning')
        expect(tenantPrompt).not.toContain('delete only this job')
        await task.getByRole('button', { name: 'Copy task prompt' }).click()
        await task.getByText('Copied to clipboard').waitFor()
        const copied = await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))
        expect(copied).toContain(`${ready.workDirectory}\\request.json`)
        expect(copied).toContain(`video-clone-jobs/baoluo-${jobId}`)
        expect(copied).toContain(`${ready.workDirectory}\\delivery.json`)
        expect(copied).toContain('VC_ERASE_BACKEND=server')
        await task.getByRole('button', { name: 'Development machine' }).click()
        await task.getByRole('button', { name: 'Copy task prompt' }).click()
        expect(await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))).toContain('VC_ERASE_BACKEND=local')
        await task.getByRole('button', { name: 'Service machine' }).click()
        await task.getByRole('button', { name: 'Copy task prompt' }).click()
        expect(await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))).toContain('VC_ERASE_BACKEND=server')
        expect(await task.getByRole('textbox').count()).toBe(0)
        expect(actions).toHaveLength(0)
        const replyPayload = {
          jobId: '91111111-2222-4333-8444-555555555555', mode: 'product', stage: 'reply',
          replyId: 'missing-reply', message: 'Missing job', repliedAt: `${date}T18:35:00.000Z`,
        }
        expect((await notify(date, replyPayload)).status).toBe(409)
        await task.getByRole('button', { name: 'Reply', exact: true }).click()
        await task.getByRole('textbox', { name: 'Reply' }).fill('Adjusting edge mask')
        await task.getByRole('button', { name: 'Send', exact: true }).click()
        await task.getByText('Adjusting edge mask', { exact: true }).waitFor()
        await task.getByText('Sent', { exact: true }).waitFor()
        const savedReply = {
          jobId, mode: 'product', stage: 'reply', replyId: 'op-reply-1',
          message: 'Adjusting edge mask', repliedAt: `${date}T18:35:00.000Z`, sender: 'jalen',
        }
        expect((await notify(date, savedReply)).status).toBe(200)
        expect((await notify(date, { ...savedReply, message: 'Changed text' })).status).toBe(409)
        await task.getByRole('button', { name: 'Deliver video', exact: true }).click()
        await task.getByText('Delivery was not confirmed.', { exact: false }).waitFor()
        expect(await task.getAttribute('data-stage')).toBe('prepared')
        await task.getByRole('button', { name: 'Deliver video', exact: true }).click()
        await task.getByText('Delivered', { exact: true }).waitFor()
        await expect.poll(() => pendingTag.innerText()).toBe('1 to deliver')
        await expect.poll(() => page.title()).toMatch(/^\(3\) /u)
        await expect.poll(() => bar.innerText()).toContain('1 to deliver')
        await expect.poll(() => bar.innerText()).toContain('Delivered 1')
        expect(await task.locator('details').getAttribute('open')).toBeNull()
        await bar.getByRole('button', { name: 'Delivered', exact: true }).click()
        expect(await task.count()).toBe(1)
        expect(await tenantTask.count()).toBe(0)
        await bar.getByRole('button', { name: 'Pending', exact: true }).click()
        expect(await task.count()).toBe(0)
        expect(await tenantTask.count()).toBe(1)
        await bar.getByRole('button', { name: 'All', exact: true }).click()
        expect(await task.count()).toBe(1)
        expect(await tenantTask.count()).toBe(1)
        await task.locator('summary').click()
        await task.getByText(filename, { exact: true }).waitFor()
        const lastPrompt = await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))
        await task.getByRole('button', { name: 'Open Materials folder', exact: true }).click()
        await expect.poll(() => folderRequests.at(-1)).toEqual({
          path: '/api/video-remake/jobs/' + jobId + '/directory-open', payload: { kind: 'materials' },
        })
        await task.getByText(folderOpenFailed, { exact: true }).waitFor()
        expect(await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))).toBe(lastPrompt)
        expect(actions).toEqual([
          `/api/video-remake/jobs/${jobId}/reply`,
          `/api/video-remake/jobs/${jobId}/claim`,
          `/api/video-remake/jobs/${jobId}/deliver`,
          `/api/video-remake/jobs/${jobId}/claim`,
          `/api/video-remake/jobs/${jobId}/deliver`,
        ])
        expect((await notify(date, delivered)).status).toBe(200)
        expect((await notify(date, { ...delivered, filename: 'different.mp4' })).status).toBe(409)
        await tenantTask.getByRole('button', { name: 'Decline', exact: true }).click()
        await tenantTask.getByRole('button', { name: 'Confirm decline', exact: true }).click()
        await tenantTask.getByText('Declined', { exact: true }).waitFor()
        await pendingTag.waitFor({ state: 'detached' })
        await expect.poll(() => bar.innerText()).toContain('0 to deliver')
        await expect.poll(() => page.title()).toMatch(/^\(2\) /u)
        await bar.getByRole('button', { name: 'Pending', exact: true }).click()
        await tenantTask.waitFor({ state: 'detached' })
        await bar.getByRole('button', { name: 'All', exact: true }).click()
        await tenantTask.getByText('Declined', { exact: true }).waitFor()
        expect((await notify(date, rejected)).status).toBe(200)
        expect((await notify(date, { ...delivered, jobId: secondJobId })).status).toBe(409)
        expect(scaffold.ctx.sessions.get(sessionId)?.ownEvents().filter(event => event.type === 'turn/start')).toHaveLength(0)

        const cancelledTask = { ...ready, jobId: cancelledJobId,
          workDirectory: deliveryDirectory + '\\work\\' + cancelledJobId }
        expect((await notify(date, cancelledTask)).status).toBe(200)
        const cancelledCard = page.locator(`[data-video-remake-operator="${cancelledJobId}"]`)
        await cancelledCard.getByText('Awaiting delivery', { exact: true }).waitFor()
        await expect.poll(() => pendingTag.innerText()).toBe('1 to deliver')
        expect((await notify(date, { jobId: cancelledJobId, mode: 'product', stage: 'cancelled' })).status).toBe(200)
        await cancelledCard.getByText('Cancelled', { exact: true }).waitFor()
        expect(await cancelledCard.getAttribute('data-pending')).toBeNull()
        await pendingTag.waitFor({ state: 'detached' })
        await expect.poll(() => bar.innerText()).toContain('3 tasks')
        await expect.poll(() => bar.innerText()).toContain('0 to deliver')

        expect((await notify(date, initialPackage)).status).toBe(200)
        const revisedTask = page.locator('[data-video-remake-operator="' + revisionJobId + '"]')
        const startWork = revisedTask.getByRole('button', { name: 'Start production', exact: true })
        await revisedTask.and(page.locator('[data-stage="awaitingStart"]')).waitFor()
        expect(await revisedTask.getByRole('link', { name: 'original.mp4' }).getAttribute('href'))
          .toBe('api/video-remake/jobs/' + revisionJobId + '/files/0?inline=1&revision=1')
        await page.evaluate(() => { window.sessionStorage.removeItem('test-remake-prompt') })
        await startWork.click()
        await revisedTask.and(page.locator('[data-stage="waiting"]')).waitFor()
        expect(await revisedTask.getByRole('link').count()).toBe(0)
        expect(await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))).toBeNull()

        expect((await notify(date, revisedPackage)).status).toBe(200)
        await revisedTask.and(page.locator('[data-stage="awaitingStart"]')).waitFor()
        await revisedTask.getByText('Replace person and product', { exact: true }).waitFor()
        await revisedTask.getByText(revisedPackage.notes, { exact: true }).waitFor()
        expect(await revisedTask.count()).toBe(1)
        expect(await revisedTask.getByRole('link', { name: 'original.mp4' }).getAttribute('href'))
          .toBe('api/video-remake/jobs/' + revisionJobId + '/files/0?inline=1&revision=2')
        await revisedTask.getByRole('link', { name: 'person.png' }).waitFor()

        const folders = [['Open Materials folder', 'materials'], ['Open Delivery folder', 'delivery']] as const
        for (const [index, [name, kind]] of folders.entries()) {
          await revisedTask.getByRole('button', { name, exact: true }).click()
          await expect.poll(() => folderRequests.at(-1)).toEqual({
            path: revisionEndpoint + '/directory-open', payload: { kind, revision: 2 },
          })
          await expect.poll(() => revisedTask.getByText(folderOpenFailed, { exact: true }).count()).toBe(index + 1)
        }

        await page.evaluate(() => { window.sessionStorage.setItem('test-deny-remake-clipboard', 'yes') })
        await startWork.click()
        await revisedTask.and(page.locator('[data-stage="started"]')).waitFor()
        await revisedTask.getByText('Could not copy. Try again.', { exact: true }).waitFor()
        expect(await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))).toBeNull()
        await revisedTask.getByRole('button', { name: 'Retry copying task prompt', exact: true }).click()
        await revisedTask.getByText('Copied to clipboard', { exact: true }).waitFor()
        const revisedPrompt = await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))
        expect(revisedPrompt).toContain(revisedPackage.workDirectory + '\\request.json')
        expect(revisedPrompt).not.toContain(initialPackage.workDirectory)
        expect(claimRevisions).toEqual([1, 2])
        expect((await notify(date, initialPackage)).status).toBe(200)
        expect((await notify(date, revisedPackage)).status).toBe(200)

        expect((await notify(date, repairPackage)).status).toBe(200)
        const repairCard = page.locator(`[data-video-remake-operator="${repairJobId}"]`)
        await repairCard.and(page.locator('[data-stage="awaitingRepair"]')).waitFor()
        await repairCard.getByText(repair.feedback, { exact: true }).waitFor()
        await repairCard.getByText('Root job', { exact: false }).waitFor()
        expect(await repairCard.getByRole('link', { name: 'previous-final.mp4' }).getAttribute('href'))
          .toBe(`api/video-remake/jobs/${repairJobId}/files/2?inline=1&revision=1`)
        await repairCard.getByText('Base video', { exact: true }).waitFor()
        expect((await notify(date, updatedRepairPackage)).status).toBe(200)
        await repairCard.getByText(updatedRepair.feedback, { exact: true }).waitFor()
        expect(await repairCard.getByRole('link', { name: 'previous-final.mp4' }).getAttribute('href'))
          .toBe(`api/video-remake/jobs/${repairJobId}/files/2?inline=1&revision=2`)
        await repairCard.getByRole('button', { name: 'Start repair', exact: true }).click()
        await repairCard.and(page.locator('[data-stage="repairing"]')).waitFor()
        await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))).toContain(updatedRepair.feedback)
        const repairPromptText = await page.evaluate(() => window.sessionStorage.getItem('test-remake-prompt'))
        expect(repairPromptText).toContain('Request data (JSON):')
        expect(repairPromptText).toContain('"baseVersion": 1')
        expect(repairPromptText).toContain(updatedRepair.feedback)
        await repairCard.getByRole('button', { name: 'Deliver', exact: true }).click()
        await repairCard.getByText('Delivered', { exact: true }).waitFor()
        await repairCard.locator('summary').click()
        await repairCard.getByText('Delivery version 2', { exact: true }).waitFor()

        const withdrawnTask = {
          ...repairPackage, jobId: withdrawnJobId, repair: withdrawnRepair,
          workDirectory: deliveryDirectory + '\\work\\' + withdrawnJobId,
        }
        expect((await notify(date, withdrawnTask)).status).toBe(200)
        const withdrawnCard = page.locator(`[data-video-remake-operator="${withdrawnJobId}"]`)
        await withdrawnCard.getByText('Repair pending', { exact: true }).waitFor()
        expect((await notify(date, {
          jobId: withdrawnJobId, mode: 'product', revision: 1, repair: withdrawnRepair, stage: 'cancelled',
        })).status).toBe(200)
        await withdrawnCard.getByText('Withdrawn', { exact: true }).waitFor()
        expect(await withdrawnCard.getAttribute('data-pending')).toBeNull()

        if (mode === 'replay') {
          const restoredId = SessionId('video-remake-2026-12-05')
          await seedSession(scaffold, await readFile(fixture, 'utf8'), restoredId)
          const restored = await scaffold.ctx.sessionController.resolveAgent(restoredId)
          if ('error' in restored) throw restored.error
          await workspace.attachSession(restoredId)
          await scaffold.ctx.sessionController.rename({ sessionId: restoredId, title: 'Video remake history' })
          await openSession('Video remake history')
        } else {
          await recordFixture(scaffold, sessionId, fixture)
          await open(sessionId)
        }
        const settled = `[data-video-remake-operator="${mode === 'replay' ? fixtureIdentity('id', 1) : jobId}"]`
        expect(await page.locator(settled).locator('details').getAttribute('open')).toBeNull()
        await page.locator(settled).locator('summary').click()
        await page.locator(settled).getByText(filename, { exact: true }).waitFor()
        await page.locator(settled).getByText('测试租户', { exact: true }).waitFor()
        await page.locator(settled).locator('[data-video-remake-preview]').scrollIntoViewIfNeeded()
        await page.locator(settled).getByRole('button', { name: 'Play', exact: true }).waitFor()
        expect(await page.locator(settled).count()).toBe(1)
        await compareOrRefreshGolden(join(snapshot, 'operator.expected.md'),
          await captureStableAria(page, settled, scaffold.workspaceCwd), mode)
        const declined = page.locator('[data-video-remake-operator][data-stage="rejected"]')
        await declined.getByText('Declined', { exact: true }).waitFor()
        expect(await declined.locator('details').getAttribute('open')).toBeNull()
        const restoredTask = page.locator('[data-video-remake-operator][data-stage="started"]')
        await restoredTask.getByText('Replace person and product', { exact: true }).waitFor()
        await restoredTask.getByText(revisedPackage.notes, { exact: true }).waitFor()
        expect(await restoredTask.count()).toBe(1)
        expect(await restoredTask.getByRole('link', { name: 'original.mp4' }).getAttribute('href'))
          .toMatch(/\/files\/0\?inline=1&revision=2$/u)
        await restoredTask.getByRole('button', { name: 'Copy task prompt' }).waitFor()
        const replayRepairJobId = mode === 'replay' ? 'e1111111-2222-4333-8444-555555555555' : repairJobId
        const replayCancelledJobId = mode === 'replay' ? 'd1111111-2222-4333-8444-555555555555' : cancelledJobId
        const replayWithdrawnJobId = mode === 'replay' ? 'f1111111-2222-4333-8444-555555555555' : withdrawnJobId
        const restoredRepair = page.locator(`[data-video-remake-operator="${replayRepairJobId}"]`)
        await restoredRepair.getByText('Delivered', { exact: true }).waitFor()
        await restoredRepair.locator('summary').click()
        await restoredRepair.getByText('Delivery version 2', { exact: true }).waitFor()
        await restoredRepair.getByText('Base video', { exact: true }).waitFor()
        const restoredCancelled = page.locator(`[data-video-remake-operator="${replayCancelledJobId}"]`)
        await restoredCancelled.getByText('Cancelled', { exact: true }).waitFor()
        const restoredWithdrawn = page.locator(`[data-video-remake-operator="${replayWithdrawnJobId}"]`)
        await restoredWithdrawn.getByText('Withdrawn', { exact: true }).waitFor()
        if (mode === 'replay') await openSession(date)
        const fourthJobId = '81111111-2222-4333-8444-555555555555'
        expect((await notify(date, another(fourthJobId))).status).toBe(200)
        const viewTask = page.getByRole('button', { name: 'View task', exact: true })
        await viewTask.waitFor()
        await expect.poll(() => pendingTag.innerText()).toBe('2 to deliver')
        await viewTask.click()
        expect((await notify(date, { ...delivered, jobId: fourthJobId })).status).toBe(200)
        await expect.poll(() => pendingTag.innerText()).toBe('1 to deliver')
      } finally {
        await browser.close()
      }
    } finally {
      await scaffold.close()
    }
  } finally {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
}, 120_000)
