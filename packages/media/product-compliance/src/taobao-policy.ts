/** Allowed Taobao destinations and byte-bounded, DNS-pinned browser transport. */
import { lookup, Resolver } from 'node:dns/promises'
import type { LookupAddress, LookupOptions } from 'node:dns'
import ipaddr from 'ipaddr.js'
import { Agent, fetch } from 'undici'

/** Expected collection failures contain no browser input, credentials, or provider exception. */
export class TaobaoCollectorError extends Error {
  /**
   * @param code - stable failure identity.
   */
  constructor(readonly code: 'invalid-url' | 'blocked-network' | 'download-limit' | 'browser-unavailable' | 'browser-busy' | 'control-expired' | 'invalid-input' | 'browser-operation' | 'collector-closed' | 'timeout') {
    super({
      'invalid-url': 'Provide a Taobao or Tmall product link.',
      'blocked-network': 'This browser destination is not allowed.',
      'download-limit': 'The product page exceeded its configured download limit.',
      'browser-unavailable': 'The configured browser could not start. Check its installation.',
      'browser-busy': 'Another product inspection is using the Taobao browser.',
      'control-expired': 'Browser control expired. Reopen the login window.',
      'invalid-input': 'The browser action is invalid.',
      'browser-operation': 'The browser operation failed. Refresh the login window or retry the product.',
      'collector-closed': 'The product browser has stopped.',
      timeout: 'The product page did not finish loading in time.',
    }[code])
    this.name = 'TaobaoCollectorError'
  }
}

const SOURCE_DOMAINS = ['taobao.com', 'tmall.com', 'tb.cn']
/** Clash and similar TUN proxies answer DNS from this block and map each address back to its host name. */
const FAKE_IP_RANGE = ipaddr.IPv4.parseCIDR('198.18.0.0/15')
// mmstat.com and aliapp.org serve the login page's risk-control fingerprint and analytics.
const NETWORK_DOMAINS = [...SOURCE_DOMAINS, 'alicdn.com', 'tbcdn.cn', 'alibaba.com', 'alipay.com', 'aliyun.com', 'aliyuncs.com', 'mmstat.com', 'aliapp.org']

function within(hostname: string, domains: readonly string[]): boolean {
  return domains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`))
}

/**
 * Admit only HTTPS Alibaba product, media, and authentication destinations.
 * @param input - absolute requested URL.
 * @returns validated URL; failures never echo query strings.
 */
export function taobaoNetworkUrl(input: string): URL {
  try {
    const url = new URL(input)
    if (input.length > 16_384 || url.protocol !== 'https:' || url.username !== '' || url.password !== '' || (url.port !== '' && url.port !== '443') || !within(url.hostname, NETWORK_DOMAINS)) {
      throw new TaobaoCollectorError('blocked-network')
    }
    return url
  } catch (error) {
    if (error instanceof TaobaoCollectorError) throw error
    throw new TaobaoCollectorError('blocked-network')
  }
}

/**
 * Extract a product URL from a normal link or copied Taobao share message.
 * @param input - user link or share text.
 * @returns canonical product link, or a recognized platform short link.
 */
export function normalizeTaobaoUrl(input: string): string {
  const match = /https?:\/\/[^\s<>"“”「」，。；、）)]+/i.exec(input.trim())
  if (match === null) throw new TaobaoCollectorError('invalid-url')
  try {
    const url = new URL(match[0].replace(/[，。；、）)]+$/u, ''))
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '' || url.port !== '' || !within(url.hostname, SOURCE_DOMAINS)) throw new TaobaoCollectorError('invalid-url')
    const id = taobaoItemId(url.toString())
    if (id !== '') return `https://${within(url.hostname, ['tmall.com']) ? 'detail.tmall.com' : 'item.taobao.com'}/item.htm?id=${id}`
    if (!(['m.tb.cn', 'e.tb.cn', 's.click.taobao.com'].includes(url.hostname) && url.pathname !== '/')) throw new TaobaoCollectorError('invalid-url')
    url.protocol = 'https:'
    url.hash = ''
    return url.toString()
  } catch (error) {
    if (error instanceof TaobaoCollectorError) throw error
    throw new TaobaoCollectorError('invalid-url')
  }
}

/**
 * Read a numeric product identity without trusting a page's unrelated links.
 * @param input - product URL.
 * @returns product id, or an empty string for short and login URLs.
 */
export function taobaoItemId(input: string): string {
  try {
    const url = new URL(input)
    if (!within(url.hostname, ['taobao.com', 'tmall.com'])) return ''
    const id = url.searchParams.get('id') ?? url.searchParams.get('itemId') ?? url.searchParams.get('item_id') ?? ''
    return /^\d{5,20}$/.test(id) ? id : ''
  } catch (error) {
    // Non-URL page metadata is not an item identity.
    void error
    return ''
  }
}

/** A single browser request; transport implementations must not log its sensitive headers or body. */
export interface TaobaoTransportRequest {
  readonly url: string
  readonly method: string
  readonly headers: Readonly<Record<string, string>>
  readonly body?: Uint8Array
  readonly signal: AbortSignal
  readonly maxBytes: number
  /** Optional DNS server IPs; an empty or absent list uses the operating-system resolver. */
  readonly dnsServers?: readonly string[] | undefined
}
/** Decompressed response bytes and headers suitable for Chromium interception. */
export interface TaobaoTransportResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array
}
/** One-hop transport; redirects are returned for a separately validated request. */
export type TaobaoTransport = (request: TaobaoTransportRequest) => Promise<TaobaoTransportResponse>

