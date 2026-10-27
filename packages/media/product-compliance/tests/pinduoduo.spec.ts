/** Pinduoduo goods_detail preview admission, stop rule, and login recovery. No browser is launched. */
import { createContext, runInContext } from 'node:vm'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { complianceFailureReason } from '../src/index.ts'
import { PDD_FRAME_READ, PDD_PARENT_READ, PDD_REFRESH, PDD_SCROLL } from '../src/pinduoduo-page.ts'
import {
  capturePddPreview, PDD_PREVIEW_REFRESH_LIMIT, PDD_PREVIEW_SCROLL_DELAY_MS, PDD_PREVIEW_SCROLL_LIMIT,
  type PddPreviewDriver, type PddPreviewLimits, type PddPreviewRead,
} from '../src/pinduoduo-preview.ts'
import { assertGoodsDetailLanding, loadPddPreviewImage, PinduoduoCollector } from '../src/pinduoduo.ts'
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
    expect(PDD_FRAME_READ).toContain('产品参数')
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
    const read = evaluate(PDD_FRAME_READ, preview).value as { login: boolean; stopTop: number; images: { url: string }[] }
    expect(read.login).toBe(false)
    expect(read.stopTop).toBe(40)
    expect(read.images.map(item => item.url)).toEqual([
      'https://img.pddpic.com/main.jpg', 'https://img.pddpic.com/detail.jpg', 'https://img.pddpic.com/params.jpg',
    ])

    const below = dom()
    below.body.append(node('h2', '产品参数表', 40))
    below.body.append(node('h2', '产品参数', 900))
    const hidden = below.body.append(node('h2', '产品参数', 30))
    hidden.style.display = 'none'
    expect((evaluate(PDD_FRAME_READ, below).value as { stopTop: number | null }).stopTop).toBeNull()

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

