/** Resumable copy and guarded cutover for product job history. */
import { z } from 'zod'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { productJobRecordSchema } from './product-jobs.ts'
import type { ProductJobsSqliteStore, ProductJobsStore } from './job-store.ts'
import { cloudMainClassificationSchema } from './cloud-main-source.ts'

const migrationRecordSchema = z.object({
  activeStore: z.enum(['legacy', 'sqlite']),
  status: z.enum(['idle', 'copying', 'paused', 'copied', 'verified', 'switched', 'rolled-back', 'failed']),
  tableIndex: z.number().int().min(0).max(2),
  cursor: z.string().nullable(),
  copied: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  error: z.string().nullable(),
  verified: z.boolean(),
  backup: z.boolean(),
  rollbackReady: z.boolean(),
}).strict()

/** Durable progress lives with the legacy product domain so restarts can discover the selected store. */
export const productJobMigrationDomain = defineDomain({
  name: 'product_job_migration', version: 1,
  tables: { state: domainTable(migrationRecordSchema) },
})

type MigrationRecord = z.infer<typeof migrationRecordSchema>
type StoreName = MigrationRecord['activeStore']
type TableName = 'jobs' | 'classifications'

const TABLES: readonly TableName[] = ['jobs', 'classifications']
const TABLE_BATCH = 500

function initialState(): MigrationRecord {
  return { activeStore: 'legacy', status: 'idle', tableIndex: 0, cursor: null,
    copied: 0, total: 0, error: null, verified: false, backup: false, rollbackReady: false }
}

function migrationReport(state: MigrationRecord, activeCount: number | null) {
  let progress = 0
  if (['copied', 'verified', 'switched', 'rolled-back'].includes(state.status)) progress = 100
  else if (state.total !== 0) progress = Math.min(100, Math.floor(100 * state.copied / state.total))
  return {
    count: activeCount,
    status: state.status,
    checkpoint: state.cursor === null ? (TABLES[state.tableIndex] ?? 'complete') : `${TABLES[state.tableIndex] ?? 'complete'}:${state.cursor}`,
    progress,
    error: state.error,
    verified: state.verified,
    backup: state.backup,
    rollbackReady: state.activeStore === 'sqlite' && state.rollbackReady,
  }
}

/**
 * Read migration progress without opening the full legacy job domain.
 * @param stateDomain - Legacy product domain holding durable migration state.
 * @param activeCount - Active job count for the selected store, or null when unavailable.
 * @returns Aggregate migration progress without job records or private paths.
 */
export function reportProductJobMigration(
  stateDomain: Domain<typeof productJobMigrationDomain>,
  activeCount: number | null,
): {
  count: number | null
  status: string
  checkpoint: string
  progress: number
  error: string | null
  verified: boolean
  backup: boolean
  rollbackReady: boolean
} {
  return migrationReport(stateDomain.table('state').get('jobs') ?? initialState(), activeCount)
}

function sameJson(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right) }

function table(store: ProductJobsStore, name: TableName) {
  return name === 'jobs' ? store.jobs : store.classifications
}

function count(store: ProductJobsStore): number { return store.count('jobs') + store.count('classifications') }

async function putRecord(store: ProductJobsStore, name: TableName, key: string, value: unknown): Promise<void> {
  if (name === 'jobs') await store.jobs.put(key, productJobRecordSchema.parse(value))
  else await store.classifications.put(key, cloudMainClassificationSchema.parse(value))
}

/** Product-owned migration adapter for the indexed jobs table and its checkpoint data. */
export class ProductJobMigration {
  constructor(
    private readonly stateDomain: Domain<typeof productJobMigrationDomain>,
    private readonly legacy: ProductJobsStore,
    private readonly sqlite: ProductJobsSqliteStore,
    private readonly hooks: {
      /** Refuse active generation and stop new writes before the final sync. */
      pauseWrites(): Promise<void>
      /** Resume writers if activation fails before the active store changes. */
      resumeWrites(): void
      /** Point the live provider at the store selected in durable metadata. */
      activate(store: StoreName): Promise<void>
      /** @returns whether any product job is executing. */
      hasActiveJobs(): boolean
    },
  ) {}

  /**
   * Read the current authoritative task store from durable migration metadata.
   * @returns The active task store selected in durable metadata.
   */
  selectedStore(): StoreName { return this.state().activeStore }

  /**
   * Read aggregate progress without exposing job records or private paths.
   * @returns Aggregate migration progress for the selected store.
   */
  report(): {
    count: number | null
    status: string
    checkpoint: string
    progress: number
    error: string | null
    verified: boolean
    backup: boolean
    rollbackReady: boolean
  } {
    const state = this.state()
    return migrationReport(state, state.activeStore === 'legacy' ? this.legacy.count('jobs') : this.sqlite.count('jobs'))
  }

