/** Durable legacy snapshots and ordered write intents for the two migrating JSON units. */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { StorageError, type KvFacet, type KvUnit, type KvUnitDescriptor, type StorageBackend } from '@deepseek-ai/dsh-storage'
import type { Dataset } from './index.ts'
import { digest } from './settings.ts'

const SCHEMA_VERSION = 1
const units = { media: 'media_library', jobs: 'product_jobs' } as const

/** The JSON backend still owns the files. Only migration history is written here. */
export class LegacyJournal implements StorageBackend {
  private readonly db: DatabaseSync
  private readonly open = new Set<KvUnit>()
  private closing: Promise<void> | undefined
  readonly kv: KvFacet

  constructor(dir: string, private readonly source: KvFacet) {
    this.db = new DatabaseSync(join(dir, 'legacy-history.sqlite'))
    try {
      const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
      if (version !== 0 && version !== SCHEMA_VERSION) throw /* plain-error: LegacyJournal throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unknown legacy journal version')
      this.db.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS backups(id INTEGER PRIMARY KEY,unit TEXT,format INTEGER,created INTEGER,
          checkpoint INTEGER,checksum TEXT,body TEXT) STRICT;
        CREATE INDEX IF NOT EXISTS latest ON backups(unit,id);
        CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY,unit TEXT,body TEXT,state TEXT) STRICT;
        CREATE INDEX IF NOT EXISTS by_state ON changes(unit,state,id);
        PRAGMA user_version=${SCHEMA_VERSION};
        COMMIT;
      `)
    } catch (error) {
      this.db.close()
      throw error
    }
    this.kv = { open: descriptor => this.wrap(descriptor) }
  }

  /**
   * Report whether a dataset has a base snapshot with no pending writes.
   * @param dataset - Migration owner.
   * @returns Whether a base snapshot exists and all writes have known outcomes.
   */
  ready(dataset: Dataset): boolean {
    return !!this.db.prepare(`SELECT 1 FROM backups WHERE unit=? AND NOT EXISTS
      (SELECT 1 FROM changes WHERE unit=? AND state='pending') LIMIT 1`).get(units[dataset], units[dataset])
  }

  private capture(descriptor: KvUnitDescriptor, snapshot: Awaited<ReturnType<KvUnit['loadAll']>>) {
    const body = JSON.stringify(snapshot)
    const hash = digest(body)
    const last = this.db.prepare('SELECT checksum,checkpoint FROM backups WHERE unit=? ORDER BY id DESC LIMIT 1').get(descriptor.name)
    const checkpointRow = this.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM changes WHERE unit=?').get(descriptor.name)
    const checkpoint = Number(checkpointRow?.id ?? 0)
    if (last?.checksum === hash && last.checkpoint === checkpoint) return
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row = this.db.prepare('INSERT INTO backups(unit,format,created,checkpoint,checksum,body) VALUES(?,?,?,?,?,?)')
        .run(descriptor.name, descriptor.version, Date.now(), checkpoint, hash, body)
      const saved = this.db.prepare('SELECT body FROM backups WHERE id=?').get(row.lastInsertRowid) as { body: string }
      if (digest(saved.body) !== hash) throw /* plain-error: capture throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Legacy backup did not round-trip')
      // A crash between the JSON write and receipt leaves an intent. The
      // reopened backend's actual contents supersede that uncertain result.
      this.db.prepare("UPDATE changes SET state='superseded' WHERE unit=? AND state='pending' AND id<=?")
        .run(descriptor.name, checkpoint)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private async wrap(descriptor: KvUnitDescriptor): Promise<KvUnit> {
    if (this.closing) throw new StorageError('closed', 'Legacy migration history is closed')
    if (descriptor.name !== units.media && descriptor.name !== units.jobs) throw /* plain-error: wrap throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unsupported migration dataset')
    const unit = await this.source.open(descriptor)
    let failure: StorageError | undefined
    let closed = false
    const usable = () => {
      if (closed) throw new StorageError('closed', 'Legacy migration unit is closed')
      if (failure) throw failure
    }
    const update = async <T>(change: object, apply: () => Promise<T>) => {
      usable()
      const intent = this.db.prepare("INSERT INTO changes(unit,body,state) VALUES(?,?,'pending')")
        .run(descriptor.name, JSON.stringify(change))
      try {
        const result = await apply()
        this.db.prepare("UPDATE changes SET state='committed' WHERE id=?").run(intent.lastInsertRowid)
        return result
      } catch (cause) {
        failure = new StorageError('unknown-state', 'Reopen the legacy unit to reconcile its outstanding write.', { cause })
        throw failure
      }
    }
    const wrapped: KvUnit = {
      async loadAll() {
        usable()
        const snapshot = await unit.loadAll()
        capture(snapshot)
        return snapshot
      },
      putRecord: (table, key, value) => update({ op: 'put', table, key, value }, () => unit.putRecord(table, key, value)),
      deleteRecord: (table, key) => update({ op: 'delete', table, key }, () => unit.deleteRecord(table, key)),
      deleteRecords: (table, keys) => update({ op: 'deleteMany', table, keys }, () => unit.deleteRecords(table, keys)),
      setGlobal: value => update({ op: 'global', value }, () => unit.setGlobal(value)),
      ...(unit.backupRecord ? { backupRecord: (table: string, key: string) =>
        update({ op: 'backup', table, key }, () => {
          if (!unit.backupRecord) throw /* plain-error: wrap throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Backup is unavailable for this unit')
          return unit.backupRecord(table, key)
        }) } : {}),
      close: async () => {
        closed = true
        await unit.close()
        this.open.delete(wrapped)
      },
    }
    const capture = (snapshot: Awaited<ReturnType<KvUnit['loadAll']>>) =>{  this.capture(descriptor, snapshot) }
    this.open.add(wrapped)
    return wrapped
  }

  /** @returns Settlement of the wrapped units before closing the migration journal. */
  close(): Promise<void> {
    return this.closing ??= Promise.all([...this.open].map(unit => unit.close())).then(() =>{  this.db.close() })
  }
}
