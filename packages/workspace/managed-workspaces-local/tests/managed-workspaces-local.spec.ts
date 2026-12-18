import { afterEach, describe, expect, it, vi } from 'vitest'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ManagedWorkspaceCandidateId } from '@deepseek-ai/dsh-managed-workspaces'
import { SessionId } from '@deepseek-ai/dsh-session'
import { WorkspaceId, type Workspace } from '@deepseek-ai/dsh-workspace'
import ManagedWorkspacesLocal from '../src/index.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })))
})

async function harness(initial: readonly Workspace[] = [], agentFor: (id: SessionId) => unknown = () => undefined) {
  // realpath canonicalizes the 8.3 short name that Windows tmpdir() returns
  // (e.g. ADMINI~1.DES), so config paths match the canonical roots the
  // implementation derives and the journal paths tests hand-write.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-managed-workspaces-')))
  roots.push(root)
  const config = {
    workspacesRoot: join(root, 'workspaces'),
    scratchRoot: join(root, 'scratch'),
    retiredRoot: join(root, 'retired-workspaces'),
  }
  await Promise.all(Object.values(config).map(path => mkdir(path, { recursive: true })))
  const records = new Map(initial.map(workspace => [workspace.id, workspace]))
  const retire = vi.fn(async (id: Workspace['id']) => records.delete(id))
  const create = vi.fn(async (path: string, title?: string): Promise<Workspace> => {
    const canonical = await realpath(path)
    const id = WorkspaceId(`workspace-${String(records.size + 1)}`)
    const now = '2026-09-01T00:00:00.000Z'
    const workspace: Workspace = {
      id,
      path: canonical,
      title: title ?? canonical.split(/[\\/]/u).at(-1) ?? canonical,
      sessionIds: [],
      getSessionHeaders: () => [],
      createdAt: now,
      updatedAt: now,
      setTitle: async () => {},
      attachSession: async () => {},
      insertSessionBefore: async () => {},
      detachSession: async () => {},
      status: async () => 'ok',
    }
    records.set(id, workspace)
    return workspace
  })
  const ctx = new Context()
  ctx.provide('workspaceRegistry', {
    list: () => [...records.values()],
    get: (id: Workspace['id']) => records.get(id),
    create,
    retire,
    accountedSessionIds: (id: Workspace['id']) => records.get(id)?.sessionIds,
  } as never)
  ctx.provide('agents', { get: agentFor } as never)
  const fiber = await ctx.plugin(ManagedWorkspacesLocal, config)
  return { ctx, fiber, config, records, create, retire }
}

async function writePendingManifest(
  b: Awaited<ReturnType<typeof harness>>,
  workspace: Workspace,
): Promise<{ manifestPath: string; targetPath: string }> {
  const targetPath = join(b.config.retiredRoot, String(workspace.id), 'workspace')
  const manifestPath = join(b.config.retiredRoot, '.journal', `${String(workspace.id)}.json`)
  await writeFile(manifestPath, `${JSON.stringify({
    version: 1,
    status: 'pending',
    workspaceId: workspace.id,
    title: workspace.title,
    sourcePath: workspace.path,
    targetPath,
    sessionIds: workspace.sessionIds,
    createdAt: '2026-09-01T00:00:00.000Z',
  })}\n`)
  return { manifestPath, targetPath }
}

