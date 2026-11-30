// A delivered picks Session drives the real recommendation card and its test library.
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
const pickTokens = ['picks-review-a-token', 'picks-review-b-token'] as const

it('keeps a test result after reload and restores it when the product is added back after another reload', async () => {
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
  const pickTokenFiles = await Promise.all(pickTokens.map(async (credential, index) => {
    const file = join(root, `picks-source-${index}`)
    await writeFile(file, credential + '\n')
    return file
  }))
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
    '        pickDeliverySources:',
    ...pickTokenFiles.flatMap((file, index) => [
      `          - sourceId: review-${index}`,
      '            legId: competitor-watch',
      '            legLabel: 竞品监测',
      `            producerId: reviewer-${index}`,
      `            tokenFile: ${JSON.stringify(file)}`,
    ]),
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
  const directTitles = ['竞品围巾甲', '竞品围巾乙']
  for (const [index, credential] of pickTokens.entries()) {
    const submission = await scaffold.hostFetch('/__luopan/internal/pick-deliveries', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dsh-pick-token': credential },
      body: JSON.stringify({
        version: 2, idempotencyKey: 'daily-scarf', date: '2026-11-24', category: '围巾', fileName: '交件.csv',
        csv: `日期,标题,商品页\n2026-11-24,${directTitles[index]},https://example.com/item/${index}\n`,
      }),
    })
    const body = await submission.text()
    expect(submission.status, body).toBe(200)
    expect(JSON.parse(body)).toMatchObject({ sessionId, url, rowCount: 1, revision: 1 })
  }
  await page.goto(new URL(url, scaffold.baseUrl).toString(), { waitUntil: 'load' })
  const card = page.locator('[data-luopan-picks="1"]')
  await card.getByRole('button', { name: `查看 ${title} 详情` }).waitFor()
  const competitor = card.getByRole('group', { name: '竞品监测 推荐 2' })
  for (const name of directTitles) expect(await competitor.getByRole('link', { name }).textContent()).toBe(name)
  const skip = page.getByRole('button', { name: '跳过', exact: true })
  await expect.poll(() => skip.isEnabled()).toBe(true)
  await skip.press('Enter')
  const dialog = page.getByRole('dialog', { name: '跳过这款？', exact: true })
  await dialog.waitFor()
  const current = dialog.getByRole('group', { name: '仅跳过当前款', exact: true })
  const future = dialog.getByRole('group', { name: '同时调整后续推荐', exact: true })
  const direct = current.getByRole('radio', { name: '直接跳过', exact: true })
  expect(await direct.isChecked()).toBe(true)
  expect(await current.getByRole('radio', { name: '品牌/专供跟不了', exact: true }).isVisible()).toBe(true)
  expect(await future.getByRole('radio', { name: '品牌/专供跟不了', exact: true }).count()).toBe(0)
  await direct.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  expect(await skip.evaluate(button => button.ownerDocument.activeElement === button)).toBe(true)

  await page.getByRole('button', { name: '加入测款', exact: true }).click()
  await page.getByText(`已将「${title}」加入测款库`, { exact: true }).waitFor()
  await page.getByRole('button', { name: '查看测款库', exact: true }).click()
  const pending = card.getByRole('button', { name: `回填结果 · ${title}` })
  const filled = card.getByRole('button', { name: `查看结果 · ${title}` })
  await pending.waitFor()
  expect(await pending.getAttribute('aria-current')).toBe('true')
  const orders = page.getByRole('radio', { name: '起量出单' })
  const clicks = page.getByRole('radio', { name: '有点击没转化' })
  const save = page.getByRole('button', { name: '保存结果', exact: true })
  expect(await save.isDisabled()).toBe(true)
  await orders.press('Space')
  expect(await orders.isChecked()).toBe(true)
  expect(await pending.isVisible()).toBe(true)
  await save.click()
  await filled.waitFor()
  await page.getByRole('button', { name: '撤回结果', exact: true }).click()
  await pending.waitFor()
  expect(await pending.getAttribute('aria-current')).toBe('true')
  expect(await orders.isChecked()).toBe(false)
  await clicks.check()
  await save.click()
  await filled.waitFor()
  await card.getByText('有点击没转化', { exact: true }).waitFor()

  await page.reload({ waitUntil: 'load' })
  await card.getByRole('button', { name: '测款库 · 1', exact: true }).click()
  await filled.waitFor()
  await card.getByText('有点击没转化', { exact: true }).waitFor()
  const remove = page.getByRole('button', { name: '从测款库移除', exact: true })
  expect(await remove.getAttribute('aria-describedby')).toBeTruthy()
  await remove.click()
  await page.getByRole('status').getByText(`已将「${title}」移出测款库`, { exact: true }).waitFor()
  await filled.waitFor({ state: 'hidden' })
  await page.reload({ waitUntil: 'load' })
  await card.getByRole('button', { name: '测款库', exact: true }).click()
  await card.getByText('还没有加入测款的商品。', { exact: true }).waitFor()
  await card.getByRole('button', { name: '返回选品', exact: true }).click()
  await card.getByRole('button', { name: '查看 ' + title + ' 详情' }).press('Enter')
  await page.getByRole('button', { name: '加入测款', exact: true }).click()
  await page.getByRole('button', { name: '查看测款库', exact: true }).click()
  await filled.waitFor()
  await card.getByText('有点击没转化', { exact: true }).waitFor()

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
