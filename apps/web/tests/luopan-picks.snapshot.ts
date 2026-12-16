// A delivered picks Session drives the real recommendation card and its test library.
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser } from 'playwright'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { DELIVERIES_PATH, TOKEN_HEADER } from '@deepseek-ai/dsh-experimental-luopan-report'
import { SessionId } from '@deepseek-ai/dsh-session'
import { fixtureContext, normalizeSessionSnapshots } from '@deepseek-ai/dsh-session-snapshot'
import { importPicks } from '../../../packages/experimental/luopan-report/src/picks-import.ts'
import {
  assertFixtureInventory, launchWebScaffold, normalizeWebSessionVolatiles, rawSessionLog, recordFixture, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspaceZh, saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const directory = fileURLToPath(new URL('../../../snapshots/web/luopan-picks/', import.meta.url))
const fixture = join(directory, 'session.v4.jsonl')
const bundleDir = fileURLToPath(new URL('./fixtures/luopan-report-web-bundle/', import.meta.url))
const installAnchors = ['experimental/luopan-report', 'experimental/ui-luopan-report',
  'storage/storage', 'storage/storage-json', 'storage/storage-domain'].map(
  path => fileURLToPath(new URL(`../../../packages/${path}/package.json`, import.meta.url)),
)
const title = '针织围巾'
const sessionId = SessionId('luopan-picks-2026-11-24')
const token = 'luopan-picks-snapshot-token'

it('recovers a saved tenant pick after reload and allows the result to be withdrawn and reselected', async () => {
  const mode = webSnapshotMode()
  const bootstrap = !existsSync(fixture)
  if (bootstrap && mode !== 'refresh') throw new Error('Record the picks fixture with DSH_SNAPSHOT=refresh before replay')
  const root = await mkdtemp(join(tmpdir(), 'dsh-web-luopan-picks-'))
  const resources: { scaffold?: WebScaffold; browser?: Browser } = {}
  onTestFinished(async () => {
    try { await resources.browser?.close() } finally {
      try { await resources.scaffold?.close() } finally { await rm(root, { recursive: true, force: true }) }
    }
  })
  const overlay = join(root, 'picks.overlay.yml')
  const tokenFile = join(root, 'token')
  const csvPath = join(root, 'picks.csv')
  const picksDbPath = join(root, 'picks.db')
  await writeFile(tokenFile, token + '\n')
  await writeFile(csvPath, `商品,结论\n${title},推荐\n`)
  const { batchId } = importPicks({ csvPath, dbPath: picksDbPath, category: '围巾', now: new Date('2026-11-24T01:30:00Z') })
  await writeFile(overlay, [
    '- insert:',
    "    - { id: storage, name: '@deepseek-ai/dsh-storage' }",
    '    - id: storage-json',
    "      name: '@deepseek-ai/dsh-storage-json'",
    `      config: { root: ${JSON.stringify(join(root, 'storages'))} }`,
    "    - { id: storage-domain, name: '@deepseek-ai/dsh-storage-domain', config: { backend: json } }",
    '    - id: luopan-report',
    "      name: '@deepseek-ai/dsh-experimental-luopan-report'",
    '      config:',
    `        tokenFile: ${JSON.stringify(tokenFile)}`,
    `        picksDbPath: ${JSON.stringify(picksDbPath)}`,
    '',
  ].join('\n'))
  const scaffold = await launchWebScaffold({
    ...bootstrap ? {} : { replayFixture: fixture, replayProvidersOnly: true },
    extraOverlayPath: overlay,
    extraInstallAnchors: installAnchors,
    profile: { packages: [{ dir: bundleDir, enabled: true }] },
  })
  resources.scaffold = scaffold
  const browser = await chromium.launch()
  resources.browser = browser
  const page = await browser.newPage({ locale: ZH_BROWSER_LOCALE, viewport: { width: 1440, height: 900 } })
  onTestFailed(() => saveFailureShot(page, 'luopan-picks'))
  await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
  await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  const workspace = await scaffold.ctx.workspaceRegistry.resolveByPath(join(scaffold.workspaceCwd, 'workspace'))
  if (workspace === undefined) throw new Error('The connected Web workspace is missing')
  const response = await scaffold.hostFetch(DELIVERIES_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [TOKEN_HEADER]: token },
    body: JSON.stringify({
      version: 1, lane: 'picks', batchId, user: 'tenant', workspace: workspace.id, scopePrefixes: [],
    }),
  })
  const responseText = await response.text()
  expect(response.status, responseText).toBe(200)
  const url = `/?session=${sessionId}&picks=1`
  expect(JSON.parse(responseText)).toMatchObject({ sessionId, url, duplicate: false })
  await page.goto(new URL(url, scaffold.baseUrl).toString(), { waitUntil: 'load' })
  const card = page.locator('[data-picks-board][data-luopan-picks="1"]')
  const detail = card.getByRole('button', { name: `查看 ${title} 详情` })
  await detail.waitFor()
  await card.getByRole('heading', { name: '推荐选品', exact: true }).waitFor()
  await card.getByText('1 款商品', { exact: true }).waitFor()
  const capture = async (name: string): Promise<void> => {
    const directory = process.env.DSH_LUOPAN_PICKS_SCREENSHOTS
    if (!directory) return
    await mkdir(directory, { recursive: true })
    await page.screenshot({ path: join(directory, name), animations: 'disabled' })
  }
  await capture('recommendations.png')
  await card.getByRole('button', { name: '加入测品', exact: true }).click()
  await card.getByRole('button', { name: '已加入', exact: true }).waitFor()
  await page.reload({ waitUntil: 'load' })
  await card.getByRole('button', { name: '已加入', exact: true }).waitFor()
  const openSaved = async (): Promise<void> => {
    await card.getByRole('button', { name: /测品清单.*1/ }).click()
    await page.getByRole('dialog', { name: '测品清单' }).getByRole('button', { name: /记录结果|修改结果/ }).click()
  }
  await openSaved()
  await page.getByRole('radio', { name: '起量出单' }).waitFor()
  await capture('saved-details.png')
  const orders = page.getByRole('radio', { name: '起量出单' })
  const clicks = page.getByRole('radio', { name: '有点击没转化' })
  const save = page.getByRole('button', { name: '保存结果', exact: true })
  expect(await save.isDisabled()).toBe(true)
  await orders.press('Space')
  expect(await orders.isChecked()).toBe(true)
  await save.click()
  await page.getByRole('button', { name: '修改结果', exact: true }).waitFor()
  await page.reload({ waitUntil: 'load' })
  await openSaved()
  await page.getByRole('button', { name: '撤回结果', exact: true }).click()
  await page.getByRole('button', { name: '记录结果', exact: true }).click()
  await orders.waitFor()
  expect(await orders.isChecked()).toBe(false)
  await clicks.check()
  await save.click()
  await page.getByRole('dialog').getByText('有点击没转化', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '修改结果', exact: true }).waitFor()

  const session = scaffold.ctx.sessions.get(sessionId)
  if (session === undefined) throw new Error('The delivered picks Session is missing')
  if (mode === 'refresh') await recordFixture(scaffold, sessionId, fixture)
  const recorded = await readFile(fixture, 'utf8')
  const [actual] = normalizeSessionSnapshots([normalizeWebSessionVolatiles(rawSessionLog(session))], {
    sessionIds: [session.id], cwd: session.header.cwd ?? scaffold.workspaceCwd,
  })
  const [expected] = normalizeSessionSnapshots([normalizeWebSessionVolatiles(recorded)], fixtureContext(recorded))
  expect(actual).toBe(expected)
  await assertFixtureInventory(directory, ['session.v4.jsonl'])
})
