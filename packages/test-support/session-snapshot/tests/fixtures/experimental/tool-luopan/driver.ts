#!/usr/bin/env node
/**
 * Test driver: boot the tool-luopan Loader composition against a freshly
 * seeded miniature `compass.db`, execute one real `luopan_events` call
 * through the registry, and persist the observed model-visible surface to
 * `./luopan-loader-report.json` for the package spec's inspect step.
 *
 * The database is built here rather than committed as a binary fixture: the
 * two table definitions are copied from the luopan collector's
 * `db/schema.sql`, so the seed stays reviewable next to the rows it inserts.
 */

import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { boot, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { ToolCallId } from '@deepseek-ai/dsh-llm'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('tool-luopan driver requires a config path')

const SCHEMA = `
CREATE TABLE products_snapshot (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id           TEXT    NOT NULL,
    scope_key        TEXT    NOT NULL,
    rank             INTEGER NOT NULL,
    product_id       TEXT    NOT NULL,
    product_title    TEXT,
    shop_info        TEXT    DEFAULT '',
    product_url      TEXT,
    image            TEXT    DEFAULT '',
    price_range      TEXT,
    pay_amount       TEXT,
    clicks           TEXT,
    conversion_rate  TEXT,
    card_order_count TEXT,
    captured_at      TEXT    NOT NULL,
    industry_name    TEXT    DEFAULT '',
    category_name    TEXT    DEFAULT '',
    category_l3_name TEXT    DEFAULT '',
    leaf_category_name TEXT  DEFAULT '',
    UNIQUE (run_id, scope_key, product_id)
);
CREATE INDEX idx_snapshot_run ON products_snapshot (run_id, scope_key);
CREATE TABLE ranking_event (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id         TEXT    NOT NULL,
    scope_key      TEXT    NOT NULL,
    event_type     TEXT    NOT NULL,
    product_id     TEXT    NOT NULL,
    product_title  TEXT,
    shop_info      TEXT    DEFAULT '',
    product_url    TEXT,
    rank_current   INTEGER,
    rank_previous  INTEGER,
    rank_delta     INTEGER,
    image          TEXT    DEFAULT '',
    pay_amount     TEXT    DEFAULT '',
    price          TEXT    DEFAULT '',
    created_at     TEXT    NOT NULL,
    notified       INTEGER NOT NULL DEFAULT 0,
    industry_name  TEXT    DEFAULT '',
    category_name  TEXT    DEFAULT '',
    category_l3_name TEXT  DEFAULT '',
    leaf_category_name TEXT DEFAULT '',
    UNIQUE (run_id, scope_key, event_type, product_id)
);
`

const RUN_LATEST = '2026-07-08T08:17:41.369639+00:00'
const RUN_EARLIER = '2026-07-06T00:30:00+00:00'

const root = mkdtempSync(join(tmpdir(), 'luopan-loader-db-'))
const dbPath = join(root, 'compass.db')
const seed = new DatabaseSync(dbPath)
try {
  seed.exec(SCHEMA)
  const events = seed.prepare(
    'INSERT INTO ranking_event (run_id, scope_key, event_type, product_id, product_title,'
    + ' shop_info, product_url, rank_current, rank_previous, rank_delta, image, pay_amount, price,'
    + ' created_at, industry_name, category_name, category_l3_name, leaf_category_name)'
    + ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
  events.run(RUN_LATEST, 'video_acc_面罩', 'RANK_UP_150', '3829057741566116251', '冰丝防晒面罩',
    '型麦旗舰店', 'https://haohuo.example/p/1', 10, 200, 190, '', '2500~5000', '¥99',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '面罩')
  events.run(RUN_LATEST, 'video_acc_面罩', 'NEW_ENTRY', '3829867482412351868', '民族风流苏披肩',
    '', 'https://haohuo.example/p/4', 199, null, null, '', '750~1000', '¥298',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '丝巾/披肩/头巾')
  events.run(RUN_EARLIER, 'video_acc_面罩', 'RANK_UP_50', '3829057741566116251', '冰丝防晒面罩',
    '', 'https://haohuo.example/p/1', 120, 180, 60, '', '', '¥99',
    RUN_EARLIER, '服饰内衣', '服装', '服装配饰', '面罩')
  const snapshots = seed.prepare(
    'INSERT INTO products_snapshot (run_id, scope_key, rank, product_id, product_title, captured_at,'
    + ' industry_name, category_name, category_l3_name, leaf_category_name)'
    + ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
  snapshots.run(RUN_EARLIER, 'video_acc_面罩', 120, '3829057741566116251', '冰丝防晒面罩',
    RUN_EARLIER, '服饰内衣', '服装', '服装配饰', '面罩')
  snapshots.run(RUN_LATEST, 'video_acc_面罩', 10, '3829057741566116251', '冰丝防晒面罩',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '面罩')
} finally {
  seed.close()
}
process.env.LUOPAN_TEST_DB_PATH = dbPath

const ctx = await boot('tool-luopan-loader-smoke', resolveConfigPath(configPath, undefined))
try {
  const schemas = ctx.tools.schemas()
  const eventsSchema = schemas.find(tool => tool.name === 'luopan_events')
  if (eventsSchema === undefined) throw new Error('luopan_events tool not registered by the composition')
  const assembly = await ctx.systemPrompt.assemble()

  const result = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-luopan-events'),
    name: 'luopan_events',
    arguments: { withImages: true },
  })
  const value = result.isError ? undefined : result.value as {
    runId: string
    label: string
    total: number
    images: unknown[]
    events: Array<{ title: string }>
  }

  const trend = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-luopan-product'),
    name: 'luopan_product',
    arguments: { productId: '3829057741566116251' },
  })

  await writeFile('./luopan-loader-report.json', JSON.stringify({
    toolNames: schemas.map(tool => tool.name).filter(name => name.startsWith('luopan_')).sort(),
    schemaHasWithImages: Object.hasOwn(eventsSchema.parameters.properties as object, 'withImages'),
    schemaRequired: (eventsSchema.parameters as { required?: string[] }).required ?? [],
    toolsInAssembly: assembly.tools.map(tool => tool.name).filter(name => name.startsWith('luopan_')).sort(),
    isError: result.isError,
    errorText: result.isError ? result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join('') : '',
    runId: value?.runId ?? '',
    label: value?.label ?? '',
    total: value?.total ?? -1,
    imageCount: value?.images.length ?? -1,
    firstEventTitle: value?.events[0]?.title ?? '',
    renderedText: result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join(''),
    trendIsError: trend.isError,
    trendText: trend.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join(''),
  }))
} finally {
  await ctx.fiber.dispose()
  rmSync(root, { recursive: true, force: true })
}
