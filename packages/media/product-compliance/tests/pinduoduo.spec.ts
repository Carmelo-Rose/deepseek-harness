/** Pinduoduo goods_detail preview admission, stop rule, and login recovery. No browser is launched. */
import { createContext, runInContext } from 'node:vm'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { complianceFailureReason } from '../src/index.ts'
import { PDD_BUYER_IMAGES, PDD_FRAME_READ, PDD_PARENT_READ, PDD_REFRESH, PDD_SCROLL, PDD_TITLE_READ } from '../src/pinduoduo-page.ts'
import {
  capturePddPreview, PDD_PREVIEW_REFRESH_LIMIT, PDD_PREVIEW_SCROLL_DELAY_MS, PDD_PREVIEW_SCROLL_LIMIT,
  type PddPreviewDriver, type PddPreviewLimits, type PddPreviewRead,
} from '../src/pinduoduo-preview.ts'
import { assertGoodsDetailLanding, cachedPreviewImage, loadPddPreviewImage, PinduoduoCollector } from '../src/pinduoduo.ts'
import {
  inspectionTunnelUrl, normalizeInspectionUrl, normalizePinduoduoUrl, pddFrameLooksLikeLogin,
  pddLoginCopy, pinduoduoNetworkUrl, PinduoduoCollectorError,
} from '../src/pinduoduo-policy.ts'
import { TaobaoCollector, TaobaoCollectorError } from '../src/taobao.ts'
import { taobaoNetworkUrl } from '../src/taobao-policy.ts'
import type { ComplianceReportId } from '../src/types.ts'

const goods = '1021551655728'
const canonical = `https://mms.pinduoduo.com/goods/goods_detail?goods_id=${goods}`
const signal = (): AbortSignal => new AbortController().signal
let png = new Uint8Array()

beforeAll(async () => {
  const image = sharp({ create: { width: 12, height: 10, channels: 3, background: { r: 20, g: 40, b: 60 } } })
  png = new Uint8Array(await image.png().toBuffer())
})

describe('Pinduoduo merchant link admission', () => {
  it('rewrites goods_id and id links onto goods_detail and leaves Taobao links on their own rule', () => {
    expect(normalizePinduoduoUrl(`商品 https://mms.pinduoduo.com/goods/goods_detail?goods_id=${goods}&page_num=12，`)).toBe(canonical)
    expect(normalizeInspectionUrl(`http://mms.pinduoduo.com/goods/goods_detail?id=${goods}&page_num=12`)).toBe(canonical)
    expect(normalizeInspectionUrl(`https://mms.pinduoduo.com/goods/goods_edit?goods_id=${goods}`)).toBe(canonical)
    expect(normalizeInspectionUrl('https://item.taobao.com/item.htm?id=12345&spm=tracking')).toBe('https://item.taobao.com/item.htm?id=12345')
    expect(normalizeInspectionUrl('【淘宝】分享 https://e.tb.cn/h.abc123，复制后打开')).toBe('https://e.tb.cn/h.abc123')
  })

  it('rejects buyer, mobile, credential, and port links before a page opens', () => {
    for (const input of [
      'https://mms.pinduoduo.com/goods/goods_detail?goods_id=1234',
      'https://user:secret@mms.pinduoduo.com/goods/goods_detail?goods_id=1021551655728',
      'https://mms.pinduoduo.com:8443/goods/goods_detail?goods_id=1021551655728',
    ]) expect(() => normalizeInspectionUrl(input)).toThrow(PinduoduoCollectorError)
    for (const input of [
      'https://mobile.yangkeduo.com/goods.html?goods_id=1021551655728',
      'not a link',
      'https://example.com/item?id=12345',
    ]) expect(() => normalizeInspectionUrl(input)).toThrow(TaobaoCollectorError)
  })

  it('keeps Taobao page admission strict and lets the shared tunnel open preview hosts', () => {
    expect(() => taobaoNetworkUrl('https://mms.pinduoduo.com/goods/goods_detail')).toThrow(TaobaoCollectorError)
    expect(inspectionTunnelUrl('https://img.alicdn.com/a.png').hostname).toBe('img.alicdn.com')
    expect(inspectionTunnelUrl('https://mms.pinduoduo.com/goods/goods_detail').hostname).toBe('mms.pinduoduo.com')
    expect(pinduoduoNetworkUrl('https://mobile.yangkeduo.com/decoration_preview').hostname).toBe('mobile.yangkeduo.com')
    expect(pinduoduoNetworkUrl('https://img.pddpic.com/a.jpg').hostname).toBe('img.pddpic.com')
    expect(() => inspectionTunnelUrl('https://example.com/a.png')).toThrow(TaobaoCollectorError)
    expect(() => pinduoduoNetworkUrl('http://img.pddpic.com/a.jpg')).toThrow(TaobaoCollectorError)
    expect(() => pinduoduoNetworkUrl('https://img.pddpic.com:444/a.jpg')).toThrow(TaobaoCollectorError)
  })

  it('recognizes the merchant login wall and login frame URLs from the goods_detail walkthrough', () => {
    expect(pddLoginCopy('打开拼多多商家版App扫码登录')).toBe(true)
    expect(pddLoginCopy('扫码登录 账号登录')).toBe(true)
    expect(pddLoginCopy('产品参数')).toBe(false)
    expect(pddFrameLooksLikeLogin('https://login.pinduoduo.com/')).toBe(true)
    expect(pddFrameLooksLikeLogin('https://mobile.yangkeduo.com/login')).toBe(true)
    expect(pddFrameLooksLikeLogin('https://mobile.yangkeduo.com/goods.html')).toBe(false)
  })
})

