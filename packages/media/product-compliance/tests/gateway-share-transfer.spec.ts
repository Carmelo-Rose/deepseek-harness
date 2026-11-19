/** Protocol 2 copies only the files a report references, then publishes that report once. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  SHARE_FAILURE_REASONS, SHARE_MAX_ATTACHMENT_BYTES, SHARE_MAX_ATTACHMENTS, SHARE_MAX_BODY_BYTES,
  SHARE_MAX_CHUNK_BYTES, SHARE_PROTOCOL, SHARE_REENCODE_MARGIN_BYTES, SHARE_STAGING_TTL_MS,
  ShareStaging, bindShareAbort, chainShareCommit, commitGatewayShare, gatewayShareTarget,
  handleShareDelivery, normalizeShareReason, postGatewayReport, readShareAttachment,
  releaseShareCommit, shareRequestFits, shareStagingDirectory, GatewayShareError,
  type AcceptedShare, type ShareChunk, type ShareCommitPorts, type ShareStage,
} from '../src/gateway-share.ts'
import type { ComplianceAssetId, ComplianceProductId, ComplianceReport, ComplianceReportId } from '../src/types.ts'

const reportId = '11111111-1111-4111-8111-111111111111' as ComplianceReportId
const shareId = '33333333-3333-4333-8333-333333333333'
const token = 'share-token-value'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')
const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

function digest(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Parse the JSON text this client posts; every stubbed fetch body is a JSON string. */
function postedBody(init: Parameters<typeof fetch>[1]): unknown {
  const body: unknown = init?.body
  if (typeof body !== 'string') throw new Error('expected a JSON string request body')
  const parsed: unknown = JSON.parse(body)
  return parsed
}

function fileRef(data: Uint8Array, name: string): FileAttachmentRef {
  return { attachmentId: `sha256:${digest(data)}` as FileAttachmentRef['attachmentId'], name, bytes: data.byteLength }
}

function mapProduct(
  report: ComplianceReport,
  update: (product: ComplianceReport['products'][number]) => ComplianceReport['products'][number],
): ComplianceReport {
  const product = report.products[0]
  if (product === undefined) throw new Error('expected a product')
  return { ...report, products: [update(product)] }
}

function withoutMediaType(asset: ComplianceReport['products'][number]['assets'][number]): ComplianceReport['products'][number]['assets'][number] {
  const { mediaType: _mediaType, ...rest } = asset
  void _mediaType
  return rest
}

function reportWith(files: readonly { data: Uint8Array; name: string; mediaType?: string }[]): ComplianceReport {
  return {
    version: 1, id: reportId, owner: 'owner-session' as SessionId, createdAt: 1, updatedAt: 2,
    rulesVersion: 'rules', model: 'test', state: 'completed',
    products: [{
      id: 'product-1' as ComplianceProductId, name: '帽子', state: 'completed', coverage: [], findings: [],
      assets: [
        { id: 'note' as ComplianceAssetId, relativePath: 'note.txt', part: 'title', kind: 'text', sourceUrl: 'https://example.invalid/skip' },
        ...files.map((file, index) => ({
          id: `asset-${String(index)}` as ComplianceAssetId, relativePath: file.name, part: 'main' as const, kind: 'image' as const,
          file: fileRef(file.data, file.name), mediaType: file.mediaType ?? 'image/png', width: 1, height: 1,
        })),
      ],
    }],
  }
}

function target() {
  const value = gatewayShareTarget({
    DSH_GATEWAY_USER: 'alice', DSH_GATEWAY_SHARE_TOKEN: token, DSH_GATEWAY_INTERNAL_URL: 'http://127.0.0.1:9',
  })
  if (value === undefined) throw new Error('expected a target')
  return value
}

function chunk(data: Uint8Array, over: Partial<ShareChunk> = {}): ShareChunk {
  return {
    from: { name: 'alice', displayName: '爱丽丝' }, shareId, reportId,
    attachmentId: String(fileRef(data, 'hat.png').attachmentId), index: 0, total: 1, data, ...over,
  }
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-share-'))
  cleanup.push(async () => { await rm(dir, { recursive: true, force: true }) })
  return dir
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

function deps(over: Partial<Parameters<typeof handleShareDelivery>[2]> = {}): Parameters<typeof handleShareDelivery>[2] {
  return {
    env: { DSH_GATEWAY_USER: 'alice', DSH_GATEWAY_SHARE_TOKEN: token },
    log: () => undefined,
    draining: () => false,
    acceptChunk: async () => 'stored',
    accept: async () => 'stored',
    ...over,
  }
}

function rawPost(
  url: string, body: string, headers: Record<string, string>, chunked: boolean,
): Promise<{ status: number; body: string; connection: string | undefined }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, {
      method: 'POST',
      headers: chunked ? { ...headers, 'transfer-encoding': 'chunked' } : { ...headers, 'content-length': String(Buffer.byteLength(body)) },
    }, (res: IncomingMessage) => {
      const parts: Buffer[] = []
      res.on('data', (part: Buffer) => { parts.push(part) })
      res.on('end', () => {
        const header: unknown = res.headers.connection
        const values: readonly unknown[] = Array.isArray(header) ? header : []
        const connection = typeof header === 'string'
          ? header
          : values.find((value): value is string => typeof value === 'string')
        resolve({
          status: res.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8'),
          connection,
        })
      })
    })
    req.on('error', reject)
    if (chunked) req.write(body)
    req.end(chunked ? undefined : body)
  })
}

