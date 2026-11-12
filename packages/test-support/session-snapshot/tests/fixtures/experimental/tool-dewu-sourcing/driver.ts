#!/usr/bin/env node
/**
 * Test driver: boot the tool-dewu-sourcing Loader composition, execute two
 * real `alibaba_catalog` calls against a stub catalog.mjs (node running the
 * fixture directly) — one listing categories, one collecting offers — and
 * persist the observed model-visible surface to
 * `./dewu-sourcing-loader-report.json` for the package spec's inspect step.
 */

import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { boot, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { ToolCallId } from '@deepseek-ai/dsh-llm'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('tool-dewu-sourcing driver requires a config path')

const aliRoot = mkdtempSync(join(tmpdir(), 'dewu-sourcing-ali-'))
const bridgeRoot = mkdtempSync(join(tmpdir(), 'dewu-sourcing-bridge-'))
const reportRoot = mkdtempSync(join(tmpdir(), 'dewu-sourcing-report-'))
copyFileSync(fileURLToPath(new URL('./fake-catalog.mjs', import.meta.url)), join(aliRoot, 'catalog.mjs'))
copyFileSync(fileURLToPath(new URL('./fake-bridge.py', import.meta.url)), join(bridgeRoot, 'bridge.py'))
writeFileSync(join(aliRoot, 'fake-catalog-scenario.json'), JSON.stringify({ mode: 'ok' }))
process.env.DEWU_SOURCING_TEST_ALI_ROOT = aliRoot
process.env.DEWU_SOURCING_TEST_BRIDGE_ROOT = bridgeRoot
process.env.DEWU_SOURCING_TEST_REPORT_ROOT = reportRoot

const ctx = await boot('tool-dewu-sourcing-loader-smoke', resolveConfigPath(configPath, undefined))
try {
  const catalogSchema = ctx.tools.schemas().find(tool => tool.name === 'alibaba_catalog')
  const runSchema = ctx.tools.schemas().find(tool => tool.name === 'dewu_sourcing_run')
  if (catalogSchema === undefined || runSchema === undefined) {
    throw new Error('the composition did not register both sourcing tools')
  }
  const assembly = await ctx.systemPrompt.assemble()

  const categories = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-alibaba-catalog-categories'),
    name: 'alibaba_catalog',
    arguments: { url: 'https://sale.1688.com/factory/card.html?memberId=b2b-loader' },
  })
  const offers = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-alibaba-catalog-offers'),
    name: 'alibaba_catalog',
    arguments: { url: 'https://sale.1688.com/factory/card.html?memberId=b2b-loader', category: '帽子', limit: 2 },
  })

  const text = (result: typeof categories): string => result.content
    .filter(block => block.type === 'text')
    .map(block => (block as { text?: string }).text)
    .join('')
  const offersValue = offers.isError ? undefined : offers.value as { items: Array<{ offerId: string }> }

  await writeFile('./dewu-sourcing-loader-report.json', JSON.stringify({
    catalogToolInAssembly: assembly.tools.some(tool => tool.name === 'alibaba_catalog'),
    runToolInAssembly: assembly.tools.some(tool => tool.name === 'dewu_sourcing_run'),
    sourcesRequired: ((runSchema.parameters as { required?: string[] }).required ?? []).includes('sources'),
    categoriesIsError: categories.isError,
    categoriesText: text(categories),
    offersIsError: offers.isError,
    offersText: text(offers),
    offerIds: offersValue?.items.map(item => item.offerId) ?? [],
  }))
} finally {
  await ctx.fiber.dispose()
  for (const dir of [aliRoot, bridgeRoot, reportRoot]) rmSync(dir, { recursive: true, force: true })
}
