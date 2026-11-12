/** A failed delivery logs the filesystem step and leaves the refusal body unchanged. */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import { commitGatewayShare, handleShareDelivery } from '../src/gateway-share.ts'
import type { ComplianceProductId, ComplianceReport, ComplianceReportId } from '../src/types.ts'

const reportId = '11111111-1111-4111-8111-111111111111' as ComplianceReportId
const token = 'share-token-value'
const bodyMarker = 'BODY-MARKER-7f3a'
const secretPath = '/home/secret-user/share'

const disk = vi.hoisted(() => ({
  attempts: [] as string[],
  failBasename: '',
  failure: undefined as NodeJS.ErrnoException | undefined,
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      const name = basename(String(args[1]))
      disk.attempts.push(name)
      if (disk.failure !== undefined && name === disk.failBasename) {
        const error = disk.failure
        disk.failure = undefined
        throw error
      }
      return actual.rename(...args)
    },
  }
})

const roots: string[] = []

afterEach(async () => {
  disk.attempts.length = 0
  disk.failBasename = ''
  disk.failure = undefined
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

function saved(): ComplianceReport {
  return {
    version: 1, id: reportId, owner: 'owner-session' as SessionId, createdAt: 1, updatedAt: 2,
    rulesVersion: 'rules', model: 'test', state: 'completed',
    products: [{
      id: 'product-1' as ComplianceProductId, name: bodyMarker, state: 'completed', assets: [], coverage: [], findings: [],
    }],
  }
}

function envelope(): string {
  return JSON.stringify({
    from: { name: 'sender', displayName: '发送人' },
    report: { id: reportId, title: bodyMarker, payload: saved() },
  })
}

function injected(root: string): NodeJS.ErrnoException {
  const error = new Error(`ENOENT: ${root} ${token} ${bodyMarker}`) as NodeJS.ErrnoException
  error.code = 'ENOENT'
  error.errno = -2
  error.syscall = 'rename'
  return error
}

function stamped(step: unknown, fields: Record<string, unknown> = {}): Error {
  const error = new Error(`boom ${token} ${bodyMarker} ${secretPath}`)
  Object.defineProperty(error, 'dshFsStep', { value: step, enumerable: false })
  Object.assign(error, fields)
  return error
}

async function serve(
  deps: Parameters<typeof handleShareDelivery>[2],
  run: (base: string) => Promise<void>,
): Promise<void> {
  const server = createServer((req, res) => { void handleShareDelivery(req, res, deps) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => { resolve() }) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('expected a port')
  try {
    await run(`http://127.0.0.1:${String(address.port)}`)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => { if (error === undefined) resolve(); else reject(error) })
    })
  }
}

async function post(base: string): Promise<Response> {
  return fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: envelope(),
  })
}

function deps(log: (message: string) => void, accept: Parameters<typeof handleShareDelivery>[2]['accept']): Parameters<typeof handleShareDelivery>[2] {
  return {
    env: { DSH_GATEWAY_USER: 'alice', DSH_GATEWAY_SHARE_TOKEN: token },
    draining: () => false,
    log,
    acceptChunk: async () => 'rejected',
    accept,
  }
}

