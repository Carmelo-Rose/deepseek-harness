/** Loopback gateway API. Administrator and tenant credentials have disjoint routes. */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { z } from 'zod'
import { CatalogWorker, catalogDir, pageSchema, published, querySchema } from './catalog.ts'
import { Conflict, Control, poll } from './control.ts'
import { AccessDenied, digest, readPolicy, tenantDir, type Policy, type Settings, type Source } from './settings.ts'

const key = z.string().regex(/^[a-f0-9]{64}$/)
const tenantMessage = z.discriminatedUnion('op', [
  poll,
  z.strictObject({ op: z.literal('accept'), id: z.uuid() }),
  z.strictObject({ op: z.literal('page'), version: z.uuid(), source: z.string(), request: querySchema }),
  z.strictObject({ op: z.literal('get'), key }),
  z.strictObject({ op: z.literal('put'), key, value: z.string().max(524352) }),
])

function authenticate(req: IncomingMessage, token: string): void {
  const expected = Buffer.from('Bearer ' + token)
  const received = Buffer.from(req.headers.authorization ?? '')
  if (token.length < 32 || expected.length !== received.length || !timingSafeEqual(expected, received)) throw new AccessDenied()
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += bytes.length
    if (size > 1024 * 1024) throw new Conflict('Request too large')
    chunks.push(bytes)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** The configured public role has no business-domain writers. */
export class Controller {
  private readonly admin: Control
  private readonly tokenPath: string
  private readonly reader = new CatalogWorker()
  private readonly flights = new Map<string, Promise<z.infer<typeof pageSchema>>>()
  private readonly requests = new Set<Promise<void>>()
  private readonly server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    const work = this.route(req, res).catch((error: unknown) => {
      if (error instanceof AccessDenied) send(res, 403, { error: 'Storage access denied' })
      else if (error instanceof Conflict) send(res, 409, { error: error.message })
      else if (error instanceof z.ZodError || error instanceof SyntaxError) send(res, 400, { error: 'Invalid storage request' })
      else send(res, 503, { error: 'Storage unavailable. Retry after checking the service.' })
    }).finally(() => { this.requests.delete(work) })
    this.requests.add(work)
  })
  private timer: NodeJS.Timeout | undefined
  private lastCleanup = 0
  private cleaning: Promise<void> | undefined

  constructor(private readonly settings: Settings, templates?: { build(root: string): Promise<readonly unknown[]> }) {
    this.tokenPath = z.string().min(1).parse(process.env.DSH_UNIFIED_TOKEN_FILE)
    if (readFileSync(this.tokenPath, 'utf8').trim().length < 32) throw /* plain-error: Controller throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage administration token too short')
    this.admin = new Control(settings, templates)
  }

  /**
   * Bind the loopback listener and start periodic maintenance.
   * @returns Resolution after the publisher has bound its loopback listener.
   */
  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.settings.port, '127.0.0.1', () => {
        this.server.removeListener('error', reject)
        resolve()
      })
    })
    this.tick()
    this.timer = setInterval(() => {
      try { this.tick() } catch (_error) {
        // A missing policy or unavailable control DB must not authorize a stale request.
        console.error('Unified storage maintenance suspended. Check local policy and database access.')
      }
    }, 1000)
  }

  private tick(): void {
    const policy = readPolicy(this.settings)
    for (const tenant of policy.tenants) {
      const dir = tenantDir(this.settings, tenant.id)
      const file = join(dir, 'access.key')
      if (existsSync(file)) continue
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600, flush: true })
    }
    this.admin.reconcile()
    this.admin.publisher.tick(policy.sources)
    if (!this.cleaning && Date.now() - this.lastCleanup >= this.admin.config.cleanupSeconds * 1000) {
      this.lastCleanup = Date.now()
      this.cleaning = this.cleanup(policy).catch(() => {
        // The next scheduled pass reconciles expiry after a Redis outage.
      }).finally(() => { this.cleaning = undefined })
    }
  }

  private async cleanup(policy: Policy) {
    for (const scope of ['global', ...policy.tenants.map(t => t.id)]) {
      if (scope !== 'global') await this.admin.samplePreviews(scope).catch(() => undefined)
      await this.admin.cache.execute(scope, 0, 'expired').catch(() => undefined)
    }
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'POST' && req.url === '/v1/tenant') {
      const { principal, ...body } = z.looseObject({ principal: z.string().min(1).max(128) }).parse(await readBody(req))
      const policy = readPolicy(this.settings)
      const tenant = policy.tenants.find(t => t.id === principal)
      if (!tenant) throw new AccessDenied()
      authenticate(req, readFileSync(join(tenantDir(this.settings, principal), 'access.key'), 'utf8').trim())
      const message = tenantMessage.parse(body)
      let result: unknown
      switch (message.op) {
        case 'poll': result = this.admin.deliver(principal, message); break
        case 'accept': result = this.admin.accept(principal, message.id, policy); break
        case 'page': {
          const source = policy.sources.find(item => item.id === message.source)
          if (!source || source.kind === 'templates' || source.kind === 'browse' || !tenant.sources.includes(source.id)) throw new AccessDenied()
          result = await this.page(source, message.version, message.request)
          // Let a tenant reuse small pages during a burst, only while public caching is enabled.
          if (this.admin.cache.ready && this.admin.config.publicQuotaBytes >= 128 * 1024) {
            res.setHeader('X-DSH-Reuse-Page', '1')
          }
          break
        }
        case 'get':
        case 'put':
          result = await this.admin.cache.execute(principal, this.admin.limits(principal).quotaBytes, message.op, message.key,
            message.op === 'put' ? message.value : '')
          break
      }
      if (digest(policy) !== digest(readPolicy(this.settings))) throw new AccessDenied()
      send(res, 200, result)
      return
    }
    authenticate(req, readFileSync(this.tokenPath, 'utf8').trim())
    if (req.method === 'GET' && req.url === '/v1/storage') {
      send(res, 200, this.admin.overview(readPolicy(this.settings)))
    } else if (req.method === 'POST' && req.url === '/v1/storage/actions') {
      const body = await readBody(req)
      send(res, 200, await this.admin.perform(readPolicy(this.settings), body))
    } else send(res, 404, { error: 'Unknown storage route' })
  }

  private async page(source: Source, version: string, request: z.infer<typeof querySchema>) {
    const started = performance.now()
    const dir = catalogDir(this.settings, source)
    if (published(dir).version !== version) throw new Conflict('Catalog changed. Refresh the list.')
    const scope = digest([this.settings.environment, source, version])
    const hash = digest([scope, request])
    let work = this.flights.get(hash)
    if (!work) {
      if (this.flights.size >= 128) throw new Conflict('Catalog busy. Retry the request.')
      work = (async () => {
        const quota = this.admin.config.publicQuotaBytes
        const hit = await this.admin.cache.execute('global', quota, 'get', hash)
        if (hit) {
          let parsed: z.infer<typeof pageSchema> | undefined
          try {
            parsed = pageSchema.parse(JSON.parse(hit))
          } catch (_malformedCache) {
            // Ignore malformed derived data and read the verified snapshot.
          }
          if (parsed !== undefined && parsed.indexVersion === version) return parsed
        }
        const result = pageSchema.parse(await this.reader.run({ op: 'page', scope, request, source, version, file: join(dir, version + '.sqlite') }))
        if (published(dir).version !== version) throw new Conflict('Catalog changed. Refresh the list.')
        const value = JSON.stringify(result)
        if (Buffer.byteLength(value) <= 524288) await this.admin.cache.execute('global', quota, 'put', hash, value)
        return result
      })().finally(() => this.flights.delete(hash))
      this.flights.set(hash, work)
    }
    const result = await work
    this.admin.recordQuery(performance.now() - started)
    return result
  }

  /**
   * Stop maintenance, close the listener, and release workers, cache, and database.
   * @returns Settlement after dropping the listener, workers, cache connection, and control database.
   */
  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    const stopped = new Promise<void>((resolve) => { this.server.close(() =>{  resolve() }) })
    this.server.closeAllConnections()
    this.admin.cache.close()
    await Promise.allSettled([
      stopped, this.cleaning, this.reader.close(), this.admin.closePreviews(), this.admin.publisher.close(),
      ...this.requests,
    ])
    this.admin.db.close()
  }
}
