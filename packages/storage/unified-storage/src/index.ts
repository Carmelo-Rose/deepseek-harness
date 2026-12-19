/**
 * Optional indexed reads and tenant-owned dataset management for DSH.
 * @module @deepseek-ai/dsh-unified-storage
 */
import type { Context } from '@deepseek-ai/cordis'
import { storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import z from '@deepseek-ai/schemastery'
import { resolveSettings, tenantDir } from './settings.ts'
import { LegacyJournal } from './journal.ts'
import { Controller } from './controller.ts'
import type { PreviewFiles } from './preview-files.ts'
import { Tenant } from './tenant.ts'

/** The two independent cutover units. */
export type Dataset = 'media' | 'jobs'
/** Commands delivered only to the process owning the authoritative writes. */
export type DatasetAction = 'start' | 'pause' | 'resume' | 'retry' | 'verify' | 'switch' | 'rollback' | 'rebuild'
/** Aggregate status. Private paths and record contents stay in the tenant process. */
export interface DatasetReport {
  count: number | null
  status: string
  checkpoint: string
  progress: number
  error: string | null
  verified: boolean
  backup: boolean
  rollbackReady: boolean
}
/** Each business adapter owns validation and the write barrier for its dataset. */
export interface DatasetOwner {
  report(): DatasetReport | Promise<DatasetReport>
  run(action: DatasetAction, batchSize: number): Promise<void>
}
/** Cursor values are opaque and expire on publication or access changes. */
export interface ProductRequest {
  /** Relative business folders admitted by the product service before pagination. */
  folders?: readonly string[]
  query?: string
  limit: number
  cursor?: string
}
/** Only publicly visible paths. Output status belongs to the tenant. */
export interface ProductPage {
  items: { relativePath: string }[]
  total: number
  indexVersion: string
  nextCursor?: string
}
/** Restrict a shared folder to file types recognized by the requesting plugin. */
export interface BrowseRequest extends ProductRequest {
  relativePath: string
  extensions: readonly string[]
}
/** Directory metadata conveys no authority to open the listed files. */
export interface BrowsePage {
  cursorExpired?: boolean
  folders: { name: string; relativePath: string }[]
  items: { name: string; relativePath: string; mtimeMs: number; size: number; fileRevision?: string | undefined }[]
  total: number
  nextCursor?: string
}
/** Validated image names and per-file versions for one product originals directory. */
export interface OriginalFilesManifest {
  files: string[]
  versions: Record<string, string>
}
/** Tenant-only query facility. The principal is bound by the launching gateway. */
export interface UnifiedStorage {
  /** Shared tenant budget. Consumers must authorize the source before accessing a rendition. */
  readonly previews: Pick<PreviewFiles, 'get' | 'put'>
  /**
   * Resolve the tenant-local SQLite file for one dataset.
   * @param dataset - Business owner.
   * @returns Its tenant-local SQLite path.
   */
  databasePath(dataset: Dataset): string
  /**
   * Bind a live dataset owner for migration commands.
   * @param dataset - Business owner.
   * @param owner - Live migration callbacks.
   * @returns Unregister callback.
   */
  registerDataset(dataset: Dataset, owner: DatasetOwner): () => void
  /**
   * Query one published product catalog page.
   * @param root - Configured root.
   * @param request - Filters and page.
   * @returns Public page or undefined for a private root.
   */
  products(root: string, request: ProductRequest): Promise<ProductPage | undefined>
  /**
   * Query one published media or browse catalog page.
   * @param root - Configured root.
   * @param request - Folder and filters.
   * @returns Public page or undefined for a private root.
   */
  browse(root: string, request: BrowseRequest): Promise<BrowsePage | undefined>
  /**
   * List one directory from a published media or browse catalog.
   * @param root - Authorized browse root.
   * @param relativePath - Checked child path.
   * @returns Ordered directory entries, or undefined for a private source.
   */
  directory(root: string, relativePath: string): Promise<{ name: string; kind: 'directory' | 'file' }[] | undefined>
  /**
   * Load and cache the image names and file versions for one originals directory.
   * @param root - Absolute originals directory under an authorized product, media or browse source.
   * @param identity - Current directory identity/version, including the directory path and modification stamp.
   * @param load - Callback that validates the current directory and returns its image names and file versions.
   * @param refresh - Bypass the cache and allow only this newest load to replace the entry.
   * @returns Cached manifest, or undefined for an authorized private root without calling `load`.
   * @throws {Error} when authorization is unavailable or changes, or when `load` fails.
   */
  originalFiles(
    root: string,
    identity: string,
    load: () => Promise<OriginalFilesManifest>,
    refresh?: boolean,
  ): Promise<OriginalFilesManifest | undefined>
  /**
   * Forget this directory's manifests after detecting a changed file.
   * @param root - Absolute originals directory.
   */
  invalidateOriginalFiles?(root: string): void
  /**
   * Serve one JSON query result through the shared cache.
   * @param dataset - Tenant dataset.
   * @param version - Committed revision.
   * @param request - JSON query.
   * @param load - Authoritative read.
   * @returns JSON page.
   */
  cached<T>(dataset: Dataset, version: string, request: unknown, load: () => Promise<T>): Promise<T>
  /**
   * Resolve the tenant's derived product-output index path.
   * @returns Path of the tenant's derived product-output index.
   */
  outputIndexPath(): string
  /** Reject further private operations if the principal no longer exists. */
  authorizeTenant(): void
  /**
   * Read the validated publisher payload from a template source.
   * @param root - Authorized template source.
   * @returns Validated publisher payload, or undefined for a private source.
   */
  templates(root: string): Promise<unknown[] | undefined>
  /**
   * Verify that a host-configured directory is authorized for file access.
   * @param root - Host-configured directory to authorize again before file access.
   */
  authorizeRoot(root: string): void
  /**
   * Verify that a tenant output directory is not an authorized public catalog.
   * @param root - Tenant output directory, which cannot be an authorized public catalog.
   */
  authorizeOutput(root: string): void
}
declare module '@deepseek-ai/dsh-storage' {
  interface StorageForms { query: UnifiedStorage }
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    unifiedStorage: UnifiedStorage
    storageTemplateCatalog: { build(root: string): Promise<readonly unknown[]> }
  }
}

