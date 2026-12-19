/** Durable commands and revision-checked deployment settings, separate from query caches. */
import { randomUUID } from 'node:crypto'
import { existsSync, statSync, statfsSync, type BigIntStatsFs } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import { z } from 'zod'
import { Cache } from './cache.ts'
import { Publisher } from './publisher.ts'
import { CatalogWorker, catalogDir, published } from './catalog.ts'
import { command } from './tenant.ts'
import { digest, tenantDir, tuning, type Settings, type Policy, type Tuning } from './settings.ts'

const SCHEMA_VERSION = 1
const quota = tuning.pick({ quotaBytes: true, diskQuotaBytes: true }).required()
const report = z.strictObject({
  count: z.number().int().nonnegative().nullable(), status: z.string().max(64),
  checkpoint: z.string().max(256), progress: z.number().min(0).max(100),
  error: z.string().max(1024).nullable(), verified: z.boolean(), backup: z.boolean(), rollbackReady: z.boolean(),
})
/** Only aggregate statistics cross from a tenant to the administrator. */
export const poll = z.strictObject({
  op: z.literal('poll'), reports: z.strictObject({ media: report.optional(), jobs: report.optional() }),
  completion: z.strictObject({ id: z.uuid(), success: z.boolean() }).optional(),
})
const actionSchema = z.strictObject({
  action: z.enum(['index.refresh', 'index.rebuild', 'task.pause', 'task.resume', 'tenant.quota.set', 'tenant.quota.reset',
    'tenant.cache.clear', 'tenant.index.rebuild', 'cache.expired.clear', 'cache.scope.clear', 'migration.start',
    'migration.pause', 'migration.resume', 'migration.retry', 'migration.verify', 'migration.switch', 'migration.rollback', 'config.update']),
  target: z.string().min(1).max(256), actor: z.string().trim().min(1).max(256), expectedRevision: z.number().int().optional(),
  config: z.record(z.string(), z.unknown()).optional(), requestId: z.string().min(1).max(160).optional(), confirmed: z.boolean().optional(),
})
type Action = z.infer<typeof actionSchema>
/** Effective byte quotas for one owner. */
interface QuotaLimits { quotaBytes: number; diskQuotaBytes: number }
/** Aggregate migration state for one owner dataset. */
interface MigrationView {
  count: number | null
  status: string
  checkpoint: string
  progress: number
  error: string | null
  verified: boolean
  backup: boolean
  rollbackReady: boolean
  id: string
  tenantId: string
  dataset: string
  taskId: SQLOutputValue
  sampledAt: string | null
}
/** Publication and active task metadata for one policy source. */
interface SourceOverview {
  id: string
  count: number | null
  updatedAt: string | null
  status: string
  progress: number
  error: string | null
  taskId: string | null
}
/** Sanitized administration snapshot returned to the gateway. */
interface ControlOverview {
  revision: number
  sampledAt: string
  overview: {
    status: string
    redis: string
    sqliteBytes: number | null
    freeBytes: number | null
    hitRate: number | null
    queryMs: number | null
    degraded: boolean
    errors: string[]
  }
  publicIndexes: SourceOverview[]
  tenants: {
    id: string
    mediaCount: number | null
    jobCount: number | null
    sqliteBytes: number
    cacheBytes: number | null
    diskCacheBytes: number | null
    quotaBytes: number
    diskQuotaBytes: number
  }[]
  cache: { id: string; bytes: number | null; hits: number; misses: number; evictions: number; status: string }[]
  migrations: MigrationView[]
  config: Tuning
  operations: (Record<string, SQLOutputValue> & { ts: string; summary: string })[]
}
/** Safe administrative failure. */
export class Conflict extends /* plain-error: Conflict is a package-local error class without a coded public error contract. */ Error {}

function bytes(file: string) {
  return existsSync(file) ? statSync(file).size : 0
}

/** Central record of accepted operations. Tenant adapters alone perform dataset writes. */
export class Control {
  /** Control database holding settings, quotas, commands and operation records. */
  readonly db: DatabaseSync
  /** Shared Redis cache and per-partition telemetry. */
  readonly cache: Cache
  /** Public catalog publisher and durable index jobs. */
  readonly publisher: Publisher
  /** Current validated tuning settings. */
  config: Tuning
  private revision: number
  private readonly settings: Settings
  private lastQuery: number | null = null
  private readonly previews = new CatalogWorker()
  private readonly disk = new Map<string, number>()

