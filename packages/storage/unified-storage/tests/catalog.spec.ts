/** Exercise durable scans and authorization without a running publisher or Redis. */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { CatalogWorker, catalogDir, scanResult } from '../src/catalog.ts'
import { AccessDenied, grant, type Settings, type Source } from '../src/settings.ts'
import { Tenant } from '../src/tenant.ts'

it('reuses a published directory while keeping cursors and revocation specific to each principal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-public-catalog-'))
  const settings: Settings = { dir: join(root, 'local'), principal: 'first', environment: 'test', port: 1 }
  const source: Source = { id: 'styles', root: join(root, 'source'), kind: 'products' }
  const dir = catalogDir(settings, source)
  const version = randomUUID()
  const file = join(dir, version + '.sqlite')
  const worker = new CatalogWorker()
  const a = new Tenant(settings)
  const b = new Tenant({ ...settings, principal: 'second' })
  try {
    mkdirSync(dir, { recursive: true })
    const policy = (allow: boolean) =>{  writeFileSync(join(settings.dir, 'policy.json'), JSON.stringify({
      revision: 1, sources: [source], tenants: [
        { id: 'first', sources: allow ? ['styles'] : [] }, { id: 'second', sources: ['styles'] },
      ],
    })) }
    policy(true)
    for (const name of ['短袖23', '短袖234', '短裤']) mkdirSync(join(source.root, 'brand', name, '原图'), { recursive: true })
    const step = { op: 'scan', source, file, batchSize: 1 } as const
    expect(scanResult.parse(await worker.run(step)).pending).toBe(1)
    await worker.close()
    const resumed = new CatalogWorker()
    try {
      const result = scanResult.parse(await resumed.run({ ...step, batchSize: 16 }))
      expect(result).toMatchObject({ pending: 0, count: 3 })
      writeFileSync(join(dir, 'current.json'), JSON.stringify({ version, count: result.count, updatedAt: new Date().toISOString() }))
    } finally { await resumed.close() }

    const brand = join(source.root, 'brand')
    const first = await a.products(brand, { query: '短袖', limit: 1 })
    expect(first?.total).toBe(2)
    expect(first?.items).toEqual([{ relativePath: '短袖23' }])
    const cursor = first!.nextCursor!
    expect((await a.products(brand, { query: '短袖', limit: 1, cursor }))?.items).toEqual([{ relativePath: '短袖234' }])
    expect((await b.products(brand, { query: '23', limit: 2 }))?.total).toBe(2)
    await expect(b.products(brand, { query: '短袖', limit: 1, cursor })).rejects.toThrow('Refresh')
    await expect(a.products(brand, { query: '23', limit: 1, cursor })).rejects.toThrow('Refresh')
    policy(false)
    await expect(a.products(brand, { query: '短袖', limit: 1 })).rejects.toThrow(AccessDenied)
    expect(() => grant(settings, source.root)).toThrow(AccessDenied)
    expect(() => grant(settings, join(root, 'unknown'))).toThrow(AccessDenied)
    expect((await b.products(brand, { limit: 1 }))?.total).toBe(3)
  } finally {
    await Promise.all([worker.close(), a.close(), b.close()])
    rmSync(root, { recursive: true, force: true })
  }
})

it('keeps the last committed folder page when a replacement scan fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-shared-catalog-'))
  const settings: Settings = { dir: join(root, 'local'), principal: 'first', environment: 'test', port: 1 }
  const source: Source = { id: 'shared', root: join(root, 'source'), kind: 'media' }
  const dir = catalogDir(settings, source)
  const worker = new CatalogWorker()
  const tenant = new Tenant(settings)
  try {
    mkdirSync(dir, { recursive: true })
    mkdirSync(join(source.root, 'folder'), { recursive: true })
    for (const name of ['A23.jpg', 'A23.txt', 'A23.mp4']) writeFileSync(join(source.root, name), 'fixture')
    writeFileSync(join(settings.dir, 'policy.json'), JSON.stringify({
      revision: 1, sources: [source], tenants: [{ id: 'first', sources: ['shared'] }],
    }))
    const version = randomUUID()
    const file = join(dir, version + '.sqlite')
    const result = scanResult.parse(await worker.run({ op: 'scan', source, file, batchSize: 10 }))
    writeFileSync(join(dir, 'current.json'), JSON.stringify({ version, count: result.count, updatedAt: new Date().toISOString() }))
    await expect(worker.run({ op: 'scan', source: { ...source, root: join(root, 'offline') },
      file: join(dir, 'failed.sqlite'), batchSize: 1 })).rejects.toThrow('unavailable')
    const page = await tenant.browse(source.root, { relativePath: '', extensions: ['.jpg', 'mp4'], limit: 1 })
    expect(page?.total).toBe(2)
    expect(page?.items[0]?.fileRevision).toMatch(/^[a-f0-9]{64}$/u)
    expect(page?.folders).toEqual([{ name: 'folder', relativePath: 'folder' }])
    expect(page?.nextCursor).toBeTruthy()
  } finally {
    await Promise.all([tenant.close(), worker.close()])
    rmSync(root, { recursive: true, force: true })
  }
})