describe('goods_detail phone-preview page scripts', () => {
  it('reads only the preview iframe, stops at a visible 产品参数 heading, and clicks 刷新 beside 预览', () => {
    for (const script of [PDD_PARENT_READ, PDD_FRAME_READ, PDD_SCROLL, PDD_REFRESH]) expect(script).not.toContain('编辑')
    expect(PDD_PARENT_READ).toContain('decoration_preview')
    expect(PDD_REFRESH).toContain("=== '刷新'")
    expect(PDD_REFRESH).toContain("=== '预览'")

    const loggedOut = dom()
    loggedOut.body.text = '打开拼多多商家版App扫码登录'
    expect(evaluate(PDD_PARENT_READ, loggedOut).value).toEqual({ merchantLogin: true, previewSrc: '' })

    const detail = dom()
    detail.body.text = '基本信息'
    const frame = detail.body.append(node('iframe'))
    frame.attrs.src = 'https://mobile.yangkeduo.com/decoration_preview?goods_id=1'
    expect(evaluate(PDD_PARENT_READ, detail).value).toEqual({ merchantLogin: false, previewSrc: frame.attrs.src })

    const preview = dom()
    const card = preview.body.append(node('div'))
    card.append(node('h2', '产品参数', 120))
    card.append(node('p', '商品编码：MINISO-62608272', 160))
    preview.body.append(image('https://img.pddpic.com/main.jpg', 20))
    preview.body.append(image('https://img.pddpic.com/detail.jpg', 80))
    preview.body.append(image('http://img.pddpic.com/skipped.jpg', 40))
    preview.body.append(image('https://img.pddpic.com/tiny.jpg', 30, '', 4))
    const early = preview.body.append(image('https://img.pddpic.com/params.jpg', 40, '产品参数'))
    early.rect = { top: 40, left: 0, width: 100, height: 40, bottom: 80, right: 100 }
    const read = evaluate(PDD_FRAME_READ, preview).value as { login: boolean; images: { url: string }[] }
    expect(read.login).toBe(false)
    expect(read.images.map(item => item.url)).toEqual([
      'https://img.pddpic.com/main.jpg', 'https://img.pddpic.com/detail.jpg', 'https://img.pddpic.com/params.jpg',
    ])

    const login = dom()
    login.body.text = '扫码登录\n账号登录'
    expect((evaluate(PDD_FRAME_READ, login).value as { login: boolean }).login).toBe(true)
    const passport = dom()
    passport.location.hostname = 'passport.pinduoduo.com'
    expect((evaluate(PDD_FRAME_READ, passport).value as { login: boolean }).login).toBe(true)

    const toolbar = dom()
    const bar = toolbar.body.append(node('div'))
    bar.append(node('span', '预览'))
    const refresh = bar.append(node('span', '刷\n新'))
    bar.append(node('span', '复制链接'))
    const edit = toolbar.body.append(node('button', '编辑商品'))
    expect(evaluate(PDD_REFRESH, toolbar).value).toBe('刷新')
    expect(refresh.clicked).toBe(true)
    expect(edit.clicked).toBe(false)

    const separated = dom()
    separated.body.append(node('div')).append(node('span', '预览'))
    const other = separated.body.append(node('div')).append(node('span', '刷新'))
    expect(evaluate(PDD_REFRESH, separated).value).toBe('')
    expect(other.clicked).toBe(false)

    const scrolled = dom(0, 800)
    expect(evaluate(PDD_SCROLL, scrolled).value).toBe(true)
    expect(scrolled.sandbox.scrollY).toBe(360)
  })
})

