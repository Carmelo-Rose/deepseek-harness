/** Tenant-owned product-original manifests are reused only under their live grant. */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { OriginalFilesManifest } from '../src/index.ts'
import { AccessDenied, tenantDir, type Source } from '../src/settings.ts'
import { Tenant } from '../src/tenant.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

async function withTenant(work: (fixture: {
  tenant: Tenant
  directory: string
  setGrant(allowed: boolean): void
}) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-original-files-'))
  const settings = { dir: join(root, 'state'), environment: 'lab', principal: 'a', port: 1 }
  const source: Source = { id: 'shared', root: join(root, 'shared'), kind: 'media' }
  const directory = join(source.root, 'sku', '原图')
  const privateDir = tenantDir(settings, settings.principal)
  const setGrant = (allowed: boolean) =>{  writeFileSync(join(settings.dir, 'policy.json'), JSON.stringify({
    revision: 1, sources: [source], tenants: [{ id: 'a', sources: allowed ? ['shared'] : [] }],
  })) }
  const http = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { op: string }
    if (body.op === 'poll') return Response.json({ command: null, diskQuotaBytes: 0 })
    throw new Error('Unexpected storage request')
  })
  let tenant: Tenant | undefined
  try {
    mkdirSync(directory, { recursive: true })
    mkdirSync(privateDir, { recursive: true })
    writeFileSync(join(privateDir, 'access.key'), 'a'.repeat(64))
    setGrant(true)
    tenant = new Tenant(settings)
    await work({ tenant, directory, setGrant })
  } finally {
    await tenant?.close()
    http.mockRestore()
    rmSync(root, { recursive: true, force: true })
  }
}

const manifest = (name: string): OriginalFilesManifest => ({ files: [name], versions: { [name]: 'mtime-size' } })

it('coalesces concurrent loads for one authorized directory identity', async () => {
  await withTenant(async ({ tenant, directory }) => {
    const gate = deferred<OriginalFilesManifest>()
    const load = vi.fn(() => gate.promise)
    const first = tenant.originalFiles(directory, 'dir:1', load)
    await Promise.resolve()
    const second = tenant.originalFiles(directory, 'dir:1', load)
    expect(load).toHaveBeenCalledTimes(1)
    gate.resolve(manifest('sku.png'))
    await expect(Promise.all([first, second])).resolves.toEqual([manifest('sku.png'), manifest('sku.png')])
  })
})

it('keeps an older pending load from replacing a manual refresh', async () => {
  await withTenant(async ({ tenant, directory }) => {
    const oldGate = deferred<OriginalFilesManifest>()
    const newGate = deferred<OriginalFilesManifest>()
    const oldLoad = vi.fn(() => oldGate.promise)
    const refreshLoad = vi.fn(() => newGate.promise)
    const first = tenant.originalFiles(directory, 'dir:1', oldLoad)
    await Promise.resolve()
    const refresh = tenant.originalFiles(directory, 'dir:1', refreshLoad, true)
    await Promise.resolve()
    expect(oldLoad).toHaveBeenCalledTimes(1)
    expect(refreshLoad).toHaveBeenCalledTimes(1)
    newGate.resolve(manifest('fresh.png'))
    await expect(refresh).resolves.toEqual(manifest('fresh.png'))
    oldGate.resolve(manifest('old.png'))
    await expect(first).resolves.toEqual(manifest('old.png'))

    const fallback = vi.fn(async () => manifest('unexpected.png'))
    await expect(tenant.originalFiles(directory, 'dir:1', fallback)).resolves.toEqual(manifest('fresh.png'))
    expect(fallback).not.toHaveBeenCalled()
  })
})

it('rejects an in-flight listing and later cache reads after its grant is revoked', async () => {
  // oxlint-disable-next-line typescript/unbound-method -- withTenant is a local test helper, not an extracted method reference.
  await withTenant(async ({ tenant, directory, setGrant: grantWriter }) => {
    const gate = deferred<OriginalFilesManifest>()
    // oxlint-disable-next-line typescript/unbound-method -- vi.fn wraps the loader without invoking it unbound.
    const load = vi.fn(() => gate.promise)
    const pending = tenant.originalFiles(directory, 'dir:1', load)
    await Promise.resolve()
    grantWriter(false)
    gate.resolve(manifest('sku.png'))
    await expect(pending).rejects.toThrow(AccessDenied)
    await expect(tenant.originalFiles(directory, 'dir:1', load)).rejects.toThrow(AccessDenied)
    expect(load).toHaveBeenCalledTimes(1)
  })
})

it('drops cached and in-flight versions after a file changes in place', async () => {
  await withTenant(async ({ tenant, directory }) => {
    const gate = deferred<OriginalFilesManifest>()
    await tenant.originalFiles(directory, 'v1', async () => manifest('old.png'))
    const pending = tenant.originalFiles(directory, 'v2', () => gate.promise)
    tenant.invalidateOriginalFiles(directory)
    gate.resolve(manifest('outdated.png'))
    await pending
    for (const id of ['v1', 'v2']) {
      await expect(tenant.originalFiles(directory, id, async () => manifest('new.png'))).resolves.toEqual(manifest('new.png'))
    }
  })
})
