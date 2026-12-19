/** The finance role shares one SQLite file on a trusted local application host. */
import { createHash } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { FinanceError, type Book, type Row } from './book.ts'
import type { Allocation } from './matching.ts'

/** Managed values come from BC, never tool arguments or the session workspace. */
export interface FinanceScope { root: string; actor: string }

/** A verified upload or a downloaded invoice. */
export interface Original { id: string; ext: string; data: Uint8Array }

const SCHEMA_VERSION = 1

/** Resolve a managed role, denying incomplete and revoked configurations.
 * @param env - Gateway-provided process environment.
 * @returns Account and storage location, or no shared access.
 */
export function scopeOf(env: NodeJS.ProcessEnv): FinanceScope | undefined {
  const root = env.DSH_FINANCE_ROOT
  const actor = env.DSH_FINANCE_ACTOR?.trim()
  if (env.DSH_FINANCE_ENABLED !== '1' || !root || !isAbsolute(root) || !actor) return undefined
  if (env.DSH_GATEWAY_USER !== undefined && env.DSH_GATEWAY_USER !== actor) return undefined
  return { actor, root }
}

/** Identify a document by its verified bytes rather than a supplied filename.
 * @param data - Stored upload or browser response.
 * @returns Archive record with an allowlisted extension.
 */
export function original(data: Uint8Array): Original {
  if (data.length < 4 || data.length > 32 * 1024 * 1024) throw new FinanceError('原件不完整或超过 32 MB。')
  const head = Buffer.from(data.subarray(0, 12))
  let ext: string
  if (head.toString('ascii', 0, 5) === '%PDF-') ext = 'pdf'
  else if (head.readUInt16BE(0) === 0xffd8) ext = 'jpg'
  else if (head.toString('hex', 0, 8) === '89504e470d0a1a0a') ext = 'png'
  else if (head.toString('ascii', 8, 12) === 'WEBP') ext = 'webp'
  else if (head.toString('ascii', 0, 3) === 'GIF') ext = 'gif'
  else ext = ''
  if (!ext) throw new FinanceError('仅支持 PDF、PNG、JPEG、GIF 或 WebP 原件。')
  return { id: createHash('sha256').update(data).digest('hex'), data, ext }
}

/** Open only for a single synchronous operation. Never hold a lock while awaiting a person or a browser.
 * @param scope - Server-supplied finance identity.
 * @param run - Short database operation.
 * @returns Operation result.
 */
export async function access<T>(scope: FinanceScope, run: (db: DatabaseSync) => T): Promise<T> {
  await mkdir(scope.root, { recursive: true, mode: 0o700 })
  const { DatabaseSync: Database } = await import('node:sqlite')
  const db = new Database(join(await realpath(scope.root), 'invoices.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout=5000')
    const version = db.prepare('PRAGMA user_version').get()?.user_version
    if (version !== 0 && version !== SCHEMA_VERSION) throw new FinanceError('台账版本不兼容，请联系管理员。')
    if (version === 0) db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS allocations(receipt TEXT, invoice TEXT, cents INTEGER NOT NULL CHECK(cents>0),
        PRIMARY KEY(receipt,invoice));
      CREATE TABLE IF NOT EXISTS originals(id TEXT PRIMARY KEY, ext TEXT NOT NULL, bytes BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS downloads(source TEXT PRIMARY KEY, pdf TEXT, actor TEXT NOT NULL, updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS history(rev INTEGER PRIMARY KEY, actor TEXT NOT NULL, at TEXT NOT NULL,
        action TEXT NOT NULL, changes TEXT NOT NULL);
      PRAGMA user_version=${SCHEMA_VERSION};
      COMMIT;`)
    return run(db)
  } finally { db.close() }
}

/** Load a consistent snapshot without fetching attachment blobs.
 * @param db - Open finance database.
 * @returns Entries, outstanding links and optimistic review revision.
 */
function snapshot(db: DatabaseSync): Book {
  const row = db.prepare('SELECT coalesce(max(rev),0) AS rev FROM history').get()
  if (!row) throw new FinanceError('无法读取存档版本')
  const revision = Number(row.rev)
  const rows = db.prepare('SELECT body FROM documents ORDER BY rowid').all().map(item => JSON.parse(String(item.body)) as Row)
  const links = db.prepare('SELECT receipt,invoice,cents FROM allocations').all().map(item => ({
    receiptId: String(item.receipt), invoiceId: String(item.invoice), cents: Number(item.cents),
  }))
  return { revision, rows, links }
}

/** Read a transactionally consistent book for display or review.
 * @param db - Open finance database.
 * @returns Snapshot detached from the connection.
 */
export function readBook(db: DatabaseSync): Book {
  db.exec('BEGIN')
  try { return snapshot(db) } finally { db.exec('COMMIT') }
}

/** Persist an original only once, even across users.
 * @param db - Connection in a write transaction.
 * @param file - Verified archive data.
 */
export function saveOriginal(db: DatabaseSync, file: Original): void {
  db.prepare('INSERT OR IGNORE INTO originals VALUES (?,?,?)').run(file.id, file.ext, file.data)
}

/** Restore an archived file without accepting filesystem paths.
 * @param db - Open finance database.
 * @param id - Digest from an authorized ledger record.
 * @returns Verified original.
 */
export function loadOriginal(db: DatabaseSync, id: string): Original {
  const row = db.prepare('SELECT bytes FROM originals WHERE id=?').get(id)
  if (!(row?.bytes instanceof Uint8Array)) throw new FinanceError('找不到该原件。')
  const file = original(row.bytes)
  if (file.id !== id) throw new FinanceError('原件校验失败。')
  return file
}

function delta<T>(before: T[], after: T[], key: (item: T) => string) {
  const old = new Map(before.map(item => [key(item), item]))
  const current = new Map(after.map(item => [key(item), item]))
  return [...new Set([...old.keys(), ...current.keys()])].flatMap(id =>
    JSON.stringify(old.get(id)) === JSON.stringify(current.get(id)) ? [] : [{ before: old.get(id), after: current.get(id) }])
}

/** Lock before duplicate detection and roll back files, rows, allocations and audit as one unit.
 * @param db - Open connection.
 * @param actor - Authenticated BC account.
 * @param action - Operation label.
 * @param update - Synchronous mutation.
 * @param expected - Reviewed revision, when approval preceded the transaction.
 * @returns Mutation result.
 */
export function changeBook<T>(db: DatabaseSync, actor: string, action: string, update: (book: Book) => T, expected?: number): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const book = snapshot(db)
    if (expected !== undefined && expected !== book.revision) throw new FinanceError('台账已更新，请刷新后重新确认。')
    const before = structuredClone(book)
    const result = update(book)
    const rows = delta(before.rows, book.rows, row => row.id)
    const links = delta(before.links, book.links, (link: Allocation) => link.receiptId + '/' + link.invoiceId)
    for (const row of rows) {
      if (row.after) db.prepare('INSERT INTO documents VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body')
        .run(row.after.id, JSON.stringify(row.after))
    }
    for (const link of links) {
      if (link.before) db.prepare('DELETE FROM allocations WHERE receipt=? AND invoice=?').run(link.before.receiptId, link.before.invoiceId)
      if (link.after) db.prepare('INSERT INTO allocations VALUES (?,?,?)').run(link.after.receiptId, link.after.invoiceId, link.after.cents)
    }
    if (rows.length || links.length) {
      db.prepare('INSERT INTO history(actor,at,action,changes) VALUES (?,?,?,?)')
        .run(actor, new Date().toISOString(), action, JSON.stringify({ rows, links }))
    }
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