describe('buyer-preview title extraction', () => {
  it('reads only the title and identity, and preserves an overlong title for rejection', () => {
    const preview = dom()
    Object.assign(preview.sandbox, { window: { rawData: { store: { initDataObj: { goods: {
      goodsID: 1021540439074, goodsName: '防晒帽', skus: ['secret'], goodsProperty: ['parameter'],
    } } } } } })
    expect(evaluate(PDD_TITLE_READ, preview).value).toEqual({ goodsId: '1021540439074', name: '防晒帽' })
    Object.assign(preview.sandbox, { window: { rawData: { store: { initDataObj: { goods: {
      goodsID: 1021540439074, goodsName: '帽'.repeat(250),
    } } } } } })
    expect((evaluate(PDD_TITLE_READ, preview).value as { name: string }).name).toHaveLength(201)
  })
})

describe('buyer image extraction', () => {
  it('separates carousel, SKU and detail images with option labels', () => {
    const preview = dom()
    Object.assign(preview.sandbox, { window: { rawData: { store: { initDataObj: { goods: {
      goodsID: goods, topGallery: [{ url: 'https://img.pddpic.com/main.jpg' }],
      skus: [{ goodsId: goods, thumbUrl: 'https://img.pddpic.com/sku.jpg', specs: [{ spec_key: '颜色', spec_value: '米白' }] }],
      detailGallery: [{ url: 'https://img.pddpic.com/detail.jpg' }],
    } } } } } })
    expect(evaluate(PDD_BUYER_IMAGES, preview).value).toEqual({ goodsId: goods,
      main: { total: 1, urls: ['https://img.pddpic.com/main.jpg'] },
      sku: { total: 1, items: [{ goodsId: goods, url: 'https://img.pddpic.com/sku.jpg', label: '颜色:米白' }] },
      detail: { total: 1, urls: ['https://img.pddpic.com/detail.jpg'] },
    })
  })
})

