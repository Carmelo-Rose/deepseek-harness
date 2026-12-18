/** Exercise the shipped preset row through Loader, separate sessions and a real workspace. */
import { mkdtemp, realpath, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { createUnpublishedSession, MemorySessionDataService, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as Tracking from '@deepseek-ai/dsh-tool-invoice-tracking'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'

const receipt = { payer: '测试采购方', payee: '测试供应商', amount: '128.00', date: '2026-11-29' }
const invoice = { buyer: receipt.payer, seller: receipt.payee, amount: receipt.amount, date: '2026-12-02', number: '00001234' }

async function boot(mode: 'workspace-write' | 'read-only') {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'dsh-invoice-')))
  onTestFinished(() => rm(workspace, { recursive: true, force: true }))
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  provideWorkingDirectoryFixture(ctx, workspace)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(SandboxPolicy, { mode })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(LocalFileSystem, { cwd: workspace })
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  ctx.loader.builtins.invoiceTracking = Tracking
  for (const preset of ['standard', 'ptc']) {
    const file = fileURLToPath(new URL(`../presets/${preset}.patch.yml`, import.meta.url))
    const [row] = loadOverlayPatches(preset, file).flatMap(patch => patch.insert ?? [])
    const { plugins } = row!.config as { plugins: { id: string; name: string }[] }
    const entries = plugins.filter(plugin => plugin.id === Tracking.name)
    expect(entries.map(plugin => plugin.name)).toEqual(['@deepseek-ai/dsh-tool-invoice-tracking'])
    if (preset === 'standard') await ctx.loader.root.update(entries.map(entry => ({ ...entry, name: 'cordis:invoiceTracking' })))
  }
  await ctx.loader.await()
  const run = async (name: string, args: typeof receipt | typeof invoice) => {
    const id = SessionId(name)
    const session = await createUnpublishedSession(ctx, { id, meta: { cwd: workspace } })
    return executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId(name), name, arguments: args, agent: { session, options: {} } as never,
    })
  }
  return { ctx, workspace, run }
}

it('returns the same workbook in a new session and removes both registrations on unload', async () => {
  const { ctx, workspace, run } = await boot('workspace-write')
  const path = join(workspace, '发票跟踪演示.xlsx')
  const routing = async () => (await ctx.systemPrompt.assemble()).sections.find(section => section.name === 'tool:invoice-tracking')
  expect((await routing())?.text).toContain('银行回单调用 register_bank_receipt，供应商发票调用 register_supplier_invoice')
  for (const [name, args, sheet] of [
    ['register_bank_receipt', receipt, '回单明细'],
    ['register_supplier_invoice', invoice, '发票明细'],
  ] as const) {
    const result = await run(name, args)
    expect(result).toMatchObject({
      isError: false, value: { path, sheet, row: 2 },
      content: [{ type: 'text', text: `已写入「${sheet}」第 2 行。工作簿：${path}` }],
    })
  }
  expect(await readdir(workspace)).toEqual(['发票跟踪演示.xlsx'])
  await ctx.loader.resolve(Tracking.name).fiber!.dispose()
  expect(ctx.tools.get('register_bank_receipt')).toBeUndefined()
  expect(ctx.tools.get('register_supplier_invoice')).toBeUndefined()
  expect(await routing()).toBeUndefined()
})

it('refuses a read-only session before creating a workbook', async () => {
  const { workspace, run } = await boot('read-only')
  expect(await run('register_bank_receipt', receipt)).toMatchObject({ isError: true })
  expect(await readdir(workspace)).toEqual([])
})

it('rejects unreadable required fields without creating a workbook', async () => {
  const { workspace, run } = await boot('workspace-write')
  expect(await run('register_bank_receipt', { ...receipt, amount: ' ' })).toMatchObject({ isError: true })
  expect(await readdir(workspace)).toEqual([])
})
