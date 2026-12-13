/**
 * Tenant inspiration-template counts: the dispatch decision, the file Baoluo
 * Console reads, and history backfill that refuses to guess.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { image2BuiltinInspiration } from '../src/inspiration-builtins.ts'
import {
  IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE,
  IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE,
  backfillInspirationTemplateUsage,
  inspirationDispatchUse,
  inspirationSnapshotWasDispatched,
  jsonStorageRoot,
  recordInspirationTemplateUse,
} from '../src/inspiration-usage.ts'
import type { InspirationUsageHistoryJob, InspirationUsageSlotProbe } from '../src/inspiration-usage.ts'
import { parseImage2InspirationUse } from '../src/spec.ts'

const clock = (stamp: string) => () => stamp
const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function directory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-image2-inspiration-'))
  roots.push(root)
  return root
}

function slot(over: Partial<InspirationUsageSlotProbe> = {}): InspirationUsageSlotProbe {
  return { status: 'failed', attempt: 0, ...over }
}

function job(over: Partial<InspirationUsageHistoryJob> = {}): InspirationUsageHistoryJob {
  return {
    prompt: '用这张商品图生成一张可上架的电商详情长图，从上到下分四屏：首屏主视觉、三项核心卖点、产品细节特写、使用场景，四屏各有独立标题和配图。',
    snapshot: { slots: [slot({ status: 'succeeded', attempt: 1 })] },
    ...over,
  }
}

describe('inspirationDispatchUse', () => {
  const template = { id: 'tpl-ecommerce', origin: 'builtin' as const, name: '电商详情页' }

  it('counts one dispatched generate and ignores preview, retry, and an unsent generate', () => {
    expect(inspirationDispatchUse({ kind: 'generate', dispatched: true, template })).toEqual({
      id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页',
    })
    expect(inspirationDispatchUse({ kind: 'generate', dispatched: true, template: { id: 's', origin: 'saved' } }))
      .toEqual({ id: 's', origin: 'saved', name: '' })
    expect(inspirationDispatchUse({ kind: 'preview', dispatched: true, template })).toBeUndefined()
    expect(inspirationDispatchUse({ kind: 'retry-slot', dispatched: true, template })).toBeUndefined()
    expect(inspirationDispatchUse({ kind: 'generate', dispatched: false, template })).toBeUndefined()
    expect(inspirationDispatchUse({ kind: 'generate', dispatched: true })).toBeUndefined()
  })
})

describe('inspirationSnapshotWasDispatched', () => {
  it('treats a quota refusal as not sent and any other checkpoint as sent', () => {
    const legacy = '今日额度已用完（gpt-image-2.5 每天 1 张），明天重置后可继续生成'
    const current = '生成失败：服务商报错，请稍后再试'
    expect(current).not.toMatch(/\d/)
    expect(current).not.toContain('额度')
    expect(inspirationSnapshotWasDispatched({ slots: [] })).toBe(false)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ error: legacy })] })).toBe(false)
    expect(inspirationSnapshotWasDispatched({ slots: [{ status: 'failed', error: legacy }] })).toBe(false)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ error: '今日额度不足：还剩 1 张' })] })).toBe(false)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ error: current, errorSource: 'quota' })] })).toBe(false)
    expect(inspirationSnapshotWasDispatched({
      slots: [slot({ error: current, errorSource: 'quota' })],
      referenceModels: [{ status: 'failed', error: current, errorSource: 'quota' }],
    })).toBe(false)
    expect(inspirationSnapshotWasDispatched({ slots: [slot()] })).toBe(false)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ status: 'generating' })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ attempt: 2 })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ image: { attachmentId: 'a' } })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ taskId: 'task-1' })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ errorSource: 'vendor', error: 'boom' })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ errorSource: 'vendor', error: current })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ errorSource: 'local', error: current })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ error: current })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ error: 'vendor exploded' })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({ slots: [slot({ errorSource: 'vendor', error: legacy })] })).toBe(true)
    expect(inspirationSnapshotWasDispatched({
      slots: [slot({ error: legacy })],
      referenceModels: [{ status: 'generating' }],
    })).toBe(true)
    expect(inspirationSnapshotWasDispatched({
      slots: [slot({ status: 'succeeded', attempt: 1 })],
    })).toBe(true)
  })
})

describe('jsonStorageRoot', () => {
  it('reads the json backend directory and fails loud when it is missing', () => {
    expect(jsonStorageRoot({ backend: { get: () => ({ root: '/data/storages' }) } })).toBe('/data/storages')
    expect(() => jsonStorageRoot(undefined)).toThrow('image2: inspiration template usage requires storage')
    expect(() => jsonStorageRoot({ backend: { get: () => { throw new Error('missing') } } }))
      .toThrow('image2: inspiration template usage requires the json storage backend')
    expect(() => jsonStorageRoot({ backend: { get: () => ({}) } }))
      .toThrow('image2: json storage backend has no directory root')
    expect(() => jsonStorageRoot({ backend: { get: () => ({ root: '' }) } }))
      .toThrow('image2: json storage backend has no directory root')
  })
})

describe('parseImage2InspirationUse', () => {
  it('keeps a known name and drops an empty one', () => {
    expect(parseImage2InspirationUse({ id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页' })).toEqual({
      id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页',
    })
    expect(parseImage2InspirationUse({ id: 's1', origin: 'saved' })).toEqual({ id: 's1', origin: 'saved' })
    expect(parseImage2InspirationUse({ id: 's1', origin: 'saved', name: '' })).toEqual({ id: 's1', origin: 'saved' })
  })

  it('rejects a template the wire cannot name', () => {
    expect(() => parseImage2InspirationUse({ id: 'x', origin: 'nope' as 'builtin' }))
      .toThrow('image2: inspiration template is invalid')
    expect(() => parseImage2InspirationUse({ id: '', origin: 'builtin' }))
      .toThrow('image2: inspiration template is invalid')
  })
})

describe('image2BuiltinInspiration', () => {
  it('refuses an id this build does not ship', () => {
    expect(image2BuiltinInspiration('tpl-ecommerce').name).toBe('电商详情页')
    expect(() => image2BuiltinInspiration('tpl-not-a-card')).toThrow('image2: unknown builtin inspiration template tpl-not-a-card')
  })
})

describe('recordInspirationTemplateUse', () => {
  it('increments once per call, keeps origins apart, and does not invent a name', async () => {
    const dir = await directory()
    const first = await recordInspirationTemplateUse(dir, {
      id: 'tpl-night-flash', origin: 'builtin', name: '夜间直闪人像',
    }, clock('2026-11-06T00:00:00.000Z'))
    expect(first).toEqual({
      version: 1,
      entries: [{
        id: 'tpl-night-flash', origin: 'builtin', name: '夜间直闪人像', count: 1,
        updatedAt: '2026-11-06T00:00:00.000Z',
      }],
    })
    const second = await recordInspirationTemplateUse(dir, {
      id: 'tpl-night-flash', origin: 'builtin', name: '',
    }, clock('2026-11-06T00:00:01.000Z'))
    expect(second.entries[0]).toMatchObject({ name: '夜间直闪人像', count: 2, updatedAt: '2026-11-06T00:00:01.000Z' })
    const renamed = await recordInspirationTemplateUse(dir, {
      id: 'tpl-night-flash', origin: 'builtin', name: '夜间直闪',
    }, clock('2026-11-06T00:00:02.000Z'))
    expect(renamed.entries[0]?.name).toBe('夜间直闪')
    const both = await recordInspirationTemplateUse(dir, {
      id: 'tpl-night-flash', origin: 'saved', name: '',
    }, clock('2026-11-06T00:00:03.000Z'))
    expect(both.entries.map(entry => entry.origin)).toEqual(['builtin', 'saved'])
    expect(both.entries[1]).toMatchObject({ id: 'tpl-night-flash', origin: 'saved', name: '', count: 1 })
    const text = await readFile(join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE), 'utf8')
    expect(text.endsWith('\n')).toBe(true)
    expect(text).toContain('\n  "version": 1')
    expect(JSON.parse(text)).toEqual(both)
  })

  it('sorts entries by origin then id and serializes concurrent increments', async () => {
    const dir = await directory()
    const now = clock('2026-11-06T01:00:00.000Z')
    await recordInspirationTemplateUse(dir, { id: 'tpl-b', origin: 'saved', name: 'B' }, now)
    await recordInspirationTemplateUse(dir, { id: 'tpl-a', origin: 'builtin', name: 'A' }, now)
    const raced = await Promise.all([
      recordInspirationTemplateUse(dir, { id: 'tpl-a', origin: 'builtin', name: 'A' }, now),
      recordInspirationTemplateUse(dir, { id: 'tpl-a', origin: 'builtin', name: 'A' }, now),
    ])
    expect(raced).toHaveLength(2)
    const text = await readFile(join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE), 'utf8')
    const parsed = JSON.parse(text) as { entries: { id: string; origin: string; count: number }[] }
    expect(parsed.entries.map(entry => `${entry.origin}:${entry.id}:${String(entry.count)}`)).toEqual([
      'builtin:tpl-a:3',
      'saved:tpl-b:1',
    ])
  })

  it('stamps the current instant when no clock is injected', async () => {
    const dir = await directory()
    const file = await recordInspirationTemplateUse(dir, { id: 'tpl-a', origin: 'builtin', name: 'A' })
    expect(file.entries[0]?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u)
  })

  it('refuses a file that is not the version 1 document', async () => {
    const dir = await directory()
    const path = join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE)
    await writeFile(path, '{', 'utf8')
    await expect(recordInspirationTemplateUse(dir, { id: 'tpl-a', origin: 'builtin', name: 'A' }))
      .rejects.toThrow('image2: image_inspiration_template_usage.json is not valid JSON')
    await writeFile(path, '{"version":2,"entries":[]}\n', 'utf8')
    await expect(recordInspirationTemplateUse(dir, { id: 'tpl-a', origin: 'builtin', name: 'A' }))
      .rejects.toThrow('image2: image_inspiration_template_usage.json does not match version 1')
    await writeFile(path, JSON.stringify({
      version: 1,
      entries: [{ id: 'tpl-a', origin: 'builtin', name: 'A', count: 0, updatedAt: '2026-11-06T00:00:00.000Z', extra: true }],
    }), 'utf8')
    await expect(recordInspirationTemplateUse(dir, { id: 'tpl-a', origin: 'builtin', name: 'A' }))
      .rejects.toThrow('image2: image_inspiration_template_usage.json does not match version 1')
  })

  it('refuses a usage path that is not a readable file', async () => {
    const dir = await directory()
    await mkdir(join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE))
    await expect(recordInspirationTemplateUse(dir, { id: 'tpl-a', origin: 'builtin', name: 'A' })).rejects.toThrow()
  })
})

describe('backfillInspirationTemplateUsage', () => {
  const saved = [{ id: 'saved-1', name: '我的棚拍', prompt: '我的棚拍提示词' }]

  it('counts identifiable dispatched rows and skips the rest without guessing', async () => {
    const dir = await directory()
    const ecommerce = '用这张商品图生成一张可上架的电商详情长图，从上到下分四屏：首屏主视觉、三项核心卖点、产品细节特写、使用场景，四屏各有独立标题和配图。'
    const report = await backfillInspirationTemplateUsage({
      directory: dir,
      saved,
      now: clock('2026-11-06T02:00:00.000Z'),
      jobs: [
        job({ prompt: ecommerce }),
        job({ prompt: '改过的提示词' }),
        job({ prompt: ecommerce, snapshot: { slots: [slot({ error: '今日额度已用完' })] } }),
        job({ prompt: '我的棚拍提示词' }),
        job({
          prompt: '别的文字',
          inspiration: { id: 'saved-9', origin: 'saved', name: '旧名称' },
        }),
        job({ prompt: ecommerce, inspiration: { id: 'saved-9', origin: 'saved' } }),
        job({ prompt: '' }),
      ],
    })
    expect(report).toEqual({ ran: true, counted: 4, skippedUnidentified: 2, skippedNotDispatched: 1 })
    const text = await readFile(join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE), 'utf8')
    expect(JSON.parse(text)).toEqual({
      version: 1,
      entries: [
        {
          id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页', count: 1,
          updatedAt: '2026-11-06T02:00:00.000Z',
        },
        {
          id: 'saved-1', origin: 'saved', name: '我的棚拍', count: 1,
          updatedAt: '2026-11-06T02:00:00.000Z',
        },
        {
          id: 'saved-9', origin: 'saved', name: '旧名称', count: 2,
          updatedAt: '2026-11-06T02:00:00.000Z',
        },
      ],
    })
    const marker = await readFile(join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE), 'utf8')
    expect(JSON.parse(marker)).toEqual({ version: 1 })
  })

  it('skips a prompt shared by a built-in and a saved template', async () => {
    const dir = await directory()
    const prompt = '用这张商品图生成一张可上架的电商详情长图，从上到下分四屏：首屏主视觉、三项核心卖点、产品细节特写、使用场景，四屏各有独立标题和配图。'
    const report = await backfillInspirationTemplateUsage({
      directory: dir,
      saved: [{ id: 'saved-same', name: '同词', prompt }],
      jobs: [job({ prompt })],
      now: clock('2026-11-06T03:00:00.000Z'),
    })
    expect(report).toEqual({ ran: true, counted: 0, skippedUnidentified: 1, skippedNotDispatched: 0 })
    const parsed = JSON.parse(await readFile(join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE), 'utf8')) as {
      entries: unknown[]
    }
    expect(parsed.entries).toEqual([])
  })

  it('does not scan again after the marker exists, then still accepts a live increment', async () => {
    const dir = await directory()
    await backfillInspirationTemplateUsage({
      directory: dir,
      saved,
      jobs: [job()],
      now: clock('2026-11-06T04:00:00.000Z'),
    })
    const again = await backfillInspirationTemplateUsage({
      directory: dir,
      saved,
      jobs: [job(), job({ prompt: '我的棚拍提示词' })],
    })
    expect(again).toEqual({ ran: false, counted: 0, skippedUnidentified: 0, skippedNotDispatched: 0 })
    const live = await recordInspirationTemplateUse(dir, {
      id: 'tpl-ecommerce', origin: 'builtin', name: '',
    }, clock('2026-11-06T04:00:01.000Z'))
    expect(live.entries).toEqual([{
      id: 'tpl-ecommerce', origin: 'builtin', name: '电商详情页', count: 2,
      updatedAt: '2026-11-06T04:00:01.000Z',
    }])
  })

  it('uses the current instant when no clock is injected', async () => {
    const dir = await directory()
    const report = await backfillInspirationTemplateUsage({
      directory: dir,
      saved: [],
      jobs: [job()],
    })
    expect(report.ran).toBe(true)
    expect(report.counted).toBe(1)
    const parsed = JSON.parse(await readFile(join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE), 'utf8')) as {
      entries: { updatedAt: string }[]
    }
    expect(parsed.entries[0]?.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/u)
  })

  it('refuses a backfill marker that is not version 1', async () => {
    const dir = await directory()
    const marker = join(dir, IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE)
    await writeFile(marker, '{', 'utf8')
    await expect(backfillInspirationTemplateUsage({ directory: dir, saved: [], jobs: [] }))
      .rejects.toThrow('image2: image_inspiration_template_usage.backfill.json is not valid JSON')
    await writeFile(marker, '{"version":2}\n', 'utf8')
    await expect(backfillInspirationTemplateUsage({ directory: dir, saved: [], jobs: [] }))
      .rejects.toThrow('image2: image_inspiration_template_usage.backfill.json does not match version 1')
  })
})
