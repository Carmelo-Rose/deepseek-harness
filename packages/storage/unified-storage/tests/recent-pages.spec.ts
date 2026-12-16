/** Public metadata may be reused only inside a short, authorized burst. */
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { catalogDir } from '../src/catalog.ts'
import { AccessDenied, tenantDir, type Source } from '../src/settings.ts'
import { Tenant } from '../src/tenant.ts'

it('checks the live grant, credential, version and expiry before reusing a public page', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-recent-pages-'))
  const settings = { dir: join(root, 'state'), environment: 'lab', principal: 'a', port: 1 }
  const source: Source = { id: 'shared', root: join(root, 'shared'), kind: 'media' }
  const dir = catalogDir(settings, source)
  const privateDir = tenantDir(settings, settings.principal)
  const policy = (allowed: boolean) =>{  writeFileSync(join(settings.dir, 'policy.json'), JSON.stringify({
    revision: 1, sources: [source], tenants: [{ id: 'a', sources: allowed ? ['shared'] : [] }],
  })) }
  const publish = () =>{  writeFileSync(join(dir, 'current.json'), JSON.stringify({
    version: randomUUID(), count: 1, updatedAt: new Date().toISOString(),
  })) }
  let tenant: Tenant | undefined
  let reads = 0
  let now = 100
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
  const http = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { op: string; version: string }
    if (body.op === 'poll') return Response.json({ command: null, diskQuotaBytes: 0 })
    reads++
    return Response.json({
      indexVersion: body.version, total: 1, folders: [],
      items: [{ name: 'sample.jpg', relativePath: 'sample.jpg', mtimeMs: 1, size: 1 }],
    }, { headers: { 'X-DSH-Reuse-Page': '1' } })
  })
  try {
    mkdirSync(dir, { recursive: true })
    mkdirSync(privateDir, { recursive: true })
    writeFileSync(join(privateDir, 'access.key'), 'a'.repeat(64))
    policy(true)
    publish()
    tenant = new Tenant(settings)
    const read = (limit = 10) => tenant!.browse(source.root, { relativePath: '', extensions: ['jpg'], limit })
    const first = await read()
    Object.assign(first!.items[0]!, { name: 'changed' })
    await read(20)
    expect((await read())?.items[0]?.name).toBe('sample.jpg')
    expect(reads).toBe(2)
    now += 1001
    await read()
    expect(reads).toBe(3)
    writeFileSync(join(privateDir, 'access.key'), 'b'.repeat(64))
    await read()
    expect(reads).toBe(4)
    publish()
    await read()
    expect(reads).toBe(5)
    policy(false)
    await expect(read()).rejects.toThrow(AccessDenied)
    expect(reads).toBe(5)
  } finally {
    await tenant?.close()
    http.mockRestore()
    clock.mockRestore()
    rmSync(root, { recursive: true, force: true })
  }
})