describe('preview capture above 产品参数', () => {
  it('keeps images above the heading, ignores the left form, and does not scroll after the heading is visible', async () => {
    const session = driver([shot({
      previewName: '棉帽', viewportBottom: 900, stopTop: 500,
      images: [
        { url: 'https://img.pddpic.com/late.jpg', top: 700 },
        { url: 'https://img.pddpic.com/main.jpg', top: 40 },
        { url: 'https://img.pddpic.com/detail.jpg', top: 240 },
        { url: 'http://img.pddpic.com/form.jpg', top: 80 },
      ],
    })])
    const result = await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(session.opened).toEqual([canonical])
    expect(session.scroll).not.toHaveBeenCalled()
    expect(session.refresh).not.toHaveBeenCalled()
    expect(session.waits).toEqual([])
    expect(result.requiresLogin).toBe(false)
    expect(result.stoppedAtHeading).toBe(true)
    expect(result.name).toBe('棉帽')
    expect(result.assets.map(asset => asset.kind)).toEqual(['image', 'image'])
    expect(result.assets.map(asset => asset.part)).toEqual(['main', 'detail'])
    expect(result.assets.map(asset => asset.sourceUrl)).toEqual(['https://img.pddpic.com/main.jpg', 'https://img.pddpic.com/detail.jpg'])
    expect(JSON.stringify(result)).not.toContain('左侧表单违禁词')
    expect(result.coverage).toEqual([
      { part: 'title', status: 'partial', reason: '标题在预览图片里，由图片识别读取；未读取左侧商品表单' },
      { part: 'main', status: 'complete' },
      { part: 'sku', status: 'missing', reason: '拼多多预览在「产品参数」标题之前没有单独的 SKU，未检测' },
      { part: 'detail', status: 'complete' },
    ])
  })

  it('drops an image that was above the fold once the heading shows it belongs to 产品参数', async () => {
    const session = driver([
      shot({ viewportBottom: 400, images: [{ url: 'https://img.pddpic.com/main.jpg', top: 80 }, { url: 'https://img.pddpic.com/card.jpg', top: 220 }] }),
      shot({ viewportBottom: 700, stopTop: 180, images: [{ url: 'https://img.pddpic.com/card.jpg', top: 220 }] }),
    ])
    const result = await capturePddPreview(session.driver, canonical, limits(), session.io, signal(), session.wait)
    expect(session.scroll).toHaveBeenCalledOnce()
    expect(session.waits).toEqual([PDD_PREVIEW_SCROLL_DELAY_MS])
    expect(result.stoppedAtHeading).toBe(true)
    expect(result.assets.map(asset => asset.sourceUrl)).toEqual(['https://img.pddpic.com/main.jpg'])
  })

  it('clicks 刷新 beside the preview and continues, and does not refresh a full merchant login page', async () => {
    const recovered = driver([
      shot({ previewLogin: true, images: [{ url: 'https://img.pddpic.com/secret.jpg', top: 10 }] }),
      shot({ stopTop: 300, images: [{ url: 'https://img.pddpic.com/main.jpg', top: 20 }] }),
    ])
    const result = await capturePddPreview(recovered.driver, canonical, limits(), recovered.io, signal(), recovered.wait)
    expect(recovered.refresh).toHaveBeenCalledOnce()
    expect(result.assets.map(asset => asset.sourceUrl)).toEqual(['https://img.pddpic.com/main.jpg'])
    expect(result.stoppedAtHeading).toBe(true)

    const merchant = driver([shot({ merchantLogin: true, previewMissing: true })])
    await expect(capturePddPreview(merchant.driver, canonical, limits(), merchant.io, signal(), merchant.wait))
      .rejects.toMatchObject({ code: 'preview-login' })
    expect(merchant.refresh).not.toHaveBeenCalled()

    const stuck = driver(Array.from({ length: PDD_PREVIEW_REFRESH_LIMIT + 1 }, () => shot({ previewLogin: true })))
    await expect(capturePddPreview(stuck.driver, canonical, limits(), stuck.io, signal(), stuck.wait)).rejects.toMatchObject({ code: 'preview-login' })
    expect(stuck.refresh).toHaveBeenCalledTimes(PDD_PREVIEW_REFRESH_LIMIT)

    const missing = driver(Array.from({ length: PDD_PREVIEW_REFRESH_LIMIT + 1 }, () => shot({ previewMissing: true })))
    await expect(capturePddPreview(missing.driver, canonical, limits(), missing.io, signal(), missing.wait))
      .rejects.toMatchObject({ code: 'preview-missing' })
  })

  it('stops scrolling at the step limit and does not call the pause after the preview stops moving', async () => {
    const limited = driver([shot({ viewportBottom: 800, images: [{ url: 'https://img.pddpic.com/main.jpg', top: 30 }] })])
    const open = await capturePddPreview(limited.driver, canonical, limits(), limited.io, signal(), limited.wait)
    expect(limited.scroll).toHaveBeenCalledTimes(PDD_PREVIEW_SCROLL_LIMIT)
    expect(limited.waits).toHaveLength(PDD_PREVIEW_SCROLL_LIMIT)
    expect(open.stoppedAtHeading).toBe(false)
    expect(open.coverage.find(item => item.part === 'main')?.status).not.toBe('complete')
    expect(open.name).toBe(`拼多多商品 ${goods}`)

    const stuck = driver([shot({ viewportBottom: 800, images: [{ url: 'https://img.pddpic.com/main.jpg', top: 30 }] })], false)
    await capturePddPreview(stuck.driver, canonical, limits(), stuck.io, signal(), stuck.wait)
    expect(stuck.scroll).toHaveBeenCalledOnce()
    expect(stuck.waits).toEqual([])
  })

  it('records an unreadable preview image without failing the product, and names the product from the preview', async () => {
    const blocked = driver([shot({
      stopTop: 800, previewName: '产品参数',
      images: [{ url: 'https://img.pddpic.com/main.jpg', top: 10 }, { url: 'https://evil.example/detail.png', top: 40 }],
    })])
    const result = await capturePddPreview(blocked.driver, canonical, limits(), blocked.io, signal(), blocked.wait)
    expect(result.name).toBe(`拼多多商品 ${goods}`)
    expect(result.assets[1]).toMatchObject({ kind: 'unsupported', part: 'detail', unavailableReason: '预览图片来自未允许的地址，未检测' })
    expect(blocked.fetched).toEqual(['https://img.pddpic.com/main.jpg'])

    const oversized = driver([shot({ stopTop: 200, images: [{ url: 'https://img.pddpic.com/main.jpg', top: 10 }] })])
    const limited = await capturePddPreview(
      oversized.driver, canonical, limits({ maxFileBytes: 8 }), oversized.io, signal(), oversized.wait,
    )
    expect(limited.assets[0]).toMatchObject({ kind: 'unsupported', unavailableReason: '图片超过本次下载限制，未检测' })

    const broken = driver([shot({ stopTop: 200, previewName: '请先登录', images: [{ url: 'https://img.pddpic.com/main.jpg', top: 10 }] })])
    broken.driver.fetchImage = async () => ({ body: new Uint8Array([1, 2, 3]), mediaType: 'image/png' })
    const unread = await capturePddPreview(broken.driver, canonical, limits(), broken.io, signal(), broken.wait)
    expect(unread.name).toBe(`拼多多商品 ${goods}`)
    expect(unread.assets[0]).toMatchObject({ kind: 'unsupported', unavailableReason: '图片未能读取，未检测' })
  })

  it('uses the preview name and reports truncation without reading past the asset budget', async () => {
    const named = driver([shot({
      stopTop: 900, previewName: '名创优品软顶棒球帽',
      images: [
        { url: 'https://img.pddpic.com/c.jpg', top: 300 },
        { url: 'https://img.pddpic.com/a.jpg', top: 10 },
        { url: 'https://img.pddpic.com/b.jpg', top: 80 },
      ],
    })])
    const result = await capturePddPreview(named.driver, canonical, limits({ maxAssets: 1 }), named.io, signal(), named.wait)
    expect(result.name).toBe('名创优品软顶棒球帽')
    expect(result.assets.map(asset => asset.kind)).toEqual(['image', 'unsupported'])
    expect(result.assets[1]).toMatchObject({ part: 'unclassified', unavailableReason: '素材数量或下载总量超过本次限制，超出部分未检测' })
    expect(named.fetched).toEqual(['https://img.pddpic.com/a.jpg'])
    expect(result.coverage.find(item => item.part === 'main')?.status).toBe('partial')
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
      async fetchAdmittedImage() { throw new Error('unused') },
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
      async fetchAdmittedImage() { throw new Error('unused') },
    }, budgets()).collect(reportId, 'https://mobile.yangkeduo.com/goods.html?goods_id=1021551655728', io, signal())).rejects.toMatchObject({ code: 'invalid-url' })
    expect(opened).toBe(false)
  })

  it('maps tunnel and timeout failures and keeps an aborted caller error', async () => {
    const failing = (error: unknown): Pick<TaobaoCollector, 'withPage' | 'fetchAdmittedImage'> => ({
      async withPage<T>(): Promise<T> { throw error },
      async fetchAdmittedImage() { throw new Error('unused') },
    })
    const blocked = new PinduoduoCollector(failing(new TaobaoCollectorError('blocked-network')), budgets())
    await expect(blocked.collect(reportId, canonical, io, signal())).rejects.toMatchObject({
      name: 'PinduoduoCollectorError', code: 'blocked-network',
    })
    const login = new PinduoduoCollectorError('preview-login')
    await expect(new PinduoduoCollector(failing(login), budgets()).collect(reportId, canonical, io, signal())).rejects.toBe(login)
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
  return { timeoutMs: 1_000, maxFileBytes: 32, maxTotalBytes: 64, maxImagePixels: 1_000, maxAssets: 2 }
}

function limits(over: Partial<PddPreviewLimits> = {}): PddPreviewLimits {
  return {
    maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000, maxImagePixels: 1_000_000, maxAssets: 20,
    scrollDelayMs: PDD_PREVIEW_SCROLL_DELAY_MS, ...over,
  }
}

function shot(over: Partial<PddPreviewRead> = {}): PddPreviewRead {
  return {
    merchantLogin: false, previewMissing: false, previewLogin: false, stopTop: null, viewportBottom: 800,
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
    scrollY, innerHeight,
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
