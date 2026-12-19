/** Local-filesystem provider for deployment-owned managed workspaces. @module @deepseek-ai/dsh-managed-workspaces-local */

import { createHash } from 'node:crypto'
import {
  lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, stat,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type {} from '@deepseek-ai/dsh-agent'
import {
  ManagedWorkspaces,
  ManagedWorkspaceError,
  type ManagedWorkspaceCandidate,
  type ManagedWorkspaceCandidateId,
  type ManagedWorkspaceRetireResult,
} from '@deepseek-ai/dsh-managed-workspaces'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { Workspace, WorkspaceId } from '@deepseek-ai/dsh-workspace'
import slugify from '@sindresorhus/slugify'

/** Three non-overlapping absolute roots owned by one tenant provider. */
export interface Config {
  /** Absolute root whose real direct children may become registered Workspaces. */
  readonly workspacesRoot: string
  /** Absolute root holding one persistent directory per ungrouped Session. */
  readonly scratchRoot: string
  /** Absolute root holding retirement manifests and administrator-retained directories. */
  readonly retiredRoot: string
}

interface Roots {
  readonly workspaces: string
  readonly scratch: string
  readonly retired: string
  readonly journal: string
}

interface RetirementManifest {
  readonly version: 1
  readonly status: 'pending' | 'completed'
  readonly workspaceId: WorkspaceId
  readonly title: string
  readonly sourcePath: string
  readonly targetPath: string
  readonly sessionIds: readonly SessionId[]
  readonly createdAt: string
  readonly completedAt?: string
}

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

/** Local managed-workspace provider with startup audit and journal recovery. */
export class ManagedWorkspacesLocal extends ManagedWorkspaces {
  static inject = ['agents', 'workspaceRegistry']
  static Config: z<Config> = z.object({
    workspacesRoot: z.string().required(),
    scratchRoot: z.string().required(),
    retiredRoot: z.string().required(),
  })

  private roots?: Roots

  /** @param ctx - Host context with Workspace and Agent registries. @param config - tenant-owned absolute roots. */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx)
  }

  /** Create and validate roots, recover pending retirement, then audit stored Workspace paths. */
  protected async [Service.init](): Promise<void> {
    this.roots = await prepareRoots(this.config)
    await this.recoverRetirements()
    await this.auditRegisteredWorkspaces()
  }

  async listCandidates(): Promise<readonly ManagedWorkspaceCandidate[]> {
    const roots = this.requireRoots()
    const registered = new Set(this.ctx.workspaceRegistry.list().map(workspace => fold(workspace.path)))
    const candidates: ManagedWorkspaceCandidate[] = []
    for (const entry of await readdir(roots.workspaces, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const path = join(roots.workspaces, entry.name)
      const info = await lstat(path)
      if (!info.isDirectory() || info.isSymbolicLink()) continue
      const canonical = await realpath(path)
      if (!directChild(roots.workspaces, canonical) || registered.has(fold(canonical))) continue
      candidates.push({ candidateId: candidateId(canonical), name: entry.name })
    }
    return candidates.sort((left, right) => left.name.localeCompare(right.name))
  }

  async create(name: string): Promise<Workspace> {
    const displayName = name.trim()
    const slug = displayName === '' ? '' : workspaceDirectorySegment(displayName)
    if (displayName === '' || WINDOWS_RESERVED.test(slug)) {
      throw new ManagedWorkspaceError(
        'workspace-name-invalid', { name }, `Workspace name ${JSON.stringify(name)} cannot produce a safe directory name`,
      )
    }
    const roots = this.requireRoots()
    if ((await readdir(roots.workspaces)).some(entry => foldName(entry) === foldName(slug))) {
      throw new ManagedWorkspaceError(
        'workspace-name-conflict', { name: displayName, slug }, `Workspace directory '${slug}' already exists`,
      )
    }
    const path = join(roots.workspaces, slug)
    try {
      await mkdir(path)
    } catch (error) {
      if (errorCode(error) === 'EEXIST') {
        throw new ManagedWorkspaceError(
          'workspace-name-conflict', { name: displayName, slug }, `Workspace directory '${slug}' already exists`,
        )
      }
      throw error
    }
    try {
      return await this.ctx.workspaceRegistry.create(path, displayName)
    } catch (error) {
      try {
        await rmdir(path)
      } catch (cleanupError) {
        throw /* plain-error: local failure; no coded HarnessError contract. */ new AggregateError(
          [error, cleanupError],
          `Workspace '${displayName}' registration failed and its new directory could not be removed`,
        )
      }
      throw error
    }
  }

  /**
   * Adopt one candidate that remains present in a fresh listing.
   * @param id - provider-issued candidate identity.
   * @returns the registered Workspace.
   */
  async adopt(id: ManagedWorkspaceCandidateId): Promise<Workspace> {
    const candidates = await this.listCandidates()
    const candidate = candidates.find(entry => entry.candidateId === id)
    if (candidate === undefined) {
      throw new ManagedWorkspaceError(
        'workspace-candidate-not-found', { candidateId: id }, `Managed workspace candidate '${id}' was not found`,
      )
    }
    const path = join(this.requireRoots().workspaces, candidate.name)
    await this.validateWorkspacePath(path)
    return await this.ctx.workspaceRegistry.create(path)
  }

  async scratch(sessionId: SessionId): Promise<string> {
    const segment = createHash('sha256').update(String(sessionId)).digest('hex')
    const path = join(this.requireRoots().scratch, segment)
    await mkdir(path, { recursive: true })
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new ManagedWorkspaceError(
        'workspace-path-outside-root', { path }, `Scratch path '${path}' is not a real directory`,
      )
    }
    const canonical = await realpath(path)
    if (!directChild(this.requireRoots().scratch, canonical)) {
      throw new ManagedWorkspaceError(
        'workspace-path-outside-root', { path: canonical }, `Scratch directory '${canonical}' escaped its managed root`,
      )
    }
    return canonical
  }

  async retire(workspaceId: WorkspaceId): Promise<ManagedWorkspaceRetireResult> {
    const workspace = this.ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      throw new ManagedWorkspaceError('workspace-retire-failed', { workspaceId }, `Workspace '${workspaceId}' was not found`)
    }
    await this.validateWorkspacePath(workspace.path)
    const sessionIds = this.ctx.workspaceRegistry.accountedSessionIds(workspaceId)
    if (sessionIds === undefined) {
      throw new ManagedWorkspaceError('workspace-retire-failed', { workspaceId }, `Workspace '${workspaceId}' was not found`)
    }
    const running = sessionIds.filter(id => this.ctx.agents.get(id)?.status === 'running')
    if (running.length > 0) {
      throw new ManagedWorkspaceError(
        'workspace-in-use', { workspaceId, sessionIds: running },
        `Workspace '${workspace.title}' has running Sessions; stop them before deletion`,
      )
    }
    const targetPath = this.retirementTarget(workspaceId)
    const manifest: RetirementManifest = {
      version: 1,
      status: 'pending',
      workspaceId,
      title: workspace.title,
      sourcePath: workspace.path,
      targetPath,
      sessionIds,
      createdAt: new Date().toISOString(),
    }
    const manifestPath = this.manifestPath(workspaceId)
    try {
      await this.writeManifest(manifestPath, manifest)
      await moveWorkspace(manifest)
      if (!await this.ctx.workspaceRegistry.retire(workspaceId)) {
        throw /* plain-error: retire throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Workspace '${workspaceId}' disappeared before registry retirement`)
      }
    } catch (error) {
      if (this.ctx.workspaceRegistry.get(workspaceId) !== undefined) {
        try {
          await rollbackMove(manifest)
          await rm(manifestPath, { force: true })
        } catch (rollbackError) {
          throw new ManagedWorkspaceError(
            'workspace-retire-failed', { workspaceId },
            `Workspace '${workspace.title}' retirement and rollback both failed: ${errorMessage(error)}; ${errorMessage(rollbackError)}`,
          )
        }
        throw new ManagedWorkspaceError(
          'workspace-retire-failed', { workspaceId },
          `Workspace '${workspace.title}' could not be retired: ${errorMessage(error)}`,
        )
      }
      this.ctx.logger.warn(
        `workspace '${workspaceId}' retired with pending journal cleanup: ${errorMessage(error)}`,
      )
      return { workspaceId, sessionIds: manifest.sessionIds }
    }
    try {
      await this.writeManifest(manifestPath, {
        ...manifest, status: 'completed', completedAt: new Date().toISOString(),
      })
    } catch (error) {
      // The directory move and registry retirement are already durable. Leave
      // the pending manifest for startup recovery instead of reporting a false
      // failure after the user-visible operation committed.
      this.ctx.logger.warn(
        `workspace '${workspaceId}' retired with pending journal cleanup: ${errorMessage(error)}`,
      )
    }
    return { workspaceId, sessionIds: manifest.sessionIds }
  }

  private async recoverRetirements(): Promise<void> {
    const roots = this.requireRoots()
    for (const entry of await readdir(roots.journal, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const path = join(roots.journal, entry.name)
      const manifest = parseManifest(await readFile(path, 'utf8'), path)
      if (manifest.status === 'completed') continue
      this.assertWorkspacePath(manifest.sourcePath)
      if (manifest.targetPath !== this.retirementTarget(manifest.workspaceId)
        || path !== this.manifestPath(manifest.workspaceId)) {
        throw /* plain-error: recoverRetirements throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`managed workspace retirement manifest '${path}' names an invalid retirement target`)
      }
      if (await exists(manifest.sourcePath)) await this.validateWorkspacePath(manifest.sourcePath)
      await moveWorkspace(manifest)
      if (this.ctx.workspaceRegistry.get(manifest.workspaceId) !== undefined) {
        await this.ctx.workspaceRegistry.retire(manifest.workspaceId)
      }
      await this.writeManifest(path, {
        ...manifest, status: 'completed', completedAt: new Date().toISOString(),
      })
    }
  }

  private async auditRegisteredWorkspaces(): Promise<void> {
    const invalid: Workspace[] = []
    for (const workspace of this.ctx.workspaceRegistry.list()) {
      try {
        await this.validateWorkspacePath(workspace.path)
      } catch {
        invalid.push(workspace)
      }
    }
    if (invalid.length === 0) return
    throw new ManagedWorkspaceError(
      'workspace-path-outside-root',
      { records: invalid.map(workspace => ({ workspaceId: workspace.id, path: workspace.path })) },
      `Managed workspace audit rejected ${String(invalid.length)} record(s): ${invalid.map(workspace => `${workspace.id}=${workspace.path}`).join(', ')}`,
    )
  }

  private assertWorkspacePath(path: string): void {
    if (!directChild(this.requireRoots().workspaces, path)) {
      throw new ManagedWorkspaceError(
        'workspace-path-outside-root', { path }, `Workspace path '${path}' is not a direct child of the managed root`,
      )
    }
  }

  private async validateWorkspacePath(path: string): Promise<void> {
    this.assertWorkspacePath(path)
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new ManagedWorkspaceError(
        'workspace-path-outside-root', { path }, `Workspace path '${path}' is not a real directory`,
      )
    }
    const canonical = await realpath(path)
    if (fold(canonical) !== fold(path) || !directChild(this.requireRoots().workspaces, canonical)) {
      throw new ManagedWorkspaceError(
        'workspace-path-outside-root', { path }, `Workspace path '${path}' is not canonical inside its managed root`,
      )
    }
  }

  private manifestPath(id: WorkspaceId): string {
    return join(this.requireRoots().journal, `${workspaceIdSegment(id)}.json`)
  }

  private retirementTarget(id: WorkspaceId): string {
    return join(this.requireRoots().retired, workspaceIdSegment(id), 'workspace')
  }

  private async writeManifest(path: string, manifest: RetirementManifest): Promise<void> {
    await writeFileAtomic(path, `${JSON.stringify(manifest, null, 2)}\n`, {
      mode: 0o600,
      dirMode: 0o700,
    })
  }

  private requireRoots(): Roots {
    if (this.roots === undefined) throw /* plain-error: prepareRoots throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('managed workspaces are not initialized')
    return this.roots
  }
}

async function prepareRoots(config: Config): Promise<Roots> {
  const values = [config.workspacesRoot, config.scratchRoot, config.retiredRoot]
  for (const path of values) {
    if (!isAbsolute(path)) throw /* plain-error: prepareRoots throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`managed workspace root must be absolute: ${path}`)
    await mkdir(path, { recursive: true })
  }
  const canonical = await Promise.all(values.map(path => realpath(resolve(path))))
  for (let left = 0; left < canonical.length; left += 1) {
    for (let right = left + 1; right < canonical.length; right += 1) {
      if (contains(canonical[left] as string, canonical[right] as string)
        || contains(canonical[right] as string, canonical[left] as string)) {
        throw /* plain-error: prepareRoots throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`managed workspace roots overlap: '${canonical[left]}' and '${canonical[right]}'`)
      }
    }
  }
  const [workspaceDevice, retiredDevice] = await Promise.all([
    stat(canonical[0] as string),
    stat(canonical[2] as string),
  ])
  if (workspaceDevice.dev !== retiredDevice.dev) {
    throw /* plain-error: contains throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('managed workspaces and retired workspaces must be on the same filesystem')
  }
  const retired = canonical[2] as string
  const journal = join(retired, '.journal')
  await mkdir(journal, { recursive: true })
  return { workspaces: canonical[0] as string, scratch: canonical[1] as string, retired, journal }
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path))
}

function directChild(parent: string, child: string): boolean {
  return fold(dirname(child)) === fold(parent) && basename(child) !== ''
}

function fold(value: string): string {
  return process.platform === 'win32' ? value.toLocaleLowerCase('en-US') : value
}

function foldName(value: string): string {
  return value.toLocaleLowerCase('en-US')
}

function workspaceDirectorySegment(displayName: string): string {
  const slug = slugify(displayName)
  if (slug !== '') return slug

  // Non-Latin display names can lack a slugifier transliteration. A stable ASCII
  // digest still yields a legal path segment while Workspace keeps the original title.
  return `workspace-${createHash('sha256').update(displayName, 'utf8').digest('hex').slice(0, 32)}`
}

function candidateId(path: string): ManagedWorkspaceCandidateId {
  return createHash('sha256').update(path).digest('base64url') as ManagedWorkspaceCandidateId
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

async function moveWorkspace(manifest: RetirementManifest): Promise<void> {
  const sourceExists = await exists(manifest.sourcePath)
  const targetExists = await exists(manifest.targetPath)
  if (sourceExists && targetExists) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`retirement target '${manifest.targetPath}' already exists`)
  if (!sourceExists && targetExists) return
  if (!sourceExists) throw /* plain-error: rollbackMove throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`retirement source '${manifest.sourcePath}' is missing`)
  await mkdir(dirname(manifest.targetPath), { recursive: true })
  await rename(manifest.sourcePath, manifest.targetPath)
}

async function rollbackMove(manifest: RetirementManifest): Promise<void> {
  if (await exists(manifest.sourcePath) || !await exists(manifest.targetPath)) return
  await rename(manifest.targetPath, manifest.sourcePath)
  await rm(dirname(manifest.targetPath), { recursive: false })
}

function parseManifest(text: string, path: string): RetirementManifest {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw /* plain-error: parseManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`managed workspace retirement manifest '${path}' is not valid JSON: ${errorMessage(error)}`)
  }
  if (typeof value !== 'object' || value === null
    || !('version' in value) || value.version !== 1
    || !('status' in value) || (value.status !== 'pending' && value.status !== 'completed')
    || !('workspaceId' in value) || typeof value.workspaceId !== 'string'
    || !('sourcePath' in value) || typeof value.sourcePath !== 'string'
    || !('targetPath' in value) || typeof value.targetPath !== 'string'
    || !('title' in value) || typeof value.title !== 'string'
    || !('createdAt' in value) || typeof value.createdAt !== 'string'
    || ('completedAt' in value && typeof value.completedAt !== 'string')
    || !('sessionIds' in value) || !Array.isArray(value.sessionIds)
    || value.sessionIds.some(id => typeof id !== 'string')) {
    throw /* plain-error: workspaceIdSegment throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`managed workspace retirement manifest '${path}' is invalid`)
  }
  return value as RetirementManifest
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    && typeof error.code === 'string' ? error.code : undefined
}

function workspaceIdSegment(id: WorkspaceId): string {
  const value = String(id)
  if (value === '' || basename(value) !== value || value === '.' || value === '..'
    || WINDOWS_RESERVED.test(value) || /[<>:"/\\|?*\u0000-\u001F]|[. ]$/u.test(value)) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`Workspace id '${value}' is not a safe retirement segment`)
  }
  return value
}

export default ManagedWorkspacesLocal