describe('complete product preview capture', () => {
  const main = 'https://img.pddpic.com/main.jpg'
  const sku = 'https://img.pddpic.com/sku.jpg'
  const first = 'https://img.pddpic.com/first.jpg'
  const after = 'https://img.pddpic.com/after.jpg'
  const buyer = () => ({ goodsId: goods, main: { total: 1, urls: [main] },
    sku: { total: 1, items: [{ goodsId: goods, url: sku, label: '颜色:米白' }] },
    detail: { total: 2, urls: [first, after] } })

  it('collects the complete detail, including the old stop heading, together with main and SKU images', async () => {
    const session = driver([
      shot({ viewportBottom: 400, images: [{ url: first, top: 30, bottom: 300 }] }),
      shot({ viewportTop: 400, viewportBottom: 800, images: [{ url: after, top: 500, bottom: 700 }] }),
    ], false)
    session.scroll.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    session.driver.readTitle = async () => ({ goodsId: goods, name: '棉帽' })
    session.driver.readBuyerImages = async () => buyer()
    const result = await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(result.assets.map(asset => asset.part)).toEqual(['title', 'main', 'sku', 'detail', 'detail'])
    expect(result.assets.filter(asset => asset.kind === 'image').map(asset => asset.sourceUrl)).toEqual([main, sku, first, after])
    expect(result.assets[2]?.relativePath).toContain('颜色_米白')
    expect(result.coverage.map(item => item.status)).toEqual(['complete', 'complete', 'complete', 'complete'])
    expect(session.scroll).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(result)).not.toContain('左侧表单违禁词')
  })

  it('marks a gallery mismatch and unavailable SKU as incomplete', async () => {
    const session = driver([shot({ viewportBottom: 500, images: [{ url: first, top: 20, bottom: 60 }] })], false)
    session.driver.readBuyerImages = async () => ({ ...buyer(), sku: { total: 2, items: [{ goodsId: goods, url: sku, label: '' }] } })
    const result = await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(result.coverage.find(item => item.part === 'sku')?.status).toBe('partial')
    expect(result.coverage.find(item => item.part === 'detail')?.status).toBe('partial')
  })

  it('retains multi-attribute SKU evidence while leaving its combination coverage unconfirmed', async () => {
    const session = driver([shot({ viewportBottom: 500, images: [{ url: first, top: 20, bottom: 60 }] })], false)
    session.driver.readBuyerImages = async () => ({ ...buyer(), sku: { total: 1, items: [
      { goodsId: goods, url: sku, label: '颜色:米白 / 尺码:大' },
    ] } })
    const result = await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(result.assets.some(item => item.part === 'sku' && item.kind === 'image')).toBe(true)
    expect(result.coverage.find(item => item.part === 'sku')?.status).toBe('partial')
  })

  it('does not accept another product’s main or SKU images', async () => {
    const session = driver([shot({ viewportBottom: 500, images: [{ url: first, top: 20, bottom: 60 }] })], false)
    session.driver.readBuyerImages = async () => ({ ...buyer(), goodsId: 'different' })
    const result = await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(result.assets.map(item => item.part)).toEqual(['detail'])
    expect(result.coverage.filter(item => item.part === 'main' || item.part === 'sku').map(item => item.status)).toEqual(['missing', 'missing'])
  })

  it('keeps already discovered details but does not claim completeness when scrolling reaches its limit', async () => {
    const session = driver([shot({ viewportBottom: 500, images: [{ url: first, top: 20, bottom: 60 }] })])
    session.driver.readBuyerImages = async () => ({ ...buyer(), detail: { total: 1, urls: [first] } })
    const result = await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(session.scroll).toHaveBeenCalledTimes(PDD_PREVIEW_SCROLL_LIMIT)
    expect(result.assets.filter(item => item.part === 'detail')).toHaveLength(1)
    expect(result.coverage.find(item => item.part === 'detail')?.status).toBe('partial')
  })

  it('recovers the preview login without reading a merchant login wall', async () => {
    const session = driver([shot({ previewLogin: true }),
      shot({ viewportBottom: 500, images: [{ url: first, top: 20, bottom: 60 }] })], false)
    await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(session.refresh).toHaveBeenCalledOnce()
    const merchant = driver([shot({ merchantLogin: true, previewMissing: true })])
    await expect(capturePddPreview(merchant.driver, canonical, limits(), merchant.io, signal(), merchant.wait)).rejects.toMatchObject({ code: 'preview-login' })
    expect(merchant.refresh).not.toHaveBeenCalled()
    const stuck = driver(Array.from({ length: PDD_PREVIEW_REFRESH_LIMIT + 1 }, () => shot({ previewLogin: true })))
    await expect(capturePddPreview(stuck.driver, canonical, limits(), stuck.io, signal(), stuck.wait)).rejects.toMatchObject({ code: 'preview-login' })
  })

  it('reports blocked, unreadable and truncated images without claiming full coverage', async () => {
    const session = driver([shot({ viewportBottom: 500, images: [{ url: first, top: 20, bottom: 60 }, { url: 'https://evil.example/x', top: 90, bottom: 120 }] })], false)
    const result = await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(result.assets[1]).toMatchObject({ kind: 'unsupported', unavailableReason: '预览图片来自未允许的地址，未检测' })
    const bounded = driver([shot({ viewportBottom: 500, images: [{ url: first, top: 20, bottom: 60 }] })], false)
    bounded.driver.readBuyerImages = async () => buyer()
    const truncated = await capturePddPreview(
      bounded.driver, canonical, limits({ maxAssets: 1 }), bounded.io, signal(), bounded.wait,
    )
    expect(truncated.assets.some(item => item.part === 'unclassified')).toBe(true)
    expect(truncated.coverage.find(item => item.part === 'sku')?.status).toBe('missing')
    expect(truncated.coverage.find(item => item.part === 'detail')?.status).toBe('missing')
  })
})

