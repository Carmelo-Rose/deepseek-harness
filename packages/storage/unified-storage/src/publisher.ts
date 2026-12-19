/** A single publisher owns staged snapshots and durable index jobs. */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync, unlinkSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { join, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { CatalogWorker, catalogDir, published, scanResult } from './catalog.ts'
import { digest, readPolicy, type Settings, type Source, type Tuning } from './settings.ts'

type Job = {
  id: string
  target: string
  status: string
  progress: number
  error: string | null
  updated: number
  signature: string
}

/** A paused job keeps its private SQLite queue. Only complete generations get a pointer. */
export class Publisher {
  private readonly running = new Map<string, { worker: CatalogWorker; work: Promise<void> }>()
  private readonly watchers = new Map<string, FSWatcher>()
  private readonly retryWatchAt = new Map<string, number>()
  private readonly dirty = new Map<string, Set<string>>()
  private closing = false

  constructor(
    private readonly db: DatabaseSync,
    private readonly settings: Settings,
    private readonly config: () => Tuning,
    private readonly templates?: { build(root: string): Promise<readonly unknown[]> },
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS scans (
      target TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, signature TEXT NOT NULL, status TEXT NOT NULL,
      progress REAL NOT NULL, error TEXT, updated INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS reconciliations (
        signature TEXT PRIMARY KEY, completed INTEGER NOT NULL) STRICT`)
  }

  private job(source: Source): Job | undefined {
    return this.db.prepare('SELECT * FROM scans WHERE target=? AND signature=?').get(source.id, digest(source)) as Job | undefined
  }

  /**
   * Describe publication state and active task metadata for one policy source.
   * @param source - Policy source.
   * @returns Publication and active task metadata.
   */
  describe(source: Source): {
    id: string
    count: number | null
    updatedAt: string | null
    status: string
    progress: number
    error: string | null
    taskId: string | null
  } {
    const job = this.job(source)
    let count: number | null = null
    let updatedAt: string | null = null
    try {
      ({ count, updatedAt } = published(catalogDir(this.settings, source)))
    } catch (_missingPointer) {
      // A missing or damaged pointer is unknown, never an empty source.
    }
    const warning = this.retryWatchAt.has(digest(source))
      ? 'Directory notifications unavailable. Periodic reconciliation remains enabled.' : null
    return { id: source.id, count, updatedAt, status: job?.status ?? 'pending',
      progress: job?.progress ?? 0, error: job?.error ?? warning, taskId: job?.id ?? null }
  }

  /**
   * Queue, pause, or resume the index job for one policy source.
   * @param source - Policy source.
   * @param action - Authorized index command.
   * @returns Durable job identity.
   */
  schedule(source: Source, action: string): { taskId: string; status: string } {
    const job = this.job(source)
    if (action === 'task.pause' || action === 'task.resume') {
      if (!job || !['running', 'paused', 'queued'].includes(job.status)) throw /* plain-error: schedule throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Index job is not active')
      const status = action === 'task.pause' ? 'paused' : 'queued'
      this.db.prepare('UPDATE scans SET status=? WHERE id=?').run(status, job.id)
      return { taskId: job.id, status }
    }
    if (job && ['running', 'paused', 'queued'].includes(job.status)) return { taskId: job.id, status: job.status }
    if (action === 'index.rebuild') this.dirty.delete(digest(source))
    const taskId = randomUUID()
    this.db.prepare('INSERT OR REPLACE INTO scans VALUES(?,?,?,?,0,NULL,?)')
      .run(source.id, taskId, digest(source), 'queued', Date.now())
    return { taskId, status: 'queued' }
  }

  /**
   * Reconcile watchers and index jobs against the latest policy, scheduling periodic repairs.
   * @param sources - Latest authorized sources.
   */
  tick(sources: Source[]): void {
    const config = this.config()
    const live = new Set(sources.map(source => digest(source)))
    for (const [key, watcher] of this.watchers) {
      if (config.watch && live.has(key)) continue
      watcher.close()
      this.watchers.delete(key)
    }
    for (const key of this.retryWatchAt.keys()) {
      if (!config.watch || !live.has(key)) this.retryWatchAt.delete(key)
    }
    for (const key of this.dirty.keys()) {
      if (!live.has(key)) this.dirty.delete(key)
    }
    for (const source of sources) {
      const key = digest(source)
      if (config.watch && !this.watchers.has(key) && (this.retryWatchAt.get(key) ?? 0) <= Date.now()) {
        const retry = () => this.retryWatchAt.set(key, Date.now() + config.retrySeconds * 1000)
        const started = Date.now()
        try {
          const watcher = watch(source.root, { recursive: true, persistent: false }, (_event, filename) => {
            const changed = filename?.split(sep).join('/')
            if (changed && source.productFolders && !source.productFolders.some(folder =>
              changed === folder || changed.startsWith(folder + '/') || folder.startsWith(changed + '/'))) return
            const branches = this.dirty.get(key) ?? new Set<string>()
            const parts = filename?.split(sep)
            const branch = parts && parts.length > 1 ? parts[0] : ''
            if (!branch || branches.size >= 128) {
              branches.clear()
              branches.add('')
            } else if (!branches.has('')) branches.add(branch)
            this.dirty.set(key, branches)
          })
          watcher.on('error', () => {
            if (this.watchers.get(key) !== watcher || this.closing) return
            watcher.close()
            this.watchers.delete(key)
            retry()
            // An unsupported SMB watcher can fail immediately on every attempt.
            // Only reconcile a lost established subscription ahead of the normal interval.
            if (Date.now() - started >= 1000) this.dirty.set(key, new Set(['']))
          })
          this.watchers.set(key, watcher)
          this.retryWatchAt.delete(key)
        } catch (_error) {
          retry()
        }
      }
      let job = this.job(source)
      // Incremental publications must never postpone repair of a missed notification.
      const lastFull = this.db.prepare('SELECT completed FROM reconciliations WHERE signature=?').get(key)
      const due = !lastFull || Date.now() - Number(lastFull.completed) >= config.reconcileSeconds * 1000
      if (!job || job.status === 'completed' && (this.dirty.has(key) || due)
        || job.status === 'failed' && Date.now() - job.updated >= config.retrySeconds * 1000) {
        if (job?.status === 'failed' || due) this.dirty.delete(key)
        this.schedule(source, 'index.refresh')
        job = this.job(source)
      }
      if (!job || !['queued', 'running'].includes(job.status) || this.running.has(source.id)
        || this.running.size >= config.concurrency || this.closing) continue
      if (due) this.dirty.delete(key)
      const worker = new CatalogWorker()
      const work = this.build(source, job, worker).catch(() => {
        if (!this.closing) this.db.prepare("UPDATE scans SET status='failed',error=?,updated=? WHERE id=?")
          .run('Index publication failed. Check the source and local disk.', Date.now(), job.id)
      }).finally(() => {
        void worker.close().finally(() => { this.running.delete(source.id) })
      })
      this.running.set(source.id, { worker, work })
    }
  }

  private async build(source: Source, job: Job, worker: CatalogWorker): Promise<void> {
    let aborting = this.closing
    const dir = catalogDir(this.settings, source)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, job.id + '.sqlite')
    const branches = this.dirty.get(job.signature)
    this.dirty.delete(job.signature)
    let incremental: { from: string; branches: string[] } | undefined
    if (existsSync(join(dir, 'current.json'))) {
      let previous: ReturnType<typeof published> | undefined
      try {
        previous = published(dir)
      } catch (_damagedMetadata) {
        // Damaged derived metadata requires a full scan.
      }
      if (previous !== undefined) {
        if (previous.version === job.id) {
          this.db.prepare("UPDATE scans SET status='completed',progress=100,updated=? WHERE id=?").run(Date.now(), job.id)
          return
        }
        if (branches?.size && !branches.has('') && !existsSync(file)) {
          incremental = { from: join(dir, previous.version + '.sqlite'), branches: [...branches] }
        }
      }
    }
    // A resumed staging file may be a branch clone. Only credit a known full build.
    const full = !incremental && !existsSync(file)
    this.db.prepare("UPDATE scans SET status='running' WHERE id=?").run(job.id)
    for (;;) {
      aborting ||= this.closing
      if (aborting || this.job(source)?.status !== 'running') return
      const scanOptions = incremental
        ? { op: 'scan' as const, file, source, batchSize: 64, incremental }
        : { op: 'scan' as const, file, source, batchSize: 64 }
      const result = source.kind === 'templates' ? await this.buildTemplates(source, file)
        : scanResult.parse(await worker.run(scanOptions))
      incremental = undefined
      aborting ||= this.closing
      if (aborting || this.job(source)?.status !== 'running') return
      this.db.prepare('UPDATE scans SET progress=? WHERE id=?')
        .run(Math.floor(100 * result.done / (result.done + result.pending)), job.id)
      if (result.pending) continue
      const current = readPolicy(this.settings).sources.find(item => item.id === source.id)
      if (!current || digest(current) !== job.signature) throw /* plain-error: build throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Publication policy changed')
      const check = new DatabaseSync(file, { readOnly: true })
      try {
        if (check.prepare('SELECT entries FROM progress').get()?.entries !== result.count) throw /* plain-error: build throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unverified count')
      } finally { check.close() }
      const pointer = join(dir, 'current.json')
      let previous: string | undefined
      if (existsSync(pointer)) {
        try { previous = published(dir).version } catch (_error) {
          // A verified new snapshot can replace a damaged derived pointer.
        }
      }
      const temp = join(dir, job.id + '.tmp')
      writeFileSync(temp, JSON.stringify({ version: job.id, count: result.count, updatedAt: new Date().toISOString() }),
        { mode: 0o600, flush: true })
      renameSync(temp, pointer)
      if (full) this.db.prepare('INSERT OR REPLACE INTO reconciliations VALUES(?,?)').run(job.signature, Date.now())
      this.db.prepare("UPDATE scans SET status='completed',progress=100,updated=? WHERE id=?").run(Date.now(), job.id)
      for (const name of readdirSync(dir)) {
        const previousFile = previous === undefined ? '' : `${previous}.sqlite`
        if (name === `${job.id}.sqlite` || (previousFile !== '' && name === previousFile) || !/^[a-f0-9-]{36}\.sqlite$/u.test(name)) continue
        try { unlinkSync(join(dir, name)) } catch (_error) {
          // A Windows reader may still have the old generation open. Reclaim on a later publication.
        }
      }
      return
    }
  }

  private async buildTemplates(source: Source, file: string) {
    if (!this.templates) throw /* plain-error: buildTemplates throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Template validator is unavailable')
    const rows = await this.templates.build(source.root)
    const db = new DatabaseSync(file)
    try {
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS progress(entries INTEGER) STRICT;
        CREATE TABLE IF NOT EXISTS templates(position INTEGER PRIMARY KEY, body TEXT NOT NULL) STRICT;
        DELETE FROM progress;
        DELETE FROM templates;
        PRAGMA user_version=1;`)
      const insert = db.prepare('INSERT INTO templates VALUES(?,?)')
      rows.forEach((row, i) => insert.run(i, JSON.stringify(row)))
      db.prepare('INSERT INTO progress VALUES(?)').run(rows.length)
      db.exec('COMMIT')
      return { count: rows.length, pending: 0, done: 1 }
    } finally { db.close() }
  }

  /**
   * Close watchers and workers while leaving their queues on disk.
   * @returns Settlement of all workers. Their queues remain on disk for restart.
   */
  async close(): Promise<void> {
    this.closing = true
    for (const watcher of this.watchers.values()) watcher.close()
    await Promise.all([...this.running.values()].map(async ({ worker, work }) => {
      await worker.close()
      await work
    }))
  }
}
