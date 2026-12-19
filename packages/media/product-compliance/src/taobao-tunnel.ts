/** Loopback CONNECT proxy: validated DNS answers carry Chrome's encrypted traffic without TLS interception. */
import { randomUUID } from 'node:crypto'
import { createServer, get, type Server } from 'node:http'
import { connect, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { inspectionTunnelUrl } from './pinduoduo-policy.ts'
import { resolveTaobaoAddresses, TaobaoCollectorError } from './taobao-policy.ts'

/** Bounds shared by connections to one inspection tunnel. */
export interface TaobaoTunnelOptions {
  readonly dnsServers?: readonly string[] | undefined
  readonly allowFakeIp: boolean
  readonly timeoutMs: number
  readonly maxConnections: number
  /** Encrypted bytes in either direction per CONNECT connection; decoded response limits remain page-owned. */
  readonly maxBytes: number
}

/** One Host owns the listener; tenant collectors connect to it without taking ownership. */
export class TaobaoTunnel {
  private readonly identity = randomUUID()
  private readonly lifetime = new AbortController()
  private readonly sockets = new Set<Duplex>()
  private readonly pending = new Set<Promise<void>>()
  private readonly probes = new Map<string, { expiresAt: number; seen: boolean }>()
  private readonly server: Server
  private closing: Promise<void> | undefined

  /** @param options - DNS policy and finite connection budgets. */
  constructor(private readonly options: TaobaoTunnelOptions) {
    this.server = createServer((request, response) => {
      const probe = `http://dsh-taobao-tunnel.invalid/${this.identity}`
      let body: string | undefined
      if (request.url === '/identity') body = this.identity
      else if (request.url === probe) body = `${this.identity}:native`
      else body = undefined
      const match = /^\/probe\/([a-f0-9-]{36})(\/result)?$/u.exec(request.url ?? '')
      if (request.method === 'GET' && match?.[1] !== undefined) {
        const nonce = match[1]
        if (match[2] !== undefined) {
          body = this.probes.get(nonce)?.seen === true ? 'seen' : 'missing'
          this.probes.delete(nonce)
        } else {
          for (const [key, value] of this.probes) if (value.expiresAt <= Date.now()) this.probes.delete(key)
          if (this.probes.size < this.options.maxConnections) {
            this.probes.set(nonce, { expiresAt: Date.now() + this.options.timeoutMs, seen: false })
            body = 'registered'
          }
        }
      }
      response.writeHead(request.method === 'GET' && body !== undefined ? 200 : 403, {
        'content-type': 'text/plain', 'cache-control': 'no-store', connection: 'close',
      })
      response.end(request.method === 'GET' ? body : undefined)
    })
    this.server.on('connection', (socket) => {
      if (this.lifetime.signal.aborted || this.sockets.size >= this.options.maxConnections * 2) { socket.destroy(); return }
      this.sockets.add(socket)
      socket.setTimeout(this.options.timeoutMs, () => { socket.destroy() })
      socket.on('error', () => { socket.destroy() })
      socket.once('close', () => { this.sockets.delete(socket) })
    })
    this.server.on('connect', (request, client, head) => {
      const probe = /^([a-f0-9-]{36})\.dsh-taobao-tunnel\.invalid:443$/u.exec(request.url ?? '')
      if (probe?.[1] !== undefined) {
        const pending = this.probes.get(probe[1])
        if (pending !== undefined && pending.expiresAt > Date.now()) pending.seen = true
        // A CONNECT-only probe never opens an upstream socket or terminates TLS.
        client.end('HTTP/1.1 200 Connection Established\r\n\r\n', () => { client.destroy() })
        return
      }
      if (this.pending.size >= this.options.maxConnections) { client.destroy(); return }
      const pending = this.forward(request.url ?? '', client, head).catch(() => {
        // CONNECT metadata must not escape into logs or protocol error bodies.
        client.destroy()
      }).finally(() => { this.pending.delete(pending) })
      this.pending.add(pending)
    })
    this.server.on('clientError', (_error, socket) => { socket.destroy() })
    this.server.on('error', () => { void this.close() })
  }

  /**
   * Bind only to IPv4 loopback; zero requests an atomically allocated private-browser port.
   * @param port - configured shared port or zero.
   * @returns HTTP proxy URL after listening, or rejects without retaining a listener.
   */
  async listen(port: number): Promise<string> {
    if (this.lifetime.signal.aborted) throw new TaobaoCollectorError('collector-closed')
    try {
      await new Promise<void>((resolve, reject) => {
        const failed = (error: Error): void => { this.server.off('listening', ready); reject(error) }
        const ready = (): void => { this.server.off('error', failed); resolve() }
        this.server.once('error', failed)
        this.server.once('listening', ready)
        this.server.listen(port, '127.0.0.1')
      })
      const address = this.server.address()
      if (address === null || typeof address === 'string') throw new TaobaoCollectorError('browser-proxy')
      return `http://127.0.0.1:${address.port}`
    } catch (error) {
      await this.close()
      throw error
    }
  }

  /** Stop admission, abort DNS and sockets, and await every owned connection handler. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      this.lifetime.abort()
      this.probes.clear()
      const closed = new Promise<void>((resolve) => { this.server.close(() => { resolve() }) })
      for (const socket of this.sockets) socket.destroy()
      await Promise.allSettled([...this.pending])
      await closed
    })()
    return this.closing
  }

  private async forward(authority: string, client: Duplex, head: Buffer): Promise<void> {
    if (!/^[a-z0-9.-]+:443$/iu.test(authority)) throw new TaobaoCollectorError('blocked-network')
    client.pause()
    const controller = new AbortController()
    const cancelled = (): void => { controller.abort() }
    client.once('close', cancelled)
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal, AbortSignal.timeout(this.options.timeoutMs)])
    let upstream: Socket | undefined
    try {
      const addresses = await resolveTaobaoAddresses(`https://${authority}/`, this.options.dnsServers, this.options.allowFakeIp, signal, inspectionTunnelUrl)
      signal.throwIfAborted()
      const address = addresses[0]
      if (address === undefined) throw new TaobaoCollectorError('blocked-network')
      // The socket's lookup returns only checked addresses, including family fallback, without resolving again.
      upstream = connect({ host: authority.slice(0, -4), port: 443, autoSelectFamily: true, signal,
        lookup: (_hostname, options, callback) => {
          if (options.all === true) callback(null, addresses)
          else callback(null, address.address, address.family)
        },
      })
      const target = upstream
      this.sockets.add(target)
      target.once('close', () => { this.sockets.delete(target); client.destroy() })
      client.once('close', () => { target.destroy() })
      target.on('error', () => { target.destroy(); client.destroy() })
      const closed = new Promise<void>((resolve) => { target.once('close', resolve) })
      await new Promise<void>((resolve, reject) => {
        target.once('connect', resolve)
        target.once('error', reject)
        target.once('close', () => { reject(new TaobaoCollectorError('browser-operation')) })
      })
      let bytes = head.byteLength
      const count = (chunk: Buffer): void => {
        bytes += chunk.byteLength
        if (bytes > this.options.maxBytes) { target.destroy(); client.destroy() }
      }
      if (bytes > this.options.maxBytes) throw new TaobaoCollectorError('download-limit')
      target.setTimeout(this.options.timeoutMs, () => { target.destroy() })
      target.on('data', count)
      client.on('data', count)
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.byteLength > 0) target.write(head)
      target.pipe(client)
      client.pipe(target)
      await closed
    } finally {
      client.off('close', cancelled)
      upstream?.destroy()
      client.destroy()
    }
  }
}

/**
 * Read the loopback tunnel identity without using the process's ambient HTTP proxy.
 * @param endpoint - validated IPv4-loopback proxy URL.
 * @param timeoutMs - upper bound for this local handshake.
 * @returns a nonce that Chrome must also obtain through the same proxy.
 */
export async function taobaoTunnelIdentity(endpoint: string, timeoutMs: number): Promise<string> {
  const identity = await taobaoTunnelControl(endpoint, '/identity', timeoutMs)
  if (!/^[a-f0-9-]{36}$/u.test(identity)) throw new TaobaoCollectorError('browser-proxy')
  return identity
}

/**
 * Exchange bounded control text with the loopback listener; never follows redirects or uses ambient proxies.
 * @param endpoint - validated IPv4-loopback proxy URL.
 * @param path - listener-owned identity or CONNECT-probe resource.
 * @param timeoutMs - upper bound for this local request.
 * @returns up to 36 UTF-8 bytes of control text, or rejects on an unavailable listener.
 */
export function taobaoTunnelControl(endpoint: string, path: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = get(new URL(path, endpoint), { agent: false, signal: AbortSignal.timeout(timeoutMs) }, (response) => {
      let body = ''
      let bytes = 0
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.byteLength
        body += chunk.toString('utf8')
        if (bytes > 36) request.destroy(new TaobaoCollectorError('browser-proxy'))
      })
      response.on('error', reject)
      response.on('end', () => {
        if (response.statusCode !== 200) reject(new TaobaoCollectorError('browser-proxy'))
        else resolve(body)
      })
    })
    request.on('error', () => { reject(new TaobaoCollectorError('browser-proxy')) })
  })
}