describe('preview image reuse', () => {
  it('prefers the exact response and otherwise reuses the same CDN asset across resize queries', () => {
    const id = '8e24a15b-c4e1-4320-8ef0-19a56c79c398'
    const previewUrl = `https://img.pddpic.com/mms-goods-image/2026-10-27/${id}.jpeg.a.jpeg?imageMogr2/quality/90/thumbnail/1300x9999%3E`
    const cachedUrl = `https://img.pddpic.com/mms-goods-image/2026-10-27/${id}.jpeg.a.jpeg?imageView2/2/w/1700/q/85`
    const exact = new Uint8Array([1, 2, 3])
    const resized = new Uint8Array([4, 5, 6])
    const images = new Map([
      [cachedUrl, { body: resized, mediaType: 'image/jpeg' }],
      [previewUrl, { body: exact, mediaType: 'image/jpeg' }],
    ])
    expect(cachedPreviewImage(images, previewUrl)).toEqual({ body: exact, mediaType: 'image/jpeg' })
    expect(cachedPreviewImage(new Map([[cachedUrl, { body: resized, mediaType: 'image/jpeg' }]]), previewUrl))
      .toEqual({ body: resized, mediaType: 'image/jpeg' })
    const small = new Uint8Array([7])
    const large = new Uint8Array([8])
    const sizes = new Map([
      [cachedUrl.replace('w/1700', 'w/200'), { body: small, mediaType: 'image/jpeg' }],
      [cachedUrl.replace('w/1700', 'w/3400'), { body: large, mediaType: 'image/jpeg' }],
    ])
    expect(cachedPreviewImage(sizes, previewUrl)).toEqual({ body: large, mediaType: 'image/jpeg' })
    expect(cachedPreviewImage(images, 'https://img.pddpic.com/mms-goods-image/2026-10-27/other.jpeg?x=1')).toBeUndefined()
    expect(cachedPreviewImage(new Map(), previewUrl)).toBeUndefined()
  })
})