/**
 * Classify an address before binding it to the request's connection.
 * @param address - resolved IPv4 or IPv6 address.
 * @param allowFakeIp - also accept a TUN proxy's fake-ip answers (198.18.0.0/15), which it maps back to the requested host.
 * @returns whether the address is public unicast.
 */
export function taobaoPublicAddress(address: string, allowFakeIp = false): boolean {
  try {
    const parsed = ipaddr.process(address)
    return parsed.range() === 'unicast' || (allowFakeIp && parsed instanceof ipaddr.IPv4 && parsed.match(FAKE_IP_RANGE))
  } catch (error) {
    // An invalid resolver answer cannot authorize network access.
    void error
    return false
  }
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

/** Deployment choices for the pinned transport. */
export interface TaobaoTransportOptions {
  /** Hosts behind a TUN proxy (such as Clash fake-ip) resolve every name into 198.18.0.0/15; accept those answers. */
  readonly allowFakeIp?: boolean
}

/**
 * Build the one-hop transport with validated IPv4 DNS answers pinned to its connection.
 * Configured resolvers use A records in a private per-request Resolver; the default uses OS DNS.
 * @param options - deployment DNS policy.
 * @returns transport that runs one bounded request without transparently following redirects.
 */
export function createTaobaoTransport(options: TaobaoTransportOptions = {}): TaobaoTransport {
  return async request => await pinnedRequest(request, options.allowFakeIp === true)
}

/** Default transport: only public unicast answers. */
export const requestTaobaoPinned: TaobaoTransport = createTaobaoTransport()

async function pinnedRequest(request: TaobaoTransportRequest, allowFakeIp: boolean): Promise<TaobaoTransportResponse> {
  const url = taobaoNetworkUrl(request.url)
  request.signal.throwIfAborted()
  const dnsServers = request.dnsServers
  let resolver: Resolver | undefined
  if (dnsServers !== undefined && dnsServers.length > 0) {
    resolver = new Resolver()
    resolver.setServers(dnsServers)
  }
  const cancelled = Promise.withResolvers<never>()
  const abort = (): void => {
    resolver?.cancel()
    cancelled.reject(new TaobaoCollectorError('browser-operation'))
  }
  request.signal.addEventListener('abort', abort, { once: true })
  let addresses: LookupAddress[]
  try {
    request.signal.throwIfAborted()
    addresses = await Promise.race([
      resolver === undefined
        ? lookup(url.hostname, { all: true, order: 'verbatim' })
        : resolver.resolve4(url.hostname).then(values => values.map((address): LookupAddress => ({ address, family: 4 }))),
      cancelled.promise,
    ])
  } finally {
    request.signal.removeEventListener('abort', abort)
  }
  if (addresses.length === 0 || addresses.some(address => !taobaoPublicAddress(address.address, allowFakeIp))) throw new TaobaoCollectorError('blocked-network')
  // proxy-exempt: each browser request connects only to these validated public addresses.
  const dispatcher = new Agent({ connect: { lookup: (_hostname: string, options: LookupOptions, callback: LookupCallback) => {
    const family = options.family === 'IPv4' ? 4 : options.family === 'IPv6' ? 6 : options.family
    const eligible = addresses.filter(address => !family || address.family === family)
    const first = eligible[0]
    if (first === undefined) callback(Object.assign(new Error('No permitted address.'), { code: 'ENOTFOUND' }), '')
    else if (options.all === true) callback(null, eligible)
    else callback(null, first.address, first.family)
  } } })
  try {
    const headers: Record<string, string> = { ...request.headers, 'accept-encoding': 'identity' }
    delete headers.host
    delete headers['content-length']
    delete headers.connection
    delete headers['proxy-authorization']
    // proxy-exempt: the private dispatcher pins this request to the public DNS answers above.
    const response = await fetch(url, { method: request.method, headers, ...(request.body === undefined ? {} : { body: request.body }), redirect: 'manual', signal: request.signal, dispatcher })
    const responseHeaders: Record<string, string> = {}
    response.headers.forEach((value, key) => { responseHeaders[key] = value })
    const cookies = response.headers.getSetCookie()
    if (cookies.length > 0) responseHeaders['set-cookie'] = cookies.join('\n')
    delete responseHeaders['content-encoding']
    delete responseHeaders['content-length']
    delete responseHeaders['transfer-encoding']
    delete responseHeaders.connection
    delete responseHeaders['keep-alive']
    const chunks: Uint8Array[] = []
    let length = 0
    const reader = response.body?.getReader()
    if (reader !== undefined) {
      try {
        while (true) {
          const chunk = await reader.read()
          if (chunk.done) break
          const value: unknown = chunk.value
          if (!(value instanceof Uint8Array)) throw new TaobaoCollectorError('browser-operation')
          length += value.byteLength
          if (length > request.maxBytes) throw new TaobaoCollectorError('download-limit')
          chunks.push(value)
        }
      } finally {
        await reader.cancel().catch(() => undefined)
      }
    }
    return { status: response.status, headers: responseHeaders, body: Buffer.concat(chunks, length) }
  } finally {
    await dispatcher.close()
  }
}
