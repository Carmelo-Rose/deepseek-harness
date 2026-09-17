/**
 * A miniature `compass.db` standing in for the 298 MB production database.
 *
 * The two table definitions are copied from the luopan collector's
 * `db/schema.sql`; the rows are hand-built to exercise every projection path:
 * two scope prefixes, all four event types plus an unknown one, a round with
 * more boards than the summary lists inline, and rows whose text, rank, and
 * image columns are NULL or non-numeric the way SQLite's column affinity
 * allows.
 */

import { DatabaseSync } from 'node:sqlite'

/** Newest round in the fixture, on the `video_acc` boards. */
export const RUN_LATEST = '2026-07-08T08:17:41.369639+00:00'
/** Middle round, spread over six `video_acc` boards. */
export const RUN_WIDE = '2026-07-07T08:00:00+00:00'
/** Oldest `video_acc` round. */
export const RUN_OLDEST = '2026-07-06T00:30:00+00:00'
/** A round on the retired `card_order` boards, excluded by the `video` prefix. */
export const RUN_CARD = '2026-07-05T00:00:00+00:00'
/**
 * The newest round overall, holding a board snapshot but no ranking event, so
 * the board tool's newest-round resolution cannot read `ranking_event`.
 */
export const RUN_SNAPSHOT_ONLY = '2026-07-09T00:00:00+00:00'

/** Product with a full rank trend across every round. */
export const PRODUCT_CLIMBER = '3829057741566116251'
/** Product that only ever appears as a new entry. */
export const PRODUCT_NEWCOMER = '3829867482412351868'
/** Product that holds the same rank on two successive 面罩 boards. */
export const PRODUCT_STAYER = '3877777777777777777'
/** Product that drops between the wide round and the latest 面罩 board. */
export const PRODUCT_DROPPER = '3888888888888888888'

/** CDN-style image URL whose suffix states 1000 bytes at 100x100. */
export const IMAGE_SMALL = 'https://cdn.example/obj/ecom-shop-material/jpeg_m_aaa_sx_1000_www100-100'
/** CDN-style image URL whose suffix states 9 MB, over any sensible budget. */
export const IMAGE_HUGE = 'https://cdn.example/obj/ecom-shop-material/jpeg_m_bbb_sx_9437184_www4000-4000'
/** Image URL with no size suffix, so its size is only known after downloading. */
export const IMAGE_UNSIZED = 'https://cdn.example/obj/ecom-shop-material/plain.jpg'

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

/** Column order of the `ranking_event` inserts below. */
const EVENT_INSERT = 'INSERT INTO ranking_event (run_id, scope_key, event_type, product_id, product_title,'
  + ' shop_info, product_url, rank_current, rank_previous, rank_delta, image, pay_amount, price,'
  + ' created_at, industry_name, category_name, category_l3_name, leaf_category_name)'
  + ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'

/** Column order of the `products_snapshot` inserts below. */
const SNAPSHOT_INSERT = 'INSERT INTO products_snapshot (run_id, scope_key, rank, product_id, product_title,'
  + ' shop_info, product_url, image, price_range, pay_amount, clicks, card_order_count,'
  + ' captured_at, industry_name, category_name, category_l3_name, leaf_category_name)'
  + ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'

type Value = string | number | null

const EVENTS: Value[][] = [
  // The latest round's board: one event of each known type, plus a row whose
  // type no push group covers and whose text and rank columns are all empty.
  [RUN_LATEST, 'video_acc_面罩', 'RANK_UP_150', PRODUCT_CLIMBER, '冰丝防晒面罩', '型麦旗舰店',
    'https://haohuo.example/p/1', 10, 200, 190, IMAGE_SMALL, '2500~5000', '¥99',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '面罩'],
  [RUN_LATEST, 'video_acc_帽子', 'RANK_UP_100', '3811111111111111111', '渔夫帽防晒', '',
    'https://haohuo.example/p/2', 43, 191, 148, IMAGE_HUGE, '750~1000', '¥39',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '帽子'],
  [RUN_LATEST, 'video_acc_面罩', 'RANK_UP_50', '3822222222222222222', '护颈防晒面罩', '',
    'https://haohuo.example/p/3', 80, 140, 60, IMAGE_UNSIZED, '', '¥19',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '面罩'],
  [RUN_LATEST, 'video_acc_面罩', 'NEW_ENTRY', PRODUCT_NEWCOMER, '民族风流苏披肩', '',
    'https://haohuo.example/p/4', 199, null, null, IMAGE_SMALL, '750~1000', '¥298',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '丝巾/披肩/头巾'],
  [RUN_LATEST, 'video_acc_帽子', 'NEW_ENTRY', '3833333333333333333', '空顶遮阳帽', '',
    '', 150, null, null, '', '', '',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '帽子'],
  [RUN_LATEST, 'video_acc_面罩', 'RANK_DOWN_50', '3844444444444444444', null, '',
    null, null, null, null, '', '', '',
    RUN_LATEST, '', '', '', ''],
  // A round spread over six boards, so the round summary has to truncate its board list.
  ...['a', 'b', 'c', 'd', 'e', 'f'].map((board, index): Value[] => [
    RUN_WIDE, `video_acc_${board}`, 'NEW_ENTRY', `39000000000000000${index}`, `宽榜商品${board}`, '',
    'https://haohuo.example/w', 100 + index, null, null, '', '', '',
    RUN_WIDE, '服饰内衣', '服装', '服装配饰', board,
  ]),
  [RUN_OLDEST, 'video_acc_面罩', 'RANK_UP_50', PRODUCT_CLIMBER, '冰丝防晒面罩', '',
    'https://haohuo.example/p/1', 120, 180, 60, '', '', '¥99',
    RUN_OLDEST, '服饰内衣', '服装', '服装配饰', '面罩'],
  // The retired product-card boards, which the default `video` prefix excludes.
  [RUN_CARD, 'card_order_智能家居_五金/工具', 'NEW_ENTRY', '3855555555555555555', '五金商品', '',
    'https://haohuo.example/c', 12, null, null, '', '', '',
    RUN_CARD, '智能家居', '五金/工具', '', ''],
]