describe('Pinduoduo collector', () => {
  const reportId = 'report' as ComplianceReportId
  const io = { saveFile: vi.fn() }

  it('fails a landing that leaves goods_detail or the merchant host', () => {
    expect(() => { assertGoodsDetailLanding(canonical) }).not.toThrow()
    expect(() => { assertGoodsDetailLanding('https://mms.pinduoduo.com/goods/goods_edit?goods_id=1') }).toThrow(PinduoduoCollectorError)
    expect(() => { assertGoodsDetailLanding('https://mms.pinduoduo.com/goods/goods_edit?goods_id=1') }).toThrow(/could not be read/u)
    expect(() => { assertGoodsDetailLanding('http://mms.pinduoduo.com/goods/goods_detail?goods_id=1') }).toThrow(/not allowed/u)
    expect(() => { assertGoodsDetailLanding('https://mobile.yangkeduo.com/goods.html') }).toThrow(/not allowed/u)
  })

  it('admits only preview hosts and maps browser failures without opening an invalid link', async () => {
    const admitted: Array<(input: string) => URL> = []
    const preview = new PinduoduoCollector({
      async withPage<T>(_reportId: ComplianceReportId, _caller: AbortSignal, next: (input: string) => URL): Promise<T> {
        admitted.push(next)
        throw new Error('stop')
      },
      pageImages() { return new Map() },
    }, budgets())
    await expect(preview.collect(reportId, `https://mms.pinduoduo.com/goods/goods_edit?goods_id=${goods}`, io, signal())).rejects.toMatchObject({ code: 'browser-operation' })
    expect(admitted).toHaveLength(1)
    const admit = admitted[0]
    if (admit === undefined) throw new Error('preview admission was not installed')
    expect(admit('https://img.pddpic.com/a.png').hostname).toBe('img.pddpic.com')
    expect(() => admit('https://item.taobao.com/item.htm?id=12345')).toThrow(TaobaoCollectorError)

    let opened = false
    await expect(new PinduoduoCollector({
      async withPage<T>(): Promise<T> {
        opened = true
        throw new Error('unused')
      },
      pageImages() { return new Map() },
    }, budgets()).collect(reportId, 'https://mobile.yangkeduo.com/goods.html?goods_id=1021551655728', io, signal())).rejects.toMatchObject({ code: 'invalid-url' })
    expect(opened).toBe(false)
  })

  it('maps tunnel and timeout failures and keeps an aborted caller error', async () => {
    const failing = (error: unknown): Pick<TaobaoCollector, 'withPage' | 'pageImages'> => ({
      async withPage<T>(): Promise<T> { throw error },
      pageImages() { return new Map() },
    })
    const blocked = new PinduoduoCollector(failing(new TaobaoCollectorError('blocked-network')), budgets())
    await expect(blocked.collect(reportId, canonical, io, signal())).rejects.toMatchObject({
      name: 'PinduoduoCollectorError', code: 'blocked-network',
    })
    const login = new PinduoduoCollectorError('preview-login')
    await expect(new PinduoduoCollector(failing(login), budgets()).collect(
      reportId, canonical, io, signal(),
    )).rejects.toBe(login)
    const timeout = new Error('slow')
    timeout.name = 'TimeoutError'
    const slow = new PinduoduoCollector(failing(timeout), budgets())
    await expect(slow.collect(reportId, canonical, io, signal())).rejects.toMatchObject({ code: 'timeout' })
    const controller = new AbortController()
    controller.abort()
    const aborted = new Error('stopped')
    const stopped = new PinduoduoCollector(failing(aborted), budgets())
    await expect(stopped.collect(reportId, canonical, io, controller.signal)).rejects.toBe(aborted)
  })

  it('explains each preview failure in Chinese without echoing the link', () => {
    for (const code of ['invalid-url', 'preview-login', 'preview-missing', 'browser-operation', 'download-limit', 'blocked-network', 'timeout'] as const) {
      const reason = complianceFailureReason(new PinduoduoCollectorError(code))
      expect(reason).toMatch(/[一-龥]/u)
      expect(reason).not.toContain('pinduoduo.com')
      expect(reason).not.toContain(goods)
    }
    expect(complianceFailureReason(new PinduoduoCollectorError('preview-login'))).toBe('拼多多商家后台或右侧预览仍是登录页。预览旁有「刷新」时会先点它；请在服务机浏览器登录后再试')
    expect(complianceFailureReason(new PinduoduoCollectorError('preview-missing'))).toContain('手机预览')
  })

  it('downloads a preview image through the admitted page and rejects other hosts first', async () => {
    const seen: string[] = []
    const body = new Uint8Array([1, 2, 3])
    const loaded = await loadPddPreviewImage(async (url) => {
      seen.push(url.toString())
      return { body, mediaType: 'image/jpeg' }
    }, canonical, 'https://img.pddpic.com/a.jpg', signal())
    expect(seen).toEqual(['https://img.pddpic.com/a.jpg'])
    expect(loaded).toEqual({ body, mediaType: 'image/jpeg' })
    const opened: string[] = []
    await expect(loadPddPreviewImage(async (url) => {
      opened.push(url.toString())
      return { body, mediaType: 'image/jpeg' }
    }, canonical, 'https://example.com/a.jpg', signal())).rejects.toBeInstanceOf(TaobaoCollectorError)
    expect(opened).toEqual([])
  })
})

function budgets() {
  return { timeoutMs: 1_000, previewTimeoutMs: 30_000, maxFileBytes: 32, maxTotalBytes: 64, maxImagePixels: 1_000, maxAssets: 2 }
}

function limits(over: Partial<PddPreviewLimits> = {}): PddPreviewLimits {
  return {
    maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000, maxImagePixels: 1_000_000, maxAssets: 20,
    scrollDelayMs: PDD_PREVIEW_SCROLL_DELAY_MS, ...over,
  }
}

function shot(over: Partial<PddPreviewRead> = {}): PddPreviewRead {
  return {
    merchantLogin: false, previewMissing: false, previewLogin: false,  viewportTop: 0, viewportBottom: 800,
    images: [], previewName: '', ...over,
  }
}

