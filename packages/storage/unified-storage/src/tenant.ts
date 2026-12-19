/** Tenant-side authorization and local fallback when the publisher is offline. */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { PreviewFiles } from './preview-files.ts'
import type { LegacyJournal } from './journal.ts'
import type { BrowsePage, BrowseRequest, Dataset, DatasetOwner, OriginalFilesManifest, ProductRequest, UnifiedStorage } from './index.ts'
import { CatalogWorker, catalogDir, pageSchema, published, querySchema } from './catalog.ts'
import { AccessDenied, checkOutput, digest, grant, tenantDir, type Settings } from './settings.ts'

/** Commands stay queued in the publisher's database until a live owner accepts one. */
export const command = z.strictObject({
  id: z.uuid(), dataset: z.enum(['media', 'jobs']),
  action: z.enum(['start', 'pause', 'resume', 'retry', 'verify', 'switch', 'rollback', 'rebuild']),
  batchSize: z.number().int().positive(),
})
const delivery = z.strictObject({
  diskQuotaBytes: z.number().int().nonnegative(),
  command: command.nullable(),
})
const ORIGINAL_MANIFEST_TTL_MS = 10_000
const ORIGINAL_MANIFEST_MAX_ENTRIES = 128
const ORIGINAL_MANIFEST_MAX_BYTES = 1024 * 1024

interface OriginalManifestEntry { expires: number; json: string; bytes: number }
interface OriginalManifestLoad { generation: object; promise: Promise<string> }

/** Public and tenant readers use identical immutable snapshot paths. */
export class Tenant implements UnifiedStorage {
  private readonly dir: string
  readonly previews: PreviewFiles
  private readonly worker = new CatalogWorker()
  private readonly owners = new Map<Dataset, DatasetOwner>()
  private readonly pending = new Map<string, Promise<unknown>>()
  private readonly timer: NodeJS.Timeout
  private polling: Promise<void> | undefined
  private budget = 0
  private completion: { id: string; success: boolean } | undefined
  private readonly stop = new AbortController()
  // A one-second burst buffer for validated public metadata only. Never retain private overlays.
  private readonly recentPages = new Map<string, { expires: number; json: string; bytes: number }>()
  private recentBytes = 0
  // One immutable public snapshot per tenant. Never store private template names or counts.
  private templateSnapshot: { key: string; json: string } | undefined
  // Validated originals listings are on-demand, authorization-bound and bounded in memory.
  private readonly originalManifests = new Map<string, OriginalManifestEntry>()
  private readonly originalManifestLoads = new Map<string, OriginalManifestLoad>()
  private readonly originalManifestPending = new Set<Promise<string>>()
  private originalManifestBytes = 0

  constructor(private readonly settings: Settings, private readonly history?: LegacyJournal) {
    this.dir = tenantDir(settings, settings.principal)
    this.previews = new PreviewFiles(join(this.dir, 'previews'), () => this.budget)
    const poll = () => {
      this.polling ??= this.sync().catch(() => {
        // No command can execute without an authenticated delivery. Retry on the next poll.
      }).finally(() => { this.polling = undefined })
    }
    this.timer = setInterval(poll, 2000)
    this.timer.unref()
    poll()
  }

  private token(): string {
    return z.string().regex(/^[a-f0-9]{64}$/).parse(readFileSync(join(this.dir, 'access.key'), 'utf8').trim())
  }

  private async request(body: object, timeout: number): Promise<unknown> {
    return (await this.response(body, timeout, this.token())).json()
  }