describe('gateway share transfer', () => {
  it('keeps the protocol limits and the reason set aligned', async () => {
    expect(SHARE_PROTOCOL).toBe(2)
    expect(SHARE_MAX_BODY_BYTES).toBe(2 * 1024 * 1024)
    expect(SHARE_MAX_BODY_BYTES).not.toBe(8 * 1024 * 1024)
    expect(SHARE_MAX_CHUNK_BYTES).toBe(1024 * 1024)
    expect(SHARE_MAX_ATTACHMENTS).toBe(20)
    expect(SHARE_MAX_ATTACHMENT_BYTES).toBe(20 * 1024 * 1024)
    expect(SHARE_STAGING_TTL_MS).toBe(10 * 60 * 1000)
    expect(SHARE_REENCODE_MARGIN_BYTES).toBe(512)
    expect(SHARE_FAILURE_REASONS).toEqual([
      'unknown_user', 'self', 'recipient_unavailable', 'rejected', 'too_large', 'incomplete', 'internal',
    ])
    for (const reason of SHARE_FAILURE_REASONS) expect(normalizeShareReason(reason)).toBe(reason)
    expect(normalizeShareReason(undefined)).toBe('internal')
    expect(normalizeShareReason('SECRET')).toBe('internal')
    const room = SHARE_MAX_BODY_BYTES - SHARE_REENCODE_MARGIN_BYTES
    const emoji = '😀'
    expect(Buffer.byteLength(emoji, 'utf8')).toBeGreaterThan(emoji.length)
    const fitted = emoji.repeat(Math.floor(room / Buffer.byteLength(emoji, 'utf8')))
    expect(shareRequestFits(fitted)).toBe(true)
    expect(shareRequestFits(fitted + emoji)).toBe(false)
    expect(shareRequestFits('帽'.repeat(10))).toBe(true)
    const base = { kind: 'report', protocol: SHARE_PROTOCOL, shareId, recipients: ['a'], report: { id: reportId }, manifest: [] }
    const wrapped = {
      kind: 'report', protocol: SHARE_PROTOCOL, shareId,
      from: { name: 'n'.repeat(128), displayName: 'd'.repeat(128) }, report: base.report, manifest: [],
    }
    const growth = Buffer.byteLength(JSON.stringify(wrapped)) - Buffer.byteLength(JSON.stringify(base))
    expect(growth).toBeGreaterThan(0)
    expect(growth).toBeLessThanOrEqual(SHARE_REENCODE_MARGIN_BYTES)
    const home = await mkdtemp(join(tmpdir(), 'dsh-share-staging-'))
    cleanup.push(() => rm(home, { recursive: true, force: true }))
    expect(shareStagingDirectory({ root: join(home, 'attachments', 'v1') })).toBe(join(home, 'share-staging'))
    expect(() => shareStagingDirectory({})).toThrow('local attachment store')
    expect(() => shareStagingDirectory({ root: 1 })).toThrow('local attachment store')
    expect(() => shareStagingDirectory({ root: 'relative' })).toThrow('local attachment store')
  })

  it('sends referenced files in chunks and keeps every other failure local', async () => {
    const calls: Array<Record<string, unknown>> = []
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = postedBody(init) as Record<string, unknown>
      calls.push(body)
      const recipients = body.recipients as string[]
      return Response.json({ results: recipients.map(name => ({ name, ok: true, reason: 'SECRET' })) })
    }
    const picture = reportWith([{ data: png, name: 'hat.png' }, { data: png, name: 'again.png' }])
    const read = vi.fn(async (ref: FileAttachmentRef) => {
      expect(String(ref.attachmentId)).toBe(String(fileRef(png, 'hat.png').attachmentId))
      return png
    })
    const results = await postGatewayReport({
      report: picture, recipients: [' bob ', 'bob', '帽子', 'bad name', 'alice'], target: target(), fetch: fetchImpl, readFile: read,
    })
    expect(read).toHaveBeenCalledTimes(1)
    expect(calls.map(call => call.kind)).toEqual(['attachment-chunk', 'report'])
    expect(calls[0]).toMatchObject({ recipients: ['bob', '帽子'], total: 1, dataB64: png.toString('base64') })
    expect(calls[1]).toMatchObject({
      recipients: ['bob', '帽子'],
      manifest: [{ attachmentId: String(fileRef(png, 'hat.png').attachmentId), bytes: png.byteLength, mediaType: 'image/png', sha256: digest(png) }],
    })
    expect(JSON.stringify(calls[0])).not.toContain('example.invalid')
    expect(JSON.stringify(calls[1]?.manifest)).not.toContain('example.invalid')
    expect(JSON.stringify(results)).not.toContain('SECRET')
    expect(results).toEqual([
      { name: 'bob', ok: true }, { name: '帽子', ok: true },
      { name: 'bad name', ok: false, reason: 'unknown_user' }, { name: 'alice', ok: false, reason: 'self' },
    ])
    const reasons = ['unknown_user', 'self', 'recipient_unavailable', 'rejected', 'too_large', 'incomplete', 'internal'] as const
    const answered: typeof fetch = async () => Response.json({
      results: reasons.map(reason => ({ name: reason, ok: false, reason })),
    })
    await expect(postGatewayReport({
      report: reportWith([]), recipients: reasons, target: target(), fetch: answered,
    })).resolves.toEqual(reasons.map(reason => ({ name: reason, ok: false, reason })))
    const empty = new Uint8Array()
    const emptyCalls: Array<Record<string, unknown>> = []
    await postGatewayReport({
      report: reportWith([{ data: empty, name: 'empty.bin', mediaType: 'application/octet-stream' }]),
      recipients: ['bob'], target: target(),
      fetch: async (_input, init) => {
        emptyCalls.push(postedBody(init) as Record<string, unknown>)
        return Response.json({ results: [{ name: 'bob', ok: true }] })
      },
      readFile: async () => empty,
    })
    expect(emptyCalls[0]).toMatchObject({ dataB64: '', total: 1 })
    const wide = new Uint8Array(SHARE_MAX_CHUNK_BYTES + 8)
    wide.set(png.subarray(0, 8))
    const wideCalls: string[] = []
    await postGatewayReport({
      report: reportWith([{ data: wide, name: 'wide.png' }]), recipients: ['bob', 'cara'], target: target(),
      fetch: async (_input, init) => {
        const body = postedBody(init) as { kind: string; recipients: string[]; index?: number }
        wideCalls.push(body.kind)
        if (body.kind === 'attachment-chunk' && body.index === 0) {
          return Response.json({ results: [{ name: 'bob', ok: true }, { name: 'cara', ok: false, reason: 'rejected' }] })
        }
        expect(body.recipients).toEqual(['bob'])
        return Response.json({ results: [{ name: 'bob', ok: true }] })
      },
      readFile: async () => wide,
    })
    expect(wideCalls).toEqual(['attachment-chunk', 'attachment-chunk', 'report'])
    const stopped: string[] = []
    await expect(postGatewayReport({
      report: reportWith([{ data: wide, name: 'wide.png' }]), recipients: ['bob'], target: target(),
      fetch: async (_input, init) => {
        stopped.push((postedBody(init) as { kind: string }).kind)
        return Response.json({ results: [{ name: 'bob', ok: false, reason: 'rejected' }] })
      },
      readFile: async () => wide,
    })).resolves.toEqual([{ name: 'bob', ok: false, reason: 'rejected' }])
    expect(stopped).toEqual(['attachment-chunk'])
    const secret = new Response(JSON.stringify({ results: [{ name: 'bob', ok: true }], leak: 'SECRET' }), { status: 413 })
    await expect(postGatewayReport({
      report: reportWith([]), recipients: ['bob'], target: target(), fetch: async () => secret,
    })).rejects.toMatchObject({ reason: 'too_large' })
    await expect(postGatewayReport({
      report: reportWith([]), recipients: ['bob'], target: target(), fetch: async () => new Response(null, { status: 413 }),
    })).rejects.toMatchObject({ name: 'GatewayShareError', reason: 'too_large' })
    await expect(postGatewayReport({
      report: reportWith([{ data: png, name: 'hat.png' }]), recipients: ['bob'], target: target(),
      fetch: vi.fn(), readFile: async () => { throw new Error('SECRET-path') },
    })).rejects.toThrow('refused')
    await expect(postGatewayReport({
      report: reportWith([{ data: png, name: 'hat.png' }]), recipients: ['bob'], target: target(),
      fetch: vi.fn(), readFile: async () => { throw new GatewayShareError('too_large') },
    })).rejects.toMatchObject({ reason: 'too_large' })
    await expect(postGatewayReport({
      report: reportWith([{ data: png, name: 'hat.png' }]), recipients: ['bob'], target: target(), fetch: vi.fn(),
    })).rejects.toThrow('refused')
    const short = new Uint8Array([1])
    await expect(postGatewayReport({
      report: reportWith([{ data: png, name: 'hat.png' }]), recipients: ['bob'], target: target(), fetch: vi.fn(),
      readFile: async () => short,
    })).rejects.toThrow('refused')
    await expect(postGatewayReport({
      report: reportWith([{ data: png, name: 'hat.png' }]), recipients: ['bob'], target: target(), fetch: vi.fn(),
      readFile: async () => new Uint8Array(png.byteLength),
    })).rejects.toThrow('refused')
    const badId = mapProduct(reportWith([{ data: png, name: 'hat.png' }]), product => ({
      ...product,
      assets: product.assets.map((asset, index) => (
        index === 1 && asset.file !== undefined
          ? { ...asset, file: { ...asset.file, attachmentId: 'file-1' as FileAttachmentRef['attachmentId'] } }
          : asset
      )),
    }))
    await expect(postGatewayReport({
      report: badId, recipients: ['bob'], target: target(), fetch: vi.fn(), readFile: async () => png,
    })).rejects.toThrow('refused')
    const badType = reportWith([{ data: png, name: 'hat.png', mediaType: 'not a type' }])
    await expect(postGatewayReport({
      report: badType, recipients: ['bob'], target: target(), fetch: vi.fn(), readFile: async () => png,
    })).rejects.toThrow('refused')
    const mixed = reportWith([{ data: png, name: 'hat.png' }, { data: png, name: 'other.png', mediaType: 'image/jpeg' }])
    await expect(postGatewayReport({
      report: mixed, recipients: ['bob'], target: target(), fetch: vi.fn(), readFile: async () => png,
    })).rejects.toThrow('refused')
    const many = reportWith(Array.from({ length: SHARE_MAX_ATTACHMENTS + 1 }, (_item, index) => ({
      data: new Uint8Array([index + 1]), name: `${String(index)}.bin`,
    })))
    await expect(postGatewayReport({
      report: many, recipients: ['bob'], target: target(), fetch: vi.fn(), readFile: vi.fn(),
    })).rejects.toMatchObject({ reason: 'too_large' })
    const heavy = mapProduct(reportWith([
      { data: new Uint8Array(1), name: 'a.bin' }, { data: new Uint8Array(1), name: 'b.bin' },
    ]), product => ({
      ...product,
      assets: product.assets.map((asset) => {
        if (asset.file?.name === 'a.bin') return { ...asset, file: { ...asset.file, bytes: SHARE_MAX_ATTACHMENT_BYTES } }
        if (asset.file?.name === 'b.bin') {
          return { ...asset, file: { ...asset.file, bytes: 1, attachmentId: `sha256:${'b'.repeat(64)}` as FileAttachmentRef['attachmentId'] } }
        }
        return asset
      }),
    }))
    await expect(postGatewayReport({
      report: heavy, recipients: ['bob'], target: target(), fetch: vi.fn(), readFile: vi.fn(),
    })).rejects.toMatchObject({ reason: 'too_large' })
    const huge = mapProduct(reportWith([]), product => ({ ...product, name: 'n'.repeat(SHARE_MAX_BODY_BYTES) }))
    await expect(postGatewayReport({
      report: huge, recipients: ['bob'], target: target(), fetch: vi.fn(),
    })).rejects.toMatchObject({ reason: 'too_large' })
    const bare = mapProduct(reportWith([{ data: png, name: 'hat.png' }]), product => ({
      ...product,
      assets: product.assets.map((asset, index) => index === 1 ? withoutMediaType(asset) : asset),
    }))
    const bareCalls: Array<Record<string, unknown>> = []
    await postGatewayReport({
      report: bare, recipients: ['bob'], target: target(),
      fetch: async (_input, init) => {
        bareCalls.push(postedBody(init) as Record<string, unknown>)
        return Response.json({ results: [{ name: 'bob', ok: true }] })
      },
      readFile: async () => png,
    })
    expect(bareCalls[1]).toMatchObject({ manifest: [expect.objectContaining({ mediaType: 'application/octet-stream' })] })
    await expect(postGatewayReport({
      report: reportWith([]), recipients: ['bob'], target: target(),
      fetch: async () => Response.json({ results: [{ name: 'bob', ok: false }] }),
    })).resolves.toEqual([{ name: 'bob', ok: false, reason: 'internal' }])
  })

  it('stages chunks, rejects a bad share, and publishes only a matching report', async () => {
    const dir = await tempDir()
    let now = 5_000
    const staging = new ShareStaging(dir, () => now)
    const picture = chunk(png)
    await expect(staging.putChunk(picture)).resolves.toBe('stored')
    await expect(staging.putChunk(picture)).resolves.toBe('stored')
    now += SHARE_STAGING_TTL_MS
    await expect(staging.take('alice', shareId, [{
      attachmentId: picture.attachmentId, bytes: png.byteLength, mediaType: 'image/png', sha256: digest(png),
    }])).resolves.toEqual(new Map([[picture.attachmentId, png]]))
    now += 1
    await expect(staging.take('alice', shareId, [{
      attachmentId: picture.attachmentId, bytes: png.byteLength, mediaType: 'image/png', sha256: digest(png),
    }])).resolves.toBeUndefined()
    await expect(staging.putChunk(picture)).resolves.toBe('stored')
    await expect(staging.putChunk({ ...picture, data: new Uint8Array([1, 2, 3]) })).resolves.toBe('rejected')
    await expect(staging.take('alice', shareId, [])).resolves.toBeUndefined()
    const blocked = join(dir, 'blocked')
    await writeFile(blocked, 'x')
    const broken = new ShareStaging(blocked)
    const first = broken.putChunk(picture)
    const second = broken.putChunk(picture)
    await expect(first).rejects.toThrow()
    await expect(second).rejects.toThrow()
    await expect(staging.putChunk({ ...picture, index: 1, total: 1 })).resolves.toBe('rejected')
    await expect(staging.putChunk({ ...picture, data: new Uint8Array(SHARE_MAX_CHUNK_BYTES + 1) })).resolves.toBe('too_large')
    await expect(staging.putChunk({ ...picture, total: 21 })).resolves.toBe('too_large')
    await expect(staging.take('alice', '', [])).resolves.toBeUndefined()
    await expect(staging.discard('alice', '')).resolves.toBeUndefined()
    const injected = join(dir, 'inject')
    await mkdir(injected)
    const injection = new ShareStaging(injected)
    await injection.putChunk({ ...picture, attachmentId: '../../etc/passwd' })
    expect(await readdir(injected)).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/u)])
    expect(await readdir(dir)).not.toContain('passwd')
    for (let index = 0; index < SHARE_MAX_ATTACHMENTS; index += 1) {
      await staging.putChunk({ ...picture, attachmentId: `sha256:${index.toString(16).padStart(64, '0')}`, data: new Uint8Array([index + 1]) })
    }
    await expect(staging.putChunk({ ...picture, attachmentId: `sha256:${'f'.repeat(64)}` })).resolves.toBe('too_large')
    await staging.putChunk({ ...picture, attachmentId: `sha256:${'1'.repeat(64)}`, total: SHARE_MAX_ATTACHMENT_BYTES / SHARE_MAX_CHUNK_BYTES, data: new Uint8Array([1]) })
    await expect(staging.putChunk({ ...picture, attachmentId: `sha256:${'2'.repeat(64)}` })).resolves.toBe('too_large')
    const head = Buffer.from(png.subarray(0, 2))
    const tail = Buffer.from(png.subarray(2))
    await staging.putChunk({ ...picture, total: 2, data: head })
    await expect(staging.putChunk({ ...picture, total: 1, index: 0, data: tail })).resolves.toBe('rejected')
    await staging.putChunk({ ...picture, total: 2, index: 0, data: head })
    await expect(staging.take('alice', shareId, [{
      attachmentId: picture.attachmentId, bytes: png.byteLength, mediaType: 'image/png', sha256: digest(png),
    }])).resolves.toBeUndefined()
    await staging.putChunk({ ...picture, total: 2, index: 0, data: head })
    await staging.putChunk({ ...picture, total: 2, index: 1, data: tail })
    await expect(staging.take('alice', shareId, [{
      attachmentId: picture.attachmentId, bytes: png.byteLength, mediaType: 'image/png', sha256: '0'.repeat(64),
    }])).resolves.toBeUndefined()
    const fakeId = `sha256:${'a'.repeat(64)}`
    await staging.putChunk({ ...picture, attachmentId: fakeId })
    await expect(staging.take('alice', shareId, [{
      attachmentId: fakeId, bytes: png.byteLength, mediaType: 'image/png', sha256: digest(png),
    }])).resolves.toBeUndefined()
    const ledgerDir = join(dir, createHash('sha256').update(`alice\0${shareId}`).digest('hex'))
    await mkdir(ledgerDir, { recursive: true })
    await writeFile(join(ledgerDir, 'ledger.json'), '{')
    await expect(staging.take('alice', shareId, [])).resolves.toBeUndefined()
    await mkdir(ledgerDir, { recursive: true })
    await writeFile(join(ledgerDir, 'ledger.json'), JSON.stringify({ savedAt: 1, attachments: { a: 1 } }))
    await expect(staging.take('alice', shareId, [])).resolves.toBeUndefined()
    const ledgers = [
      1, null, { attachments: {} }, { savedAt: 1 },
      { savedAt: 'x', attachments: {} }, { savedAt: 1.5, attachments: {} },
      { savedAt: 1, attachments: null }, { savedAt: 1, attachments: 'x' },
      { savedAt: 1, attachments: { a: null } },
      { savedAt: 1, attachments: { a: { bytes: 1 } } },
      { savedAt: 1, attachments: { a: { total: 1 } } },
      { savedAt: 1, attachments: { a: { total: '1', bytes: 1 } } },
      { savedAt: 1, attachments: { a: { total: 1, bytes: '1' } } },
    ]
    for (const value of ledgers) {
      await mkdir(ledgerDir, { recursive: true })
      await writeFile(join(ledgerDir, 'ledger.json'), JSON.stringify(value))
      await expect(staging.take('alice', shareId, [])).resolves.toBeUndefined()
    }
    const otherId = `sha256:${'c'.repeat(64)}`
    const missing = new ShareStaging(await tempDir(), () => now)
    await missing.putChunk(picture)
    await expect(missing.take('alice', shareId, [{
      attachmentId: otherId, bytes: 1, mediaType: 'image/png', sha256: 'c'.repeat(64),
    }])).resolves.toBeUndefined()
    await expect(staging.take('nobody', shareId, [])).resolves.toBeUndefined()
    const chain = chainShareCommit(Promise.resolve(), async () => 'stored')
    await expect(chain.result).resolves.toBe('stored')
    await chain.settled
    const failing = chainShareCommit(chain.settled, async () => { throw new Error('disk') })
    await expect(failing.result).rejects.toThrow('disk')
    await failing.settled
    const after = chainShareCommit(failing.settled, async () => 'after')
    await expect(after.result).resolves.toBe('after')
    const writes = new Map<string, Promise<void>>([['report', chain.settled]])
    releaseShareCommit(writes, 'report', Promise.resolve())
    expect(writes.has('report')).toBe(true)
    releaseShareCommit(writes, 'report', chain.settled)
    expect(writes.has('report')).toBe(false)
    await expect(readShareAttachment({
      readFileStream: (ref, signal) => (async function* () {
        expect(signal?.aborted).toBe(false)
        expect(ref.bytes).toBe(3)
        yield new Uint8Array([1, 2])
        yield new Uint8Array([3])
      })(),
    }, fileRef(new Uint8Array([1, 2, 3]), 'a.bin'), new AbortController().signal)).resolves.toEqual(Buffer.from([1, 2, 3]))
    await expect(readShareAttachment({
      readFileStream: async function* () { yield new Uint8Array(SHARE_MAX_ATTACHMENT_BYTES + 1) },
    }, fileRef(png, 'hat.png'), new AbortController().signal)).rejects.toMatchObject({ reason: 'too_large' })
    const controller = new AbortController()
    const source = {
      aborted: false,
      once(_event: 'aborted', listener: () => void) { this.listener = listener },
      removeListener(_event: 'aborted', listener: () => void) { if (this.listener === listener) this.listener = undefined },
      listener: undefined as (() => void) | undefined,
    }
    const bound = bindShareAbort(source, controller.signal)
    expect(bound.signal.aborted).toBe(false)
    source.listener?.()
    expect(bound.signal.aborted).toBe(true)
    bound.stop()
    source.aborted = true
    const already = bindShareAbort(source, undefined)
    expect(already.signal.aborted).toBe(true)
    already.stop()
    const extra = new AbortController()
    extra.abort()
    source.aborted = false
    expect(bindShareAbort(source, extra.signal).signal.aborted).toBe(true)
    const reports = new Map<string, ComplianceReport>()
    const deliveries = new Map<string, unknown>()
    const saved: ComplianceReport[] = []
    const delivery = (report: ComplianceReport, manifest: AcceptedShare['manifest']): AcceptedShare => ({
      shareId, from: { name: 'alice', displayName: '爱丽丝' }, report, recipient: 'bob', manifest,
    })
    const ports = (input: Partial<ShareCommitPorts> & Pick<ShareCommitPorts, 'delivery' | 'staging'>): ShareCommitPorts => ({
      signal: new AbortController().signal, draining: () => false, now: () => 10,
      saveFile: async (data, name) => fileRef(data, name),
      getReport: id => reports.get(id), getDelivery: id => deliveries.get(id),
      putReport: async (value) => { saved.push(value); reports.set(value.id, value) },
      deleteReport: async (id) => { reports.delete(id) },
      putDelivery: async (record) => { deliveries.set(record.reportId, record) },
      ...input,
    })
    const stage = (): ShareStage & { discarded: number } => ({
      discarded: 0,
      async discard() { this.discarded += 1 },
      async take() { return new Map([[String(fileRef(png, 'hat.png').attachmentId), png]]) },
    })
    const referenced = reportWith([{ data: png, name: 'hat.png' }])
    const manifest = [{ attachmentId: String(fileRef(png, 'hat.png').attachmentId), bytes: png.byteLength, mediaType: 'image/png', sha256: digest(png) }]
    deliveries.set(reportId, { recipient: 'bob' })
    const held = stage()
    await expect(commitGatewayShare(ports({ delivery: delivery(referenced, manifest), staging: held }))).resolves.toBe('duplicate')
    expect(held.discarded).toBe(1)
    deliveries.clear()
    reports.set(reportId, referenced)
    await expect(commitGatewayShare(ports({ delivery: delivery(referenced, manifest), staging: stage() }))).resolves.toBe('conflict')
    reports.clear()
    await expect(commitGatewayShare(ports({
      delivery: delivery(referenced, []), staging: stage(),
    }))).resolves.toBe('incomplete')
    const plain = reportWith([])
    await expect(commitGatewayShare(ports({ delivery: delivery(plain, []), staging: stage() }))).resolves.toBe('stored')
    expect(saved.at(-1)?.products[0]?.assets[0]?.file).toBeUndefined()
    reports.clear()
    deliveries.clear()
    const live = new AbortController()
    live.abort()
    const save = vi.fn()
    await expect(commitGatewayShare(ports({
      delivery: delivery(referenced, manifest), staging: stage(), signal: live.signal, saveFile: save,
    }))).resolves.toBe('aborted')
    expect(save).not.toHaveBeenCalled()
    const during = new AbortController()
    await expect(commitGatewayShare(ports({
      delivery: delivery(referenced, manifest), staging: stage(), signal: during.signal,
      saveFile: async (data, name) => { during.abort(); return fileRef(data, name) },
      putReport: async () => { throw new Error('must not publish') },
    }))).resolves.toBe('aborted')
    const between = new AbortController()
    let removed = false
    let delivered = false
    await expect(commitGatewayShare(ports({
      delivery: delivery(plain, []), staging: { discard: async () => undefined, take: async () => new Map() }, signal: between.signal,
      putReport: async () => { between.abort() },
      deleteReport: async () => { removed = true },
      putDelivery: async () => { delivered = true },
    }))).resolves.toBe('aborted')
    expect(removed).toBe(true)
    expect(delivered).toBe(false)
    await expect(commitGatewayShare(ports({
      delivery: delivery(plain, []), staging: stage(),
      putReport: async () => { throw new Error('disk') },
      deleteReport: async () => { removed = false },
    }))).rejects.toThrow('disk')
    reports.clear()
    await expect(commitGatewayShare(ports({
      delivery: delivery(plain, []), staging: stage(),
      putDelivery: async () => { throw new Error('disk') },
      deleteReport: async () => { removed = true },
    }))).rejects.toThrow('disk')
    expect(removed).toBe(true)
    reports.clear()
    deliveries.clear()
    const fresh = stage()
    await expect(commitGatewayShare(ports({
      delivery: delivery(referenced, manifest), staging: { ...fresh, async take() { return undefined } },
    }))).resolves.toBe('incomplete')
    const badRef = mapProduct(reportWith([{ data: png, name: 'hat.png' }]), product => ({
      ...product,
      assets: product.assets.map((asset, index) => (
        index === 1 && asset.file !== undefined
          ? { ...asset, file: { ...asset.file, attachmentId: 'nope' as FileAttachmentRef['attachmentId'] } }
          : asset
      )),
    }))
    await expect(commitGatewayShare(ports({ delivery: delivery(badRef, []), staging: stage() }))).resolves.toBe('incomplete')
    reports.clear()
    deliveries.clear()
    const listed = manifest[0]
    if (listed === undefined) throw new Error('expected a manifest item')
    const untyped = mapProduct(reportWith([{ data: png, name: 'hat.png' }]), product => ({
      ...product,
      assets: product.assets.map((asset, index) => index === 1 ? withoutMediaType(asset) : asset),
    }))
    await expect(commitGatewayShare(ports({
      delivery: delivery(untyped, [{ ...listed, mediaType: 'application/octet-stream' }]), staging: stage(),
    }))).resolves.toBe('stored')
    reports.clear()
    deliveries.clear()
    const clash = reportWith([
      { data: png, name: 'hat.png', mediaType: 'image/png' },
      { data: png, name: 'other.png', mediaType: 'image/jpeg' },
    ])
    await expect(commitGatewayShare(ports({
      delivery: delivery(clash, manifest), staging: stage(),
    }))).resolves.toBe('incomplete')
    await expect(commitGatewayShare(ports({
      delivery: delivery(referenced, [{ ...listed, mediaType: 'image/jpeg' }]), staging: stage(),
    }))).resolves.toBe('incomplete')
    await expect(commitGatewayShare(ports({
      delivery: delivery(referenced, [{ ...listed, bytes: SHARE_MAX_ATTACHMENT_BYTES + 1 }]), staging: stage(),
    }))).resolves.toBe('incomplete')
    reports.clear()
    deliveries.clear()
    const twice = reportWith([
      { data: png, name: 'hat.png', mediaType: 'image/png' },
      { data: png, name: 'again.png', mediaType: 'image/png' },
    ])
    await expect(commitGatewayShare(ports({
      delivery: delivery(twice, manifest), staging: stage(),
    }))).resolves.toBe('stored')
  })

  it('answers the delivery route for chunks, size, and cancellation', async () => {
    const envelope = JSON.stringify({
      from: { name: 'sender', displayName: '发送人' },
      report: { id: reportId, title: '帽子', payload: reportWith([]) },
    })
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` }
    await serve(deps(), async (base) => {
      for (const chunked of [false, true]) {
        const response = await rawPost(base, envelope, headers, chunked)
        expect(response.status).toBe(200)
        expect(response.connection).not.toBe('close')
      }
      const text = JSON.stringify({ a: '😀' })
      expect(Buffer.byteLength(text)).toBeGreaterThan(text.length)
      expect((await rawPost(base, text, headers, false)).status).toBe(400)
    })
    await serve(deps({ maxBytes: Buffer.byteLength(JSON.stringify({ a: '😀' })) - 1 }), async (base) => {
      const response = await rawPost(base, JSON.stringify({ a: '😀' }), headers, false)
      expect(response.status).toBe(413)
      expect(response.body).toBe('{"error":"payload too large"}')
      expect(response.connection).toBe('close')
    })
    const exact = 'x'.repeat(SHARE_MAX_BODY_BYTES)
    await serve(deps(), async (base) => {
      expect((await rawPost(base, exact, headers, false)).status).toBe(400)
      const over = await rawPost(base, `${exact}x`, headers, false)
      expect(over.status).toBe(413)
      expect(over.connection).toBe('close')
    })
    const logs: string[] = []
    const aborted = new AbortController()
    aborted.abort()
    let accepted = false
    await serve(deps({
      signal: aborted.signal, log: (message) => { logs.push(message) },
      accept: async () => { accepted = true; return 'stored' },
    }), async (base) => {
      const response = await rawPost(base, envelope, headers, false)
      expect(response.status).toBe(500)
      expect(response.body).not.toContain(token)
    })
    expect(accepted).toBe(false)
    expect(logs).toEqual(['share delivery failed step=other'])
    const dir = await tempDir()
    const staging = new ShareStaging(dir)
    const picture = chunk(png)
    const body = {
      kind: 'attachment-chunk', protocol: SHARE_PROTOCOL, shareId, from: picture.from, reportId,
      attachmentId: picture.attachmentId, index: 0, total: 1, dataB64: png.toString('base64'),
    }
    await serve(deps({ acceptChunk: chunk => staging.putChunk(chunk) }), async (base) => {
      expect((await rawPost(base, JSON.stringify(body), headers, false)).status).toBe(200)
      const changed = { ...body, dataB64: Buffer.from('no').toString('base64') }
      expect((await rawPost(base, JSON.stringify(changed), headers, false)).status).toBe(400)
      expect((await rawPost(base, JSON.stringify({ ...body, attachmentId: '../../etc/passwd' }), headers, false)).status).toBe(400)
      expect((await rawPost(base, JSON.stringify({ ...body, dataB64: 'YR==' }), headers, false)).status).toBe(400)
      const cap = Math.ceil(SHARE_MAX_CHUNK_BYTES / 3) * 4
      expect((await rawPost(base, JSON.stringify({ ...body, dataB64: 'A'.repeat(cap + 1) }), headers, false)).status).toBe(400)
      expect((await rawPost(base, JSON.stringify({ ...body, dataB64: '****' }), headers, false)).status).toBe(400)
      const emptyId = `sha256:${digest(new Uint8Array())}`
      expect((await rawPost(base, JSON.stringify({ ...body, attachmentId: emptyId, dataB64: '' }), headers, false)).status).toBe(200)
      expect((await rawPost(base, JSON.stringify({ ...body, index: 1 }), headers, false)).status).toBe(400)
      expect((await rawPost(base, JSON.stringify({ kind: 'other' }), headers, false)).status).toBe(400)
      expect((await rawPost(base, JSON.stringify([]), headers, false)).status).toBe(400)
      expect(await readdir(dir)).not.toContain('passwd')
    })
    await serve(deps({ accept: async () => 'incomplete' }), async (base) => {
      expect((await rawPost(base, envelope, headers, false)).status).toBe(400)
    })
    await serve(deps({ accept: async () => 'aborted', log: (message) => { logs.push(message) } }), async (base) => {
      expect((await rawPost(base, envelope, headers, false)).status).toBe(500)
    })
    const near = reportWith([])
    let carrier = ''
    for (let size = 64; size < SHARE_MAX_BODY_BYTES; size += 4096) {
      const next = JSON.stringify({
        kind: 'report', protocol: SHARE_PROTOCOL, shareId, from: { name: 'sender', displayName: '发送人' },
        report: {
          id: reportId, title: '帽子',
          payload: mapProduct(near, product => ({ ...product, name: 'a'.repeat(size) })),
        },
        manifest: [],
      })
      if (Buffer.byteLength(next) > SHARE_MAX_BODY_BYTES) break
      carrier = next
    }
    expect(carrier).not.toBe('')
    expect(Buffer.byteLength(carrier)).toBeLessThanOrEqual(SHARE_MAX_BODY_BYTES)
    await serve(deps(), async (base) => {
      expect((await rawPost(base, carrier, headers, false)).status).toBe(200)
      const item = {
        attachmentId: `sha256:${'ab'.repeat(32)}`, bytes: 1, mediaType: 'image/png', sha256: 'ab'.repeat(32),
      }
      const rejected = [
        { leak: 1 },
        { from: { name: 'bad name', displayName: '发送人' } },
        { from: { name: 'sender', displayName: '名'.repeat(129) } },
        { manifest: [{ ...item, attachmentId: 'nope' }] },
        { manifest: [{ ...item, sha256: 'zz' }] },
        { manifest: [{ ...item, mediaType: `image/${'a'.repeat(130)}` }] },
        { manifest: [{ ...item, mediaType: 'not a type' }] },
        { manifest: [item, { ...item }] },
        { manifest: [{ ...item, bytes: SHARE_MAX_ATTACHMENT_BYTES + 1 }] },
        { report: { id: reportId, title: '帽子', payload: { ...reportWith([]), id: '22222222-2222-4222-8222-222222222222' } } },
        { report: { id: reportId, title: '帽子', payload: {} } },
      ]
      for (const over of rejected) {
        const response = await rawPost(base, JSON.stringify({
          kind: 'report', protocol: SHARE_PROTOCOL, shareId, from: { name: 'sender', displayName: '发送人' },
          report: { id: reportId, title: '帽子', payload: reportWith([]) }, manifest: [], ...over,
        }), headers, false)
        expect(response.status).toBe(400)
      }
    })
  })

  it('returns reason incomplete when a valid manifest is missing its chunk', async () => {
    const report = reportWith([{ data: png, name: 'hat.png' }])
    const file = fileRef(png, 'hat.png')
    const body = JSON.stringify({
      kind: 'report', protocol: SHARE_PROTOCOL, shareId,
      from: { name: 'alice', displayName: '爱丽丝' },
      report: { id: reportId, title: '帽子', payload: report },
      manifest: [{
        attachmentId: String(file.attachmentId), bytes: png.byteLength,
        mediaType: 'image/png', sha256: digest(png),
      }],
    })
    const headers = { authorization: `Bearer ${token}` }
    const staging = new ShareStaging(await tempDir())
    let saved = false
    await serve(deps({
      acceptChunk: chunk => staging.putChunk(chunk),
      accept: (delivery, signal) => commitGatewayShare({
        delivery, signal, draining: () => false, staging, now: () => 1,
        saveFile: async (data, name) => { saved = true; return fileRef(data, name) },
        getReport: () => undefined, getDelivery: () => undefined,
        putReport: async () => undefined, deleteReport: async () => undefined, putDelivery: async () => undefined,
      }),
    }), async (base) => {
      const response = await rawPost(base, body, headers, false)
      expect(response.status).toBe(400)
      expect(JSON.parse(response.body)).toEqual({ error: 'invalid delivery', reason: 'incomplete' })
      expect(response.body).not.toContain('sha256 mismatch')
    })
    expect(saved).toBe(false)
    const picture = chunk(png)
    const chunkBody = JSON.stringify({
      kind: 'attachment-chunk', protocol: SHARE_PROTOCOL, shareId, from: picture.from, reportId,
      attachmentId: picture.attachmentId, index: 0, total: 1, dataB64: png.toString('base64'),
    })
    await serve(deps({ acceptChunk: async () => 'too_large' }), async (base) => {
      const response = await rawPost(base, chunkBody, headers, false)
      expect(response.status).toBe(400)
      expect(JSON.parse(response.body)).toEqual({ error: 'invalid delivery', reason: 'too_large' })
    })
    await serve(deps({ acceptChunk: async () => 'rejected' }), async (base) => {
      const response = await rawPost(base, chunkBody, headers, false)
      expect(JSON.parse(response.body)).toEqual({ error: 'invalid delivery', reason: 'rejected' })
    })
    await serve(deps(), async (base) => {
      const response = await rawPost(base, '{', headers, false)
      expect(JSON.parse(response.body)).toEqual({ error: 'invalid delivery', reason: 'rejected' })
    })
    await serve(deps({
      accept: async () => { throw new Error('SECRET path /tmp/share-token-value') },
    }), async (base) => {
      const response = await rawPost(base, body, headers, false)
      expect(response.status).toBe(500)
      expect(JSON.parse(response.body)).toEqual({ error: 'delivery failed', reason: 'internal' })
      expect(response.body).not.toContain('SECRET')
    })
  })

  it('writes no chunk or report file while draining', async () => {
    const stageDir = await tempDir()
    const reportDir = await tempDir()
    const staging = new ShareStaging(stageDir, () => 1, () => false)
    const accept = vi.fn(async () => {
      await writeFile(join(reportDir, 'report.json'), '{}')
      return 'stored' as const
    })
    const picture = chunk(png)
    const headers = { authorization: `Bearer ${token}` }
    const chunkBody = JSON.stringify({
      kind: 'attachment-chunk', protocol: SHARE_PROTOCOL, shareId, from: picture.from, reportId,
      attachmentId: picture.attachmentId, index: 0, total: 1, dataB64: png.toString('base64'),
    })
    const reportText = JSON.stringify({
      kind: 'report', protocol: SHARE_PROTOCOL, shareId, from: picture.from,
      report: { id: reportId, title: '帽子', payload: reportWith([]) }, manifest: [],
    })
    await serve(deps({ draining: () => true, acceptChunk: item => staging.putChunk(item), accept }), async (base) => {
      for (const body of [chunkBody, reportText, '{}']) {
        const response = await rawPost(base, body, headers, false)
        expect(response.status).toBe(503)
        expect(JSON.parse(response.body)).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
      }
    })
    expect(accept).not.toHaveBeenCalled()
    expect(await readdir(stageDir)).toEqual([])
    expect(await readdir(reportDir)).toEqual([])
    await expect(staging.putChunk(picture)).resolves.toBe('unavailable')
    expect(await readdir(stageDir)).toEqual([])

    let reads = 0
    await serve(deps({
      draining: () => { reads += 1; return reads > 1 },
      accept,
      acceptChunk: async () => { throw new Error('must not store a chunk') },
    }), async (base) => {
      const response = await rawPost(base, reportText, headers, false)
      expect(response.status).toBe(503)
      expect(JSON.parse(response.body)).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
    })
    expect(accept).not.toHaveBeenCalled()

    let open = true
    await serve(deps({
      draining: () => !open,
      acceptChunk: async () => { open = false; return 'unavailable' },
      accept: async () => { open = false; return 'aborted' },
    }), async (base) => {
      const chunked = await rawPost(base, chunkBody, headers, false)
      expect(chunked.status).toBe(503)
      expect(JSON.parse(chunked.body)).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
      open = true
      const delivered = await rawPost(base, reportText, headers, false)
      expect(delivered.status).toBe(503)
      expect(JSON.parse(delivered.body)).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
    })
    expect(await readdir(reportDir)).toEqual([])

    const kept = await tempDir()
    const live = new ShareStaging(kept, () => 1)
    await expect(live.putChunk(picture)).resolves.toBe('stored')
    const names = await readdir(kept, { recursive: true })
    expect(names.some(name => name.includes('.tmp'))).toBe(false)
    expect(names.length).toBeGreaterThan(0)

    const save = vi.fn()
    await expect(commitGatewayShare({
      delivery: {
        shareId, from: picture.from, report: reportWith([]), recipient: 'bob', manifest: [],
      },
      signal: new AbortController().signal, draining: () => true, staging: live, now: () => 1,
      saveFile: save, getReport: () => undefined, getDelivery: () => undefined,
      putReport: async () => undefined, deleteReport: async () => undefined, putDelivery: async () => undefined,
    })).resolves.toBe('aborted')
    expect(save).not.toHaveBeenCalled()
  })
})
