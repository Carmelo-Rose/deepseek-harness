/** Indexed task storage and bounded queries for product job history. */
import { DatabaseSync } from 'node:sqlite'
import { mkdir, open as openFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { KvTable, Domain } from '@deepseek-ai/dsh-storage-domain'
import { productJobRecordSchema, productJobsDomain } from './product-jobs.ts'
import type { ProductJobRecord } from './product-jobs.ts'
import type { CloudMainClassification } from './cloud-main-source.ts'
import { cloudMainClassificationSchema } from './cloud-main-source.ts'

const SCHEMA_VERSION = 1

/** Domain-compatible view used by the durable provider. */
export interface ProductJobsStore {
  readonly jobs: KvTable<string, ProductJobRecord>
  readonly classifications: KvTable<string, CloudMainClassification>
  /** Read only the tasks that need recovery or delivery replay. */
  recoveryEntries(notifyOnSuccess: boolean): IterableIterator<[string, ProductJobRecord]>
  /** Read one owner's visible task history. */
  ownerEntries(owner: string): IterableIterator<[string, ProductJobRecord]>
  /** Return a stable bounded page after one opaque store key. */
  page(table: 'jobs' | 'classifications', cursor: string | null, limit: number): readonly [string, unknown][]
  count(table: 'jobs' | 'classifications'): number
  close(): Promise<void>
}

/** SQLite-backed product-job store adds an immutable pre-cutover snapshot. */
export interface ProductJobsSqliteStore extends ProductJobsStore {
  clearBackup(): void
  putBackup(table: 'jobs' | 'classifications', key: string, value: unknown): void
  deleteBackup(table: 'jobs' | 'classifications', key: string): void
  pageBackup(table: 'jobs' | 'classifications', cursor: string | null, limit: number): readonly [string, unknown][]
  countBackup(table: 'jobs' | 'classifications'): number
}

function compareKey(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/**
 * Adapt the previous storage-domain owner without changing its default path.
 * @param domain - Legacy product jobs domain to wrap.
 * @returns A product-jobs store backed by that domain.
 */
export function domainProductJobsStore(domain: Domain<typeof productJobsDomain>): ProductJobsStore {
  const jobs = domain.table('jobs')
  const classifications = domain.table('classifications')
  // The Domain already owns the records. Keep only a sorted key list for the
  // current migration pass and resample it when reconciliation starts.
  const scans = new Map<'jobs' | 'classifications', string[]>()
  const page = (table: 'jobs' | 'classifications', cursor: string | null, limit: number): [string, unknown][] => {
    const records = domain.table(table)
    let keys = scans.get(table)
    if (!keys || cursor === null) {
      keys = [...records.keys()].sort(compareKey)
      scans.set(table, keys)
    }
    let start = 0
    let end = keys.length
    while (cursor !== null && start < end) {
      const middle = Math.floor((start + end) / 2)
      const pivot = keys[middle]
      if (pivot === undefined || pivot <= cursor) start = middle + 1
      else end = middle
    }
    const result: [string, unknown][] = []
    while (start < keys.length && result.length < limit) {
      const key = keys[start]
      if (key === undefined) break
      start += 1
      const value = records.get(key)
      if (value !== undefined) result.push([key, value])
    }
    if (start >= keys.length) scans.delete(table)
    return result
  }
  return {
    jobs, classifications,
    recoveryEntries: notifyOnSuccess => [...jobs.entries()].filter(([, row]) => !row.removed
      && (!['completed', 'killed', 'failed'].includes(row.status) || !row.settledLogged || row.cleaned !== true
        || (!row.noticeAck && (notifyOnSuccess || row.settled?.overall !== 'succeeded'))))
      .sort(([left], [right]) => compareKey(left, right))[Symbol.iterator](),
    ownerEntries: owner => [...jobs.entries()].filter(([, row]) => !row.removed && row.owner === owner)
      .sort(([, left], [, right]) => right.startedAt - left.startedAt || compareKey(String(right.id), String(left.id)))[Symbol.iterator](),
    page,
    count: table => domain.table(table).size,
    close: () => domain.close(),
  }
}

/** A single SQLite connection whose indexed task queries avoid loading all history at startup. */
export class SqliteProductJobsStore implements ProductJobsSqliteStore {
  readonly jobs: KvTable<string, ProductJobRecord>
  readonly classifications: KvTable<string, CloudMainClassification>
  private closed = false
  private failure: Error | undefined

  private constructor(private readonly db: DatabaseSync) {
    this.jobs = this.jobTable()
    this.classifications = this.classificationTable()
  }

  /**
   * Open the tenant's isolated jobs database and verify its monotonic schema stamp.
   * @param filePath - Path to the jobs SQLite database file.
   * @param create - Whether to create the parent directory and database when absent.
   * @returns An opened SQLite-backed product-jobs store.
   */
  static async open(filePath: string, create = true): Promise<SqliteProductJobsStore> {
    const absolute = resolve(filePath)
    if (create) await mkdir(dirname(absolute), { recursive: true, mode: 0o700 })
    const file = await openFile(absolute, create ? 'a' : 'r+', 0o600)
    await file.close()
    const db = new DatabaseSync(absolute)
    try {
      db.exec('PRAGMA busy_timeout=500; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
      db.exec(`CREATE TABLE IF NOT EXISTS dsh_product_pipeline_schema (
        unit TEXT PRIMARY KEY,
        version INTEGER NOT NULL CHECK (version > 0)
      ) STRICT`)
      const version = db.prepare("SELECT version FROM dsh_product_pipeline_schema WHERE unit = 'jobs'").get() as
        | { version: number } | undefined
      const existing = version?.version ?? 0
      if (existing !== 0 && existing !== SCHEMA_VERSION) throw /* plain-error: open throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: jobs schema version ${existing} is unsupported`)
      if (existing === 0 && !create) throw /* plain-error: open throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: active jobs SQLite database has no schema; preserve it for repair')
      db.exec(`
        CREATE TABLE IF NOT EXISTS product_jobs (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          owner TEXT NOT NULL,
          status TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          settled_logged INTEGER NOT NULL,
          notice_ack INTEGER NOT NULL,
          removed INTEGER NOT NULL,
          cleaned INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS product_jobs_owner ON product_jobs(owner, removed, started_at DESC, key DESC);
        CREATE INDEX IF NOT EXISTS product_jobs_recovery ON product_jobs(removed, status, settled_logged, cleaned, notice_ack);
        CREATE TABLE IF NOT EXISTS product_job_classifications (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS product_job_backup (
          table_name TEXT NOT NULL CHECK (table_name IN ('jobs', 'classifications')),
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          PRIMARY KEY (table_name, key)
        ) STRICT;
      `)
      db.exec(`CREATE TABLE IF NOT EXISTS product_job_changes (
        seq INTEGER PRIMARY KEY, relation TEXT NOT NULL, key TEXT NOT NULL, body TEXT, committed_at INTEGER NOT NULL
      ) STRICT`)
      for (const table of ['product_jobs', 'product_job_classifications']) {
        for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
          const key = op === 'DELETE' ? 'OLD.key' : 'NEW.key'
          const value = op === 'DELETE' ? 'NULL' : 'NEW.value'
          db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_history_${op} AFTER ${op} ON ${table}
            BEGIN INSERT INTO product_job_changes(relation,key,body,committed_at)
            VALUES('${table}',${key},${value},unixepoch()); END`)
        }
      }
      if (existing === 0) db.prepare("INSERT INTO dsh_product_pipeline_schema(unit, version) VALUES ('jobs', ?)").run(SCHEMA_VERSION)
      db.exec('COMMIT')
      return new SqliteProductJobsStore(db)
    } catch (error: unknown) {
      db.close()
      throw error
    }
  }

  recoveryEntries(notifyOnSuccess: boolean): IterableIterator<[string, ProductJobRecord]> {
    this.assertOpen()
    const rows = this.db.prepare(`SELECT key, value FROM product_jobs
      WHERE removed = 0 AND (status IN ('running', 'stopping') OR settled_logged = 0 OR cleaned = 0
        OR (notice_ack = 0 AND (? = 1 OR json_extract(value, '$.settled.overall') IS NOT 'succeeded')))
      ORDER BY key COLLATE BINARY`).all(Number(notifyOnSuccess)) as { key: string; value: string }[]
    const entries: [string, ProductJobRecord][] = rows.map(row => [row.key, productJobRecordSchema.parse(JSON.parse(row.value))])
    return entries.values()
  }

  ownerEntries(owner: string): IterableIterator<[string, ProductJobRecord]> {
    this.assertOpen()
    const rows = this.db.prepare(`SELECT key, value FROM product_jobs
      WHERE owner = ? AND removed = 0 ORDER BY started_at DESC, key COLLATE BINARY DESC`).all(owner) as { key: string; value: string }[]
    const entries: [string, ProductJobRecord][] = rows.map(row => [row.key, productJobRecordSchema.parse(JSON.parse(row.value))])
    return entries.values()
  }

  page(table: 'jobs' | 'classifications', cursor: string | null, limit: number): readonly [string, unknown][] {
    this.assertOpen()
    const name = table === 'jobs' ? 'product_jobs' : 'product_job_classifications'
    const statement = this.db.prepare(`SELECT key,value FROM ${name} ${cursor === null ? '' : 'WHERE key > ?'} ORDER BY key LIMIT ?`)
    const rows = statement.all(...(cursor === null ? [limit] : [cursor, limit])) as { key: string; value: string }[]
    const entries: [string, unknown][] = rows.map(row => [row.key, this.parse(table, row.value)])
    return entries
  }

  count(table: 'jobs' | 'classifications'): number {
    this.assertOpen()
    const name = table === 'jobs' ? 'product_jobs' : 'product_job_classifications'
    return (this.db.prepare(`SELECT count(*) AS count FROM ${name}`).get() as { count: number }).count
  }

  clearBackup(): void {
    this.assertOpen()
    this.db.prepare('DELETE FROM product_job_backup').run()
  }

  putBackup(table: 'jobs' | 'classifications', key: string, value: unknown): void {
    this.assertOpen()
    this.db.prepare(`INSERT INTO product_job_backup(table_name, key, value) VALUES (?, ?, ?)
      ON CONFLICT(table_name, key) DO UPDATE SET value = excluded.value`).run(table, key, JSON.stringify(value))
  }

  deleteBackup(table: 'jobs' | 'classifications', key: string): void {
    this.assertOpen()
    this.db.prepare('DELETE FROM product_job_backup WHERE table_name = ? AND key = ?').run(table, key)
  }

  pageBackup(table: 'jobs' | 'classifications', cursor: string | null, limit: number): readonly [string, unknown][] {
    this.assertOpen()
    const rows = this.db.prepare(`SELECT key,value FROM product_job_backup
      WHERE table_name=? ${cursor === null ? '' : 'AND key>?'} ORDER BY key LIMIT ?`)
      .all(table, ...(cursor === null ? [limit] : [cursor, limit])) as { key: string; value: string }[]
    const entries: [string, unknown][] = rows.map(row => [row.key, this.parse(table, row.value)])
    return entries
  }

  countBackup(table: 'jobs' | 'classifications'): number {
    this.assertOpen()
    return (this.db.prepare('SELECT count(*) AS count FROM product_job_backup WHERE table_name = ?').get(table) as { count: number }).count
  }

  close(): Promise<void> {
    if (this.closed) return Promise.resolve()
    this.closed = true
    this.db.close()
    return Promise.resolve()
  }

  private jobTable(): KvTable<string, ProductJobRecord> {
    const countJobs = () => this.count('jobs')
    return {
      get: key => this.get('jobs', key),
      entries: () => this.all('jobs')[Symbol.iterator](),
      keys: () => this.all('jobs').map(([key]) => key)[Symbol.iterator](),
      get size() { return countJobs() },
      put: (key, value) => this.put('jobs', key, value),
      delete: key => this.delete('jobs', key),
      deleteMany: keys => this.deleteMany('jobs', keys),
      update: (key, fn) => this.updateJob(key, fn),
    }
  }

  private classificationTable(): KvTable<string, CloudMainClassification> {
    const countClassifications = () => this.count('classifications')
    return {
      get: key => this.get('classifications', key),
      entries: () => this.all('classifications')[Symbol.iterator](),
      keys: () => this.all('classifications').map(([key]) => key)[Symbol.iterator](),
      get size() { return countClassifications() },
      put: (key, value) => this.put('classifications', key, value),
      delete: key => this.delete('classifications', key),
      deleteMany: keys => this.deleteMany('classifications', keys),
      update: (key, fn) => this.updateClassification(key, fn),
    }
  }

  private get(table: 'jobs', key: string): ProductJobRecord | undefined
  private get(table: 'classifications', key: string): CloudMainClassification | undefined
  private get(table: 'jobs' | 'classifications', key: string): ProductJobRecord | CloudMainClassification | undefined {
    this.assertOpen()
    const name = table === 'jobs' ? 'product_jobs' : 'product_job_classifications'
    const row = this.db.prepare(`SELECT value FROM ${name} WHERE key = ?`).get(key) as { value: string } | undefined
    return row === undefined ? undefined : this.parse(table, row.value)
  }

  private put(table: 'jobs' | 'classifications', key: string, raw: unknown): Promise<void> {
    this.assertOpen()
    if (table === 'jobs') this.writeJob(key, productJobRecordSchema.parse(raw))
    else {
      const value = cloudMainClassificationSchema.parse(raw)
      this.db.prepare(`INSERT INTO product_job_classifications(key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(value))
    }
    return Promise.resolve()
  }

  private delete(table: 'jobs' | 'classifications', key: string): Promise<boolean> {
    this.assertOpen()
    const name = table === 'jobs' ? 'product_jobs' : 'product_job_classifications'
    const result = this.db.prepare(`DELETE FROM ${name} WHERE key = ?`).run(key)
    return Promise.resolve(result.changes > 0)
  }

  private deleteMany(table: 'jobs' | 'classifications', keys: readonly string[]): Promise<number> {
    this.assertOpen()
    if (keys.length === 0) return Promise.resolve(0)
    const name = table === 'jobs' ? 'product_jobs' : 'product_job_classifications'
    return Promise.resolve(this.transaction(() => {
      const statement = this.db.prepare(`DELETE FROM ${name} WHERE key = ?`)
      let changes = 0
      for (const key of keys) changes += Number(statement.run(key).changes)
      return changes
    }))
  }

  private updateJob(key: string, fn: (current: ProductJobRecord) => ProductJobRecord): Promise<ProductJobRecord> {
    this.assertOpen()
    return Promise.resolve(this.transaction(() => {
      const current = this.get('jobs', key)
      if (current === undefined) throw /* plain-error: updateJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: missing jobs record ${key}`)
      const next = productJobRecordSchema.parse(fn(current))
      this.writeJob(key, next)
      return next
    }))
  }

  private updateClassification(
    key: string,
    fn: (current: CloudMainClassification) => CloudMainClassification,
  ): Promise<CloudMainClassification> {
    this.assertOpen()
    return Promise.resolve(this.transaction(() => {
      const current = this.get('classifications', key)
      if (current === undefined) throw /* plain-error: updateClassification throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: missing classifications record ${key}`)
      const next = cloudMainClassificationSchema.parse(fn(current))
      this.db.prepare(`INSERT INTO product_job_classifications(key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(next))
      return next
    }))
  }

  private writeJob(key: string, value: ProductJobRecord): void {
    if (value.id !== key) throw /* plain-error: writeJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job identity does not match its persisted key')
    this.db.prepare(`INSERT INTO product_jobs(key, value, owner, status, started_at, settled_logged, notice_ack, removed, cleaned)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, owner = excluded.owner, status = excluded.status,
      started_at = excluded.started_at, settled_logged = excluded.settled_logged, notice_ack = excluded.notice_ack,
      removed = excluded.removed, cleaned = excluded.cleaned`).run(
      key, JSON.stringify(value), value.owner, value.status, value.startedAt,
      Number(value.settledLogged), Number(value.noticeAck), Number(value.removed), Number(value.cleaned === true),
    )
  }

  private all(table: 'jobs'): [string, ProductJobRecord][]
  private all(table: 'classifications'): [string, CloudMainClassification][]
  private all(table: 'jobs' | 'classifications'): [string, ProductJobRecord | CloudMainClassification][] {
    this.assertOpen()
    const name = table === 'jobs' ? 'product_jobs' : 'product_job_classifications'
    const rows = this.db.prepare(`SELECT key, value FROM ${name} ORDER BY key COLLATE BINARY`).all() as { key: string; value: string }[]
    const entries: [string, ProductJobRecord | CloudMainClassification][] = rows.map(row => [row.key, this.parse(table, row.value)])
    return entries
  }

  private parse(table: 'jobs', text: string): ProductJobRecord
  private parse(table: 'classifications', text: string): CloudMainClassification
  private parse(table: 'jobs' | 'classifications', text: string): ProductJobRecord | CloudMainClassification
  private parse(table: 'jobs' | 'classifications', text: string): ProductJobRecord | CloudMainClassification {
    const value: unknown = JSON.parse(text)
    return table === 'jobs' ? productJobRecordSchema.parse(value) : cloudMainClassificationSchema.parse(value)
  }

  private transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = run()
      this.db.exec('COMMIT')
      return value
    } catch (error: unknown) {
      try { this.db.exec('ROLLBACK') }
      catch (rollbackError: unknown) {
        this.failure = /* plain-error: transaction constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new AggregateError([error, rollbackError], 'product-pipeline: SQLite transaction outcome is unknown')
        throw this.failure
      }
      throw error
    }
  }

  private assertOpen(): void {
    if (this.closed) throw /* plain-error: assertOpen throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: jobs SQLite store is closed')
    if (this.failure) throw this.failure
  }
}