  private async response(body: object, timeout: number, token: string): Promise<Response> {
    const result = await fetch(`http://127.0.0.1:${this.settings.port}/v1/tenant`, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ ...body, principal: this.settings.principal }),
      signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(timeout)]),
    })
    if (result.status === 403 || result.status === 401) throw new AccessDenied()
    if (!result.ok) throw /* plain-error: response throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage publisher unavailable')
    return result
  }

  private async sync(): Promise<void> {
    grant(this.settings)
    const reports: Partial<Record<Dataset, unknown>> = {}
    for (const [dataset, owner] of this.owners) {
      try {
        const report = await owner.report()
        reports[dataset] = { ...report, backup: report.backup && this.history?.ready(dataset) === true }
      } catch (_error) {
        reports[dataset] = { count: null, status: 'failed', checkpoint: '', progress: 0, error: 'Dataset unavailable',
          verified: false, backup: false, rollbackReady: false }
      }
    }
    const data = delivery.parse(await this.request({ op: 'poll', reports, completion: this.completion }, 1500))
    this.budget = data.diskQuotaBytes
    this.completion = undefined
    const task = data.command
    if (!task || this.stop.signal.aborted) return
    const owner = this.owners.get(task.dataset)
    if (!owner) return
    grant(this.settings)
    const accepted = z.boolean().parse(await this.request({ op: 'accept', id: task.id }, 1500))
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- sync loop can abort between poll and claim.
    if (this.stop.signal.aborted) return
    if (!accepted) return
    try {
      if (task.action === 'switch') {
        const authority = grant(this.settings)
        const status = await owner.report()
        if (grant(this.settings).stamp !== authority.stamp || !this.history?.ready(task.dataset)
          || !status.backup || !status.verified) throw /* plain-error: sync throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Legacy backup missing or incomplete')
      }
      if (task.action === 'rebuild') {
        const built = await this.worker.run({ op: 'reindex', file: this.databasePath(task.dataset) })
        if (task.dataset === 'jobs') await this.worker.run({ op: 'reindex', file: this.outputIndexPath() })
        if (!built) throw /* plain-error: sync throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('No tenant database is available to reindex')
      } else await owner.run(task.action, task.batchSize)
      this.completion = { id: task.id, success: true }
    } catch (_error) {
      // The adapter owns recovery and reports its durable state on the next poll.
      this.completion = { id: task.id, success: false }
    }
  }

  /** @inheritdoc */
  databasePath(dataset: Dataset): string {
    grant(this.settings)
    return join(this.dir, dataset + '.sqlite')
  }

  /** @inheritdoc */
  outputIndexPath(): string {
    this.authorizeTenant()
    return join(this.dir, 'outputs.sqlite')
  }

  /** @inheritdoc */
  authorizeTenant(): void { grant(this.settings) }

  /** @inheritdoc */
  authorizeRoot(root: string): void { grant(this.settings, root) }

  /** @inheritdoc */
  authorizeOutput(root: string): void {
    checkOutput(this.settings, root)
  }

  /** @inheritdoc */
  registerDataset(dataset: Dataset, owner: DatasetOwner): () => void {
    if (this.owners.has(dataset)) throw /* plain-error: registerDataset throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage dataset already registered')
    this.owners.set(dataset, owner)
    return () => { if (this.owners.get(dataset) === owner) this.owners.delete(dataset) }
  }

  private async once<T>(key: string, load: () => Promise<T>): Promise<T> {
    const previous = this.pending.get(key)
    if (previous) return previous as Promise<T>
    if (this.pending.size >= 128 || this.stop.signal.aborted) throw /* plain-error: once throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage busy. Retry the request.')
    const work = load().finally(() => this.pending.delete(key))
    this.pending.set(key, work)
    return work
  }

  /** @inheritdoc */
  async cached<T>(dataset: Dataset, version: string, request: unknown, load: () => Promise<T>): Promise<T> {
    const { stamp } = grant(this.settings)
    const normalized: unknown = JSON.parse(JSON.stringify(request, (_key, value: unknown) => {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => {
        if (a < b) return -1
        return a === b ? 0 : 1
      }))
    }))
    const key = digest([this.settings.environment, this.settings.principal, stamp, dataset, version, normalized])
    const result = await this.once(key, async () => {
      const sign = (value: string) => createHmac('sha256', this.token()).update(key).update(value).digest('hex')
      try {
        const hit = await this.request({ op: 'get', key }, 200)
        if (typeof hit === 'string' && sign(hit.slice(64)) === hit.slice(0, 64)) return JSON.parse(hit.slice(64)) as T
      } catch (error) {
        if (error instanceof AccessDenied) throw error
      }
      const value = await load()
      if (grant(this.settings).stamp !== stamp) throw new AccessDenied()
      try {
        const text = JSON.stringify(value)
        if (text && Buffer.byteLength(text) <= 512 * 1024) await this.request({ op: 'put', key, value: sign(text) + text }, 200)
      } catch (error) {
        if (error instanceof AccessDenied) throw error
      }
      return value
    })
    if (grant(this.settings).stamp !== stamp) throw new AccessDenied()
    return result
  }

  private rememberPage(key: string, json: string): void {
    const bytes = Buffer.byteLength(json)
    const limit = 128 * 1024
    if (bytes > limit || this.stop.signal.aborted) return
    const now = performance.now()
    for (const [id, entry] of this.recentPages) {
      if (id !== key && entry.expires > now && this.recentPages.size < 4 && this.recentBytes + bytes <= limit) continue
      this.recentPages.delete(id)
      this.recentBytes -= entry.bytes
    }
    this.recentPages.set(key, { expires: now + 1000, bytes, json })
    this.recentBytes += bytes
  }

  private async page(root: string, kind: 'media' | 'products', input: ProductRequest | BrowseRequest) {
    const { stamp, source } = grant(this.settings, root)
    if (!source) return undefined
    if (source.kind !== kind) throw new AccessDenied()
    const dir = catalogDir(this.settings, source)
    const { version } = published(dir)
    const prefix = relative(source.root, root).split(sep).join('/')
    const folder = 'relativePath' in input ? input.relativePath : ''
    const folders = input.folders?.map(item => [prefix, item.replaceAll('\\', '/')].filter(Boolean).join('/'))
    const request = querySchema.parse({ ...input, folders, relativePath: [prefix, folder].filter(Boolean).join('/') })
    const scope = digest([this.settings.environment, source, version])
    const bind = (token: string) => digest([stamp, this.settings.principal, token])
    if (request.cursor !== undefined) {
      const token = request.cursor.slice(64)
      if (bind(token) !== request.cursor.slice(0, 64)) throw /* plain-error: page throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Catalog changed. Refresh the list.')
      request.cursor = token
    }
    const key = digest([scope, stamp, this.settings.principal, request])
    const page = await this.once(key, async () => {
      try {
        const token = this.token()
        const localKey = digest([key, token])
        const previous = this.recentPages.get(localKey)
        if (previous && previous.expires > performance.now()) {
          return pageSchema.parse(JSON.parse(previous.json))
        }
        const result = await this.response({ op: 'page', source: source.id, version, request }, 350, token)
        const response = pageSchema.parse(await result.json())
        if (response.indexVersion === version) {
          if (result.headers.get('x-dsh-reuse-page') === '1') this.rememberPage(localKey, JSON.stringify(response))
          return response
        }
      } catch (error) {
        if (error instanceof AccessDenied) throw error
      }
      return pageSchema.parse(await this.worker.run({ op: 'page', file: join(dir, version + '.sqlite'), source, version, scope, request }))
    })
    if (grant(this.settings, root).stamp !== stamp) throw new AccessDenied()
    if (published(dir).version !== version) throw /* plain-error: page throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Catalog changed. Refresh the list.')
    const { nextCursor, ...rest } = page
    const strip = <T extends { relativePath: string }>(item: T): T => {
      if (!prefix) return item
      if (!item.relativePath.startsWith(prefix + '/')) throw new AccessDenied()
      return { ...item, relativePath: item.relativePath.slice(prefix.length + 1) }
    }
    return { ...rest, items: rest.items.map(strip), folders: rest.folders.map(strip),
      ...(nextCursor ? { nextCursor: bind(nextCursor) + nextCursor } : {}) }
  }

  /** @inheritdoc */
  async directory(root: string, relativePath: string) {
    const { stamp, source } = grant(this.settings, root)
    if (!source) return undefined
    if (source.kind !== 'media' && source.kind !== 'browse') throw new AccessDenied()
    const parent = relative(source.root, join(root, relativePath)).split(sep).join('/')
    if (parent === '..' || parent.startsWith('../') || relativePath.split(/[\\/]/u).includes('..')) throw new AccessDenied()
    const dir = catalogDir(this.settings, source)
    const { version } = published(dir)
    const rows = await this.once(digest([stamp, source, version, parent]), async () =>
      z.array(z.strictObject({ name: z.string(), kind: z.enum(['directory', 'file']) }))
        .parse(await this.worker.run({ op: 'directory', file: join(dir, version + '.sqlite'), parent })))
    if (grant(this.settings, root).stamp !== stamp || published(dir).version !== version) throw new AccessDenied()
    return rows
  }

  private originalManifestJson(key: string): string | undefined {
    const entry = this.originalManifests.get(key)
    if (!entry) return undefined
    if (entry.expires <= performance.now()) {
      this.originalManifests.delete(key)
      this.originalManifestBytes -= entry.bytes
      return undefined
    }
    this.originalManifests.delete(key)
    this.originalManifests.set(key, entry)
    return entry.json
  }

  private rememberOriginalManifest(key: string, json: string): void {
    const bytes = Buffer.byteLength(json)
    if (bytes > ORIGINAL_MANIFEST_MAX_BYTES || this.stop.signal.aborted) return
    const now = performance.now()
    for (const [id, entry] of this.originalManifests) {
      if (entry.expires <= now) this.forgetOriginalManifest(id)
    }
    this.forgetOriginalManifest(key)
    while (this.originalManifests.size >= ORIGINAL_MANIFEST_MAX_ENTRIES
      || this.originalManifestBytes + bytes > ORIGINAL_MANIFEST_MAX_BYTES) {
      const oldest = this.originalManifests.entries().next().value
      if (!oldest) break
      this.forgetOriginalManifest(oldest[0])
    }
    this.originalManifests.set(key, { expires: now + ORIGINAL_MANIFEST_TTL_MS, json, bytes })
    this.originalManifestBytes += bytes
  }

  private forgetOriginalManifest(key: string): void {
    const entry = this.originalManifests.get(key)
    if (!entry) return
    this.originalManifests.delete(key)
    this.originalManifestBytes -= entry.bytes
  }

  private checkOriginalManifestGrant(root: string, stamp: string, credential: string): void {
    if (this.stop.signal.aborted || grant(this.settings, root).stamp !== stamp || this.token() !== credential) {
      throw new AccessDenied()
    }
  }

  /** @inheritdoc */
  invalidateOriginalFiles(root: string): void {
    const prefix = digest(resolve(root)) + ':'
    for (const key of this.originalManifests.keys()) {
      if (key.startsWith(prefix)) this.forgetOriginalManifest(key)
    }
    // Detach older scans without cancelling consumers already waiting on them.
    for (const key of this.originalManifestLoads.keys()) {
      if (key.startsWith(prefix)) this.originalManifestLoads.delete(key)
    }
  }

  /** @inheritdoc */
  async originalFiles(
    root: string,
    identity: string,
    load: () => Promise<OriginalFilesManifest>,
    refresh = false,
  ): Promise<OriginalFilesManifest | undefined> {
    const { stamp, source } = grant(this.settings, root)
    if (!source) return undefined
    if (source.kind === 'templates') throw new AccessDenied()
    if (this.stop.signal.aborted) throw /* plain-error: originalFiles throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage busy. Retry the request.')
    const credential = this.token()
    const key = digest(resolve(root)) + ':' + digest([
      this.settings.environment, this.settings.principal, stamp, digest(credential), source, identity,
    ])

    if (!refresh) {
      const pending = this.originalManifestLoads.get(key)
      if (pending) {
        const json = await pending.promise
        this.checkOriginalManifestGrant(root, stamp, credential)
        return JSON.parse(json) as OriginalFilesManifest
      }
      const cached = this.originalManifestJson(key)
      if (cached !== undefined) {
        this.checkOriginalManifestGrant(root, stamp, credential)
        return JSON.parse(cached) as OriginalFilesManifest
      }
    } else this.forgetOriginalManifest(key)

    if (this.originalManifestPending.size >= 128) throw /* plain-error: originalFiles throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage busy. Retry the request.')
    const generation = {}
    const promise: Promise<string> = Promise.resolve().then(() => {
      if (this.stop.signal.aborted) throw /* plain-error: originalFiles throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage busy. Retry the request.')
      return load()
    }).then((value) => {
      this.checkOriginalManifestGrant(root, stamp, credential)
      const json = JSON.stringify(value)
      if (this.originalManifestLoads.get(key)?.generation === generation) this.rememberOriginalManifest(key, json)
      return json
    }).finally(() => {
      this.originalManifestPending.delete(promise)
      if (this.originalManifestLoads.get(key)?.generation === generation) this.originalManifestLoads.delete(key)
    })
    this.originalManifestPending.add(promise)
    this.originalManifestLoads.set(key, { generation, promise })
    const json = await promise
    this.checkOriginalManifestGrant(root, stamp, credential)
    return JSON.parse(json) as OriginalFilesManifest
  }

  /** @inheritdoc */
  async templates(root: string): Promise<unknown[] | undefined> {
    const { stamp, source } = grant(this.settings, root)
    if (!source) return undefined
    if (source.kind !== 'templates' || relative(source.root, root) !== '') throw new AccessDenied()
    const dir = catalogDir(this.settings, source)
    const { version } = published(dir)
    const key = digest([stamp, source, version])
    const json = this.templateSnapshot?.key === key ? this.templateSnapshot.json : await this.once(key, async () => {
      const rows = await this.worker.run({ op: 'templates', file: join(dir, version + '.sqlite') })
      return JSON.stringify(z.array(z.unknown()).parse(rows))
    })
    if (grant(this.settings, root).stamp !== stamp || published(dir).version !== version) throw new AccessDenied()
    if (Buffer.byteLength(json) <= 1024 * 1024) this.templateSnapshot = { key, json }
    return JSON.parse(json) as unknown[]
  }

  /** @inheritdoc */
  async products(root: string, request: ProductRequest) {
    const page = await this.page(root, 'products', request)
    if (!page) return undefined
    return { ...page, items: page.items.map(({ relativePath }) => ({ relativePath })) }
  }

  /** @inheritdoc */
  async browse(root: string, request: BrowseRequest): Promise<BrowsePage | undefined> {
    try {
      return await this.page(root, 'media', request)
    } catch (error) {
      if (error instanceof Error && error.message === 'Catalog changed. Refresh the list.') {
        return { cursorExpired: true, total: 0, items: [], folders: [] }
      }
      throw error
    }
  }

  /**
   * Stop polling, release workers and preview writes, and settle pending callbacks.
   * @returns Settlement of active callbacks and worker disposal.
   */
  async close(): Promise<void> {
    clearInterval(this.timer)
    this.stop.abort()
    this.templateSnapshot = undefined
    this.recentPages.clear()
    this.recentBytes = 0
    this.originalManifests.clear()
    this.originalManifestBytes = 0
    await this.worker.close()
    await this.previews.drain()
    await Promise.allSettled([this.polling, ...this.pending.values(), ...this.originalManifestPending])
  }
}
