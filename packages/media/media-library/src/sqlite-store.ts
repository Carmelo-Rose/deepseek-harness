/**
 * Tenant-local SQLite tables and indexed queries for the media library.
 * @module @deepseek-ai/dsh-media-library/src/sqlite-store
 */

import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import { z } from 'zod'
import {
  mediaAssetRecordSchema,
  mediaCollectionRecordSchema,
  type DismissedContentKeyRecord,
} from './spec.ts'
import { PERSONAL_SOURCE_ID } from './types.ts'
import type {
  MediaAssetId,
  MediaAssetRecord,
  MediaCollectionId,
  MediaCollectionRecord,
  MediaListQuery,
  MediaListResult,
  MediaLibraryCounts,
  MediaListSort,
} from './types.ts'
import type { MediaLibraryGlobalState } from './spec.ts'

const SCHEMA_VERSION = 1
const ORDERED_SEARCH_MIN_CANDIDATES = 32
const ORDERED_SEARCH_CANDIDATE_RATIO = 0.05

/** Progress retained in the tenant database while the legacy domain remains authoritative. */
export interface MediaMigrationState {
  readonly status: 'idle' | 'copying' | 'paused' | 'ready' | 'verified' | 'active' | 'rolled-back' | 'failed'
  readonly checkpoint: string
  readonly expectedCount: number
  readonly copiedCount: number
  readonly sourceFingerprint: string
  readonly verifiedFingerprint: string | null
  readonly error: string | null
}

const migrationStateSchema = z.strictObject({
  status: z.enum(['idle', 'copying', 'paused', 'ready', 'verified', 'active', 'rolled-back', 'failed']),
  checkpoint: z.string(),
  expectedCount: z.number().int().nonnegative(),
  copiedCount: z.number().int().nonnegative(),
  sourceFingerprint: z.string(),
  verifiedFingerprint: z.string().nullable(),
  error: z.string().nullable(),
})

const cursorSchema = z.strictObject({
  version: z.number().int().nonnegative(),
  tenant: z.string().min(1),
  fingerprint: z.string().min(1),
  sort: z.enum(['newest', 'oldest', 'name-asc', 'size-desc']),
  values: z.array(z.union([z.string(), z.number()])),
})

const INITIAL_MIGRATION_STATE: MediaMigrationState = {
  status: 'idle',
  checkpoint: '',
  expectedCount: 0,
  copiedCount: 0,
  sourceFingerprint: '',
  verifiedFingerprint: null,
  error: null,
}

function readString(row: Record<string, SQLOutputValue> | undefined, key: string): string | undefined {
  const value = row?.[key]
  return typeof value === 'string' ? value : undefined
}

