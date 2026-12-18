/** Exercise the shipped preset row through Loader, separate sessions and a real workspace. */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { createUnpublishedSession, MemorySessionDataService, provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as Tracking from '@deepseek-ai/dsh-tool-invoice-tracking'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished, vi } from 'vitest'
import { invoicePdf } from './fixtures/invoice-pdf.ts'

const receipt = { payer: '测试采购方', payee: '测试供应商', amount: '128.00', date: '2026-11-29' }
const invoice = { buyer: receipt.payer, seller: receipt.payee, amount: receipt.amount, date: '2026-12-02', number: '00001234' }

function textValue(result: { isError: boolean; value?: unknown }): string {
  return 'value' in result && typeof result.value === 'string' ? result.value : ''
}

async function boot(mode: 'workspace-write' | 'read-only', managed = false, prefix = 'GIF89a') {
  const bytesOf = (file: string) => file === 'selectable.pdf' ? invoicePdf() : file === 'receipt.png'
    ? Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
    : Buffer.from(prefix + file)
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
  if (managed) {
    ctx.provide('llm', { resolveModelInfo: async () => ({ inputModalities: ['image'] }) } as unknown as Context['llm'])
    ctx.provide('invoiceTrackingAccess', { granted: true })
    ctx.provide('attachments', {
      imageLimits: { maxImageDimension: 1600, maxImagePixels: 2_560_000, maxImageBytes: 4_000_000, maxMessageImageBytes: 4_000_000, maxImagesPerMessage: 1, mediaTypes: ['image/png'] },
      async saveImages([{ data }]: [{ data: Buffer }]) {
        return [{ attachmentId: 'sha256:' + createHash('sha256').update(data).digest('hex'), mediaType: 'image/png',
          bytes: data.length, width: data.readUInt32BE(16), height: data.readUInt32BE(20) }]
      },
      async *readFileStream(file: { name: string }) { yield bytesOf(file.name) },
    } as unknown as Context['attachments'])
    ctx.provide('userQuestions', { ask: async () => ({ answers: [] }) } as unknown as Context['userQuestions'])
  }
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
  const run = async (name: string, args: Record<string, unknown>, filename = name) => {
    const id = SessionId(name)
    const session = await createUnpublishedSession(ctx, { id, meta: { cwd: workspace } })
    const data = bytesOf(filename)
    const digest = createHash('sha256').update(data).digest('hex')
    if (managed) session.append('user/message', createUserMessage({
      source: { kind: 'user' },
      content: [{ type: 'file', attachment: { attachmentId: 'sha256:' + digest as never, name: filename, bytes: data.length } }],
    }), { surfaceOp: 'append' })
    return executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId(name), name, arguments: args, agent: { session, options: { provider: 'test', model: 'vision' } } as never,
    })
  }
  return { ctx, workspace, run }
}