function driver(reads: readonly PddPreviewRead[], moved = true) {
  let cursor = 0
  const waits: number[] = []
  const opened: string[] = []
  const fetched: string[] = []
  const refresh = vi.fn(async () => {})
  const scroll = vi.fn(async () => moved)
  const preview: PddPreviewDriver & { leftForm: string } = {
    leftForm: '商品标题 左侧表单违禁词',
    async open(url) { opened.push(url) },
    async read() {
      const next = reads[Math.min(cursor, reads.length - 1)]
      if (next === undefined) throw new Error('preview fixture has no read')
      cursor += 1
      return next
    },
    refresh,
    scroll,
    async readTitle() { return undefined },
    async fetchImage(url) {
      fetched.push(url)
      return { body: png, mediaType: 'image/png' }
    },
  }
  const io = {
    saveFile: vi.fn(async (data: Uint8Array, name: string): Promise<FileAttachmentRef> => ({
      attachmentId: `file-${name}` as FileAttachmentRef['attachmentId'], name, bytes: data.byteLength,
    })),
  }
  return { driver: preview, refresh, scroll, waits, opened, fetched, io, wait: async (ms: number) => { waits.push(ms) } }
}

interface Box { top: number; left: number; width: number; height: number; bottom: number; right: number }

class El {
  parentElement: El | undefined
  children: El[] = []
  attrs: Record<string, string> = {}
  text = ''
  rect: Box = { top: 0, left: 0, width: 80, height: 20, bottom: 20, right: 80 }
  style = { display: 'block', visibility: 'visible', overflowY: 'visible' }
  clicked = false
  currentSrc = ''
  src = ''
  constructor(readonly tag: string) {}

  get innerText(): string {
    return this.text !== '' ? this.text : this.children.map(child => child.innerText).filter(value => value !== '').join('\n')
  }

  get textContent(): string { return this.innerText }
  get childElementCount(): number { return this.children.length }
  getAttribute(name: string): string | null { return this.attrs[name] ?? null }
  getBoundingClientRect(): Box { return this.rect }
  querySelectorAll(selector: string): El[] {
    const found: El[] = []
    const visit = (current: El): void => {
      for (const child of current.children) {
        if (matches(child, selector)) found.push(child)
        visit(child)
      }
    }
    visit(this)
    return found
  }

  querySelector(selector: string): El | null { return this.querySelectorAll(selector)[0] ?? null }
  click(): void { this.clicked = true }
  append(child: El): El {
    child.parentElement = this
    this.children.push(child)
    return child
  }
}

function matches(element: El, selector: string): boolean {
  return selector.split(',').some((part) => {
    const token = part.trim()
    if (token === '*') return true
    const role = /^\[role="([^"]+)"\]$/u.exec(token)
    if (role !== null) return element.attrs.role === role[1]
    return element.tag === token
  })
}

function node(tag: string, text = '', top = 0): El {
  const element = new El(tag)
  element.text = text
  element.rect = { top, left: 0, width: 80, height: 20, bottom: top + 20, right: 80 }
  return element
}

function image(url: string, top: number, alt = '', height = 40): El {
  const element = node('img', '', top)
  element.currentSrc = url
  element.src = url
  element.attrs.alt = alt
  element.rect = { top, left: 0, width: 100, height, bottom: top + height, right: 100 }
  return element
}

function dom(scrollY = 0, innerHeight = 800) {
  const document = new El('#document')
  const documentElement = document.append(new El('html'))
  const body = documentElement.append(new El('body'))
  const sandbox = {
    document: Object.assign(document, { body, documentElement }),
    scrollY, innerHeight, innerWidth: 100,
    location: { hostname: 'mobile.yangkeduo.com', pathname: '/goods.html', href: 'https://mobile.yangkeduo.com/goods.html' },
    getComputedStyle: (element: El) => element.style,
    scrollBy(_x: number, y: number) { sandbox.scrollY += y },
  }
  return { body, location: sandbox.location, sandbox, context: createContext(sandbox) }
}

function evaluate(script: string, page: ReturnType<typeof dom>) {
  const value: unknown = JSON.parse(JSON.stringify(runInContext(script, page.context)))
  return { value, ...page }
}
