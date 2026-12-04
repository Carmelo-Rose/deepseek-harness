/** Replays the published model changes through one continuous Browser Session. */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { expect, it, vi } from 'vitest'
import { fixtureUserPrompts, launchWebScaffold, selectedSessionFixture, webSnapshotMode } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const FIXTURE_DIR = fileURLToPath(new URL('../../../snapshots/web/bc-managed-model-routing/', import.meta.url))
const updates = [
  { provider: 'qianwen', model: 'qwen3.8-flash' },
  { provider: 'qianwen-plan', model: 'qwen3.8-max' },
  { provider: 'qianwen', model: 'qwen3.8-max-0902' },
  null,
] as const
const model = (id: string) => ({ id, contextWindow: 262144, defaultMaxTokens: 4096, inputModalities: ['text'] as const })

it.skipIf(webSnapshotMode() === 'record')('replays a BC publication and its clear on the same old session', async () => {
  const fixture = await selectedSessionFixture(join(FIXTURE_DIR, 'session.v4.jsonl'))
  const prompts = fixtureUserPrompts(await readFile(fixture, 'utf8'))
  expect(prompts).toHaveLength(updates.length)
  const root = await mkdtemp(join(tmpdir(), 'dsh-web-bc-routing-'))
  const key = join(root, 'credential')
  const deployments = join(root, 'tenant-deployments.json')
  vi.stubEnv('DSH_CONVERSATION_DEPLOYMENTS_FILE', deployments)
  vi.stubEnv('DSH_GATEWAY_USER', 'test')
  await using _environment = { async [Symbol.asyncDispose]() { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }) } }
  await writeFile(key, 'fixture-key')
  const scaffold = await launchWebScaffold({
    firstUse: true,
    replayFixture: fixture,
    compareReplaySession: true,
    extraOverlayPath: join(FIXTURE_DIR, 'default-overlay.yml'),
    replayProviders: [
      { id: 'smoke-default', models: [model('fallback-fixture')] },
      { id: 'baoluo-qianwen', models: [model(updates[0].model), model(updates[2].model)] },
      { id: 'baoluo-qianwen-plan', models: [model(updates[1].model)] },
    ],
  })
  try {
    vi.stubEnv('DSH_HOME', join(root, 'test'))
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      await page.goto(scaffold.authenticatedUrl)
      const input = page.locator('[data-composer-input][contenteditable="true"]').last()
      await input.waitFor()
      const sessionIds = new Set<string>()
      for (const [index, route] of updates.entries()) {
        const file = join(root, `policy-${index}.json`)
        const text = JSON.stringify({ version: 1, routes: { conversation: route } })
        await writeFile(file, text)
        await writeFile(deployments, JSON.stringify({ version: 1, tenantRoot: root,
          assignments: { test: { policyRevision: 'published' } },
          policies: { published: { file, sha256: createHash('sha256').update(text).digest('hex'), keyFile: key, planKeyFile: key } },
        }))
        await input.fill(prompts[index]!)
        const settled = scaffold.whenTurnSettled()
        await input.press('Enter')
        const id = await settled
        sessionIds.add(id)
        const ended = scaffold.ctx.sessions.get(id)?.snapshotEvents().findLast(event => event.type === 'turn/end')?.data.reason
        expect(ended?.kind, JSON.stringify(ended)).toBe('completed')
        await page.getByText(`verified ${route?.model ?? 'fallback-fixture'}`, { exact: true }).waitFor()
      }
      expect(sessionIds.size).toBe(1)
    } finally { await browser.close() }
  } finally { await scaffold.close() }
})