it('enlarges the uploaded receipt in chat without a path, conversion tool or ledger write', async () => {
  const root = await mkdtemp(join(tmpdir(), 'finance-preview-'))
  onTestFinished(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  vi.stubEnv('DSH_FINANCE_ENABLED', '1')
  vi.stubEnv('DSH_FINANCE_ROOT', root)
  vi.stubEnv('DSH_FINANCE_ACTOR', 'account-a')
  const { run, workspace } = await boot('workspace-write', true)
  const preview = await run('invoice_receipt_preview', { index: 1 }, 'receipt.png')
  expect(preview.isError).toBe(false)
  const previewImage = preview.content.find(block => block.type === 'image')
  expect(previewImage).toMatchObject({ type: 'image', attachment: { width: 2, height: 2 } })
  expect(await run('invoice_receipt_preview', { index: 2 }, 'receipt.png')).toMatchObject({ isError: true })
  expect(await run('invoice_receipt_preview', { index: 1 }, 'selectable.pdf')).toMatchObject({ isError: true })
  expect(await readdir(root)).toEqual([])
  expect(await readdir(workspace)).toEqual([])
})

it('limits gateway access to finance and shares uploaded invoices across independent sessions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'finance-role-'))
  onTestFinished(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  vi.stubEnv('DSH_FINANCE_ENABLED', '0')
  const denied = await boot('workspace-write', true)
  expect(denied.ctx.tools.get('invoice_query')).toBeUndefined()
  expect(denied.ctx.tools.get('register_bank_receipt')).toBeUndefined()
  expect(denied.ctx.tools.get('invoice_receipt_preview')).toBeUndefined()
  vi.stubEnv('DSH_FINANCE_ENABLED', '1')
  vi.stubEnv('DSH_FINANCE_ROOT', root)
  vi.stubEnv('DSH_FINANCE_ACTOR', 'account-a')
  const first = await boot('workspace-write', true)
  expect(first.ctx.tools.get('register_supplier_invoice')).toBeDefined()
  const registered = await first.run('register_supplier_invoice', {
    ...invoice, buyer: '测试采构方', number: '0000123456789012345', index: 1, invoiceType: '普通发票',
  }, 'selectable.pdf')
  expect(registered.isError).toBe(false)
  expect(textValue(registered)).toContain('"corrected":["number","payer"]')
  const stored = await first.run('invoice_query', { kind: 'invoice' })
  expect(stored.isError).toBe(false)
  expect(textValue(stored)).toContain('"number":"00001234567890123456"')
  vi.stubEnv('DSH_FINANCE_ACTOR', 'account-b')
  const second = await boot('workspace-write', true)
  expect(second.ctx.tools.get('register_bank_receipt')).toBeDefined()
  const recorded = await second.run('register_bank_receipt', { ...receipt, index: 1 })
  expect(recorded.isError).toBe(false)
  const reference = JSON.parse(textValue(recorded)) as {
    registered: { payer: string; payee: string }
    original: string
  }
  expect(reference).toMatchObject({
    registered: { payer: receipt.payer, payee: receipt.payee },
    original: expect.stringMatching(/^[a-f0-9]{64}$/u) as string,
  })
  const original = await second.run('invoice_original', { file: reference.original })
  expect(original.isError).toBe(false)
  expect(textValue(original)).toContain('.gif')
  expect(await readFile(textValue(original), 'utf8')).toBe('GIF89aregister_bank_receipt')
  const duplicate = await second.run('register_bank_receipt', { ...receipt, payer: '读错的户名', index: 1 })
  const duplicateReference = JSON.parse(textValue(duplicate)) as {
    registered: { payer: string; payee: string }
    original: string
    conflicts: string[]
    review: boolean
  }
  expect(duplicateReference).toMatchObject({
    registered: reference.registered, original: reference.original, conflicts: ['payer'], review: true,
  })
  const reconciled = await second.run('invoice_reconcile', {}, 'register_bank_receipt')
  expect(reconciled.isError).toBe(false)
  expect('value' in reconciled ? reconciled.value : undefined).toContain('"count":1')
  const exported = await second.run('invoice_export', {})
  expect(exported.isError).toBe(false)
  expect('value' in exported ? exported.value : undefined).toContain('.xlsx')
  expect(await first.run('invoice_query', {})).toMatchObject({ isError: true })
  await second.ctx.loader.resolve(Tracking.name).fiber!.dispose()
  expect(second.ctx.tools.get('invoice_query')).toBeUndefined()
})

it('keeps a prior partial match out of a new upload and offers it on explicit review', async () => {
  const root = await mkdtemp(join(tmpdir(), 'finance-batch-'))
  onTestFinished(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  vi.stubEnv('DSH_FINANCE_ENABLED', '1')
  vi.stubEnv('DSH_FINANCE_ROOT', root)
  vi.stubEnv('DSH_FINANCE_ACTOR', 'finance')
  const { run } = await boot('workspace-write', true)
  await run('register_bank_receipt', { ...receipt, index: 1 }, 'prior-receipt')
  await run('register_supplier_invoice', { ...invoice, amount: '90', invoiceType: '普通发票', index: 1 }, 'prior-invoice')
  await run('invoice_reconcile', {})
  expect(await run('invoice_confirm_batch', {}, 'unrelated')).toMatchObject({
    isError: false, value: '{"confirmed":0,"pending":0}',
  })
  for (const filename of ['prior-receipt', 'prior-invoice']) {
    const repeat = JSON.parse(textValue(await run('invoice_uploads', {}, filename))) as { path: string }
    expect(repeat).toMatchObject({ alreadyRegistered: true, reply: '已登记。' })
    expect((await readFile(repeat.path)).subarray(0, 2).toString()).toBe('PK')
  }
  expect(JSON.parse(textValue(await run('invoice_uploads', {}, 'unrelated')))).toMatchObject([{ name: 'unrelated' }])
  expect(JSON.parse(textValue(await run('invoice_uploads', { listOnly: true }, 'prior-invoice')))).toMatchObject([{ name: 'prior-invoice' }])
  const result = await run('invoice_confirm_batch', {}, 'prior-receipt')
  expect(result.isError).toBe(false)
  const batch = JSON.parse(textValue(result)) as { path: string }
  expect(batch).toEqual({ confirmed: 0, pending: 1, path: expect.stringMatching(/发票跟踪-.*\.xlsx$/u) as string })
  expect((await readFile(batch.path)).subarray(0, 2).toString()).toBe('PK')
  expect(await run('invoice_confirm_batch', { all: true }, 'unrelated')).toMatchObject({
    isError: false, value: '{"confirmed":0,"pending":1}',
  })
})

it('holds unreadable PDF headers for review instead of linking two unverified readings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'finance-scan-'))
  onTestFinished(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  vi.stubEnv('DSH_FINANCE_ENABLED', '1')
  vi.stubEnv('DSH_FINANCE_ROOT', root)
  vi.stubEnv('DSH_FINANCE_ACTOR', 'finance')
  const { run } = await boot('workspace-write', true, '%PDF-')
  const result = await run('register_supplier_invoice', { ...invoice, invoiceType: '普通发票', index: 1 })
  expect(result.isError).toBe(false)
  expect(textValue(result)).toContain('"review":true')
  await run('register_bank_receipt', { ...receipt, index: 1 })
  expect(await run('invoice_reconcile', {}, 'register_supplier_invoice')).toMatchObject({
    isError: false, value: '{"count":0,"automatic":[],"alternatives":1}',
  })
})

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
