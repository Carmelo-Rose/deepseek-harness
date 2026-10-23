/** Read product-owned Taobao payloads without executing page scripts or trusting recommendations. */
import type { CompliancePart } from './types.ts'

/** Product-specific DOM fallbacks captured after lazy loading. */
export interface TaobaoDom {
  readonly title: string
  readonly itemId: string
  readonly main: readonly { readonly url: string; readonly label: string }[]
  readonly sku: readonly { readonly url: string; readonly label: string }[]
  readonly detail: readonly { readonly url: string; readonly label: string }[]
  readonly detailText: string
  readonly payloads: readonly string[]
  readonly challenge: boolean
  readonly truncated: boolean
}
/** One image address attached to a product section. */
export interface TaobaoImageCandidate {
  readonly part: 'main' | 'sku' | 'detail'
  readonly url: string
  readonly label: string
}
/** Parsed material addresses; completeness requires an explicit product-owned payload. */
export interface TaobaoParsed {
  readonly itemId: string
  readonly title: string
  readonly images: readonly TaobaoImageCandidate[]
  readonly texts: readonly { readonly part: CompliancePart; readonly text: string; readonly location: string }[]
  readonly complete: Readonly<Record<'title' | 'main' | 'sku' | 'detail', boolean>>
  readonly truncated: boolean
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function imageUrl(value: unknown): string {
  const raw = text(value).replace(/\\u002[fF]|\\\//g, '/').replace(/&amp;/g, '&')
  if (raw.startsWith('//')) return `https:${raw}`
  return /^https?:\/\//i.test(raw) ? raw : ''
}

function htmlText(value: string): string {
  return value.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
}

/**
 * Decode JSON or a JSONP wrapper returned by the page's normal product requests.
 * @param body - bounded response body.
 * @returns parsed data, or undefined for HTML and executable JavaScript.
 */
export function parseTaobaoPayload(body: string): unknown {
  const trimmed = body.trim()
  const wrapped = /^[\w.$]+\s*\(\s*([\s\S]*)\s*\)\s*;?$/.exec(trimmed)
  try {
    return JSON.parse(wrapped?.[1] ?? trimmed)
  } catch (error) {
    // Non-JSON resources cannot contribute product metadata.
    void error
    return undefined
  }
}

/**
 * Decode a bounded text response using its declared encoding or HTML charset.
 * @param bytes - decompressed response bytes.
 * @param contentType - response content type.
 * @returns decoded text, or undefined when the encoding cannot be read reliably.
 */
export function decodeTaobaoText(bytes: Uint8Array, contentType: string): string | undefined {
  const header = /charset\s*=\s*["']?([^;\s"']+)/i.exec(contentType)?.[1]
  const meta = /charset\s*=\s*["']?([^;\s"'>]+)/i.exec(Buffer.from(bytes.subarray(0, 4096)).toString('latin1'))?.[1]
  try {
    return new TextDecoder(header ?? meta ?? 'utf-8', { fatal: true }).decode(bytes)
  } catch (error) {
    // An unreadable response remains a browser-rendered fallback, never guessed product text.
    void error
    return undefined
  }
}

/**
 * Refuse authentication HTML as product-description material.
 * @param html - bounded HTML returned by a description endpoint.
 * @returns whether the page contains a login or challenge form.
 */
export function taobaoChallengeHtml(html: string): boolean {
  return /<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(html)
    || /(?:id|class)\s*=\s*["'][^"']*(?:nocaptcha|captcha|baxia|login-form|J_LoginBox)/i.test(html)
    || /<title>[^<]*(?:登录|安全验证|访问验证|访问异常)/i.test(html)
}

/**
 * Combine explicit item/sku/description payloads with product-section DOM fallbacks.
 * @param payloads - JSON observed from this product's natural browser requests.
 * @param dom - scoped DOM fallbacks, excluding account and shop content.
 * @param maxAssets - inclusive material count limit.
 * @param expectedId - requested product id, empty only until a short link resolves.
 * @returns deduplicated addresses, text and conservative completeness flags.
 */
export function parseTaobaoData(payloads: readonly unknown[], dom: TaobaoDom, maxAssets: number, expectedId: string): TaobaoParsed {
  let itemId = expectedId || dom.itemId
  let title = ''
  let truncated = dom.truncated
  const images: TaobaoImageCandidate[] = []
  const texts: Array<{ part: CompliancePart; text: string; location: string }> = []
  const seenImages = new Set<string>()
  const seenTexts = new Set<string>()
  const complete = { title: false, main: false, sku: false, detail: false }

  const addText = (part: CompliancePart, value: string, location: string): void => {
    // Icon-font glyphs (private use area) and zero-width marks render as garbage for the model and read as typos.
    const clean = value.replace(/[\u{E000}-\u{F8FF}\u{FFFD}\u200B-\u200D\uFEFF]/gu, '').trim()
    const key = `${part}\n${location}\n${clean}`
    if (clean === '' || seenTexts.has(key)) return
    if (images.length + texts.length >= maxAssets) { truncated = true; return }
    seenTexts.add(key)
    texts.push({ part, text: clean, location })
  }
  const addImage = (part: TaobaoImageCandidate['part'], value: unknown, label: string): void => {
    const url = imageUrl(value)
    const key = `${part}\n${url}`
    if (url === '' || seenImages.has(key)) return
    if (images.length + texts.length >= maxAssets) { truncated = true; return }
    seenImages.add(key)
    images.push({ part, url, label })
  }
  const readHtml = (html: string, location: string): void => {
    for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
      for (const attribute of ['data-ks-lazyload', 'data-src', 'src']) {
        const value = new RegExp(`\\b${attribute}\\s*=\\s*["']([^"']+)["']`, 'i').exec(match[0])?.[1]
        if (value !== undefined) { addImage('detail', value, '详情图'); break }
      }
    }
    addText('detail', htmlText(html), location)
  }
  let visited = 0
  const visit = (value: unknown, path: string, inherited?: TaobaoImageCandidate['part'], depth = 0): void => {
    if (depth > 24 || ++visited > maxAssets * 100 + 1000) { truncated = true; return }
    if (typeof value === 'string') {
      const nested = /^[\s]*[\[{]/.test(value) ? parseTaobaoPayload(value) : undefined
      if (nested !== undefined) { visit(nested, path, inherited, depth + 1); return }
      if (inherited === 'detail' && /<(?:img|p|div|span|table)\b/i.test(value)) readHtml(value, path)
      return
    }
    if (Array.isArray(value)) {
      value.forEach((entry, index) => {
        if (inherited !== undefined && typeof entry === 'string' && imageUrl(entry) !== '') addImage(inherited, entry, `${inherited} ${index + 1}`)
        else visit(entry, `${path}[${index}]`, inherited, depth + 1)
      })
      return
    }
    const object = record(value)
    if (object === undefined) return
    const ownId = text(object.itemId ?? object.item_id)
    if (itemId !== '' && /^\d{5,20}$/.test(ownId) && ownId !== itemId) return
    if (itemId === '' && /^\d{5,20}$/.test(ownId)) itemId = ownId

    for (const [key, child] of Object.entries(object)) {
      // Pop-ups and coupons (popList[].page.pageDesc "店铺限时红包…") are page chrome, not the seller's product copy.
      if (/recommend|seller|shop|review|comment|rate|advert|related|popList|popup|promotion|marketing/i.test(key)
        || /^pop|coupon|redpacket|hongbao|marketing/i.test(key)
        || /user|buyer|account|member|login|auth|cookie|token|session|passport/i.test(key)
        || /address|contact|recipient|receiver|phone|mobile|email/i.test(key)) continue
      const location = `${path}.${key}`
      if (/^(?:item|itemInfo|itemDO)$/.test(key)) {
        const item = record(child)
        if (item !== undefined) {
          const declaredId = text(item.itemId ?? item.item_id ?? item.id)
          if (itemId !== '' && /^\d{5,20}$/.test(declaredId) && declaredId !== itemId) continue
          const candidate = text(item.title ?? item.itemTitle)
          if (candidate !== '') { title = candidate; complete.title = true }
          if (Array.isArray(item.images)) {
            item.images.forEach((image, index) =>{  addImage('main', record(image)?.url ?? image, `主图 ${index + 1}`) })
            complete.main = item.images.length > 0
          }
        }
      }
      if (/^(?:titleVO|itemTitleVO)$/i.test(key)) {
        const candidate = text(record(child)?.title ?? record(child)?.mainTitle)
        if (candidate !== '') { title = candidate; complete.title = true }
      }
      if (/^(?:headImageVO|mainImageVO)$/i.test(key)) {
        const entries = record(child)?.images
        if (Array.isArray(entries)) {
          entries.forEach((image, index) => { addImage('main', record(image)?.url ?? record(image)?.imageUrl ?? image, `主图 ${index + 1}`) })
          complete.main = entries.length > 0
        }
      }
      if (/^skuBase(?:VO)?$/i.test(key)) {
        const sku = record(child)
        if (Array.isArray(sku?.props)) {
          complete.sku = true
          sku.props.forEach((property, propertyIndex) => {
            const prop = record(property)
            if (prop === undefined || !Array.isArray(prop.values)) { complete.sku = false; return }
            const propertyName = text(prop.name)
            prop.values.forEach((entry, index) => {
              const option = record(entry)
              const label = `${propertyName}: ${text(option?.name ?? entry)}`
              addText('sku', label, `SKU[${propertyIndex + 1}][${index + 1}]`)
              addImage('sku', option?.image ?? option?.imageUrl ?? option?.imgUrl, label)
            })
          })
        }
      }
      let part = inherited
      if (/desc|description|detailContent/i.test(key)) part = 'detail'
      else if (/sku/i.test(key)) part = 'sku'
      else if (/^(?:images|imageList|pics|picList|mainImages)$/i.test(key) && /(?:^|\.)(?:item|itemInfo|itemDO)(?:\.|$)/.test(path)) part = 'main'
      if (part !== undefined && /^(?:image|imageUrl|imgUrl|picUrl|url|src)$/i.test(key)) addImage(part, child, location)
      if (part === 'detail' && typeof child === 'string' && /desc|content|text|html/i.test(key)) {
        if (/<[a-z][\s\S]*>/i.test(child)) {
          readHtml(child, location)
          complete.detail ||= /^(?:pcDescContent|descHtml|descriptionHtml)$/i.test(key)
            || /^(?:desc|description)$/i.test(key) && /(?:^|\.)(?:data|item|itemInfo|itemDO)$/.test(path)
        }
        else if (imageUrl(child) === '') addText('detail', child, location)
      }
      if (part === 'sku' && typeof child === 'string' && /^(?:name|valueName|propName|text)$/i.test(key)) addText('sku', child, location)
      if (/^(?:groupProps|itemProps|props)$/i.test(key) && part !== 'sku') {
        const flatten = (node: unknown, address: string, level: number): void => {
          if (level > 10) { truncated = true; return }
          if (Array.isArray(node)) node.forEach((entry, index) => { flatten(entry, `${address}[${index + 1}]`, level + 1) })
          else {
            const fields = record(node)
            if (fields !== undefined) Object.entries(fields).forEach(([field, entry]) => { flatten(entry, `${address}.${field}`, level + 1) })
            else if (text(node) !== '') addText('detail', text(node), address)
          }
        }
        flatten(child, location, 0)
      }
      visit(child, location, part, depth + 1)
    }
  }
  for (const payload of payloads) visit(payload, 'response')
  for (const payload of dom.payloads) visit(parseTaobaoPayload(payload), 'page')
  title ||= dom.title
  if (title !== '') addText('title', title, '商品标题')
  dom.main.forEach((image) =>{  addImage('main', image.url, image.label) })
  dom.sku.forEach((image) => { addImage('sku', image.url, image.label); addText('sku', image.label, 'SKU 选项') })
  dom.detail.forEach((image) =>{  addImage('detail', image.url, image.label) })
  addText('detail', dom.detailText, '详情正文')
  if (truncated) { complete.main = false; complete.sku = false; complete.detail = false }
  return { itemId, title, images, texts, complete, truncated }
}