describe('ManagedWorkspacesLocal', () => {
  it('rejects overlapping managed roots during startup', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-managed-overlap-'))
    roots.push(root)
    const ctx = new Context()
    ctx.provide('workspaceRegistry', { list: () => [] } as never)
    ctx.provide('agents', { get: () => undefined } as never)

    await expect(ctx.plugin(ManagedWorkspacesLocal, {
      workspacesRoot: join(root, 'workspaces'),
      scratchRoot: join(root, 'workspaces', 'scratch'),
      retiredRoot: join(root, 'retired-workspaces'),
    })).rejects.toThrow('managed workspace roots overlap')
  })

  it('creates a slugged direct child and rejects invalid or conflicting names', async () => {
    const b = await harness()
    const workspace = await b.ctx.managedWorkspaces.create('  Project Notes  ')
    expect(workspace.title).toBe('Project Notes')
    expect(workspace.path).toBe(await realpath(join(b.config.workspacesRoot, 'project-notes')))
    await expect(b.ctx.managedWorkspaces.create('   ')).rejects.toMatchObject({ code: 'workspace-name-invalid' })
    await expect(b.ctx.managedWorkspaces.create('CON')).rejects.toMatchObject({ code: 'workspace-name-invalid' })
    await expect(b.ctx.managedWorkspaces.create('Project Notes')).rejects.toMatchObject({ code: 'workspace-name-conflict' })
    await mkdir(join(b.config.workspacesRoot, 'Case-Only'))
    await expect(b.ctx.managedWorkspaces.create('case only')).rejects.toMatchObject({ code: 'workspace-name-conflict' })
    await b.fiber.dispose()
  })

  it('creates a deterministic ASCII directory for a Chinese display name', async () => {
    const b = await harness()
    const workspace = await b.ctx.managedWorkspaces.create('测试')
    expect(workspace.title).toBe('测试')
    expect(basename(workspace.path)).toMatch(/^workspace-[0-9a-f]{32}$/u)
    await b.fiber.dispose()
  })

  it('lists only unregistered direct real directories and rejects a forged candidate id', async () => {
    const b = await harness()
    await mkdir(join(b.config.workspacesRoot, 'candidate'))
    await mkdir(join(b.config.workspacesRoot, 'nested', 'child'), { recursive: true })
    const external = join(b.config.scratchRoot, 'external')
    await mkdir(external)
    await symlink(external, join(b.config.workspacesRoot, 'link'), 'junction')
    const candidates = await b.ctx.managedWorkspaces.listCandidates()
    expect(candidates.map(candidate => candidate.name)).toEqual(['candidate', 'nested'])
    await expect(b.ctx.managedWorkspaces.adopt('forged' as ManagedWorkspaceCandidateId))
      .rejects.toMatchObject({ code: 'workspace-candidate-not-found' })
    const adopted = await b.ctx.managedWorkspaces.adopt(candidates[0]!.candidateId)
    expect(adopted.path).toBe(await realpath(join(b.config.workspacesRoot, 'candidate')))
    expect((await b.ctx.managedWorkspaces.listCandidates()).map(candidate => candidate.name)).toEqual(['nested'])
    await b.fiber.dispose()
  })

  it('rejects a candidate replaced by a directory symlink after listing', async () => {
    const b = await harness()
    const candidatePath = join(b.config.workspacesRoot, 'candidate')
    const otherPath = join(b.config.workspacesRoot, 'other')
    await mkdir(candidatePath)
    await mkdir(otherPath)
    const candidate = (await b.ctx.managedWorkspaces.listCandidates())
      .find(entry => entry.name === 'candidate')
    if (candidate === undefined) throw new Error('candidate was not listed')
    await rm(candidatePath, { recursive: true })
    await symlink(otherPath, candidatePath, 'junction')

    // adopt() re-lists candidates and listCandidates() skips symbolic links,
    // so the swapped path is rejected as a vanished candidate rather than a
    // path escape; either way the symlink is never adopted.
    await expect(b.ctx.managedWorkspaces.adopt(candidate.candidateId)).rejects.toMatchObject({
      code: 'workspace-candidate-not-found',
    })
    expect(b.create).not.toHaveBeenCalled()
    await b.fiber.dispose()
  })

  it.each(['managed-root', 'other-tenant-root'] as const)('fails startup audit for %s records', async (kind) => {
    const b = await harness()
    const workspace = await b.ctx.managedWorkspaces.create('Unsafe Record')
    await b.fiber.dispose()
    const unsafePath = kind === 'managed-root' ? b.config.workspacesRoot : b.config.scratchRoot
    b.records.set(workspace.id, { ...workspace, path: unsafePath })

    await expect(b.ctx.plugin(ManagedWorkspacesLocal, b.config)).rejects.toMatchObject({
      code: 'workspace-path-outside-root',
      details: { records: [{ workspaceId: workspace.id, path: unsafePath }] },
    })
  })

  it('fails startup audit when a registered directory was replaced by a symlink', async () => {
    const b = await harness()
    const workspace = await b.ctx.managedWorkspaces.create('Linked Record')
    await b.fiber.dispose()
    const external = join(b.config.scratchRoot, 'linked-target')
    await mkdir(external)
    await rm(workspace.path, { recursive: true })
    await symlink(external, workspace.path, 'junction')

    await expect(b.ctx.plugin(ManagedWorkspacesLocal, b.config)).rejects.toMatchObject({
      code: 'workspace-path-outside-root',
      details: { records: [{ workspaceId: workspace.id, path: workspace.path }] },
    })
  })

  it('allocates one stable scratch directory per Session', async () => {
    const b = await harness()
    const first = await b.ctx.managedWorkspaces.scratch(SessionId('one'))
    expect(await b.ctx.managedWorkspaces.scratch(SessionId('one'))).toBe(first)
    expect(await b.ctx.managedWorkspaces.scratch(SessionId('two'))).not.toBe(first)
    expect((await lstat(first)).isDirectory()).toBe(true)
    await b.fiber.dispose()
  })

  it('rejects a scratch path replaced by a directory symlink', async () => {
    const b = await harness()
    const first = await b.ctx.managedWorkspaces.scratch(SessionId('first'))
    const second = await b.ctx.managedWorkspaces.scratch(SessionId('second'))
    await rm(first, { recursive: true })
    await symlink(second, first, 'junction')

    await expect(b.ctx.managedWorkspaces.scratch(SessionId('first'))).rejects.toMatchObject({
      code: 'workspace-path-outside-root',
    })
    await b.fiber.dispose()
  })

  it('moves files, retires registry membership, and completes the durable manifest', async () => {
    const b = await harness()
    const workspace = await b.ctx.managedWorkspaces.create('Retire Me')
    const result = await b.ctx.managedWorkspaces.retire(workspace.id)
    expect(result.workspaceId).toBe(workspace.id)
    expect(b.retire).toHaveBeenCalledWith(workspace.id)
    expect(b.records.has(workspace.id)).toBe(false)
    const target = join(b.config.retiredRoot, String(workspace.id), 'workspace')
    expect((await lstat(target)).isDirectory()).toBe(true)
    const manifest = JSON.parse(await readFile(join(b.config.retiredRoot, '.journal', `${String(workspace.id)}.json`), 'utf8')) as { status: string }
    expect(manifest.status).toBe('completed')
    await b.fiber.dispose()
  })

  it('rejects retirement while an accounted Session Agent is running', async () => {
    const runningId = SessionId('running-session')
    const b = await harness([], id => id === runningId ? { status: 'running' } : undefined)
    const workspace = await b.ctx.managedWorkspaces.create('Busy')
    b.records.set(workspace.id, { ...workspace, sessionIds: [runningId] })

    await expect(b.ctx.managedWorkspaces.retire(workspace.id)).rejects.toMatchObject({
      code: 'workspace-in-use',
      details: { workspaceId: workspace.id, sessionIds: [runningId] },
    })
    expect((await lstat(workspace.path)).isDirectory()).toBe(true)
    expect(b.retire).not.toHaveBeenCalled()
    await b.fiber.dispose()
  })

  it.each(['before-move', 'after-move', 'after-registry'] as const)('recovers a pending journal %s', async (point) => {
    const b = await harness()
    const workspace = await b.ctx.managedWorkspaces.create(`Recover ${point}`)
    await b.fiber.dispose()
    const { manifestPath, targetPath } = await writePendingManifest(b, workspace)
    if (point !== 'before-move') {
      await mkdir(join(b.config.retiredRoot, String(workspace.id)))
      await rename(workspace.path, targetPath)
    }
    if (point === 'after-registry') b.records.delete(workspace.id)

    const recovered = await b.ctx.plugin(ManagedWorkspacesLocal, b.config)

    if (point === 'after-registry') expect(b.retire).not.toHaveBeenCalled()
    else expect(b.retire).toHaveBeenCalledWith(workspace.id)
    expect((await lstat(targetPath)).isDirectory()).toBe(true)
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { status: string }
    expect(manifest.status).toBe('completed')
    await recovered.dispose()
  })

  it.each(['target-conflict', 'missing-source'] as const)('fails recovery for %s', async (failure) => {
    const b = await harness()
    const workspace = await b.ctx.managedWorkspaces.create(`Broken ${failure}`)
    await b.fiber.dispose()
    const { targetPath } = await writePendingManifest(b, workspace)
    if (failure === 'target-conflict') {
      await mkdir(targetPath, { recursive: true })
    } else {
      await rm(workspace.path, { recursive: true })
    }

    await expect(b.ctx.plugin(ManagedWorkspacesLocal, b.config)).rejects.toThrow(
      failure === 'target-conflict' ? 'already exists' : 'is missing',
    )
    expect(b.records.has(workspace.id)).toBe(true)
  })
})
