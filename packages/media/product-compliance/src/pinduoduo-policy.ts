/** Pinduoduo merchant-backend links and the preview hosts the shared tunnel may open. */
import { normalizeTaobaoUrl, TaobaoCollectorError, taobaoNetworkUrl } from './taobao-policy.ts'

/** Expected Pinduoduo preview failures. Messages stay free of page text, cookies, and query strings. */
export class PinduoduoCollectorError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param code - stable failure identity.
   */
  constructor(readonly code: 'invalid-url' | 'preview-login' | 'preview-missing' | 'browser-operation' | 'download-limit' | 'blocked-network' | 'timeout') {
    super({
      'invalid-url': 'Provide a Pinduoduo merchant goods_detail link.',
      'preview-login': 'The Pinduoduo merchant page or phone preview is still a login page.',
      'preview-missing': 'The goods_detail page has no phone preview.',
      'browser-operation': 'The Pinduoduo preview could not be read.',
      'download-limit': 'The preview images exceeded the configured download limit.',
      'blocked-network': 'This preview destination is not allowed.',
      timeout: 'The Pinduoduo preview did not finish loading in time.',
    }[code])
    this.name = 'PinduoduoCollectorError'
  }
}

const GOODS_ID = /^\d{5,20}$/u
/** Merchant page, buyer preview iframe, and the image hosts that iframe uses. */
const PREVIEW_DOMAINS = ['pinduoduo.com', 'yangkeduo.com', 'pddpic.com']

function within(hostname: string, domains: readonly string[]): boolean {
  return domains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`))
}

/**
 * Read a merchant goods id from `goods_id` or `id`.
 * @param url - absolute merchant URL.
 * @returns the numeric id, or an empty string when the URL has none.
 */
export function pinduoduoGoodsId(url: URL): string {
  const id = url.searchParams.get('goods_id') ?? url.searchParams.get('id') ?? ''
  return GOODS_ID.test(id) ? id : ''
}

/**
 * Whether a URL is the Pinduoduo merchant host.
 * @param input - absolute URL.
 * @returns true only for `mms.pinduoduo.com`.
 */
export function isPinduoduoMerchantUrl(input: string): boolean {
  try { return new URL(input).hostname === 'mms.pinduoduo.com' }
  catch (error) {
    void error
    return false
  }
}

/**
 * Rewrite a merchant-backend URL to the goods_detail page for that goods id.
 * An edit-product path is not opened: any goods id on `mms.pinduoduo.com` lands on goods_detail.
 * @param input - user link or share text.
 * @returns canonical `https://mms.pinduoduo.com/goods/goods_detail?goods_id=…`.
 */
export function normalizePinduoduoUrl(input: string): string {
  const match = /https?:\/\/[^\s<>"“”「」，。；、）)]+/iu.exec(input.trim())
  if (match === null) throw new PinduoduoCollectorError('invalid-url')
  try {
    const url = new URL(match[0].replace(/[，。；、）)]+$/u, ''))
    const merchant = url.protocol === 'https:' || url.protocol === 'http:'
    if (!merchant || url.username !== '' || url.password !== '' || url.port !== '' || url.hostname !== 'mms.pinduoduo.com') {
      throw new PinduoduoCollectorError('invalid-url')
    }
    const id = pinduoduoGoodsId(url)
    if (id === '') throw new PinduoduoCollectorError('invalid-url')
    return `https://mms.pinduoduo.com/goods/goods_detail?goods_id=${id}`
  } catch (error) {
    if (error instanceof PinduoduoCollectorError) throw error
    throw new PinduoduoCollectorError('invalid-url')
  }
}

/**
 * Canonicalize one inspection link. Merchant URLs use the Pinduoduo rule; every other link keeps the Taobao and Tmall rule.
 * @param input - user link or share text.
 * @returns canonical product URL.
 */
export function normalizeInspectionUrl(input: string): string {
  const match = /https?:\/\/[^\s<>"“”「」，。；、）)]+/iu.exec(input.trim())
  if (match === null) throw new TaobaoCollectorError('invalid-url')
  try {
    if (new URL(match[0].replace(/[，。；、）)]+$/u, '')).hostname === 'mms.pinduoduo.com') return normalizePinduoduoUrl(input)
  } catch (error) {
    if (error instanceof PinduoduoCollectorError || error instanceof TaobaoCollectorError) throw error
    throw new TaobaoCollectorError('invalid-url')
  }
  return normalizeTaobaoUrl(input)
}

/**
 * Admit an HTTPS preview, merchant, or image host. Other destinations stay blocked.
 * @param input - absolute URL.
 * @returns the validated URL.
 */
export function pinduoduoNetworkUrl(input: string): URL {
  try {
    const url = new URL(input)
    const https = url.protocol === 'https:' && (url.port === '' || url.port === '443')
    if (input.length > 16_384 || !https || url.username !== '' || url.password !== '' || !within(url.hostname, PREVIEW_DOMAINS)) {
      throw new TaobaoCollectorError('blocked-network')
    }
    return url
  } catch (error) {
    if (error instanceof TaobaoCollectorError) throw error
    throw new TaobaoCollectorError('blocked-network')
  }
}

/**
 * Admit a Taobao destination or a Pinduoduo preview destination for the shared CONNECT tunnel.
 * Taobao page routing still uses {@link taobaoNetworkUrl} alone.
 * @param input - absolute URL.
 * @returns the validated URL.
 */
export function inspectionTunnelUrl(input: string): URL {
  try { return taobaoNetworkUrl(input) }
  catch (error) {
    if (error instanceof TaobaoCollectorError && error.code === 'blocked-network') return pinduoduoNetworkUrl(input)
    throw error
  }
}

/**
 * Whether visible copy is the merchant or preview login wall from the goods_detail walkthrough.
 * @param text - bounded visible text.
 * @returns true when the login wall copy is present.
 */
export function pddLoginCopy(text: string): boolean {
  return text.includes('打开拼多多商家版App扫码登录') || (text.includes('扫码登录') && text.includes('账号登录'))
}

/**
 * Whether a frame URL is a login or passport page.
 * @param input - frame URL.
 * @returns true for login and passport hosts or paths.
 */
export function pddFrameLooksLikeLogin(input: string): boolean {
  try {
    const url = new URL(input)
    if (/(?:^|\.)(?:login|passport)\./iu.test(url.hostname)) return true
    return /\/(?:login|passport)(?:[/.?]|$)/iu.test(url.pathname)
  } catch (error) {
    void error
    return /login|passport/iu.test(input)
  }
}
