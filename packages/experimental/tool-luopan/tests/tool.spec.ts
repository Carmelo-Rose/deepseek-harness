import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import * as ToolPlugin from '@deepseek-ai/dsh-experimental-tool-luopan'
import { PRODUCT_CLIMBER, RUN_LATEST, RUN_SNAPSHOT_ONLY, seedCompassDatabase } from './fixture.ts'

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

let dir: string
let dbPath: string
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tool-luopan-tool-'))
  dbPath = join(dir, 'compass.db')
  seedCompassDatabase(dbPath)
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE report_delivery (
      batch_id TEXT PRIMARY KEY, lane TEXT, run_id TEXT, beijing_time TEXT,
      event_count INTEGER, summary_json TEXT, dsh_status TEXT, dsh_report_id TEXT,
      dsh_session_id TEXT, dsh_url TEXT, wecom_status TEXT
    );
    CREATE TABLE report_delivery_run (batch_id TEXT, run_id TEXT);
    CREATE TABLE report_delivery_event (batch_id TEXT, event_id INTEGER);
    INSERT INTO report_delivery VALUES ('batch-1', 'acc', '${RUN_LATEST}', '${RUN_LATEST}', 1, '{"scope_prefix":"video_acc"}', 'published', '1', 's1', '', 'sent');
    INSERT INTO report_delivery_run VALUES ('batch-1', '${RUN_LATEST}');
    INSERT INTO report_delivery_event VALUES ('batch-1', 1);
  `)
  db.close()
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

beforeEach(async () => {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  fiber = await ctx.plugin(ToolPlugin, { dbPath, allowedScopePrefixes: ['video', 'card_order', 'zzz'] })
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await fiber.dispose()
})

/** Run one registered tool and return its execution-local outcome. */
async function call(name: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
  return executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId(`spec-${name}`),
    name,
    arguments: args,
  })
}

/** Concatenate the text blocks of one tool result. */
function text(result: ToolExecutionResult): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

describe('registration', () => {
  it('registers the four board tools', () => {
    expect(ctx.tools.schemas().map(schema => schema.name)).toEqual(
      expect.arrayContaining(['luopan_runs', 'luopan_events', 'luopan_board', 'luopan_product']),
    )
  })

  it('lets every read-only board tool join a parallel group', () => {
    for (const name of ['luopan_runs', 'luopan_events', 'luopan_board', 'luopan_product']) {
      expect(ctx.tools.get(name)?.isConcurrencySafe?.({})).toBe(true)
    }
  })

  it('unregisters them when the owning fiber is disposed', async () => {
    await fiber.dispose()
    expect(ctx.tools.schemas().map(schema => schema.name)).not.toContain('luopan_events')
    fiber = await ctx.plugin(ToolPlugin, { dbPath })
  })

  it('closes an opened connection on disposal', async () => {
    expect((await call('luopan_runs', {})).isError).toBe(false)
    await fiber.dispose()
    fiber = await ctx.plugin(ToolPlugin, { dbPath })
    expect((await call('luopan_runs', {})).isError).toBe(false)
  })
})

describe('resolveConfig', () => {
  it('applies every default', () => {
    expect(ToolPlugin.resolveConfig({})).toMatchObject({
      defaultScopePrefix: 'video',
      runsLimit: 10,
      eventsLimit: 50,
      boardLimit: 30,
      productLimit: 5,
      productPoints: 60,
      maxImages: 24,
      maxImageBytes: 2_097_152,
      imageTimeoutMs: 15_000,
      attachImages: 'auto',
      busyTimeoutMs: 10_000,
    })
  })

  it('refuses an attachImages value outside the enum', () => {
    expect(() => ToolPlugin.resolveConfig({ attachImages: 'sometimes' }))
      .toThrow("attachImages must be 'auto', 'always', or 'never'")
  })

  it('refuses empty allowedScopePrefixes entries or an out-of-scope defaultScopePrefix', () => {
    expect(() => ToolPlugin.resolveConfig({ allowedScopePrefixes: [''] }))
      .toThrow('allowedScopePrefixes cannot contain empty prefixes')
    expect(() => ToolPlugin.resolveConfig({ allowedScopePrefixes: ['video_acc'], defaultScopePrefix: 'card_order' }))
      .toThrow('defaultScopePrefix must be within allowedScopePrefixes')
    expect(ToolPlugin.resolveConfig({ allowedScopePrefixes: [] }).allowedScopePrefixes).toEqual([])
  })
})

describe('resolveBoardRange', () => {
  it('reads the whole board when the call names no slice', () => {
    expect(ToolPlugin.resolveBoardRange({})).toEqual({ kind: 'range' })
  })

  it('keeps whichever end of an absolute window the call named', () => {
    expect(ToolPlugin.resolveBoardRange({ rankFrom: 50, rankTo: 100 }))
      .toEqual({ kind: 'range', rankFrom: 50, rankTo: 100 })
    expect(ToolPlugin.resolveBoardRange({ rankFrom: 50 })).toEqual({ kind: 'range', rankFrom: 50 })
    expect(ToolPlugin.resolveBoardRange({ rankTo: 100 })).toEqual({ kind: 'range', rankTo: 100 })
  })

  it('reads a tail as a row count', () => {
    expect(ToolPlugin.resolveBoardRange({ tail: 2 })).toEqual({ kind: 'tail', tail: 2 })
  })

  it('refuses a tail and an absolute window at once', () => {
    expect(() => ToolPlugin.resolveBoardRange({ tail: 2, rankFrom: 1 })).toThrow('只能提供一种')
    expect(() => ToolPlugin.resolveBoardRange({ tail: 2, rankTo: 9 })).toThrow('只能提供一种')
  })

  it('refuses a tail outside the fixed result bound', () => {
    expect(() => ToolPlugin.resolveBoardRange({ tail: 0 }))
      .toThrow('tail must be an integer between 1 and 200')
    expect(() => ToolPlugin.resolveBoardRange({ tail: 1.5 })).toThrow('tail must be an integer')
  })

  it('refuses a rank that is not a position', () => {
    expect(() => ToolPlugin.resolveBoardRange({ rankFrom: 0 })).toThrow('rankFrom must be a positive integer')
    expect(() => ToolPlugin.resolveBoardRange({ rankTo: -1 })).toThrow('rankTo must be a positive integer')
  })

  it('refuses a window that starts after it ends', () => {
    expect(() => ToolPlugin.resolveBoardRange({ rankFrom: 100, rankTo: 50 }))
      .toThrow('rankFrom 100 大于 rankTo 50')
  })
})

describe('luopan_runs', () => {
  it('lists the newest rounds under the configured prefix', async () => {
    const result = await call('luopan_runs', {})
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('2026-07-08 16:17 北京时间 · 6 条异动')
    expect(result.value).toMatchObject({ scopePrefix: 'video' })
  })

  it('reads another prefix when the call names one', async () => {
    expect(text(await call('luopan_runs', { scopePrefix: 'card_order', limit: 5 }))).toContain('card_order_智能家居')
  })

  it('refuses a limit outside the fixed result bound', async () => {
    const result = await call('luopan_runs', { limit: 0 })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('limit must be an integer between 1 and 200')
  })
})

describe('luopan_events', () => {
  it('reads the newest round when the call names none', async () => {
    const result = await call('luopan_events', {})
    expect(result.value).toMatchObject({ runId: RUN_LATEST, label: '2026-07-08 16:17', total: 6 })
    expect(text(result)).toContain('🚀 升150+（1 条）')
    expect(text(result)).toContain('冰丝防晒面罩')
  })

  it('filters by category and event type', async () => {
    const result = await call('luopan_events', { category: '帽子', eventType: 'NEW_ENTRY' })
    expect(text(result)).toContain('类目含「帽子」，类型 新进榜')
    expect(text(result)).toContain('空顶遮阳帽')
  })

  it('reports the events a truncated page left out', async () => {
    expect(text(await call('luopan_events', { limit: 1 }))).toContain('共 6 条，本次返回前 1 条')
  })

  it('reads an explicitly named round', async () => {
    const result = await call('luopan_events', { runId: RUN_LATEST, scopePrefix: 'video_acc_帽子' })
    expect(result.value).toMatchObject({ total: 2 })
  })

  it('explains that a prefix has no round at all', async () => {
    const result = await call('luopan_events', { scopePrefix: 'zzz' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('没有任何采集轮次')
  })

  it('attaches product images and makes them visible to an image route', async () => {
    ctx.provide('attachments', {
      saveImage: (input: { data: Uint8Array; mediaType: string; name?: string }) => Promise.resolve({
        attachmentId: `att-${input.name ?? ''}`,
        mediaType: input.mediaType,
        bytes: input.data.byteLength,
        width: 100,
        height: 100,
        name: input.name,
      }),
    } as never)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JPEG, { status: 200 }))))
    const result = await executeToolFixture(ctx, {
      signal: new AbortController().signal,
      callId: ToolCallId('spec-images'),
      name: 'luopan_events',
      arguments: { withImages: true },
    })
    expect(result.value).toMatchObject({ imagesVisibleToModel: false })
    expect(text(result)).toContain('张商品图见工具卡片')
    expect(result.content.some(block => block.type === 'image')).toBe(false)
    expect(result.meta).toMatchObject({
      list: { kind: 'events', runId: RUN_LATEST, rows: expect.any(Array) as unknown[] },
    })
  })

  it('stores card images without withImages, and keeps them off the model route', async () => {
    ctx.provide('attachments', {
      saveImage: (input: { data: Uint8Array; mediaType: string; name?: string }) => Promise.resolve({
        attachmentId: `att-${input.name ?? ''}`,
        mediaType: input.mediaType,
        bytes: input.data.byteLength,
        width: 100,
        height: 100,
        name: input.name,
      }),
    } as never)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JPEG, { status: 200 }))))
    const result = await call('luopan_events', { limit: 1 })
    expect(result.value).toMatchObject({ imagesVisibleToModel: false })
    expect((result.value as { images: unknown[] }).images).toHaveLength(1)
    expect(result.content.some(block => block.type === 'image')).toBe(false)
    expect(text(result)).toContain('张商品图见工具卡片')
  })

  it('downloads no image when the deployment turned attaching off', async () => {
    await fiber.dispose()
    fiber = await ctx.plugin(ToolPlugin, { dbPath, attachImages: 'never' })
    const fetchStub = vi.fn()
    vi.stubGlobal('fetch', fetchStub)
    const result = await call('luopan_events', { withImages: true })
    expect(result.value).toMatchObject({ images: [], imagesVisibleToModel: false })
    expect(fetchStub).not.toHaveBeenCalled()
  })

  it('emits image blocks when the deployment forces them', async () => {
    await fiber.dispose()
    ctx.provide('attachments', {
      saveImage: (input: { data: Uint8Array; mediaType: string; name?: string }) => Promise.resolve({
        attachmentId: 'att-1',
        mediaType: input.mediaType,
        bytes: input.data.byteLength,
        width: 100,
        height: 100,
        name: input.name,
      }),
    } as never)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JPEG, { status: 200 }))))
    fiber = await ctx.plugin(ToolPlugin, { dbPath, attachImages: 'always', maxImages: 1 })
    const result = await call('luopan_events', { withImages: true })
    expect(result.value).toMatchObject({ imagesVisibleToModel: true })
    expect(text(result)).toContain('张商品图见随后的图片块')
    expect(result.content.filter(block => block.type === 'image')).toHaveLength(1)
  })
})

describe('luopan_board', () => {
  it('reads the newest round that captured a board, not the newest round with events', async () => {
    const result = await call('luopan_board', {})
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ runId: RUN_SNAPSHOT_ONLY, total: 1 })
    expect(text(result)).toContain('快照独有商品')
    expect(result.meta).toMatchObject({ list: { kind: 'board', runId: RUN_SNAPSHOT_ONLY } })
  })

  it('answers the tail of one board without assuming it holds 200 ranks', async () => {
    const result = await call('luopan_board', { runId: RUN_LATEST, category: '面罩', tail: 2 })
    expect(text(result)).toContain('类目含「面罩」，榜尾 2 名')
    expect(text(result)).toContain('video_acc_面罩（本轮 5 个名次，最高 #199）')
    expect(text(result)).toContain('#80 ← #80 — 稳定款口罩')
    expect(text(result)).toContain('#199 ← — 新进 民族风流苏披肩')
  })

  it('carries the business bands of each row', async () => {
    const result = await call('luopan_board', { runId: RUN_LATEST, rankFrom: 10, rankTo: 10 })
    expect(text(result)).toContain('¥44.9-¥110｜支付 2500~5000｜点击 500~750｜商品卡 75~100')
  })

  it('reports the rows a truncated page left out', async () => {
    expect(text(await call('luopan_board', { runId: RUN_LATEST, limit: 1 })))
      .toContain('共 6 行，本次返回前 1 行')
  })

  it('refuses a limit outside the fixed result bound', async () => {
    const result = await call('luopan_board', { limit: 500 })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('limit must be an integer between 1 and 200')
  })

  it('refuses a tail and an absolute window at once', async () => {
    const result = await call('luopan_board', { tail: 2, rankFrom: 1 })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('只能提供一种')
  })

  it('explains that a prefix captured no board at all', async () => {
    const result = await call('luopan_board', { scopePrefix: 'zzz' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('没有任何榜单快照')
  })

  it('attaches an image for a row the caller asked for, skipping an oversized one', async () => {
    await fiber.dispose()
    ctx.provide('attachments', {
      saveImage: (input: { data: Uint8Array; mediaType: string; name?: string }) => Promise.resolve({
        attachmentId: 'att-board',
        mediaType: input.mediaType,
        bytes: input.data.byteLength,
        width: 100,
        height: 100,
        name: input.name,
      }),
    } as never)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JPEG, { status: 200 }))))
    fiber = await ctx.plugin(ToolPlugin, { dbPath, attachImages: 'always' })
    const result = await call('luopan_board', {
      runId: RUN_LATEST, category: '面罩', rankFrom: 55, rankTo: 70, withImages: true,
    })
    expect(result.value).toMatchObject({ imagesVisibleToModel: true })
    expect(text(result)).toContain('1 张商品图见随后的图片块')
    expect(result.content.filter(block => block.type === 'image')).toHaveLength(1)
  })
})

describe('luopan_product', () => {
  it('follows one product by id', async () => {
    const result = await call('luopan_product', { productId: PRODUCT_CLIMBER })
    expect(text(result)).toContain('冰丝防晒面罩')
    expect(text(result)).toContain('排名走势（4 条观测，旧→新）')
  })

  it('resolves a title substring', async () => {
    expect(text(await call('luopan_product', { title: '面罩' }))).toContain(`商品 ${PRODUCT_CLIMBER}`)
  })

  it('refuses both selectors at once', async () => {
    const result = await call('luopan_product', { productId: 'a', title: 'b' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('只能提供一个')
  })

  it('refuses neither selector', async () => {
    const result = await call('luopan_product', {})
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('必须提供 productId 或 title')
  })

  it('refuses a product limit outside the fixed result bound', async () => {
    const result = await call('luopan_product', { title: '面罩', limit: 99 })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('between 1 and 20')
  })
})

/** The generic card's content blocks, or undefined for any other card. */
function genericContent(view: { card: string; content?: unknown } | undefined): unknown {
  return view !== undefined && view.card === 'generic' ? view.content : undefined
}

describe('presentation', () => {
  it('titles the pending call with its salient input', () => {
    const definitions = ['luopan_runs', 'luopan_events', 'luopan_board', 'luopan_product']
      .map(name => ctx.tools.get(name))
    expect(definitions[0]?.presentCall?.({})).toMatchObject({ card: 'generic', title: '罗盘采集轮次', rawInput: 'video' })
    expect(definitions[1]?.presentCall?.({})).toMatchObject({ title: '罗盘榜单异动', rawInput: '最新一轮' })
    expect(definitions[1]?.presentCall?.({ runId: RUN_LATEST })).toMatchObject({ rawInput: RUN_LATEST })
    expect(definitions[2]?.presentCall?.({})).toMatchObject({ title: '罗盘榜单名次', rawInput: '最新一轮' })
    expect(definitions[2]?.presentCall?.({ category: '面罩' })).toMatchObject({ rawInput: '面罩' })
    expect(definitions[2]?.presentCall?.({ runId: RUN_LATEST })).toMatchObject({ rawInput: RUN_LATEST })
    expect(definitions[3]?.presentCall?.({ title: '面罩' })).toMatchObject({ title: '罗盘商品走势', rawInput: '面罩' })
    expect(definitions[3]?.presentCall?.({ productId: 'p1' })).toMatchObject({ rawInput: 'p1' })
  })

  it('repeats the board text and its images on the completed card', () => {
    const events = ctx.tools.get('luopan_events')
    const view = events?.presentResult?.({}, {
      content: [{ type: 'text', text: '板' }],
      meta: { images: [{ attachmentId: 'a', mediaType: 'image/jpeg', bytes: 1, width: 2, height: 3, name: 'n', productId: 'p' }] },
    } as never)
    expect(view).toMatchObject({ card: 'generic', title: '罗盘榜单异动' })
    expect(genericContent(view)).toHaveLength(2)
  })

  it('repeats the rank slice and its images on the completed board card', () => {
    const view = ctx.tools.get('luopan_board')?.presentResult?.({}, {
      content: [{ type: 'text', text: '榜' }],
      meta: { images: [{ attachmentId: 'a', mediaType: 'image/jpeg', bytes: 1, width: 2, height: 3, name: 'n', productId: 'p' }] },
    } as never)
    expect(view).toMatchObject({ card: 'generic', title: '罗盘榜单名次' })
    expect(genericContent(view)).toHaveLength(2)
  })

  it('shows an empty completed card when the result carried no images', () => {
    const events = ctx.tools.get('luopan_events')
    const view = events?.presentResult?.({}, { content: [] } as never)
    expect(genericContent(view)).toEqual([])
  })

  it('keeps the pending title on the other two completed cards', () => {
    expect(ctx.tools.get('luopan_runs')?.presentResult?.({}, { content: [] } as never))
      .toMatchObject({ card: 'generic', title: '罗盘采集轮次' })
    expect(ctx.tools.get('luopan_product')?.presentResult?.({}, { content: [] } as never))
      .toMatchObject({ card: 'generic', title: '罗盘商品走势' })
  })
})

describe('report-aware authorization', () => {
  const agent = { session: { id: SessionId('luopan-acc-2026-07-08') } } as never

  it('rejects reportId calls without luopanReportAccess or agent, empty report rounds, out-of-report rounds, and unauthorized scopes', async () => {
    expect((await call('luopan_runs', { reportId: '1' })).isError).toBe(true)
    expect((await call('luopan_runs', { scopePrefix: 'unlisted' })).isError).toBe(true)

    ctx.provide('luopanReportAccess', {
      resolve: async (_sid: unknown, reportId: string) => {
        if (reportId === 'empty') return { batchId: 'batch-1', runIds: [], scopePrefixes: ['video_acc'] }
        return { batchId: 'batch-1', runIds: [RUN_LATEST], scopePrefixes: ['video_acc'] }
      },
    })
    expect((await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-no-agent'), name: 'luopan_runs', arguments: { reportId: '1' },
    })).isError).toBe(true)
    expect((await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-empty'), name: 'luopan_runs', arguments: { reportId: 'empty' }, agent,
    })).isError).toBe(true)
    expect((await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-bad-run'), name: 'luopan_events', arguments: { reportId: '1', runId: RUN_SNAPSHOT_ONLY }, agent,
    })).isError).toBe(true)
    expect((await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-bad-scope'), name: 'luopan_events', arguments: { reportId: '1', scopePrefix: 'card_order' }, agent,
    })).isError).toBe(true)

    const runs = await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-runs'), name: 'luopan_runs', arguments: { reportId: '1' }, agent,
    })
    expect(runs.isError).toBe(false)

    const events = await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-events'), name: 'luopan_events',
      arguments: { reportId: '1', runId: RUN_LATEST, category: '面罩', eventType: 'RANK_UP_150' }, agent,
    })
    expect(events.isError).toBe(false)
    const eventsDefault = await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-events-default'), name: 'luopan_events',
      arguments: { reportId: '1' }, agent,
    })
    expect(eventsDefault.isError).toBe(false)

    const board = await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-board'), name: 'luopan_board', arguments: { reportId: '1' }, agent,
    })
    expect(board.isError).toBe(false)

    const product = await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId: ToolCallId('r-prod'), name: 'luopan_product',
      arguments: { reportId: '1', productId: PRODUCT_CLIMBER }, agent,
    })
    expect(product.isError).toBe(false)
  })
})