  constructor(settings: Settings, templates?: { build(root: string): Promise<readonly unknown[]> }) {
    this.settings = settings
    const db = this.db = new DatabaseSync(join(settings.dir, 'control.sqlite'))
    try {
      const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
      if (version !== 0 && version !== SCHEMA_VERSION) throw /* plain-error: Control throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unknown management schema')
      db.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA busy_timeout=500;
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,revision INTEGER,config TEXT) STRICT;
        INSERT OR IGNORE INTO settings VALUES(1,1,'{}');
        CREATE TABLE IF NOT EXISTS quotas(owner TEXT PRIMARY KEY,config TEXT) STRICT;
        CREATE TABLE IF NOT EXISTS reports(owner TEXT,dataset TEXT,body TEXT,updated INTEGER,PRIMARY KEY(owner,dataset)) STRICT;
        CREATE TABLE IF NOT EXISTS operations(request TEXT PRIMARY KEY,fingerprint TEXT,actor TEXT,action TEXT,
          target TEXT,started INTEGER,task TEXT,status TEXT) STRICT;
        CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY,owner TEXT,dataset TEXT,action TEXT,status TEXT,
          created INTEGER,updated INTEGER,parent TEXT) STRICT;
        CREATE INDEX IF NOT EXISTS outstanding ON commands(owner,status,created);
        CREATE INDEX IF NOT EXISTS operations_time ON operations(started);
        CREATE INDEX IF NOT EXISTS command_task ON commands(parent,status);
        CREATE INDEX IF NOT EXISTS command_dataset ON commands(owner,dataset,created);
        PRAGMA user_version=${SCHEMA_VERSION};
        COMMIT;
      `)
      const current = db.prepare('SELECT * FROM settings WHERE id=1').get()
      if (!current) throw /* plain-error: Control throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Missing control settings row')
      this.config = tuning.parse(JSON.parse(String(current.config)))
      this.revision = Number(current.revision)
      this.publisher = new Publisher(db, settings, () => this.config, templates)
      this.cache = new Cache(settings.environment, () => this.config)
    } catch (error) {
      db.close()
      throw error
    }
  }

  /**
   * Resolve the effective quotas for one authorized principal.
   * @param owner - Authorized principal.
   * @returns Current effective quota.
   */
  limits(owner: string): QuotaLimits {
    const row = this.db.prepare('SELECT config FROM quotas WHERE owner=?').get(owner)
    return row ? quota.parse(JSON.parse(String(row.config)))
      : { quotaBytes: this.config.quotaBytes, diskQuotaBytes: this.config.diskQuotaBytes }
  }

  /**
   * Record tenant reports, update command state, and offer the next queued command.
   * @param owner - Authenticated principal.
   * @param data - Tenant reports and optional completion receipt.
   * @returns The next queued command without claiming it.
   */
  deliver(owner: string, data: z.infer<typeof poll>): { diskQuotaBytes: number; command: z.infer<typeof command> | null } {
    if (data.completion) {
      const status = data.completion.success ? 'completed' : 'failed'
      this.db.prepare("UPDATE commands SET status=?,updated=? WHERE id=? AND owner=? AND status IN ('running','interrupted')")
        .run(status, Date.now(), data.completion.id, owner)
    }
    // One tenant writer polls serially. A new poll without a receipt cannot
    // establish whether its previous command committed. Never replay it blindly.
    this.db.prepare("UPDATE commands SET status='interrupted' WHERE owner=? AND status='running'").run(owner)
    for (const [dataset, body] of Object.entries(data.reports)) {
      if (body) this.db.prepare('INSERT OR REPLACE INTO reports VALUES(?,?,?,?)')
        .run(owner, dataset, JSON.stringify({ ...body, error: body.error ? 'Dataset operation failed' : null }), Date.now())
    }
    for (const [dataset, body] of Object.entries(data.reports)) {
      if (body?.status !== 'copying') continue
      const last = this.db.prepare('SELECT parent,status,action FROM commands WHERE owner=? AND dataset=? ORDER BY rowid DESC LIMIT 1').get(owner, dataset)
      if (last?.status === 'completed' && ['start', 'resume', 'retry', 'rebuild'].includes(String(last.action))) {
        this.enqueue(owner, dataset, 'resume', String(last.parent))
      }
    }
    const task = this.db.prepare(`SELECT id,dataset,action FROM commands WHERE owner=? AND status='queued'
      AND dataset IN (SELECT key FROM json_each(?)) ORDER BY created LIMIT 1`).get(owner, JSON.stringify(data.reports))
    return { diskQuotaBytes: this.limits(owner).diskQuotaBytes,
      command: task ? command.parse({ ...task, batchSize: this.config.migrationBatchSize }) : null }
  }

  /**
   * Attempt to claim one offered tenant task.
   * @param owner - Authenticated principal.
   * @param id - Offered task.
   * @param policy - Latest grants.
   * @returns Whether this request won the claim.
   */
  accept(owner: string, id: string, policy: Policy): boolean {
    const pending = this.db.prepare("SELECT action,dataset FROM commands WHERE owner=? AND id=? AND status='queued'").get(owner, id)
    if (!pending) return false
    if (pending.action === 'switch' && !policy.tenants.find(t => t.id === owner)?.rehearsed.some(item => item === pending.dataset)) {
      this.db.prepare("UPDATE commands SET status='failed' WHERE id=?").run(id)
      return false
    }
    const concurrent = this.db.prepare("SELECT COUNT(DISTINCT owner) AS n FROM commands WHERE status='running'").get()
    if (Number(concurrent?.n ?? 0) >= this.config.concurrency) return false
    return this.db.prepare("UPDATE commands SET status='running',updated=? WHERE id=? AND owner=? AND status='queued'")
      .run(Date.now(), id, owner).changes === 1
  }

  private migration(owner: string, dataset: string): MigrationView {
    const row = this.db.prepare('SELECT * FROM reports WHERE owner=? AND dataset=?').get(owner, dataset)
    const last = this.db.prepare('SELECT id,status FROM commands WHERE owner=? AND dataset=? ORDER BY created DESC,rowid DESC LIMIT 1').get(owner, dataset)
    const info = row ? report.parse(JSON.parse(String(row.body))) : {
      count: null, status: 'unknown', checkpoint: '', progress: 0, error: null, verified: false, backup: false, rollbackReady: false,
    }
    const pending = last && ['queued', 'running', 'interrupted', 'failed'].includes(String(last.status))
    const active = info.status === 'switched' || info.status === 'active'
    return { ...info, id: owner + ':' + dataset, tenantId: owner, dataset, taskId: last?.id ?? null,
      rollbackReady: active && info.rollbackReady,
      sampledAt: row ? new Date(Number(row.updated)).toISOString() : null,
      status: pending ? String(last.status) : info.status }
  }

  /**
   * Measure or clear recognized preview renditions for one tenant.
   * @param owner - Authorized tenant.
   * @param clear - Remove only recognized renditions.
   * @returns Sample completion.
   */
  async samplePreviews(owner: string, clear = false): Promise<void> {
    const dir = join(tenantDir(this.settings, owner), 'previews')
    this.disk.delete(owner)
    const value = await this.previews.run({ op: 'previews', dir, clear })
    this.disk.set(owner, z.number().nonnegative().parse(value))
  }

  /**
   * Stop the preview worker and reject outstanding samples.
   * @returns Completion of outstanding preview accounting.
   */
  closePreviews(): Promise<void> { return this.previews.close() }

  /**
   * Record the latency of the most recent public page request.
   * @param ms - Most recent public page latency.
   */
  recordQuery(ms: number): void { this.lastQuery = Math.round(ms * 100) / 100 }

  /**
   * Build a sanitized administration snapshot from current policy and state.
   * @param policy - Live authorized sources and tenants.
   * @returns Sanitized administration data.
   */
  overview(policy: Policy): ControlOverview {
    const publicIndexes = policy.sources.map(source => this.publisher.describe(source))
    const migrations = policy.tenants.flatMap(({ id }) => ['media', 'jobs'].map(dataset => this.migration(id, dataset)))
    const tenants = policy.tenants.map(({ id }) => {
      const at = tenantDir(this.settings, id)
      const size = ['media.sqlite', 'jobs.sqlite', 'legacy-history.sqlite', 'outputs.sqlite'].reduce((sum, file) => sum + bytes(join(at, file)) + bytes(join(at, file + '-wal')), 0)
      const count = (dataset: string) => migrations.find(m => m.tenantId === id && m.dataset === dataset)?.count ?? null
      return { id, mediaCount: count('media'), jobCount: count('jobs'), sqliteBytes: size,
        cacheBytes: this.cache.ready ? this.cache.sample(id).bytes : null, diskCacheBytes: this.disk.get(id) ?? null, ...this.limits(id) }
    })
    const cache = ['global', ...tenants.map(t => t.id)].map(id => ({ id, ...this.cache.sample(id),
      bytes: this.cache.ready ? this.cache.sample(id).bytes : null, status: this.cache.ready ? 'online' : 'degraded' }))
    const total = cache.reduce((sum, item) => sum + item.hits + item.misses, 0)
    const errors = publicIndexes.flatMap(item => item.error ? [item.id + ' ' + item.error] : [])
    const degraded = !this.cache.ready || errors.length > 0 || publicIndexes.some(item => item.count === null)
    let freeBytes: number | null = null
    let stats: BigIntStatsFs | undefined
    try {
      stats = statfsSync(this.settings.dir, { bigint: true })
    } catch (_statfsFailed) {
      // Capacity can be unknown while previously published catalogs remain readable.
    }
    if (stats !== undefined) freeBytes = Number(stats.bavail * stats.bsize)
    let sqliteBytes: number | null = tenants.reduce((sum, item) => sum + item.sqliteBytes, bytes(join(this.settings.dir, 'control.sqlite')))
    for (const source of policy.sources) {
      try {
        const dir = catalogDir(this.settings, source)
        sqliteBytes += bytes(join(dir, published(dir).version + '.sqlite'))
      } catch (_error) { sqliteBytes = null; break }
    }
    const overview = { status: degraded ? 'degraded' : 'online', redis: this.cache.ready ? 'online' : 'offline', sqliteBytes, freeBytes,
      hitRate: total ? cache.reduce((sum, item) => sum + item.hits, 0) / total : null, queryMs: this.lastQuery, degraded, errors }
    const operations = this.db.prepare('SELECT actor,action,target,started,task AS taskId,status FROM operations ORDER BY started DESC LIMIT 50').all()
    return {
      revision: this.revision, sampledAt: new Date().toISOString(), overview, publicIndexes, tenants, cache,
      migrations, config: this.config,
      operations: operations.map(row => ({
        ...row,
        ts: new Date(Number(row.started)).toISOString(),
        summary: `${String(row.status)} ${String(row.taskId)}`,
      })),
    }
  }

  private enqueue(owner: string, dataset: string, action: string, parent: string) {
    if (action === 'start') {
      const copy = this.db.prepare(`SELECT parent FROM commands WHERE owner=? AND dataset=? AND action IN ('start','retry','resume')
        AND status IN ('queued','running') ORDER BY rowid DESC LIMIT 1`).get(owner, dataset)
      if (copy) return String(copy.parent)
    }
    const pending = this.db.prepare("SELECT parent,status FROM commands WHERE owner=? AND dataset=? AND action=? AND status IN ('queued','running')")
      .get(owner, dataset, action)
    if (pending) return String(pending.parent)
    this.db.prepare("INSERT INTO commands VALUES(?,?,?,?,'queued',?,?,?)").run(randomUUID(), owner, dataset, action, Date.now(), Date.now(), parent)
    return parent
  }

  private change(policy: Policy, input: Action, id: string) {
    const { target, action, config } = input
    const tenant = policy.tenants.find(t => t.id === target)
    if (action.startsWith('index.') || action.startsWith('task.')) {
      const task = action.startsWith('task.') ? this.db.prepare('SELECT target,signature FROM scans WHERE id=?').get(target) : undefined
      const source = policy.sources.find(item => item.id === (action.startsWith('task.') ? task?.target : target))
      if (!source || task && task.signature !== digest(source)) throw new Conflict('Unknown public source or expired index task')
      return this.publisher.schedule(source, action)
    }
    if (action.startsWith('migration.')) {
      const [owner, dataset] = target.split(':')
      if (!owner || !dataset || target !== owner + ':' + dataset || !policy.tenants.some(t => t.id === owner)
        || !['media', 'jobs'].includes(dataset)) throw new Conflict('Unknown dataset')
      const state = this.migration(owner, dataset)
      if (action === 'migration.switch' && !policy.tenants.find(t => t.id === owner)?.rehearsed.some(item => item === dataset)) {
        throw new Conflict('A verified rollback rehearsal is required before cutover')
      }
      if (action === 'migration.rollback' && !state.rollbackReady || action === 'migration.switch' && (!state.verified || !state.backup || state.rollbackReady)) {
        throw new Conflict('Dataset recovery prerequisites are incomplete')
      }
      return { taskId: this.enqueue(owner, dataset, action.slice(10), id), status: 'queued' }
    }
    if (action === 'tenant.index.rebuild' && tenant) {
      const media = this.enqueue(target, 'media', 'rebuild', id)
      this.enqueue(target, 'jobs', 'rebuild', media)
      return { taskId: media, status: 'queued' }
    }
    if (action === 'config.update' || action.startsWith('tenant.quota.')) {
      if (input.expectedRevision !== this.revision) throw new Conflict('Settings changed. Refresh before saving.')
      if (action === 'config.update' && target === 'system' && config) {
        this.config = tuning.parse({ ...this.config, ...config })
      } else if (tenant && action === 'tenant.quota.reset') this.db.prepare('DELETE FROM quotas WHERE owner=?').run(target)
      else if (tenant && action === 'tenant.quota.set' && config) {
        this.db.prepare('INSERT OR REPLACE INTO quotas VALUES(?,?)').run(target, JSON.stringify(quota.parse(config)))
      } else throw new Conflict('Invalid configuration target')
      this.db.prepare('UPDATE settings SET revision=?,config=? WHERE id=1').run(++this.revision, JSON.stringify(this.config))
      return { taskId: id, status: 'completed' }
    }
    if (!tenant && (target !== 'global' || action === 'tenant.cache.clear')) throw new Conflict('Invalid cache scope')
    return { taskId: id, status: 'running' }
  }

  /**
   * Validate, record, and execute one administrative action.
   * @param policy - Current authority.
   * @param body - Gateway-authenticated request.
   * @returns Idempotent operation result.
   */
  async perform(policy: Policy, body: unknown): Promise<{ taskId: string; status: string }> {
    const input = actionSchema.parse(body)
    const { action, target, actor } = input
    if (!['index.refresh', 'task.pause', 'task.resume', 'migration.verify', 'migration.pause', 'migration.resume', 'migration.retry'].includes(action)
      && !input.confirmed) throw new Conflict('Explicit confirmation required')
    const request = input.requestId ?? randomUUID()
    const fingerprint = digest(input)
    const previous = this.db.prepare('SELECT * FROM operations WHERE request=?').get(request)
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new Conflict('Request identifier already in use')
      return { taskId: String(previous.task), status: String(previous.status) }
    }
    const oldConfig = this.config
    const oldRevision = this.revision
    this.db.exec('BEGIN IMMEDIATE')
    let result: { taskId: string; status: string }
    try {
      result = this.change(policy, input, randomUUID())
      this.db.prepare('INSERT INTO operations VALUES(?,?,?,?,?,?,?,?)')
        .run(request, fingerprint, actor, action, target, Date.now(), result.taskId, result.status)
      this.db.exec('COMMIT')
    } catch (error) {
      this.config = oldConfig
      this.revision = oldRevision
      this.db.exec('ROLLBACK')
      throw error
    }
    if (action.startsWith('cache.') || action === 'tenant.cache.clear') {
      try {
        const scopes = action === 'cache.expired.clear' && target === 'global' ? ['global', ...policy.tenants.map(t => t.id)] : [target]
        for (const scope of scopes) {
          if (scope !== 'global' && action !== 'cache.expired.clear') await this.samplePreviews(scope, true)
          await this.cache.execute(scope, 0, action === 'cache.expired.clear' ? 'expired' : 'clear')
        }
        result.status = 'completed'
      } catch (_error) {
        result.status = 'failed'
        throw new Conflict('Cache cleanup incomplete. Check Redis and preview storage before retrying.')
      } finally {
        this.db.prepare('UPDATE operations SET status=? WHERE request=?').run(result.status, request)
      }
    }
    return result
  }

  /** Reconcile task outcomes while preserving unknown outcomes for operator review. */
  reconcile(): void {
    this.db.prepare("UPDATE commands SET status='interrupted' WHERE status='running' AND updated<?").run(Date.now() - 3600000)
    this.db.exec(`UPDATE operations SET status=COALESCE(
      (SELECT status FROM scans WHERE scans.id=operations.task),
      (SELECT CASE WHEN SUM(status='failed')>0 THEN 'failed' WHEN SUM(status='interrupted')>0 THEN 'interrupted'
        WHEN SUM(status='running')>0 THEN 'running' WHEN SUM(status='queued')>0 THEN 'queued'
        WHEN COUNT(*)>0 THEN 'completed' END FROM commands WHERE parent=operations.task),status)
      WHERE status IN ('running','queued','paused','interrupted')`)
  }
}
