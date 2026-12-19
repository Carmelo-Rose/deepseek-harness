/** Allowed Taobao destinations and cancellable public-address admission for CONNECT tunnels. */
import { lookup, Resolver } from 'node:dns/promises'
import type { LookupAddress } from 'node:dns'
import ipaddr from 'ipaddr.js'

/** Expected collection failures contain no browser input, credentials, or provider exception. */
export class TaobaoCollectorError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param code - stable failure identity.
   */
  constructor(readonly code: 'invalid-url' | 'blocked-network' | 'download-limit' | 'browser-unavailable' | 'browser-proxy' | 'browser-busy' | 'control-expired' | 'invalid-input' | 'browser-operation' | 'collector-closed' | 'timeout') {
    super({
      'invalid-url': 'Provide a Taobao or Tmall product link.',
      'blocked-network': 'This browser destination is not allowed.',
      'download-limit': 'The product page exceeded its configured download limit.',
      'browser-unavailable': 'The configured browser could not start. Check its installation.',
      'browser-proxy': 'Chrome must use the configured Taobao CONNECT tunnel. Check the tunnel and Chrome proxy settings.',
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

/** Synthetic platform request supplied by isolated browser fixtures; credentials must never be logged. */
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
/** Isolated platform fixture adapter; production requests use Chrome through the CONNECT tunnel. */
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

/**
 * Resolve only permitted HTTPS hosts and reject every answer if any address is nonpublic.
 * @param input - absolute allow-listed HTTPS URL.
 * @param dnsServers - optional private resolver configuration; otherwise use OS DNS.
 * @param allowFakeIp - deployment opt-in for the TUN fake-ip range.
 * @param signal - cancellation and lookup deadline supplied by the connection owner.
 * @param admit - destination check. The default admits Taobao and Tmall hosts only.
 * @returns addresses that must be used directly, without another hostname lookup.
 */
export async function resolveTaobaoAddresses(
  input: string, dnsServers: readonly string[] | undefined, allowFakeIp: boolean, signal: AbortSignal,
  admit: (input: string) => URL = taobaoNetworkUrl,
): Promise<LookupAddress[]> {
  const url = admit(input)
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
  signal.addEventListener('abort', abort, { once: true })
  let addresses: LookupAddress[]
  try {
    signal.throwIfAborted()
    addresses = await Promise.race([
      resolver === undefined
        ? lookup(url.hostname, { all: true, order: 'verbatim' })
        : resolver.resolve4(url.hostname).then(values => values.map((address): LookupAddress => ({ address, family: 4 }))),
      cancelled.promise,
    ])
  } finally {
    signal.removeEventListener('abort', abort)
  }
  if (addresses.length === 0 || addresses.some(address => !taobaoPublicAddress(address.address, allowFakeIp))) throw new TaobaoCollectorError('blocked-network')
  return addresses
}