// The latest round's `video_acc_面罩` board holds ranks 10, 55, 70, 80 and 199,
// so its row count (5) and its highest rank (199) disagree the way the
// production boards do: nothing may derive the tail of a board from its highest
// rank. The wide round of the same board holds a climber, a dropper, and a
// stayer so the latest read can fill previous rank, delta, and movement.
const SNAPSHOTS: Value[][] = [
  [RUN_OLDEST, 'video_acc_面罩', 120, PRODUCT_CLIMBER, '冰丝防晒面罩', '型麦旗舰店',
    'https://haohuo.example/p/1', IMAGE_SMALL, '¥89-¥99', '750~1000', '500~750', '50~75',
    RUN_OLDEST, '服饰内衣', '服装', '服装配饰', '面罩'],
  [RUN_WIDE, 'video_acc_面罩', 60, PRODUCT_CLIMBER, '冰丝防晒面罩', '型麦旗舰店',
    'https://haohuo.example/p/1', IMAGE_SMALL, '¥89-¥99', '1000~2500', '750~1000', '75~100',
    RUN_WIDE, '服饰内衣', '服装', '服装配饰', '面罩'],
  [RUN_WIDE, 'video_acc_面罩', 20, PRODUCT_DROPPER, '下滑款口罩', '',
    'https://haohuo.example/p/8', IMAGE_SMALL, '¥29-¥39', '500~750', '', '25~50',
    RUN_WIDE, '服饰内衣', '服装', '服装配饰', '面罩'],
  [RUN_WIDE, 'video_acc_面罩', 80, PRODUCT_STAYER, '稳定款口罩', '',
    'https://haohuo.example/p/7', IMAGE_SMALL, '¥15-¥25', '250~500', '', '25~50',
    RUN_WIDE, '服饰内衣', '服装', '服装配饰', '面罩'],
  [RUN_LATEST, 'video_acc_面罩', 10, PRODUCT_CLIMBER, '冰丝防晒面罩', '型麦旗舰店',
    'https://haohuo.example/p/1', IMAGE_SMALL, '¥44.9-¥110', '2500~5000', '500~750', '75~100',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '面罩'],
  // A snapshot row the collector wrote with every optional column NULL.
  [RUN_LATEST, 'video_acc_帽子', 88, PRODUCT_CLIMBER, null, null,
    null, null, null, null, null, null,
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '帽子'],
  // Mid-board row whose image is over any sensible budget, so a board that
  // attaches pictures has one candidate to skip before it finds a usable one.
  [RUN_LATEST, 'video_acc_面罩', 55, '3822222222222222222', '护颈冰丝袖套', '',
    'https://haohuo.example/p/3', IMAGE_HUGE, '¥19-¥29', '750~1000', '', '50~75',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '面罩'],
  [RUN_LATEST, 'video_acc_面罩', 70, PRODUCT_DROPPER, '下滑款口罩', '',
    'https://haohuo.example/p/8', IMAGE_SMALL, '¥29-¥39', '500~750', '', '25~50',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '面罩'],
  [RUN_LATEST, 'video_acc_面罩', 80, PRODUCT_STAYER, '稳定款口罩', '',
    'https://haohuo.example/p/7', IMAGE_SMALL, '¥15-¥25', '250~500', '', '25~50',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '面罩'],
  // The board's last row, and the one whose business columns are all blank.
  [RUN_LATEST, 'video_acc_面罩', 199, PRODUCT_NEWCOMER, '民族风流苏披肩', '',
    'https://haohuo.example/p/4', IMAGE_SMALL, '', '', '', '',
    RUN_LATEST, '服饰内衣', '服装', '服装配饰', '丝巾/披肩/头巾'],
  [RUN_SNAPSHOT_ONLY, 'video_acc_面罩', 1, '3866666666666666666', '快照独有商品', '',
    'https://haohuo.example/s', '', '¥9.9-¥19.9', '250~500', '100~250', '25~50',
    RUN_SNAPSHOT_ONLY, '服饰内衣', '服装', '服装配饰', '面罩'],
]

/**
 * Create and seed one fixture database.
 * @param path - filesystem path for the new database file.
 */
export function seedCompassDatabase(path: string): void {
  const db = new DatabaseSync(path)
  try {
    db.exec(SCHEMA)
    const events = db.prepare(EVENT_INSERT)
    for (const row of EVENTS) events.run(...row)
    const snapshots = db.prepare(SNAPSHOT_INSERT)
    for (const row of SNAPSHOTS) snapshots.run(...row)
    // SQLite's INTEGER affinity keeps a non-numeric rank as text, which the
    // trend reader must drop rather than turn into a position, and which the
    // board reads must exclude before taking `max(rank)`. It is the only row
    // of its board, so that board disappears from a board read entirely.
    db.prepare(SNAPSHOT_INSERT).run(
      RUN_WIDE, 'video_acc_帽子', 'unranked', PRODUCT_NEWCOMER, '民族风流苏披肩', '',
      'https://haohuo.example/p/4', '', '', '', '', '',
      RUN_WIDE, '服饰内衣', '服装', '服装配饰', '丝巾/披肩/头巾',
    )
  } finally {
    db.close()
  }
}