describe('share delivery failure diagnostics', () => {
  it.each([
    { kind: 'report', file: 'product_compliance.json' },
    { kind: 'received', file: 'product_compliance_delivery.json' },
  ] as const)('logs the $kind rename failure and does not keep the failed record', async ({ kind, file }) => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-share-disk-'))
    roots.push(root)
    const backend = new JsonStorageBackend(root)
    const reports = await backend.kv.open({ name: 'product_compliance', version: 1, tables: ['reports'], hasGlobal: false })
    const deliveries = await backend.kv.open({
      name: 'product_compliance_delivery', version: 1, tables: ['deliveries'], hasGlobal: false,
    })
    await reports.putRecord('reports', 'kept', { text: 'kept-record' })
    const before = await readFile(join(root, 'product_compliance.json'), 'utf8')
    disk.attempts.length = 0
    disk.failBasename = file
    disk.failure = injected(root)
    let reportWrites = 0
    let deliveryWrites = 0
    const logs: string[] = []
    await serve(deps((message) => { logs.push(message) }, (delivery, signal) => commitGatewayShare({
      delivery, signal, draining: () => false, now: () => 1,
      getReport: () => undefined,
      getDelivery: () => undefined,
      saveFile: () => Promise.reject(new Error('no files')),
      staging: { discard: async () => undefined, take: async () => new Map() },
      putReport: async (report) => {
        reportWrites += 1
        await reports.putRecord('reports', report.id, report)
      },
      deleteReport: async (id) => { await reports.deleteRecord('reports', id) },
      putDelivery: async (record) => {
        deliveryWrites += 1
        await deliveries.putRecord('deliveries', record.reportId, record)
      },
    })), async (base) => {
      const response = await post(base)
      expect(response.status).toBe(500)
      expect(await response.text()).toBe('{"error":"delivery failed","reason":"internal"}')
    })
    expect(logs).toEqual(['share delivery failed step=rename code=ENOENT errno=-2 syscall=rename'])
    const logged = logs.join('\n')
    expect(logged).not.toContain(token)
    expect(logged).not.toContain(bodyMarker)
    expect(logged).not.toContain(root)
    expect(reportWrites).toBe(1)
    expect(deliveryWrites).toBe(kind === 'received' ? 1 : 0)
    expect(disk.attempts.filter(name => name === file)).toEqual([file])
    expect((await reports.loadAll()).tables['reports']).toEqual({ kept: { text: 'kept-record' } })
    expect((await deliveries.loadAll()).tables['deliveries']).toEqual({})
    expect(await readFile(join(root, 'product_compliance.json'), 'utf8')).toBe(before)
    expect((await readdir(root)).filter(name => name.includes('.tmp'))).toEqual([])
    await backend.close()
    const cold = new JsonStorageBackend(root)
    const coldReports = await cold.kv.open({ name: 'product_compliance', version: 1, tables: ['reports'], hasGlobal: false })
    const coldDeliveries = await cold.kv.open({
      name: 'product_compliance_delivery', version: 1, tables: ['deliveries'], hasGlobal: false,
    })
    expect((await coldReports.loadAll()).tables['reports']).toEqual({ kept: { text: 'kept-record' } })
    expect((await coldDeliveries.loadAll()).tables['deliveries']).toEqual({})
    await cold.close()
  })

  it.each(['mkdir', 'open', 'write', 'fsync', 'rename', 'cleanup', 'other'] as const)(
    'logs step %s and omits the token, body, and path',
    async (step) => {
      const logs: string[] = []
      const errno = -13
      await serve(deps((message) => { logs.push(message) }, async () => {
        throw stamped(step, { code: 'EACCES', errno, syscall: step })
      }), async (base) => {
        const response = await post(base)
        expect(response.status).toBe(500)
        expect(await response.text()).toBe('{"error":"delivery failed","reason":"internal"}')
      })
      expect(logs).toEqual([`share delivery failed step=${step} code=EACCES errno=${String(errno)} syscall=${step}`])
      expect(logs.join('')).not.toContain(token)
      expect(logs.join('')).not.toContain(bodyMarker)
      expect(logs.join('')).not.toContain(secretPath)
    },
  )

  it('drops unsafe errno, code, syscall, and step values', async () => {
    const cases: Array<{ error: unknown; log: string }> = [
      { error: null, log: 'share delivery failed step=other' },
      { error: new Error(`boom ${token} ${bodyMarker} ${secretPath}`), log: 'share delivery failed step=other' },
      { error: stamped(token), log: 'share delivery failed step=other' },
      { error: stamped('rename', { code: token, errno: -2, syscall: 'rename' }), log: 'share delivery failed step=rename errno=-2 syscall=rename' },
      { error: stamped('rename', { code: 'EPERMTOOLONGVALUE', errno: -1, syscall: 'rename' }), log: 'share delivery failed step=rename errno=-1 syscall=rename' },
      { error: stamped('rename', { code: 13, errno: 1.5, syscall: secretPath }), log: 'share delivery failed step=rename' },
      { error: stamped('rename', { code: 'EPERM', errno: Number.NaN, syscall: 'rename' }), log: 'share delivery failed step=rename code=EPERM syscall=rename' },
    ]
    for (const entry of cases) {
      const logs: string[] = []
      await serve(deps((message) => { logs.push(message) }, async () => { throw entry.error }), async (base) => {
        const response = await post(base)
        const text = await response.text()
        expect(response.status).toBe(500)
        expect(text).not.toContain(token)
        expect(text).not.toContain(bodyMarker)
      })
      expect(logs).toEqual([entry.log])
      expect(logs.join('')).not.toContain(token)
      expect(logs.join('')).not.toContain(bodyMarker)
      expect(logs.join('')).not.toContain('secret-user')
    }
  })
})
