/** Durable idempotency and optimistic concurrency through a publisher restart. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Conflict, Control } from '../src/control.ts'
import { readPolicy } from '../src/settings.ts'

it('refuses stale settings and keeps a migration claim bound to one principal and request', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-storage-control-'))
  const settings = { dir: join(root, 'state'), principal: '', environment: 'test', port: 1 }
  let owner: Control | undefined
  try {
    mkdirSync(settings.dir)
    writeFileSync(join(settings.dir, 'policy.json'), JSON.stringify({
      revision: 1, sources: [{ id: 'styles', root: join(root, 'styles'), kind: 'products' }], tenants: [{ id: 'a', sources: [] }, { id: 'b', sources: [] }],
    }))
    const policy = readPolicy(settings)
    owner = new Control(settings)
    const scheduled = await owner.perform(policy, { actor: 'operator', target: 'styles', action: 'index.refresh' })
    const paused = await owner.perform(policy, { actor: 'operator', target: scheduled.taskId, action: 'task.pause' })
    expect(paused).toEqual({ taskId: scheduled.taskId, status: 'paused' })
    const edit = { actor: 'operator', action: 'config.update', expectedRevision: 1, config: { ttlSeconds: 120 }, target: 'system' }
    await expect(owner.perform(policy, edit)).rejects.toThrow(Conflict)
    await owner.perform(policy, { ...edit, confirmed: true })
    await expect(owner.perform(policy, { ...edit, confirmed: true })).rejects.toThrow('Refresh')
    const input = { actor: 'operator', action: 'migration.start', target: 'a:media', requestId: 'copy', confirmed: true }
    const accepted = await owner.perform(policy, input)
    await owner.publisher.close()
    owner.cache.close()
    owner.db.close()
    owner = new Control(settings)
    expect(owner.config.ttlSeconds).toBe(120)
    expect(owner.overview(policy).publicIndexes[0]).toMatchObject({ taskId: paused.taskId, status: 'paused' })
    expect(await owner.perform(policy, { actor: 'operator', target: paused.taskId, action: 'task.resume' }))
      .toEqual({ taskId: paused.taskId, status: 'queued' })
    expect(await owner.perform(policy, input)).toEqual(accepted)
    await expect(owner.perform(policy, { ...input, target: 'b:media' })).rejects.toThrow(Conflict)
    const reports = { media: { count: 1, status: 'idle', progress: 0, checkpoint: '', error: null, verified: false, backup: false, rollbackReady: false } }
    expect(owner.deliver('b', { op: 'poll', reports }).command).toBeNull()
    const task = owner.deliver('a', { op: 'poll', reports }).command!
    expect(task.action).toBe('start')
    expect(owner.accept('b', task.id, policy)).toBe(false)
    expect(owner.accept('a', task.id, policy)).toBe(true)
    expect(owner.accept('a', task.id, policy)).toBe(false)
    await expect(owner.perform(policy, { ...input, requestId: 'switch', action: 'migration.switch' })).rejects.toThrow('rehearsal')
  } finally {
    await owner?.publisher.close()
    owner?.cache.close()
    owner?.db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