/** Cordis plugin name. */
export const name = 'unified-storage'
/** Both profiles require the existing storage registry. */
export const inject = ['storage']
/** The gateway supplies identity through the process environment, never through a request. */
export interface Config {
  /** Whether this process publishes shared catalogs or serves one tenant. */
  role: 'public' | 'tenant'
}
/** Validated startup role. */
export const Config: z<Config> = z.object({ role: z.union(['public', 'tenant'] as const).required() })

/**
 * Mount either the isolated publisher or the tenant query facility.
 * @param ctx - Cordis context with the storage hub.
 * @param config - Deployment role.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const settings = resolveSettings(config.role)
  if (config.role === 'public') {
    const controller = new Controller(settings, ctx.get('storageTemplateCatalog'))
    ctx.effect(() => () => controller.close())
    await controller.start()
    return
  }
  const json = ctx.storage.backend.get('json').kv
  if (!json) throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Tenant migration requires the JSON storage backend')
  const history = new LegacyJournal(tenantDir(settings, settings.principal), json)
  ctx.effect(() => () => history.close())
  ctx.effect(() => ctx.storage.backend.register('unified-legacy', history))
  ctx.provide(storageBackendServiceKey('unified-legacy'), history)
  const tenant = new Tenant(settings, history)
  ctx.effect(() => () => tenant.close())
  ctx.effect(() => ctx.storage.mount('query', tenant))
  ctx.provide('unifiedStorage', tenant)
}
