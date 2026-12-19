/** Single-threaded SQLite work. Staging files are never opened by readers. */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, readdirSync, realpathSync, renameSync, unlinkSync } from 'node:fs'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { parentPort } from 'node:worker_threads'
import type { Work } from './catalog.ts'

const SCHEMA_VERSION = 1
const MEDIA_SCHEMA_VERSION = 2
const REFRESH = 'Catalog changed. Refresh the list.'
function fingerprint(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex')
}
function userVersion(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
}
function quickCheck(db: DatabaseSync): string {
  return (db.prepare('PRAGMA quick_check').get() as { quick_check: string }).quick_check
}
function pairs(value: string): string[] {
  const characters = Array.from(value)
  return [...new Set(characters.slice(1).map((next, i) => {
    const prev = characters[i]
    return prev === undefined ? '' : prev + next
  }).filter(pair => pair !== ''))]
}
function scan(work: Extract<Work, { op: 'scan' }>) {
  if (work.incremental) {
    // A published file is closed, immutable and uses a rollback journal. Prepare
    // and commit the new scan queue before making the staging path resumable.
    const temp = work.file + '.copy'
    try {
      copyFileSync(work.incremental.from, temp)
      const clone = new DatabaseSync(temp)
      try {
        if (work.source.kind === 'media' && userVersion(clone) === SCHEMA_VERSION) {
          throw /* plain-error: scan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Rebuild media identities from the source')
        }
        clone.exec('BEGIN IMMEDIATE')
        for (const branch of work.incremental.branches) {
          if (!branch || branch === '..' || branch === '.' || /[\\/]/u.test(branch)
            || !lstatSync(join(work.source.root, branch)).isDirectory()) throw /* plain-error: scan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Branch unavailable')
          const range = '(path >= ? AND path < ?)' + (work.source.kind === 'products' ? ' OR path = ?' : '')
          const args = [branch + '/', branch + '0']
          if (work.source.kind === 'products') args.push(branch)
          else if (!clone.prepare("SELECT 1 FROM entries WHERE path=? AND type='folder'").get(branch)) {
            throw /* plain-error: scan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('New folder needs a full scan')
          }
          clone.prepare('DELETE FROM grams WHERE ' + range).run(...args)
          clone.prepare('DELETE FROM entries WHERE ' + range).run(...args)
          clone.prepare('INSERT INTO pending VALUES(?,1)').run(branch)
        }
        clone.exec('UPDATE progress SET done=0,entries=(SELECT count(*) FROM entries); COMMIT')
      } finally { clone.close() }
      renameSync(temp, work.file)
    } catch (error) {
      // Watch events may refer to a new, renamed or already deleted branch.
      // Discard only the unpublished clone and rescan from the source root.
      if (existsSync(temp)) unlinkSync(temp)
      if (existsSync(work.file)) throw error
    }
  }
  const db = new DatabaseSync(work.file)
  try {
    const { root, kind, productFolders } = work.source
    const real = realpathSync(root)
    if (lstatSync(root).isSymbolicLink()) throw /* plain-error: scan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unexpected root link')
    const version = userVersion(db)
    const media = kind === 'media'
    const schema = media ? MEDIA_SCHEMA_VERSION : SCHEMA_VERSION
    if (version === 0) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE pending(path TEXT PRIMARY KEY, depth INTEGER NOT NULL) STRICT;
        INSERT INTO pending VALUES('',0);
        CREATE TABLE progress(done INTEGER, entries INTEGER, root TEXT) STRICT;
        CREATE TABLE entries(path TEXT PRIMARY KEY, parent TEXT, name TEXT, search TEXT,
          type TEXT, ext TEXT, size INTEGER, mtime REAL, rank INTEGER${media ? ', fileRevision TEXT' : ''}) STRICT;
        CREATE TABLE grams(pair TEXT, path TEXT, PRIMARY KEY(pair,path)) WITHOUT ROWID, STRICT;
        CREATE INDEX by_gram_path ON grams(path);
        PRAGMA user_version = ${schema};
      `)
      db.prepare('INSERT INTO progress VALUES(0,0,?)').run(real)
      db.exec('COMMIT')
    } else if (media && version === SCHEMA_VERSION) {
      // An unfinished v1 staging scan may resume. Published catalogs are always opened read-only.
      db.exec(`BEGIN IMMEDIATE; ALTER TABLE entries ADD COLUMN fileRevision TEXT;
        DELETE FROM entries; DELETE FROM grams; DELETE FROM pending; INSERT INTO pending VALUES('',0);
        UPDATE progress SET entries=0,done=0; PRAGMA user_version=${MEDIA_SCHEMA_VERSION}; COMMIT`)
    } else if (version !== schema) throw /* plain-error: scan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unknown catalog version')
    const progressRoot = (db.prepare('SELECT root FROM progress').get() as { root: string }).root
    if (progressRoot !== real) throw /* plain-error: scan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Root changed during scan')
    const push = db.prepare('INSERT INTO pending VALUES(?,?)')
    const insert = db.prepare(media ? 'INSERT INTO entries VALUES(?,?,?,?,?,?,?,?,?,?)' : 'INSERT INTO entries VALUES(?,?,?,?,?,?,?,?,?)')
    const gram = db.prepare('INSERT INTO grams VALUES(?,?)')
    const next = db.prepare('SELECT path, depth FROM pending ORDER BY rowid LIMIT 1')
    const finish = db.prepare('DELETE FROM pending WHERE path=?')
    let added = 0
    let done = 0
    db.exec('BEGIN IMMEDIATE')
    for (; done < work.batchSize; done++) {
      const dir = next.get()
      if (!dir) break
      const parent = String(dir.path)
      const depth = Number(dir.depth)
      const absolute = join(root, parent)
      const rel = relative(real, realpathSync(absolute))
      if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || lstatSync(absolute).isSymbolicLink()) {
        throw /* plain-error: scan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Source directory escaped its root')
      }
      // An incremental scan may start at a brand above the configured business folders.
      const inScope = !productFolders || productFolders.some(folder => parent === folder || parent.startsWith(folder + '/'))
      if (!inScope && parent && !productFolders.some(folder => folder.startsWith(parent + '/'))) {
        finish.run(parent)
        continue
      }
      const children = readdirSync(absolute, { withFileTypes: true })
      const product = inScope && kind === 'products' && parent !== '' && children.some(e => e.name === '原图' && e.isDirectory())
      if (product) {
        const lower = parent.toLowerCase()
        insert.run(parent, '', parent.split('/').at(-1) ?? parent, lower, 'product', '', 0, 0, 0)
        for (const pair of pairs(lower)) gram.run(pair, parent)
        added++
      } else {
        children.sort((a, b) => a.name.localeCompare(b.name) || (a.name < b.name ? -1 : 1))
        for (const [rank, entry] of children.entries()) {
          if (entry.isSymbolicLink() || /[\\\r\n]/u.test(entry.name)) continue
          const path = parent ? parent + '/' + entry.name : entry.name
          if (kind === 'products') {
            if (!inScope && !productFolders.some(folder => folder === path || folder.startsWith(path + '/'))) continue
            if (depth < 5 && entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== '原图') push.run(path, depth + 1)
            continue
          }
          const info = lstatSync(join(absolute, entry.name))
          if (!info.isDirectory() && !info.isFile()) continue
          if (info.isDirectory()) push.run(path, depth + 1)
          const lower = entry.name.toLowerCase()
          let mediaHash: string | null | undefined
          if (media) {
            mediaHash = info.isFile()
              ? createHash('sha256').update([info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':')).digest('hex')
              : null
          }
          insert.run(path, parent, entry.name, lower, info.isDirectory() ? 'folder' : 'file',
            extname(lower), info.size, info.mtimeMs, rank, ...(mediaHash === undefined ? [] : [mediaHash]))
          for (const pair of pairs(lower)) gram.run(pair, path)
          added++
        }
      }
      finish.run(parent)
    }
    db.prepare('UPDATE progress SET done=done+?, entries=entries+?').run(done, added)
    const progress = db.prepare('SELECT done,entries FROM progress').get()
    if (!progress) throw /* plain-error: scan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Missing scan progress')
    const pendingRow = db.prepare('SELECT COUNT(*) AS n FROM pending').get()
    const pending = Number(pendingRow?.n ?? 0)
    if (!pending) {
      if (kind === 'products') {
        const paths = db.prepare('SELECT path FROM entries').all().map(row => String(row.path))
        const rank = db.prepare('UPDATE entries SET rank=? WHERE path=?')
        paths.sort((a, b) => a.localeCompare(b) || (a < b ? -1 : 1)).forEach((path, i) => rank.run(i, path))
      }
      db.exec('CREATE INDEX IF NOT EXISTS by_page ON entries(parent,type,(-mtime),rank,path); CREATE INDEX IF NOT EXISTS by_folder ON entries(parent,type,rank,path)')
    }
    db.exec('COMMIT')
    if (!pending && quickCheck(db) !== 'ok') throw /* plain-error: page throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Invalid snapshot')
    return { count: Number(progress.entries), done: Number(progress.done), pending }
  } finally { db.close() }
}

function page(work: Extract<Work, { op: 'page' }>) {
  const db = new DatabaseSync(work.file, { readOnly: true })
  try {
    const schema = userVersion(db)
    if (schema !== SCHEMA_VERSION && !(schema === MEDIA_SCHEMA_VERSION && work.source.kind === 'media')) {
      throw /* plain-error: page throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unknown catalog version')
    }
    const { cursor, ...filter } = work.request
    const binding = fingerprint([work.scope, work.source.id, work.version, filter])
    const media = work.source.kind === 'media'
    const select = `SELECT path AS relativePath,name,mtime AS mtimeMs,size,rank${schema === MEDIA_SCHEMA_VERSION ? ',fileRevision' : ''} FROM entries WHERE `
    const values: SQLInputValue[] = [media ? filter.relativePath : '']
    let where = 'parent=?'
    if (!media && filter.relativePath) {
      where += ' AND path>=? AND path<?'
      values.push(filter.relativePath + '/', filter.relativePath + '0')
    }
    if (!media && filter.folders.length) {
      where += " AND EXISTS (SELECT 1 FROM json_each(?) AS allowed WHERE instr(entries.path, allowed.value || '/')=1)"
      values.push(JSON.stringify(filter.folders))
    }
    if (filter.query) {
      const pair = pairs(filter.query)[0]
      if (pair) {
        where += ' AND path IN (SELECT path FROM grams WHERE pair=?)'
        values.push(pair)
      }
      where += ' AND instr(search,?)>0'
      values.push(filter.query)
    }
    const folders = media ? db.prepare('SELECT name,path AS relativePath FROM entries WHERE ' + where +
      " AND type='folder' ORDER BY rank").all(...values) : []
    where += media ? " AND type='file' AND ext IN (SELECT value FROM json_each(?))" : " AND type='product'"
    if (media) values.push(JSON.stringify(filter.extensions))
    let total: number
    if (cursor !== undefined) {
      const decoded = decodeCursor(cursor, binding)
      const point = db.prepare('SELECT mtime,rank FROM entries WHERE path=?').get(decoded.path)
      if (!point || decoded.mtime !== point.mtime || decoded.rank !== point.rank) {
        throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(REFRESH)
      }
      total = decoded.total
      where += ' AND ((-mtime),rank)>(?,?)'
      values.push(-decoded.mtime, decoded.rank)
    } else {
      const totalRow = db.prepare('SELECT count(*) AS n FROM entries WHERE ' + where).get(...values)
      total = Number(totalRow?.n ?? 0)
    }
    const rows = db.prepare(select + where + ' ORDER BY (-mtime),rank LIMIT ?').all(...values, filter.limit + 1)
    const items = rows.slice(0, filter.limit).map(({ rank: _rank, ...rest }) => rest)
    const last = rows[filter.limit - 1]
    const point = last && rows.length > filter.limit
      ? { path: last.relativePath, mtime: last.mtimeMs, rank: last.rank, total } : undefined
    return { items, folders, total, indexVersion: work.version,
      ...(point ? { nextCursor: Buffer.from(JSON.stringify([fingerprint([binding, point]), point])).toString('base64url') } : {}) }
  } finally { db.close() }
}

function decodeCursor(cursor: string, binding: string) {
  try {
    const [mac, point] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as
      [string, { path: string; mtime: number; rank: number; total: number }]
    if (typeof point.path === 'string' && Number.isSafeInteger(point.total) && point.total >= 0
      && fingerprint([binding, point]) === mac) return point
  } catch (error) {
    throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(REFRESH, { cause: error })
  }
  throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(REFRESH)
}

function previews(dir: string, clear: boolean): number {
  if (!existsSync(dir)) return 0
  if (!lstatSync(dir).isDirectory()) throw /* plain-error: previews throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unexpected preview directory')
  let bytes = 0
  for (const shard of readdirSync(dir, { withFileTypes: true })) {
    if (!shard.isDirectory() || !/^[0-9a-f]{2}$/u.test(shard.name)) continue
    const folder = join(dir, shard.name)
    for (const file of readdirSync(folder, { withFileTypes: true })) {
      if (!file.isFile() || !/^[0-9a-f]{64}\.(?:webp|duration)$/u.test(file.name) || !file.name.startsWith(shard.name)) continue
      const path = join(folder, file.name)
      try {
        if (clear) unlinkSync(path)
        else bytes += lstatSync(path).size
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
    }
  }
  return bytes
}

function directory(file: string, parent: string) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const schema = userVersion(db)
    if (schema !== SCHEMA_VERSION && schema !== MEDIA_SCHEMA_VERSION) throw /* plain-error: reindex throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unknown directory index version')
    if (parent && !db.prepare("SELECT 1 FROM entries WHERE path=? AND type='folder'").get(parent)) throw /* plain-error: templateRows throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unlisted directory')
    return db.prepare(`SELECT name, CASE WHEN type='folder' THEN 'directory' ELSE 'file' END AS kind
      FROM entries WHERE parent=? ORDER BY type DESC,rank`).all(parent)
  } finally { db.close() }
}

function reindex(file: string): boolean {
  if (!existsSync(file)) return false
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA busy_timeout=500; REINDEX; PRAGMA optimize')
    if (quickCheck(db) !== 'ok') throw /* plain-error: runWork throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Invalid tenant database')
    return true
  } finally { db.close() }
}

function templateRows(file: string): unknown[] {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    if (userVersion(db) !== SCHEMA_VERSION) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unknown template index version')
    return db.prepare('SELECT body FROM templates ORDER BY position').all()
      .map((row) => {
        const parsed: unknown = JSON.parse(String(row.body))
        return parsed
      })
  } finally { db.close() }
}

const port = parentPort
if (!port) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unified storage worker requires a parent port')
function runWork(work: Work): unknown {
  if (work.op === 'reindex') return reindex(work.file)
  if (work.op === 'previews') return previews(work.dir, work.clear)
  if (work.op === 'directory') return directory(work.file, work.parent)
  if (work.op === 'templates') return templateRows(work.file)
  if (work.op === 'scan') return scan(work)
  return page(work)
}
port.on('message', ({ id, work }: { id: number; work: Work }) => {
  try {
    const result = runWork(work)
    port.postMessage({ id, result })
  } catch (error) {
    port.postMessage({ id, error: error instanceof Error && error.message === REFRESH
      ? REFRESH : 'Storage index unavailable. Check the configured source and retry.' })
  }
})