  /**
   * Run one bounded migration action. No action silently selects SQLite for production.
   * @param action - Migration action to execute.
   * @param batchSize - Maximum records copied per batch, from 1 to 5000.
   */
  async run(action: 'start' | 'pause' | 'resume' | 'retry' | 'verify' | 'switch' | 'rollback' | 'rebuild', batchSize: number): Promise<void> {
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 5000) {
      throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: product job migration batchSize must be from 1 to 5000')
    }
    const state = this.state()
    switch (action) {
      case 'start':
        if (state.activeStore !== 'legacy') throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: jobs already use tenant SQLite')
        if (state.status !== 'idle' && state.status !== 'failed' && state.status !== 'rolled-back') throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job migration is already active')
        await this.resetTarget()
        await this.save({ ...initialState(), status: 'copying', total: count(this.legacy) })
        await this.copyBatch(batchSize)
        return
      case 'pause':
        if (state.status !== 'copying') throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: only a running copy can be paused')
        await this.save({ ...state, status: 'paused' })
        return
      case 'resume':
      case 'retry':
        if (state.status !== 'copying' && state.status !== 'paused' && state.status !== 'failed') {
          throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job migration has no resumable copy')
        }
        await this.save({ ...state, status: 'copying', error: null })
        await this.copyBatch(batchSize)
        return
      case 'verify':
        if (state.activeStore !== 'legacy') throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: verify the source before switching')
        if (state.status !== 'copied' && state.status !== 'verified' && state.status !== 'rolled-back') {
          throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: finish the bounded job copy before verification')
        }
        await this.syncToTarget()
        if (!this.equal(this.legacy, this.sqlite)) {
          await this.save({ ...this.state(), status: 'copied', verified: false, backup: false, rollbackReady: false,
            error: 'SQLite copy changed while verification was running; retry verification' })
          throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job verification failed')
        }
        if (!this.equalBackup()) {
          await this.save({ ...this.state(), status: 'copied', verified: false, backup: false, rollbackReady: false,
            error: 'Persisted job backup differs from the legacy records; retry verification' })
          throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job backup verification failed')
        }
        await this.save({ ...this.state(), status: 'verified', verified: true, backup: true, rollbackReady: true, error: null })
        return
      case 'switch':
        await this.switchToSqlite(state)
        return
      case 'rollback':
        await this.rollback(state)
        return
      case 'rebuild':
        if (state.activeStore !== 'legacy') throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: rebuild is available only while legacy jobs remain authoritative')
        await this.resetTarget()
        await this.save({ ...initialState(), status: 'copying', total: count(this.legacy) })
        await this.copyBatch(batchSize)
        return
    }
  }

  private state(): MigrationRecord { return this.stateDomain.table('state').get('jobs') ?? initialState() }

  private async save(state: MigrationRecord): Promise<void> { await this.stateDomain.table('state').put('jobs', state) }

  private async resetTarget(): Promise<void> {
    for (const name of TABLES) {
      let cursor: string | null = null
      while (true) {
        const page = this.sqlite.page(name, cursor, TABLE_BATCH)
        if (page.length === 0) break
        for (const [key] of page) await table(this.sqlite, name).delete(key)
        cursor = page.at(-1)?.[0] ?? null
        if (page.length < TABLE_BATCH) break
      }
    }
    this.sqlite.clearBackup()
  }

  private async copyBatch(batchSize: number): Promise<void> {
    let state = this.state()
    let remaining = batchSize
    try {
      while (remaining > 0 && state.tableIndex < TABLES.length) {
        const name = TABLES[state.tableIndex]
        if (name === undefined) break
        const requested = remaining
        const page = this.legacy.page(name, state.cursor, requested)
        for (const [key, value] of page) {
          await putRecord(this.sqlite, name, key, value)
          this.sqlite.putBackup(name, key, value)
        }
        if (page.length > 0) {
          state = { ...state, copied: state.copied + page.length, cursor: page.at(-1)?.[0] ?? state.cursor }
          remaining -= page.length
        }
        if (page.length < requested) {
          state = { ...state, tableIndex: state.tableIndex + 1, cursor: null }
        }
        await this.save(state)
      }
      await this.save({ ...state,
        status: state.tableIndex >= TABLES.length ? 'copied' : 'copying',
        total: count(this.legacy), error: null,
      })
    } catch (error: unknown) {
      await this.save({ ...state, status: 'failed', error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  private async syncToTarget(): Promise<void> { await this.reconcile(this.legacy, this.sqlite, true) }

  private async reconcile(source: ProductJobsStore, target: ProductJobsStore, backup: boolean): Promise<void> {
    for (const name of TABLES) {
      let cursor: string | null = null
      while (true) {
        const page = source.page(name, cursor, TABLE_BATCH)
        if (page.length === 0) break
        for (const [key, value] of page) {
          const existing = table(target, name).get(key)
          if (!sameJson(existing, value)) await putRecord(target, name, key, value)
          if (backup) this.sqlite.putBackup(name, key, value)
        }
        cursor = page.at(-1)?.[0] ?? null
        if (page.length < TABLE_BATCH) break
      }
      cursor = null
      while (true) {
        const page = target.page(name, cursor, TABLE_BATCH)
        if (page.length === 0) break
        for (const [key] of page) {
          if (table(source, name).get(key) === undefined) {
            await table(target, name).delete(key)
            if (backup) this.sqlite.deleteBackup(name, key)
          }
        }
        cursor = page.at(-1)?.[0] ?? null
        if (page.length < TABLE_BATCH) break
      }
    }
  }

  private equal(left: ProductJobsStore, right: ProductJobsStore): boolean {
    for (const name of TABLES) {
      if (left.count(name) !== right.count(name)) return false
      let cursor: string | null = null
      while (true) {
        const first = left.page(name, cursor, TABLE_BATCH)
        const second = right.page(name, cursor, TABLE_BATCH)
        if (first.length !== second.length) return false
        if (first.some(([key, value], index) => {
          const other = second[index]
          return other === undefined || key !== other[0] || !sameJson(value, other[1])
        })) return false
        if (first.length === 0) break
        cursor = first.at(-1)?.[0] ?? null
        if (first.length < TABLE_BATCH) break
      }
    }
    return true
  }

  private equalBackup(): boolean {
    for (const name of TABLES) {
      if (this.legacy.count(name) !== this.sqlite.countBackup(name)) return false
      let cursor: string | null = null
      while (true) {
        const expected = this.legacy.page(name, cursor, TABLE_BATCH)
        const saved = this.sqlite.pageBackup(name, cursor, TABLE_BATCH)
        if (expected.length !== saved.length) return false
        if (expected.some(([key, value], index) => {
          const other = saved[index]
          return other === undefined || key !== other[0] || !sameJson(value, other[1])
        })) return false
        if (expected.length === 0) break
        cursor = expected.at(-1)?.[0] ?? null
        if (expected.length < TABLE_BATCH) break
      }
    }
    return true
  }

  private async switchToSqlite(before: MigrationRecord): Promise<void> {
    if (before.activeStore !== 'legacy') return
    if (before.status !== 'verified' || !before.verified || !before.backup || !before.rollbackReady) {
      throw /* plain-error: switchToSqlite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: verify the job copy and persisted backup before switching')
    }
    let changed = false
    try {
      await this.hooks.pauseWrites()
      if (this.hooks.hasActiveJobs()) throw /* plain-error: switchToSqlite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: wait for active product jobs before switching storage')
      await this.reconcile(this.legacy, this.sqlite, true)
      if (!this.equal(this.legacy, this.sqlite) || !this.equalBackup()) {
        throw /* plain-error: switchToSqlite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: final product job verification or backup failed; legacy remains active')
      }
      const next: MigrationRecord = { ...this.state(), activeStore: 'sqlite', status: 'switched',
        verified: true, backup: true, rollbackReady: true, error: null, tableIndex: 2, cursor: null,
        total: count(this.legacy), copied: count(this.legacy) }
      await this.save(next)
      changed = true
      await this.hooks.activate('sqlite')
      this.hooks.resumeWrites()
    } catch (error: unknown) {
      if (changed) await this.save({ ...this.state(), activeStore: 'legacy', status: 'verified', error: error instanceof Error ? error.message : String(error) })
      this.hooks.resumeWrites()
      await this.save({ ...this.state(), error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  private async rollback(before: MigrationRecord): Promise<void> {
    if (before.activeStore !== 'sqlite' || !before.rollbackReady || !before.backup) {
      throw /* plain-error: rollback throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job rollback requires a verified SQLite copy and persisted backup')
    }
    let changed = false
    try {
      await this.hooks.pauseWrites()
      if (this.hooks.hasActiveJobs()) throw /* plain-error: rollback throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: wait for active product jobs before rolling back')
      await this.reconcile(this.sqlite, this.legacy, false)
      if (!this.equal(this.sqlite, this.legacy)) throw /* plain-error: rollback throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: rollback verification failed; SQLite remains active')
      const next = { ...before, activeStore: 'legacy' as const, status: 'rolled-back' as const,
        verified: false, rollbackReady: false, error: null, copied: count(this.sqlite), tableIndex: 2, cursor: null }
      await this.save(next)
      changed = true
      await this.hooks.activate('legacy')
      this.hooks.resumeWrites()
    } catch (error: unknown) {
      if (changed) await this.save({ ...this.state(), activeStore: 'sqlite', status: 'switched', error: error instanceof Error ? error.message : String(error) })
      this.hooks.resumeWrites()
      await this.save({ ...this.state(), error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }
}