it('rescans from the root when a watched media folder is new or has disappeared', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-branch-rescan-'))
  const source: Source = { id: 'shared', root: join(root, 'source'), kind: 'media' }
  const worker = new CatalogWorker()
  try {
    mkdirSync(source.root)
    const first = join(root, 'first.sqlite')
    const step = { op: 'scan', source, batchSize: 10 } as const
    await worker.run({ ...step, file: first })
    const branch = join(source.root, 'new')
    mkdirSync(branch)
    writeFileSync(join(branch, 'photo.jpg'), 'fixture')
    const next = join(root, 'next.sqlite')
    const added = await worker.run({ ...step, file: next, incremental: { from: first, branches: ['new'] } })
    expect(added).toMatchObject({ count: 2, pending: 0 })
    expect(existsSync(next + '.copy')).toBe(false)
    rmSync(branch, { recursive: true })
    const last = join(root, 'last.sqlite')
    const removed = await worker.run({ ...step, file: last, incremental: { from: next, branches: ['new'] } })
    expect(removed).toMatchObject({ count: 0, pending: 0 })
    expect(existsSync(last + '.copy')).toBe(false)
    expect(existsSync(next)).toBe(true)
  } finally {
    await worker.close()
    rmSync(root, { recursive: true, force: true })
  }
})

it('keeps product indexing and grants inside the configured business folders on rebuild and refresh', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-product-scope-'))
  const settings: Settings = { dir: join(root, 'state'), principal: 'one', environment: 'test', port: 1 }
  const source: Source = { id: 'sku', root: join(root, 'share'), kind: 'products', productFolders: ['brand/hats'] }
  const worker = new CatalogWorker()
  try {
    mkdirSync(settings.dir)
    const writePolicy = (productFolders: string[]) =>{  writeFileSync(join(settings.dir, 'policy.json'), JSON.stringify({
      revision: 1, sources: [{ ...source, productFolders }], tenants: [{ id: 'one', sources: ['sku'] }],
    })) }
    for (const name of ['brand/hats/hat1', 'brand/other/private', 'elsewhere/hidden']) {
      mkdirSync(join(source.root, name, '原图'), { recursive: true })
    }
    writePolicy(['../escape'])
    expect(() => grant(settings, source.root)).toThrow()
    writePolicy(['brand/hats'])
    expect(grant(settings, join(source.root, 'brand/hats')).source?.id).toBe('sku')
    expect(() => grant(settings, join(source.root, 'brand/other'))).toThrow(AccessDenied)
    const file = join(root, 'initial.sqlite')
    const scan = { op: 'scan', source, file, batchSize: 100 } as const
    expect(scanResult.parse(await worker.run(scan))).toMatchObject({ count: 1, pending: 0 })
    mkdirSync(join(source.root, 'brand/hats/hat2/原图'), { recursive: true })
    const updated = await worker.run({ ...scan, file: join(root, 'updated.sqlite'), incremental: { from: file, branches: ['brand'] } })
    expect(scanResult.parse(updated)).toMatchObject({ count: 2, pending: 0 })
  } finally {
    await worker.close()
    rmSync(root, { recursive: true, force: true })
  }
})

it('isolates template callers and rechecks both publication and grant before reusing a snapshot', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-template-read-'))
  const settings: Settings = { dir: join(root, 'state'), principal: 'one', environment: 'test', port: 1 }
  const source: Source = { id: 'choices', root: join(root, 'templates'), kind: 'templates' }
  const tenant = new Tenant(settings)
  try {
    const dir = catalogDir(settings, source)
    mkdirSync(dir, { recursive: true })
    const publish = (title: string) => {
      const version = randomUUID()
      const db = new DatabaseSync(join(dir, version + '.sqlite'))
      try {
        db.exec('PRAGMA user_version=1; CREATE TABLE templates(position INTEGER, body TEXT)')
        db.prepare('INSERT INTO templates VALUES(0,?)').run(JSON.stringify({ title }))
      } finally { db.close() }
      writeFileSync(join(dir, 'current.json'), JSON.stringify({ version, count: 1, updatedAt: new Date().toISOString() }))
    }
    const grantAccess = (allowed: boolean) =>{  writeFileSync(join(settings.dir, 'policy.json'), JSON.stringify({
      revision: allowed ? 1 : 2, sources: [source], tenants: [{ id: 'one', sources: allowed ? ['choices'] : [] }],
    })) }
    grantAccess(true)
    publish('original')
    const first = await tenant.templates(source.root)
    first?.splice(0)
    expect(await tenant.templates(source.root)).toEqual([{ title: 'original' }])
    publish('updated')
    expect(await tenant.templates(source.root)).toEqual([{ title: 'updated' }])
    grantAccess(false)
    await expect(tenant.templates(source.root)).rejects.toThrow(AccessDenied)
  } finally {
    await tenant.close()
    rmSync(root, { recursive: true, force: true })
  }
})