function readInteger(row: Record<string, SQLOutputValue> | undefined, key: string): number {
  const value = row?.[key]
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  if (typeof value === 'bigint' && value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value)
  throw /* plain-error: readInteger throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`media-library: SQLite column "${key}" is not a safe integer`)
}

function parseAsset(json: string): MediaAssetRecord {
  const parsed = mediaAssetRecordSchema.safeParse(JSON.parse(json))
  if (!parsed.success) {
    throw /* plain-error: parseAsset throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite contains an invalid media asset record', { cause: parsed.error })
  }
  return parsed.data
}

function parseCollection(json: string): MediaCollectionRecord {
  const parsed = mediaCollectionRecordSchema.safeParse(JSON.parse(json))
  if (!parsed.success) {
    throw /* plain-error: parseCollection throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite contains an invalid media collection record', { cause: parsed.error })
  }
  return parsed.data
}

function normalizeSearch(value: string): string {
  return value.toLowerCase()
}

function searchText(record: MediaAssetRecord): string {
  return normalizeSearch([
    record.name,
    record.note ?? '',
    record.originMeta?.prompt ?? '',
    record.originMeta?.importedFrom?.relativePath ?? '',
    ...record.tags,
  ].join(' '))
}

function fingerprint(records: readonly { readonly key: string; readonly value: string }[]): string {
  const hash = createHash('sha256')
  for (const record of [...records].sort((a, b) => a.key.localeCompare(b.key))) {
    hash.update(record.key).update('\0').update(record.value).update('\0')
  }
  return hash.digest('hex')
}

/**
 * Serialize persisted media values independently of property insertion order.
 * @param value - value to serialize.
 * @returns canonical JSON text with object keys sorted.
 */
export function canonicalMediaJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(entry => canonicalMediaJson(entry)).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const fields = Object.entries(value).sort(([left], [right]) => left.localeCompare(right))
    return `{${fields.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalMediaJson(entry)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Hash the complete legacy dataset with the same canonical keys used by SQLite verification.
 * @param assets - complete asset records to include in the digest.
 * @param collections - complete collection records to include in the digest.
 * @param dismissed - dismissed content keys to include in the digest.
 * @param globalState - backfill checkpoint to include in the digest; defaults to the initial checkpoint.
 * @returns lowercase hex SHA-256 digest of the canonical records.
 */
export function mediaLibraryFingerprint(
  assets: readonly MediaAssetRecord[],
  collections: readonly MediaCollectionRecord[],
  dismissed: readonly DismissedContentKeyRecord[],
  globalState: MediaLibraryGlobalState = { backfillVersion: 0, lastBackfillAt: null },
): string {
  const records: { key: string; value: string }[] = []
  for (const asset of assets) records.push({ key: `asset:${asset.id}`, value: canonicalMediaJson(asset) })
  for (const collection of collections) records.push({ key: `collection:${collection.id}`, value: canonicalMediaJson(collection) })
  for (const entry of dismissed) records.push({ key: `dismissed:${entry.contentKey}`, value: canonicalMediaJson(entry) })
  records.push({ key: 'state:backfill', value: canonicalMediaJson(globalState) })
  return fingerprint(records)
}

/** SQLite-backed media tables. Every record write and its search indexes commit together. */
export class MediaLibrarySqliteStore {
  private readonly db: DatabaseSync
  private readonly tenantFingerprint: string
  private aggregateRevision = ''
  private navigationCounts: MediaLibraryCounts | undefined
  private readonly aggregateCache = new Map<string, { readonly total: number; readonly counts: MediaLibraryCounts }>()
  private readonly orderedSearchCache = new Map<string, boolean>()

  constructor(databasePath: string, readOnly = false, requireExisting = false) {
    this.tenantFingerprint = createHash('sha256').update(databasePath).digest('hex')
    this.db = new DatabaseSync(databasePath, { readOnly })
    try {
      const isPristine = !this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='media_meta'").get()
      if (requireExisting && isPristine) throw /* plain-error: MediaLibrarySqliteStore throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: missing library after cutover')
      if (readOnly) {
        if (isPristine || this.db.prepare('PRAGMA user_version').get()?.user_version !== SCHEMA_VERSION) {
          throw /* plain-error: MediaLibrarySqliteStore throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: unavailable media snapshot')
        }
        this.db.exec('PRAGMA busy_timeout=500; PRAGMA query_only=ON')
        return
      }
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=500; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL')
      this.transaction(() =>{  this.initialize() })
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  private initialize(): void {
    const storedVersion = this.db.prepare('PRAGMA user_version').get()
    const version = readInteger(storedVersion, 'user_version')
    if (version > SCHEMA_VERSION) {
      throw /* plain-error: initialize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`media-library: database schema ${version} is newer than supported schema ${SCHEMA_VERSION}`)
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS media_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        content_key TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        role TEXT NOT NULL,
        origin TEXT NOT NULL,
        name TEXT NOT NULL,
        search_text TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        favorite INTEGER NOT NULL,
        pinned_subject INTEGER NOT NULL,
        record_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS media_assets_newest ON media_assets((-created_at), id ASC);
      CREATE INDEX IF NOT EXISTS media_kind_newest ON media_assets(kind,(-created_at),id);
      CREATE TABLE IF NOT EXISTS media_grams(
        pair TEXT NOT NULL, asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
        PRIMARY KEY(pair,asset_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS media_grams_asset ON media_grams(asset_id);
      CREATE INDEX IF NOT EXISTS media_assets_oldest ON media_assets(created_at ASC, id ASC);
      CREATE INDEX IF NOT EXISTS media_assets_name ON media_assets(name COLLATE NOCASE ASC, (-created_at), id ASC);
      CREATE INDEX IF NOT EXISTS media_assets_size ON media_assets((-bytes),(-created_at),id ASC);
      CREATE INDEX IF NOT EXISTS media_assets_filters ON media_assets(kind, role, origin, created_at DESC, id ASC);
      CREATE INDEX IF NOT EXISTS media_assets_frequent ON media_assets(favorite, pinned_subject, created_at DESC, id ASC);
      CREATE TABLE IF NOT EXISTS media_collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        record_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS media_collections_order ON media_collections(created_at ASC, id ASC);
      CREATE TABLE IF NOT EXISTS media_asset_collections (
        asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
        collection_id TEXT NOT NULL,
        PRIMARY KEY(asset_id, collection_id)
      );
      CREATE INDEX IF NOT EXISTS media_collection_members ON media_asset_collections(collection_id, asset_id);
      CREATE TABLE IF NOT EXISTS media_asset_tags (
        asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
        tag TEXT NOT NULL,
        PRIMARY KEY(asset_id, tag)
      );
      CREATE INDEX IF NOT EXISTS media_tag_members ON media_asset_tags(tag, asset_id);
      CREATE TABLE IF NOT EXISTS media_dismissed (
        content_key TEXT PRIMARY KEY,
        dismissed_at INTEGER NOT NULL,
        record_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS media_copy_keys(id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS media_changes (
        seq INTEGER PRIMARY KEY, relation TEXT NOT NULL, id TEXT NOT NULL, body TEXT, committed_at INTEGER NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO media_meta(key, value) VALUES ('active', 'legacy');
      INSERT OR IGNORE INTO media_meta(key, value) VALUES ('revision', '0');
      INSERT OR IGNORE INTO media_meta(key, value) VALUES ('backfill', '{"backfillVersion":0,"lastBackfillAt":null}');
      INSERT OR IGNORE INTO media_meta(key, value) VALUES ('migration', '${JSON.stringify(INITIAL_MIGRATION_STATE)}');
    `)
    for (const [table, id, body] of [
      ['media_assets', 'id', 'record_json'], ['media_collections', 'id', 'record_json'],
      ['media_dismissed', 'content_key', 'record_json'], ['media_meta', 'key', 'value'],
    ] as const) {
      for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
        const row = op === 'DELETE' ? 'OLD' : 'NEW'
        const value = op === 'DELETE' ? 'NULL' : 'NEW.' + body
        this.db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_history_${op} AFTER ${op} ON ${table}
          WHEN (SELECT value FROM media_meta WHERE key='active')='sqlite'
          ${table === 'media_meta' ? 'AND ' + row + ".key='backfill'" : ''}
          BEGIN INSERT INTO media_changes(relation,id,body,committed_at)
          VALUES('${table}',${row}.${id},${value},unixepoch()); END`)
      }
    }
    if (version < SCHEMA_VERSION) this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
  }

  /** Whether the explicit migration switch made SQLite the authoritative source. */
  get isActive(): boolean {
    const value = readString(this.db.prepare('SELECT value FROM media_meta WHERE key = ?').get('active'), 'value')
    if (value !== 'legacy' && value !== 'sqlite') throw /* plain-error: isActive throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: invalid active database marker')
    return value === 'sqlite'
  }

  /** Monotonic revision used as the authoritative cache version. */
  get revision(): string {
    const revision = readString(this.db.prepare('SELECT value FROM media_meta WHERE key = ?').get('revision'), 'value')
    if (!revision || !/^\d+$/u.test(revision) || !Number.isSafeInteger(Number(revision))) throw /* plain-error: revision throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: invalid revision')
    return revision
  }

  /** Close the tenant database and its WAL connection. */
  close(): void {
    this.db.close()
  }

  /**
   * Read one tenant asset by its stable identifier.
   * @param id - stable asset identifier.
   * @returns parsed asset record, or undefined when no row matches.
   */
  getAsset(id: MediaAssetId): MediaAssetRecord | undefined {
    const json = readString(this.db.prepare('SELECT record_json FROM media_assets WHERE id = ?').get(id), 'record_json')
    return json === undefined ? undefined : parseAsset(json)
  }

  /**
   * Read one tenant asset by its deduplication key.
   * @param contentKey - deduplication key stored on the asset.
   * @returns parsed asset record, or undefined when no row matches.
   */
  getAssetByContentKey(contentKey: string): MediaAssetRecord | undefined {
    const json = readString(this.db.prepare('SELECT record_json FROM media_assets WHERE content_key = ?').get(contentKey), 'record_json')
    return json === undefined ? undefined : parseAsset(json)
  }

  /**
   * Read one consistent worker snapshot inside a rollback-only transaction.
   * @param revision - Committed version authorized by the caller.
   * @param query - Requested filters and cursor.
   * @param maximum - Configured page ceiling.
   * @param fallback - Default page length.
   * @returns One consistent worker read, or undefined if the writer has advanced.
   */
  snapshot(revision: string, query: MediaListQuery, maximum: number, fallback: number): MediaListResult | undefined {
    this.db.exec('BEGIN')
    try {
      return this.isActive && revision === this.revision ? this.list(query, maximum, fallback) : undefined
    } finally { this.db.exec('ROLLBACK') }
  }

  /**
   * Query one indexed, stable page and all-time navigation counts.
   * @param query - filters, sort, and optional cursor.
   * @param maxPageSize - configured page ceiling.
   * @param defaultPageSize - page length used when query.limit is omitted.
   * @returns page items, next cursor when more rows exist, and aggregate counts.
   */
  list(query: MediaListQuery, maxPageSize: number, defaultPageSize: number): MediaListResult {
    const limit = Math.max(1, Math.min(query.limit ?? defaultPageSize, maxPageSize))
    const sort = query.sort ?? 'newest'
    const normalizedQuery = { ...query, cursor: undefined, limit, sort }
    const queryFingerprint = createHash('sha256').update(JSON.stringify(normalizedQuery)).digest('hex')
    const version = Number(this.revision)
    const decoded = query.cursor === undefined ? undefined : this.decodeCursor(query.cursor)
    const cursorValid = query.cursor === undefined || (decoded !== undefined
      && decoded.version === version
      && decoded.tenant === this.tenantFingerprint
      && decoded.fingerprint === queryFingerprint
      && decoded.sort === sort)
    const where = this.buildWhere(query, !this.shouldUseOrderedSearch(query, version))
    let cursorExpired = query.cursor !== undefined && !cursorValid
    let cursorPredicate = ''
    if (cursorValid && decoded !== undefined) {
      const boundary = this.buildCursorPredicate(sort, decoded.values)
      if (boundary === undefined) cursorExpired = true
      else {
        cursorPredicate = boundary.sql
        where.values.push(...boundary.values)
      }
    }
    const whereSql = where.clauses.length === 0 ? '' : `WHERE ${where.clauses.join(' AND ')}`
    let cursorSql = ''
    if (cursorPredicate !== '') {
      const joiner = whereSql.length > 0 ? ' AND ' : 'WHERE '
      cursorSql = `${joiner}${cursorPredicate}`
    }
    const orderSql = this.orderBy(sort)
    const pageRows = cursorExpired ? [] : this.db.prepare(
      `SELECT record_json FROM media_assets ${whereSql}${cursorSql} ORDER BY ${orderSql} LIMIT ?`,
    ).all(...where.values, limit + 1)
    const hasMore = pageRows.length > limit
    const items = pageRows.slice(0, limit).map((row) => {
      const json = readString(row, 'record_json')
      if (json === undefined) throw /* plain-error: list throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite page omitted a media record')
      return parseAsset(json)
    })
    const aggregateKey = JSON.stringify({
      view: query.view,
      kinds: query.kinds,
      roles: query.roles,
      origins: query.origins,
      collectionId: query.collectionId,
      tag: query.tag,
      query: query.query,
    })
    const aggregate = this.aggregates(version, aggregateKey, whereSql, where.values.slice(0, where.baseValueCount))
    const { total, counts } = aggregate
    const last = items.at(-1)
    const nextCursor = hasMore && last !== undefined
      ? this.encodeCursor({
        version, tenant: this.tenantFingerprint, fingerprint: queryFingerprint, sort,
        values: this.cursorValues(last, sort),
      })
      : undefined
    return {
      items,
      ...(nextCursor === undefined ? {} : { nextCursor }),
      ...(cursorExpired ? { cursorExpired: true } : {}),
      total,
      counts,
    }
  }

  /**
   * Insert or replace a complete asset and its searchable associations.
   * @param record - complete asset record to persist.
   */
  putAsset(record: MediaAssetRecord): void {
    this.transaction(() => {
      this.putAssetRow(record)
      this.incrementRevision()
    })
  }

  /**
   * Restore a dismissed key and upsert its asset as one durable operation.
   * @param record - complete asset record to persist.
   * @param contentKey - dismissed content key to clear in the same transaction.
   */
  putAssetAndRestore(record: MediaAssetRecord, contentKey: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM media_dismissed WHERE content_key = ?').run(contentKey)
      this.putAssetRow(record)
      this.incrementRevision()
    })
  }

  /**
   * Atomically import a migration batch. Existing IDs are replaced idempotently.
   * @param records - asset records to import; an empty list is a no-op.
   */
  putAssetBatch(records: readonly MediaAssetRecord[]): void {
    if (records.length === 0) return
    this.transaction(() => {
      for (const record of records) this.putAssetRow(record)
      this.incrementRevision()
    })
  }

  private putAssetRow(input: MediaAssetRecord): void {
    const record = mediaAssetRecordSchema.parse(input)
    this.db.prepare(`
      INSERT INTO media_assets(
        id, content_key, kind, role, origin, name, search_text, bytes,
        created_at, updated_at, favorite, pinned_subject, record_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        content_key = excluded.content_key,
        kind = excluded.kind,
        role = excluded.role,
        origin = excluded.origin,
        name = excluded.name,
        search_text = excluded.search_text,
        bytes = excluded.bytes,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        favorite = excluded.favorite,
        pinned_subject = excluded.pinned_subject,
        record_json = excluded.record_json
    `).run(
      record.id,
      record.contentKey,
      record.kind,
      record.role,
      record.origin,
      record.name,
      searchText(record),
      record.bytes,
      record.createdAt,
      record.updatedAt,
      Number(record.favorite),
      Number(record.pinnedSubject),
      JSON.stringify(record),
    )
    this.db.prepare('DELETE FROM media_asset_collections WHERE asset_id = ?').run(record.id)
    this.db.prepare('DELETE FROM media_asset_tags WHERE asset_id = ?').run(record.id)
    this.db.prepare('DELETE FROM media_grams WHERE asset_id = ?').run(record.id)
    const insertPair = this.db.prepare('INSERT OR IGNORE INTO media_grams(pair,asset_id) VALUES (?,?)')
    const characters = Array.from(searchText(record))
    for (let i = 1; i < characters.length; i++) {
      const left = characters[i - 1]
      const right = characters[i]
      if (left !== undefined && right !== undefined) insertPair.run(left + right, record.id)
    }
    const collectionInsert = this.db.prepare(
      'INSERT OR IGNORE INTO media_asset_collections(asset_id, collection_id) VALUES (?, ?)',
    )
    for (const collectionId of record.collectionIds) collectionInsert.run(record.id, collectionId)
    const tagInsert = this.db.prepare('INSERT OR IGNORE INTO media_asset_tags(asset_id, tag) VALUES (?, ?)')
    for (const tag of record.tags) tagInsert.run(record.id, tag)
  }

  /**
   * Remove one asset row and its indexed associations.
   * @param id - stable asset identifier.
   * @returns true when a row was removed.
   */
  deleteAsset(id: MediaAssetId): boolean {
    let removed = 0
    this.transaction(() => {
      removed = Number(this.db.prepare('DELETE FROM media_assets WHERE id = ?').run(id).changes)
      if (removed > 0) this.incrementRevision()
    })
    return removed > 0
  }

  /**
   * Remove an asset and suppress automatic reindexing in one transaction.
   * @param id - stable asset identifier to remove.
   * @param record - dismissed key to store when the row existed.
   * @returns true when a row was removed and dismissed.
   */
  deleteAssetAndDismiss(id: MediaAssetId, record: DismissedContentKeyRecord): boolean {
    let removed = 0
    this.transaction(() => {
      removed = Number(this.db.prepare('DELETE FROM media_assets WHERE id = ?').run(id).changes)
      if (removed > 0) {
        this.db.prepare(`
          INSERT INTO media_dismissed(content_key, dismissed_at, record_json) VALUES (?, ?, ?)
          ON CONFLICT(content_key) DO UPDATE SET dismissed_at = excluded.dismissed_at, record_json = excluded.record_json
        `).run(record.contentKey, record.dismissedAt, JSON.stringify(record))
        this.incrementRevision()
      }
    })
    return removed > 0
  }

  /**
   * Clear copied media tables and capture the current legacy asset keys.
   * @param keys - Stable source IDs captured while the legacy writer is held.
   */
  clearForMigration(keys: Iterable<string>): void {
    if (this.isActive) throw /* plain-error: clearForMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: cannot clear the active SQLite library')
    this.transaction(() => {
      this.db.exec('DELETE FROM media_assets; DELETE FROM media_collections; DELETE FROM media_dismissed; DELETE FROM media_copy_keys;')
      const insert = this.db.prepare('INSERT INTO media_copy_keys(id) VALUES(?)')
      for (const key of keys) insert.run(key)
      this.db.prepare("UPDATE media_meta SET value=? WHERE key='migration'").run(JSON.stringify(INITIAL_MIGRATION_STATE))
      this.incrementRevision()
    })
  }

  /**
   * Return the next durable window of legacy keys to copy.
   * @param after - Last copied legacy key.
   * @param limit - Maximum number of keys.
   * @returns Next durable copy window, including any keys removed since capture.
   */
  copyKeys(after: string, limit: number): string[] {
    return this.db.prepare('SELECT id FROM media_copy_keys WHERE id>? ORDER BY id LIMIT ?').all(after, limit)
      .map(row => String(row.id))
  }

  /**
   * Read a legacy copy batch ordered by stable asset ID.
   * @param afterId - exclusive lower bound on asset ID.
   * @param limit - maximum number of records to return.
   * @returns assets ordered by ID ascending.
   */
  assetBatch(afterId: string, limit: number): readonly MediaAssetRecord[] {
    const rows = this.db.prepare(
      'SELECT record_json FROM media_assets WHERE id > ? ORDER BY id ASC LIMIT ?',
    ).all(afterId, limit)
    return rows.map((row) => {
      const json = readString(row, 'record_json')
      if (json === undefined) throw /* plain-error: assetBatch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite batch omitted a media record')
      return parseAsset(json)
    })
  }

  /**
   * Read every asset for a maintenance operation; normal queries never use this method.
   * @returns every asset record ordered by ID ascending.
   */
  allAssets(): readonly MediaAssetRecord[] {
    const rows = this.db.prepare('SELECT record_json FROM media_assets ORDER BY id ASC').all()
    return rows.map((row) => {
      const json = readString(row, 'record_json')
      if (json === undefined) throw /* plain-error: allAssets throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite export omitted a media record')
      return parseAsset(json)
    })
  }

  /**
   * Count durable personal asset rows.
   * @returns number of asset rows in the tenant database.
   */
  countAssets(): number {
    return readInteger(this.db.prepare('SELECT COUNT(*) AS count FROM media_assets').get(), 'count')
  }

  /**
   * Read the durable session-backfill checkpoint.
   * @returns durable backfill version and last run timestamp, defaulting to version 0 with no timestamp.
   */
  backfillState(): MediaLibraryGlobalState {
    const json = readString(this.db.prepare('SELECT value FROM media_meta WHERE key = ?').get('backfill'), 'value')
    if (json === undefined) return { backfillVersion: 0, lastBackfillAt: null }
    const parsed = z.strictObject({
      backfillVersion: z.number().int().nonnegative(),
      lastBackfillAt: z.number().int().nonnegative().nullable(),
    }).safeParse(JSON.parse(json))
    if (!parsed.success) throw /* plain-error: backfillState throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite backfill state is invalid', { cause: parsed.error })
    return parsed.data
  }

  /**
   * Persist the session-backfill checkpoint in the authoritative media database.
   * @param state - backfill version and last run timestamp to persist.
   */
  setBackfillState(state: MediaLibraryGlobalState): void {
    this.transaction(() => {
      this.db.prepare('UPDATE media_meta SET value = ? WHERE key = ?').run(JSON.stringify(state), 'backfill')
      this.incrementRevision()
    })
  }

  /**
   * Check whether a content key was removed by the user.
   * @param contentKey - deduplication key to check.
   * @returns true when the key is stored as dismissed.
   */
  isDismissed(contentKey: string): boolean {
    return this.db.prepare('SELECT 1 FROM media_dismissed WHERE content_key = ?').get(contentKey) !== undefined
  }

  /**
   * Persist a dismissed key in the same tenant database.
   * @param record - dismissed key and timestamp to upsert.
   */
  putDismissed(record: DismissedContentKeyRecord): void {
    this.transaction(() => {
      this.db.prepare(`
        INSERT INTO media_dismissed(content_key, dismissed_at, record_json) VALUES (?, ?, ?)
        ON CONFLICT(content_key) DO UPDATE SET dismissed_at = excluded.dismissed_at, record_json = excluded.record_json
      `).run(record.contentKey, record.dismissedAt, JSON.stringify(record))
      this.incrementRevision()
    })
  }

  /**
   * Clear one dismissed key when the user explicitly restores it.
   * @param contentKey - dismissed key to remove.
   */
  deleteDismissed(contentKey: string): void {
    this.transaction(() => {
      const result = this.db.prepare('DELETE FROM media_dismissed WHERE content_key = ?').run(contentKey)
      if (Number(result.changes) > 0) this.incrementRevision()
    })
  }

  /**
   * List the small collection catalog in its display order.
   * @returns collection records ordered by creation time.
   */
  listCollections(): readonly MediaCollectionRecord[] {
    const rows = this.db.prepare('SELECT record_json FROM media_collections ORDER BY created_at ASC, id ASC').all()
    return rows.map((row) => {
      const json = readString(row, 'record_json')
      if (json === undefined) throw /* plain-error: listCollections throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite collection omitted its record')
      return parseCollection(json)
    })
  }

  /**
   * Read one collection by ID.
   * @param id - collection identifier.
   * @returns parsed collection record, or undefined when no row matches.
   */
  getCollection(id: MediaCollectionId): MediaCollectionRecord | undefined {
    const json = readString(this.db.prepare('SELECT record_json FROM media_collections WHERE id = ?').get(id), 'record_json')
    return json === undefined ? undefined : parseCollection(json)
  }

  /**
   * Insert or replace one collection.
   * @param record - collection record to persist.
   */
  putCollection(record: MediaCollectionRecord): void {
    this.transaction(() => {
      this.putCollectionRow(record)
      this.incrementRevision()
    })
  }

  /**
   * Remove a collection record while synchronizing a migration snapshot.
   * @param id - collection identifier.
   * @returns true when a row was removed.
   */
  deleteCollection(id: MediaCollectionId): boolean {
    let removed = 0
    this.transaction(() => {
      removed = Number(this.db.prepare('DELETE FROM media_collections WHERE id = ?').run(id).changes)
      if (removed > 0) this.incrementRevision()
    })
    return removed > 0
  }

  private putCollectionRow(input: MediaCollectionRecord): void {
    const record = mediaCollectionRecordSchema.parse(input)
    this.db.prepare(`
      INSERT INTO media_collections(id, name, created_at, updated_at, record_json) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        record_json = excluded.record_json
    `).run(record.id, record.name, record.createdAt, record.updatedAt, JSON.stringify(record))
  }

  /**
   * Remove a collection and update members atomically.
   * @param id - collection identifier to remove.
   * @param updatedAt - timestamp written to each released asset.
   * @returns assets whose collection membership was removed.
   */
  unlinkCollection(id: MediaCollectionId, updatedAt: number): readonly MediaAssetRecord[] {
    const updated: MediaAssetRecord[] = []
    this.transaction(() => {
      const ids = this.db.prepare('SELECT asset_id FROM media_asset_collections WHERE collection_id = ?')
        .all(id)
      for (const row of ids) {
        const assetId = readString(row, 'asset_id') as MediaAssetId | undefined
        if (assetId === undefined) continue
        const asset = this.getAsset(assetId)
        if (asset === undefined) continue
        const record: MediaAssetRecord = {
          ...asset,
          collectionIds: asset.collectionIds.filter(collectionId => collectionId !== id),
          updatedAt,
        }
        this.putAssetRow(record)
        updated.push(record)
      }
      this.db.prepare('DELETE FROM media_collections WHERE id = ?').run(id)
      this.incrementRevision()
    })
    return updated
  }

  /**
   * Copy one authoritative SQLite record batch to a legacy domain.
   * @param afterId - exclusive lower bound on asset ID.
   * @param limit - maximum number of records to return.
   * @returns authoritative assets ordered by ID ascending.
   */
  legacyBatch(afterId: string, limit: number): readonly MediaAssetRecord[] {
    return this.assetBatch(afterId, limit)
  }

  /**
   * Read all dismissed keys for migration or rollback.
   * @returns every dismissed key record ordered by content key.
   */
  allDismissed(): readonly DismissedContentKeyRecord[] {
    const rows = this.db.prepare('SELECT record_json FROM media_dismissed ORDER BY content_key ASC').all()
    return rows.map((row) => {
      const json = readString(row, 'record_json')
      if (json === undefined) throw /* plain-error: allDismissed throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite export omitted a dismissed key')
      const value: unknown = JSON.parse(json)
      const parsed = z.strictObject({ contentKey: z.string().min(1), dismissedAt: z.number().int().nonnegative() }).safeParse(value)
      if (!parsed.success) throw /* plain-error: allDismissed throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite contains an invalid dismissed key', { cause: parsed.error })
      return parsed.data
    })
  }

  /**
   * Read durable migration progress.
   * @returns durable migration progress, defaulting to the initial state.
   */
  migrationState(): MediaMigrationState {
    const json = readString(this.db.prepare('SELECT value FROM media_meta WHERE key = ?').get('migration'), 'value')
    if (json === undefined) return INITIAL_MIGRATION_STATE
    const parsed = migrationStateSchema.safeParse(JSON.parse(json))
    if (!parsed.success) throw /* plain-error: migrationState throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: SQLite migration state is invalid', { cause: parsed.error })
    return parsed.data
  }

  /**
   * Persist migration progress independently from user media writes.
   * @param state - migration progress to persist.
   */
  setMigrationState(state: MediaMigrationState): void {
    this.transaction(() => {
      this.db.prepare('UPDATE media_meta SET value = ? WHERE key = ?').run(JSON.stringify(migrationStateSchema.parse(state)), 'migration')
    })
  }

  /**
   * Make SQLite authoritative only after a matching verified snapshot.
   * @param active - whether SQLite becomes the authoritative store.
   * @param state - migration progress persisted with the marker.
   */
  setActive(active: boolean, state: MediaMigrationState): void {
    this.transaction(() => {
      this.db.prepare('UPDATE media_meta SET value = ? WHERE key = ?').run(active ? 'sqlite' : 'legacy', 'active')
      this.db.prepare('UPDATE media_meta SET value = ? WHERE key = ?').run(JSON.stringify(migrationStateSchema.parse(state)), 'migration')
      this.incrementRevision()
    })
  }

  /**
   * Produce a deterministic digest for an offline migration verification.
   * @returns SHA-256 digest of all assets, collections, dismissed keys, and backfill state.
   */
  dataFingerprint(): string {
    return mediaLibraryFingerprint(this.allAssets(), this.listCollections(), this.allDismissed(), this.backfillState())
  }

  private shouldUseOrderedSearch(query: MediaListQuery, revision: number): boolean {
    const needle = query.query === undefined ? '' : normalizeSearch(query.query.trim())
    const characters = Array.from(needle)
    if (characters.length < 2
      || (query.view !== undefined && query.view !== 'all')
      || (query.kinds?.length ?? 0) > 0
      || (query.roles?.length ?? 0) > 0
      || (query.origins?.length ?? 0) > 0
      || query.collectionId !== undefined
      || query.tag !== undefined
      || (query.sourceId !== undefined && query.sourceId !== PERSONAL_SOURCE_ID)) return false

    this.prepareAggregateRevision(revision)
    const totalAssets = (this.navigationCounts ??= this.counts()).all
    if (totalAssets === 0) return false
    const threshold = Math.max(ORDERED_SEARCH_MIN_CANDIDATES, Math.ceil(totalAssets * ORDERED_SEARCH_CANDIDATE_RATIO))
    const pair = `${characters[0]}${characters[1]}`
    const cached = this.orderedSearchCache.get(pair)
    if (cached !== undefined) return cached

    // Dense gram candidates make SQLite materialize an IN-list and sort it. Walk
    // the existing sort index instead when the pair covers a meaningful share.
    const dense = this.db.prepare(
      'SELECT 1 FROM media_grams WHERE pair = ? LIMIT 1 OFFSET ?',
    ).get(pair, threshold - 1) !== undefined
    if (this.orderedSearchCache.size >= 64) this.orderedSearchCache.clear()
    this.orderedSearchCache.set(pair, dense)
    return dense
  }

  private buildWhere(
    query: MediaListQuery,
    includeSearchGram = true,
  ): { clauses: string[]; values: (string | number)[]; baseValueCount: number } {
    const clauses: string[] = []
    const values: (string | number)[] = []
    if (query.view === 'favorites') clauses.push('(favorite = 1 OR pinned_subject = 1)')
    if (query.view === 'subjects') clauses.push("kind = 'image' AND (favorite = 1 OR pinned_subject = 1 OR role IN ('product', 'model', 'logo'))")
    if (query.view === 'uploads') {
      clauses.push("origin IN ('manual-upload', 'shared-import', 'chat-upload', 'video-input')")
    }
    if (query.view === 'outputs') {
      clauses.push("origin IN ('image2-output', 'image2-split', 'tool-image-output', 'video-output', 'tool-video-output', 'video-remake-delivery')")
    }
    if (query.kinds !== undefined && query.kinds.length > 0) {
      clauses.push(`kind IN (${query.kinds.map(() => '?').join(', ')})`)
      values.push(...query.kinds)
    }
    if (query.roles !== undefined && query.roles.length > 0) {
      clauses.push(`role IN (${query.roles.map(() => '?').join(', ')})`)
      values.push(...query.roles)
    }
    if (query.origins !== undefined && query.origins.length > 0) {
      clauses.push(`origin IN (${query.origins.map(() => '?').join(', ')})`)
      values.push(...query.origins)
    }
    if (query.collectionId !== undefined) {
      clauses.push('EXISTS (SELECT 1 FROM media_asset_collections c WHERE c.asset_id = media_assets.id AND c.collection_id = ?)')
      values.push(query.collectionId)
    }
    if (query.tag !== undefined) {
      clauses.push('EXISTS (SELECT 1 FROM media_asset_tags t WHERE t.asset_id = media_assets.id AND t.tag = ?)')
      values.push(query.tag)
    }
    const needle = query.query === undefined ? '' : normalizeSearch(query.query.trim())
    if (needle.length > 0) {
      const chars = Array.from(needle)
      if (includeSearchGram && chars.length >= 2) {
        clauses.push('id IN (SELECT asset_id FROM media_grams WHERE pair=?)')
        values.push(`${chars[0]}${chars[1]}`)
      }
      clauses.push('instr(search_text, ?) > 0')
      values.push(needle)
    }
    return { clauses, values, baseValueCount: values.length }
  }

  private counts(): MediaLibraryCounts {
    const count = (where: string): number => readInteger(
      this.db.prepare(`SELECT COUNT(*) AS count FROM media_assets ${where}`).get(),
      'count',
    )
    const all = count('')
    const favorites = count('WHERE favorite = 1 OR pinned_subject = 1')
    const subjects = count("WHERE kind = 'image' AND (favorite = 1 OR pinned_subject = 1 OR role IN ('product', 'model', 'logo'))")
    const uploads = count("WHERE origin IN ('manual-upload', 'shared-import', 'chat-upload', 'video-input')")
    const outputs = count("WHERE origin IN ('image2-output', 'image2-split', 'tool-image-output', 'video-output', 'tool-video-output', 'video-remake-delivery')")
    const byCollection: Record<string, number> = {}
    const collectionRows = this.db.prepare(`
      SELECT collection_id, COUNT(*) AS count
      FROM media_asset_collections
      INNER JOIN media_collections ON media_collections.id = media_asset_collections.collection_id
      GROUP BY collection_id
    `).all()
    for (const row of collectionRows) {
      const id = readString(row, 'collection_id')
      if (id !== undefined) byCollection[id] = readInteger(row, 'count')
    }
    const collections = this.db.prepare('SELECT id FROM media_collections').all()
    for (const row of collections) {
      const id = readString(row, 'id')
      if (id !== undefined && byCollection[id] === undefined) byCollection[id] = 0
    }
    return { all, favorites, subjects, uploads, outputs, byCollection }
  }

  private aggregates(
    revision: number,
    key: string,
    whereSql: string,
    values: readonly (string | number)[],
  ): { readonly total: number; readonly counts: MediaLibraryCounts } {
    this.prepareAggregateRevision(revision)
    const cached = this.aggregateCache.get(key)
    if (cached !== undefined) return cached
    const total = readInteger(this.db.prepare(`SELECT COUNT(*) AS count FROM media_assets ${whereSql}`).get(...values), 'count')
    const result = { total, counts: this.navigationCounts ??= this.counts() }
    if (this.aggregateCache.size >= 64) this.aggregateCache.clear()
    this.aggregateCache.set(key, result)
    return result
  }

  private prepareAggregateRevision(revision: number): void {
    const revisionText = String(revision)
    if (this.aggregateRevision === revisionText) return
    this.aggregateRevision = revisionText
    this.aggregateCache.clear()
    this.navigationCounts = undefined
    this.orderedSearchCache.clear()
  }

  private orderBy(sort: MediaListSort): string {
    switch (sort) {
      case 'oldest': return 'created_at ASC, id ASC'
      case 'name-asc': return 'name COLLATE NOCASE ASC, (-created_at), id ASC'
      case 'size-desc': return '(-bytes), (-created_at), id ASC'
      case 'newest': return '(-created_at), id ASC'
    }
  }

  private cursorValues(asset: MediaAssetRecord, sort: MediaListSort): readonly (string | number)[] {
    switch (sort) {
      case 'newest':
      case 'oldest': return [asset.createdAt, asset.id]
      case 'name-asc': return [asset.name, asset.createdAt, asset.id]
      case 'size-desc': return [asset.bytes, asset.createdAt, asset.id]
    }
  }

  private buildCursorPredicate(
    sort: MediaListSort,
    values: readonly (string | number)[],
  ): { readonly sql: string; readonly values: readonly (string | number)[] } | undefined {
    if (sort === 'newest' || sort === 'oldest') {
      if (values.length !== 2 || typeof values[0] !== 'number' || typeof values[1] !== 'string') return undefined
      return {
        sql: sort === 'newest' ? '((-created_at),id)>(?,?)' : '(created_at,id)>(?,?)',
        values: [sort === 'newest' ? -values[0] : values[0], values[1]],
      }
    }
    if (sort === 'name-asc') {
      if (values.length !== 3 || typeof values[0] !== 'string' || typeof values[1] !== 'number' || typeof values[2] !== 'string') return undefined
      return {
        sql: '(name COLLATE NOCASE,(-created_at),id)>(?,?,?)',
        values: [values[0], -values[1], values[2]],
      }
    }
    if (values.length !== 3 || typeof values[0] !== 'number' || typeof values[1] !== 'number' || typeof values[2] !== 'string') return undefined
    return {
      sql: '((-bytes),(-created_at),id)>(?,?,?)',
      values: [-values[0], -values[1], values[2]],
    }
  }

  private encodeCursor(cursor: {
    readonly version: number
    readonly tenant: string
    readonly fingerprint: string
    readonly sort: MediaListSort
    readonly values: readonly (string | number)[]
  }): string {
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
  }

  private decodeCursor(cursor: string): z.infer<typeof cursorSchema> | undefined {
    try {
      const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
      const parsed = cursorSchema.safeParse(value)
      return parsed.success ? parsed.data : undefined
    } catch (error: unknown) {
      // An invalid cursor is treated as an expired page so callers can reload from the start.
      void error
      return undefined
    }
  }

  private incrementRevision(): void {
    this.db.prepare("UPDATE media_meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'revision'").run()
  }

  private transaction(operation: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      operation()
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }
}
