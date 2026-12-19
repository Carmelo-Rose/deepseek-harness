/** Enumerated browser operations and capture failures remain isolated from real accounts. */
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComplianceBrowserAction, ComplianceControlId, ComplianceReportId } from '../src/types.ts'
import { TaobaoCollector, type TaobaoCollectorOptions } from '../src/taobao.ts'
import type { TaobaoDom } from '../src/taobao-parse.ts'
import type { TaobaoTransportRequest, TaobaoTransportResponse } from '../src/taobao-policy.ts'

const launch = vi.hoisted(() => vi.fn())
const connect = vi.hoisted(() => vi.fn())
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: launch, connectOverCDP: connect } }))
const ensureCdpBrowser = vi.hoisted(() => vi.fn<(
  options: { cdpUrl: string; startTask: string; timeoutMs: number },
  signal: AbortSignal,
) => Promise<'ready' | 'started' | 'disabled' | 'unavailable'>>())
vi.mock('../src/browser-start.ts', () => ({ ensureCdpBrowser }))
const report = 'fixture-report' as ComplianceReportId
const source = 'https://item.taobao.com/item.htm?id=123456'
const emptyDom: TaobaoDom = { title: '', itemId: '', main: [], sku: [], detail: [], detailText: '', payloads: [], challenge: false, truncated: false }
type FakeFrameElement = {
  isVisible: () => Promise<boolean>
  dispose: () => Promise<void>
  getAttribute: (name: string) => Promise<string | null>
}
type FakeFrame = {
  url: () => string
  parentFrame: () => FakeFrame | null
  frameElement: () => Promise<FakeFrameElement>
  setUrl: (value: string) => void
}
type RouteRequest = { url: string; body?: Buffer; method?: string; navigation?: boolean; frame?: FakeFrame }
type RouteFulfill = { status?: number; headers?: Readonly<Record<string, string>>; body?: Uint8Array }
function fakeBrowser() {
  let currentUrl = source
  let dom: TaobaoDom = { ...emptyDom, title: '样品' }
  let routeHandler: ((entry: ReturnType<typeof route>) => Promise<void>) | undefined
  let socketHandler: ((socket: { close: () => Promise<void> }) => void) | undefined
  let pageHandler: ((incoming: typeof page) => void) | undefined
  let dialogHandler: ((dialog: { dismiss: () => Promise<void> }) => void) | undefined
  let pageRouteHandler: ((entry: ReturnType<typeof route>) => Promise<void>) | undefined
  let pageSocketHandler: ((socket: { close: () => Promise<void> }) => void) | undefined
  let frames: FakeFrame[] = []
  let frameSource = ''
  let frameVisibilityObserver = (): void => {}
  let frameVisible = true
  let pendingNavigation: RouteRequest | undefined
  const frameElement: FakeFrameElement = {
    isVisible: async () => { frameVisibilityObserver(); return frameVisible },
    dispose: async () => {},
    getAttribute: async name => name === 'src' ? frameSource : null,
  }
  const mainFrame: FakeFrame = {
    url: () => currentUrl,
    parentFrame: () => null,
    frameElement: async () => frameElement,
    setUrl: (value) => { currentUrl = value },
  }
  async function send(input: RouteRequest) {
    const item = route(input)
    await routeHandler?.(item)
    return item
  }
  const page = {
    url: () => currentUrl, isClosed: vi.fn(() => false), close: vi.fn(async () => {}), screenshot: vi.fn(async () => Buffer.from('jpeg-frame')),
    mouse: { move: vi.fn(async () => {}), down: vi.fn(async () => {}), up: vi.fn(async () => {}), wheel: vi.fn(async () => {}) },
    keyboard: { press: vi.fn(async () => {}), insertText: vi.fn(async () => {}) },
    goto: vi.fn(async (url: string) => {
      currentUrl = url
      const navigation = pendingNavigation
      pendingNavigation = undefined
      if (navigation !== undefined) void send(navigation)
    }), waitForLoadState: vi.fn(async () => {}),
    evaluate: vi.fn(async (expression: string): Promise<unknown> => {
      if (expression.includes('const limit =')) return dom
      return expression.includes('const documentHeight =') ? true : undefined
    }),
    frames: vi.fn((): object[] => [mainFrame, ...frames]), mainFrame: () => mainFrame,
    on: (event: string, callback: NonNullable<typeof dialogHandler>) => { if (event === 'dialog') dialogHandler = callback },
    setViewportSize: vi.fn(async () => {}), bringToFront: vi.fn(async () => {}),
    route: vi.fn(async (_pattern: string, callback: NonNullable<typeof pageRouteHandler>) => { pageRouteHandler = callback }),
    routeWebSocket: vi.fn(async (_pattern: string, callback: NonNullable<typeof pageSocketHandler>) => { pageSocketHandler = callback }),
  }
  const context = {
    route: vi.fn(async (_pattern: string, callback: NonNullable<typeof routeHandler>) => { routeHandler = callback }),
    routeWebSocket: vi.fn(async (_pattern: string, callback: NonNullable<typeof socketHandler>) => { socketHandler = callback }),
    on: (_event: string, callback: NonNullable<typeof pageHandler>) => { pageHandler = callback },
    newPage: vi.fn(async () => { pageHandler?.(page); return page }), pages: vi.fn(() => [page]), close: vi.fn(async () => {}), cookies: vi.fn(async (): Promise<Array<{ name: string; value: string; expires: number }>> => [{ name: 'test', value: 'value', expires: -1 }]),
    clearCookies: vi.fn(async () => {}),
  }
  function route(input: RouteRequest) {
    return {
      request: () => ({ url: () => input.url, postDataBuffer: () => input.body ?? null,
        method: () => input.method ?? 'GET', allHeaders: async () => ({ accept: '*/*' }),
        isNavigationRequest: () => input.navigation === true, frame: () => input.frame }),
      fulfill: vi.fn(async (value: RouteFulfill) => {
        if (input.frame !== undefined && value.status !== undefined && value.status >= 300
          && value.status < 400 && value.headers?.location !== undefined) {
          input.frame.setUrl(new URL(value.headers.location, input.url).toString())
        }
      }), abort: vi.fn(async (_reason: string) => {}),
    }
  }
  return {
    page, context, route, setDom: (next: TaobaoDom) => { dom = next }, setUrl: (url: string) => { currentUrl = url },
    send,
    makeFrame: (url: string): FakeFrame => {
      frameSource = url
      let value = url
      return {
        url: () => value,
        parentFrame: () => mainFrame,
        frameElement: async () => frameElement,
        setUrl: (next) => { value = next },
      }
    },
    setFrames: (value: FakeFrame[]) => { frames = value },
    setFrameVisible: (value: boolean) => { frameVisible = value },
    setFrameVisibilityObserver: (observer: () => void) => { frameVisibilityObserver = observer },
    setNavigation: (input: RouteRequest) => { pendingNavigation = input },
    socket: () => socketHandler, dialog: () => dialogHandler,
    pageRoute: () => pageRouteHandler, pageSocket: () => pageSocketHandler,
  }
}
let root: string
let profileDir: string
let browser: ReturnType<typeof fakeBrowser>
let collector: TaobaoCollector
let settings: TaobaoCollectorOptions
let transport: ReturnType<typeof vi.fn<(request: TaobaoTransportRequest) => Promise<TaobaoTransportResponse>>>
const io = { saveFile: vi.fn(async (_data: Uint8Array, name: string) => ({ attachmentId: 'attachment' as import('@deepseek-ai/dsh-attachment/types').FileAttachmentRef['attachmentId'], name, bytes: 1 })) }
const collect = (url = source, signal = new AbortController().signal) => collector.collect(report, url, io, signal)
const reply = (body = '', contentType = 'text/html', status = 200): TaobaoTransportResponse => ({ status, headers: { 'content-type': contentType }, body: Buffer.from(body) })

async function beforeDeadline<T>(pending: Promise<T>): Promise<T | 'not-settled'> {
  const timeout = Promise.withResolvers<'not-settled'>()
  const timer = setTimeout(() => { timeout.resolve('not-settled') }, 2000)
  try { return await Promise.race([pending, timeout.promise]) }
  finally { clearTimeout(timer) }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-taobao-unit-'))
  profileDir = join(root, 'profile')
  browser = fakeBrowser()
  launch.mockReset().mockResolvedValue(browser.context)
  settings = { profileDir, channel: 'chrome', timeoutMs: 30_000, settleMs: 1,
    maxFileBytes: 100_000, maxTotalBytes: 200_000, maxImagePixels: 100_000, maxAssets: 20, controlLeaseMs: 1000 }
  transport = vi.fn(async () => reply())
  collector = new TaobaoCollector(settings, transport)
  io.saveFile.mockClear()
})
afterEach(async () => {
  await collector.close()
  await rm(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

async function login() {
  browser.setDom({ ...emptyDom, challenge: true })
  await collect()
  return (await collector.takeControl(report)).controlId
}

describe('Taobao human control lifecycle', () => {
  it('releases unused collectors and retains a marked profile across repeated close', async () => {
    await collector.release(report)
    await collect()
    const close = collector.close()
    expect(collector.close()).toBe(close)
    await close
    expect(await readFile(join(profileDir, '.dsh-product-compliance-profile'), 'utf8')).toBe('dsh-product-compliance-v1\n')
    expect(() => collect()).toThrow('stopped')
  })
  it('rejects concurrent capture and queued controls, then permits a fresh report after release', async () => {
    const entered = Promise.withResolvers<undefined>(); const done = Promise.withResolvers<undefined>()
    browser.page.goto.mockImplementationOnce(async () => { entered.resolve(undefined); await done.promise })
    const pending = collect(); await entered.promise
    expect(() => collect()).toThrow('Another product')
    await expect(collector.takeControl(report)).rejects.toMatchObject({ code: 'browser-busy' })
    done.resolve(undefined); await pending
    const control = await collector.takeControl(report)
    const moving = collector.input(report, control.controlId, { kind: 'move', x: 1, y: 1 })
    expect(() => collect()).toThrow('Another product')
    await expect(collector.takeControl(report)).rejects.toMatchObject({ code: 'browser-busy' })
    await moving
    await collector.releaseControl(report, control.controlId)
    await collector.release(report)
    await collector.collect('second' as ComplianceReportId, source, io, new AbortController().signal)
  })
  it('joins lease acquisition before releasing its owner and refuses the abandoned lease', async () => {
    await collect()
    const entered = Promise.withResolvers<undefined>()
    const finish = Promise.withResolvers<undefined>()
    browser.page.mouse.up.mockImplementationOnce(async () => { entered.resolve(undefined); await finish.promise })
    const acquiring = collector.takeControl(report)
    await entered.promise
    const releasing = collector.release(report)
    finish.resolve(undefined)
    await expect(acquiring).rejects.toMatchObject({ code: 'control-expired' })
    await releasing
  })
  it('expires a lease without allowing an old client to control the replacement', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const id = await login()
    clock.mockReturnValue(2001)
    await expect(collector.frame(report, id)).rejects.toMatchObject({ code: 'control-expired' })
    const next = await collector.takeControl(report)
    await expect(collector.frame(report, id)).rejects.toMatchObject({ code: 'control-expired' })
    expect((await collector.frame(report, next.controlId)).hostname).toBe('item.taobao.com')
    await collector.releaseControl(report, next.controlId)
  })
  it('contains every wire action error without retaining input in exceptions', async () => {
    const id = await login()
    for (const action of [{ kind: 'move', x: -1, y: 0 }, { kind: 'down', x: 0, y: Infinity }, { kind: 'wheel', deltaX: 0, deltaY: 999999 }, { kind: 'text', text: 'p'.repeat(16_385) }, JSON.parse('{"kind":"unknown"}')] as ComplianceBrowserAction[]) await expect(collector.input(report, id, action)).rejects.toMatchObject({ code: 'invalid-input' })
    browser.page.keyboard.insertText.mockRejectedValueOnce(new Error('private input must not leak'))
    const error = await collector.input(report, id, { kind: 'text', text: 'private' }).catch((value: unknown) => value)
    expect(error).toMatchObject({ code: 'browser-operation' }); expect(error).not.toHaveProperty('cause')
    browser.page.screenshot.mockRejectedValueOnce(new Error('private page must not leak'))
    await expect(collector.frame(report, id)).rejects.toMatchObject({ code: 'browser-operation' })
    browser.setUrl('https://private.invalid/')
    await expect(collector.frame(report, id)).rejects.toMatchObject({ code: 'blocked-network' })
    await collector.releaseControl(report, id)
  })
  it('drops a failed lease and retries after the browser closes its active page', async () => {
    await collect()
    browser.page.mouse.up.mockRejectedValueOnce(new Error('mouse disconnected'))
    await expect(collector.takeControl(report)).rejects.toMatchObject({ code: 'browser-operation' })
    browser.page.isClosed.mockReturnValue(true)
    browser.context.pages.mockReturnValue([])
    const id = (await collector.takeControl(report)).controlId
    await collector.releaseControl(report, id)
    browser.page.isClosed.mockReturnValue(true)
    browser.context.pages.mockReturnValue([browser.page])
    await collector.takeControl(report)
  })
  it('contains context setup failures and retries launch without reusing a failed promise', async () => {
    browser.context.route.mockRejectedValueOnce(new Error('failed setup'))
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
    expect(browser.context.close).toHaveBeenCalledOnce()
    await collect()
    const socketClose = vi.fn(async () => { throw new Error('already closed') })
    browser.socket()?.({ close: socketClose })
    const dismiss = vi.fn(async () => { throw new Error('dialog disappeared') })
    browser.dialog()?.({ dismiss })
    await Promise.resolve()
    expect(socketClose).toHaveBeenCalledOnce(); expect(dismiss).toHaveBeenCalledOnce()
    expect(launch.mock.calls[1]?.[1]).toHaveProperty('channel', 'chrome')
  })
  it('closes with an active collection and joins an in-flight sign-out', async () => {
    await collect()
    const started = Promise.withResolvers<undefined>(); const closed = Promise.withResolvers<undefined>()
    browser.context.close.mockImplementationOnce(async () => { started.resolve(undefined); await closed.promise })
    const logout = collector.logout(); await started.promise
    const close = collector.close(); closed.resolve(undefined)
    await Promise.all([logout, close])
    expect(browser.context.close).toHaveBeenCalledOnce()
  })
})

describe('Taobao material capture and network containment', () => {
  it('recognizes relative login paths on a visible frame', async () => {
    browser.setFrames([browser.makeFrame('/member/login.jhtml')])
    expect((await collect()).requiresLogin).toBe(true)
  })

  it('continues when a navigation request no longer has an attached frame', async () => {
    await collect()
    const navigation = await browser.send({ url: 'https://item.taobao.com/prefetch', navigation: true })
    expect(navigation.fulfill).toHaveBeenCalledOnce()
  })

  it('does not treat a detached challenge frame as visible', async () => {
    const frameChecked = Promise.withResolvers<undefined>()
    const frame = browser.makeFrame('https://login.taobao.com/member/login.jhtml')
    const detachedFrame: FakeFrame = {
      ...frame,
      frameElement: async () => {
        frameChecked.resolve(undefined)
        throw new Error('frame detached')
      },
    }
    browser.setFrames([detachedFrame])
    browser.setNavigation({ url: frame.url(), frame: detachedFrame, navigation: true })
    const collecting = collect()
    await frameChecked.promise
    expect((await collecting).requiresLogin).toBe(false)
  })

  it('pauses when a visible frame navigates directly to a challenge', async () => {
    const frame = browser.makeFrame('https://login.taobao.com/member/login.jhtml')
    browser.setFrames([frame])
    browser.setNavigation({ url: frame.url(), frame, navigation: true })
    expect((await collect()).requiresLogin).toBe(true)
  })

  it('checks a frame URL when its element has no source attribute', async () => {
    const frame = browser.makeFrame('https://desc.alicdn.com/product.desc.html')
    const noSourceFrame: FakeFrame = {
      ...frame,
      frameElement: async () => ({
        isVisible: async () => true,
        dispose: async () => {},
        getAttribute: async () => null,
      }),
    }
    browser.setFrames([noSourceFrame])
    expect((await collect()).requiresLogin).toBe(false)
  })

  it('keeps the collection when the page closes before scroll restoration', async () => {
    browser.page.evaluate.mockImplementation(async (expression) => {
      if (expression.includes('const limit =')) return { ...emptyDom, title: '样品' }
      if (expression.includes('const documentHeight =')) return true
      if (expression.includes('window.scrollTo(0, 0)')) throw new Error('page is closing')
      return undefined
    })
    expect((await collect()).name).toBe('样品')
  })

  it('waits for any visible frame redirect before deciding collection state', async () => {
    const requestStarted = Promise.withResolvers<undefined>()
    const releaseResponse = Promise.withResolvers<undefined>()
    const frameChecked = Promise.withResolvers<undefined>()
    const frame = browser.makeFrame('https://item.taobao.com/redirect')
    browser.setFrames([frame])
    browser.setFrameVisibilityObserver(() => { frameChecked.resolve(undefined) })
    browser.setNavigation({ url: 'https://item.taobao.com/redirect', frame, navigation: true })
    transport.mockImplementation(async (input) => {
      if (new URL(input.url).pathname === '/redirect') {
        requestStarted.resolve(undefined)
        await releaseResponse.promise
        return { status: 302, headers: { location: 'https://login.taobao.com/member/login.jhtml' }, body: Buffer.alloc(0) }
      }
      return reply()
    })
    const collection = collect()
    let completed = false
    void collection.then(() => { completed = true }, () => { completed = true })
    try {
      await requestStarted.promise
      await frameChecked.promise
      await new Promise<void>(resolve => setImmediate(resolve))
      expect(completed).toBe(false)
      releaseResponse.resolve(undefined)
      const result = await collection
      expect(result.requiresLogin).toBe(true)
      expect(result.assets).toEqual([])
    } finally { releaseResponse.resolve(undefined) }
  })

  it('does not pause for a hidden background login frame', async () => {
    const frame = browser.makeFrame('https://login.taobao.com/member/login.jhtml')
    browser.setFrames([frame])
    browser.setFrameVisible(false)
    browser.setNavigation({ url: frame.url(), frame, navigation: true })
    transport.mockResolvedValue(reply('<form><img src="private-qr.png"></form>'))
    const result = await collect()
    expect(result.requiresLogin).toBe(false)
    expect(JSON.stringify(result)).not.toContain('private-qr')
  })

  it('retains original supported image formats, orientation and partial coverage', async () => {
    const pixels = sharp({ create: { width: 20, height: 10, channels: 3, background: 'red' } })
    const files = new Map([
      ['a.jpg', await pixels.clone().jpeg().withMetadata({ orientation: 6 }).toBuffer()],
      ['b.webp', await pixels.clone().webp().toBuffer()], ['c.gif', await pixels.clone().gif().toBuffer()],
      ['d.png', await pixels.clone().png().toBuffer()],
    ])
    transport.mockImplementation(async input => ({ status: 200, headers: { 'content-type': 'image/test' }, body: files.get(new URL(input.url).pathname.slice(1)) ?? Buffer.alloc(0) }))
    browser.setDom({ ...emptyDom, title: '图集', main: [...files.keys()].map(name => ({ url: 'http://img.alicdn.com/' + name, label: '' })) })
    const result = await collect()
    expect(result.assets.filter(x => x.kind === 'image').map(x => [x.mediaType, x.width, x.height])).toEqual([['image/jpeg', 10, 20], ['image/webp', 20, 10], ['image/png', 20, 10]])
    expect(result.assets.filter(x => x.kind === 'unsupported')).toHaveLength(1)
    expect(result.coverage.find(x => x.part === 'main')?.status).toBe('partial')
    expect(transport.mock.calls[0]?.[0].headers.cookie).toBe('test=value')
  })
  it('passes configured DNS servers to browser and direct image requests', async () => {
    await collector.close()
    settings = { ...settings, dnsServers: ['192.168.1.1'] }
    collector = new TaobaoCollector(settings, transport)
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer()
    browser.setDom({ ...emptyDom, main: [{ url: 'https://img.alicdn.com/a.png', label: '' }] })
    transport.mockImplementation(async input => input.url.endsWith('.png')
      ? { status: 200, headers: { 'content-type': 'image/png' }, body: png } : reply())
    await collect()
    await browser.send({ url: 'https://img.alicdn.com/detail.json' })
    expect(transport.mock.calls.filter(([input]) => input.url.endsWith('.png'))[0]?.[0].dnsServers).toEqual(['192.168.1.1'])
    expect(transport.mock.calls.find(([input]) => input.url.endsWith('/detail.json'))?.[0].dnsServers).toEqual(['192.168.1.1'])
  })
  it('follows validated media redirects and refuses loops, non-images and failed statuses', async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer()
    browser.setDom({ ...emptyDom, main: ['redirect', 'loop', 'failed', 'text', 'no-type'].map(name => ({ url: 'https://img.alicdn.com/' + name, label: '' })) })
    transport.mockImplementation(async (input) => {
      const path = new URL(input.url).pathname
      if (path === '/redirect' || path === '/loop') return { status: 302, headers: { location: path === '/loop' ? '/loop' : '/image' }, body: Buffer.alloc(0) }
      if (path === '/image') return { status: 200, headers: { 'content-type': 'image/png;charset=binary' }, body: png }
      if (path === '/failed') return reply('', 'image/png', 404)
      if (path === '/text') return reply('text', 'text/plain')
      return { status: 200, headers: {}, body: Buffer.alloc(0) }
    })
    const result = await collect()
    expect(result.assets.filter(x => x.kind === 'image')).toHaveLength(1)
    expect(result.assets.filter(x => x.kind === 'unsupported')).toHaveLength(4)
    expect(transport.mock.calls.filter(([input]) => input.url.endsWith('/loop'))).toHaveLength(10)
    expect(result.name).toBe('123456')
  })
  it('marks truncated assets and exhausted transfer budgets instead of claiming complete checks', async () => {
    await collector.close()
    collector = new TaobaoCollector({ ...settings, maxFileBytes: 2, maxTotalBytes: 3 }, transport)
    browser.setDom({ ...emptyDom, title: '有限图集', truncated: true, main: [{ url: 'https://img.alicdn.com/a', label: '' }, { url: 'https://img.alicdn.com/b', label: '' }, { url: 'https://img.alicdn.com/c', label: '' }] })
    transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'image/png' }, body: new Uint8Array(2) })
    const result = await collect()
    expect(result.assets.filter(x => x.kind === 'unsupported')).toHaveLength(4)
    expect(result.coverage.find(x => x.part === 'title')?.status).toBe('partial')
    expect(result.assets.some(x => x.unavailableReason?.includes('限制'))).toBe(true)
  })
  it('keeps cached browser images and natural product JSON, excluding malformed metadata and authentication HTML', async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer()
    transport.mockImplementation(async (input) => {
      const path = new URL(input.url).pathname
      if (path === '/a.png') return { status: 200, headers: { 'content-type': 'image/png' }, body: png }
      if (path === '/detail.json') return reply(JSON.stringify({ item: { title: '网络标题', images: ['https://img.alicdn.com/a.png'] } }), 'application/json')
      if (path === '/detail-invalid.json') return reply('not JSON', 'application/javascript')
      if (path === '/desc-encoding') return { status: 200, headers: { 'content-type': 'text/html;charset=invalid' }, body: Buffer.alloc(1) }
      if (path === '/desc') return reply('<form><input type="password"></form>')
      return { status: 304, headers: {}, body: Buffer.alloc(0) }
    })
    browser.page.goto.mockImplementation(async () => {
      for (const path of ['/a.png', '/detail.json', '/detail-invalid.json', '/desc-encoding', '/desc', '/not-modified']) await browser.send({ url: 'https://img.alicdn.com' + path })
    })
    const result = await collect()
    expect(result.name).toBe('网络标题')
    expect(result.assets.filter(x => x.kind === 'image')).toHaveLength(1)
    expect(transport.mock.calls.filter(([input]) => input.url.endsWith('/a.png'))).toHaveLength(1)
    await browser.send({ url: 'https://img.alicdn.com/detail.json' })
    expect(result.coverage.find(x => x.part === 'detail')?.status).toBe('missing')
  })
  it('aborts blocked redirects, oversized POSTs and late responses from a released generation', async () => {
    await collect()
    transport.mockResolvedValueOnce({ status: 302, headers: { location: 'https://192.168.1.198/private' }, body: Buffer.alloc(0) })
    expect((await browser.send({ url: source })).abort).toHaveBeenCalledWith('blockedbyclient')
    expect((await browser.send({ url: source, body: Buffer.alloc(settings.maxFileBytes + 1) })).abort).toHaveBeenCalledWith('blockedbyclient')
    const entered = Promise.withResolvers<undefined>(); const finish = Promise.withResolvers<TaobaoTransportResponse>()
    transport.mockImplementationOnce(async () => { entered.resolve(undefined); return finish.promise })
    const late = browser.send({ url: source }); await entered.promise
    await collector.release(report)
    finish.resolve(reply())
    expect((await late).abort).toHaveBeenCalledWith('aborted')
  })
  it('bounds intercepted responses and contains errors from already cancelled routes', async () => {
    await collector.close()
    collector = new TaobaoCollector({ ...settings, maxTotalBytes: 1 }, transport)
    browser.page.goto.mockImplementation(async () => {
      transport.mockResolvedValueOnce(reply('ab'))
      expect((await browser.send({ url: source })).abort).toHaveBeenCalledWith('blockedbyclient')
      transport.mockResolvedValueOnce(reply('a'))
      await browser.send({ url: source })
      expect((await browser.send({ url: source })).abort).toHaveBeenCalledWith('blockedbyclient')
    })
    expect((await collect()).assets.some(x => x.part === 'unclassified')).toBe(true)
    const route = browser.route({ url: 'https://private.invalid/' })
    route.abort.mockRejectedValueOnce(new Error('already gone'))
    const registered = browser.context.route.mock.calls[0]?.[1]
    await registered?.(route)
  })
  it('handles frame navigation races without treating an invisible login as product content', async () => {
    const dispose = vi.fn(async () => {})
    browser.page.frames.mockReturnValue([
      browser.page.mainFrame(),
      { url: () => 'https://login.taobao.com/', frameElement: async () => ({ isVisible: async () => false, dispose }) },
      { url: () => 'https://auth.taobao.com/', frameElement: async () => { throw new Error('frame navigated') } },
    ])
    expect((await collect()).requiresLogin).toBe(false)
    expect(dispose).toHaveBeenCalledTimes(2)
    browser.page.evaluate.mockImplementation(async (expression) => {
      if (expression.includes('const limit =')) return emptyDom
      return expression.includes('const documentHeight =') ? true : false
    })
    browser.page.waitForLoadState.mockRejectedValue(new Error('live polling'))
    browser.page.goto.mockImplementation(async () => { browser.setUrl('https://detail.tmall.com/item.htm?id=123456') })
    const result = await collect('https://m.tb.cn/shared')
    expect(result.sourceUrl).toBe('https://detail.tmall.com/item.htm?id=123456')
    expect(browser.page.evaluate.mock.calls.filter(([expression]) => expression.includes('scrollBy(0, innerHeight)'))).toHaveLength(2)
  })
  it('retains a short URL with no known product id and a readable fallback name', async () => {
    browser.setDom(emptyDom)
    const result = await collect('https://e.tb.cn/share')
    expect(result.name).toBe('淘宝商品'); expect(result.sourceUrl).toBe('https://e.tb.cn/share')
  })
  it('contains navigation failures and returns caller cancellation during image persistence', async () => {
    browser.page.goto.mockRejectedValueOnce(new Error('private navigation detail'))
    await expect(collect()).rejects.toMatchObject({ code: 'browser-operation' })
    const controller = new AbortController()
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer()
    browser.setDom({ ...emptyDom, main: [{ url: 'https://img.alicdn.com/a.png', label: '' }] })
    transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'image/png' }, body: png })
    io.saveFile.mockImplementationOnce(async () => { controller.abort(); throw new Error('storage interrupted') })
    await expect(collect(source, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

const cdpUrl = 'http://127.0.0.1:9333'
/** Stand-in for the one Chrome every tenant attaches to; its disconnect events drive the collector's reset. */
function sharedBrowser(contexts: unknown[] = [browser.context]) {
  const listeners: Array<() => void> = []
  const disconnect = (): void => { for (const listener of listeners.splice(0)) listener() }
  return {
    contexts: vi.fn(() => contexts),
    on: vi.fn((event: string, listener: () => void) => { if (event === 'disconnected') listeners.push(listener) }),
    close: vi.fn(async () => { disconnect() }),
    disconnect,
  }
}
function sharedCollector(startTask?: string): TaobaoCollector {
  return new TaobaoCollector({ cdpUrl, ...(startTask === undefined ? {} : { startTask }),
    channel: 'chrome', timeoutMs: 30_000, settleMs: 1,
    maxFileBytes: 100_000, maxTotalBytes: 200_000, maxImagePixels: 100_000, maxAssets: 20, controlLeaseMs: 1000 }, transport)
}

describe('Taobao shared Chrome attachment', () => {
  beforeEach(() => { connect.mockReset(); ensureCdpBrowser.mockReset() })

  it('attaches to the shared Chrome, opens and closes only its own tabs, and never launches a private profile', async () => {
    const shared = sharedBrowser()
    connect.mockResolvedValue(shared)
    collector = sharedCollector()
    await collect()
    expect(connect).toHaveBeenCalledWith(cdpUrl, { timeout: 15_000 })
    expect(launch).not.toHaveBeenCalled()
    expect(ensureCdpBrowser).not.toHaveBeenCalled()
    expect(browser.context.newPage).toHaveBeenCalledOnce()
    expect(browser.page.setViewportSize).toHaveBeenCalledOnce()
    browser.page.close.mockImplementationOnce(async () => { browser.page.isClosed.mockReturnValue(true); throw new Error('tab already gone') })
    shared.close.mockRejectedValueOnce(new Error('shared Chrome already gone'))
    await collector.close()
    expect(browser.page.close).toHaveBeenCalled()
    expect(shared.close).toHaveBeenCalledOnce()
    expect(browser.context.close).not.toHaveBeenCalled()
  })

  it('applies the network policy and dialog dismissal to each owned tab, never to the shared context', async () => {
    connect.mockResolvedValue(sharedBrowser())
    collector = sharedCollector()
    await collect()
    const entry = browser.route({ url: 'https://img.alicdn.com/owned.png' })
    await browser.pageRoute()?.(entry)
    expect(transport).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://img.alicdn.com/owned.png' }))
    expect(entry.fulfill).toHaveBeenCalledOnce()
    const socket = { close: vi.fn(async () => { throw new Error('socket already closed') }) }
    browser.pageSocket()?.(socket)
    expect(socket.close).toHaveBeenCalledOnce()
    const dismiss = vi.fn(async () => { throw new Error('dialog already gone') })
    browser.dialog()?.({ dismiss })
    expect(dismiss).toHaveBeenCalledOnce()
    expect(browser.context.route).not.toHaveBeenCalled()
    expect(browser.context.routeWebSocket).not.toHaveBeenCalled()
  })

  it('opens a fresh login tab after closing and resets its state when shared Chrome disconnects', async () => {
    const shared = sharedBrowser()
    connect.mockResolvedValue(shared)
    collector = sharedCollector()
    const first = await collector.beginLogin()
    await collector.endLogin(first.controlId)
    const second = await collector.beginLogin()
    expect(browser.context.newPage).toHaveBeenCalledTimes(2)
    expect(browser.page.goto).toHaveBeenLastCalledWith(expect.stringContaining('login.taobao.com'), expect.any(Object))
    shared.disconnect()
    await collector.endLogin(second.controlId)
    await collect()
    expect(connect).toHaveBeenCalledTimes(2)
    await collector.close()
    expect(shared.close).toHaveBeenCalledOnce()
  })

  it('fails closed when the shared Chrome exposes no default context', async () => {
    const shared = sharedBrowser([])
    shared.close.mockRejectedValueOnce(new Error('already closed'))
    connect.mockResolvedValue(shared)
    collector = sharedCollector()
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
    expect(shared.close).toHaveBeenCalledOnce()
    expect(launch).not.toHaveBeenCalled()
  })

  it('reports an unreachable shared Chrome as unavailable without falling back to a private profile', async () => {
    connect.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:9333'))
    collector = sharedCollector()
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
    expect(launch).not.toHaveBeenCalled()
    expect(ensureCdpBrowser).not.toHaveBeenCalled()
  })

  it('starts the shared Chrome through the configured task and retries the attachment', async () => {
    connect.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:9333')).mockResolvedValueOnce(sharedBrowser())
    ensureCdpBrowser.mockResolvedValueOnce('started')
    collector = sharedCollector('dsh-test-task')
    await collect()
    expect(ensureCdpBrowser).toHaveBeenCalledWith({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 30_000 }, expect.any(AbortSignal))
    expect(connect).toHaveBeenCalledTimes(2)
  })

  it('retries once when the helper reports CDP ready after the first attach failed', async () => {
    connect.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:9333')).mockResolvedValueOnce(sharedBrowser())
    ensureCdpBrowser.mockResolvedValueOnce('ready')
    collector = sharedCollector('dsh-test-task')
    await collect()
    expect(connect).toHaveBeenCalledTimes(2)
  })

  it('fails closed and logs the original error when the start task cannot bring CDP up', async () => {
    connect.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:9333'))
    ensureCdpBrowser.mockResolvedValueOnce('unavailable')
    const onError = vi.fn()
    collector = new TaobaoCollector({ cdpUrl, startTask: 'dsh-test-task', channel: 'chrome',
      timeoutMs: 30_000, settleMs: 1, maxFileBytes: 100_000, maxTotalBytes: 200_000, maxImagePixels: 100_000, maxAssets: 20,
      controlLeaseMs: 1000, onError }, transport)
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
    expect(connect).toHaveBeenCalledTimes(1)
    expect(ensureCdpBrowser).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenNthCalledWith(1, expect.objectContaining({ message: 'connect ECONNREFUSED 127.0.0.1:9333' }))
  })

  it('fails closed when the start helper itself rejects', async () => {
    connect.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:9333'))
    ensureCdpBrowser.mockRejectedValueOnce(new Error('schtasks failed'))
    collector = sharedCollector('dsh-test-task')
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
    expect(connect).toHaveBeenCalledTimes(1)
  })

  it('fails closed and logs the retry when a successful start still cannot attach', async () => {
    connect.mockRejectedValueOnce(new Error('first')).mockRejectedValueOnce(new Error('second'))
    ensureCdpBrowser.mockResolvedValueOnce('started')
    const onError = vi.fn()
    collector = new TaobaoCollector({ cdpUrl, startTask: 'dsh-test-task', channel: 'chrome',
      timeoutMs: 30_000, settleMs: 1, maxFileBytes: 100_000, maxTotalBytes: 200_000, maxImagePixels: 100_000, maxAssets: 20,
      controlLeaseMs: 1000, onError }, transport)
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
    expect(connect).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenNthCalledWith(1, expect.objectContaining({ message: 'second' }))
  })

  it('reads account state and nickname from the shared cookies without navigating', async () => {
    connect.mockResolvedValue(sharedBrowser())
    collector = sharedCollector()
    const future = Date.now() / 1000 + 3600
    browser.context.cookies.mockResolvedValueOnce([])
    expect(await collector.account()).toEqual({ loggedIn: false })
    browser.context.cookies.mockResolvedValueOnce([{ name: 'unb', value: '1', expires: -1 }])
    expect(await collector.account()).toEqual({ loggedIn: true })
    browser.context.cookies.mockResolvedValueOnce([
      { name: 'unb', value: '1', expires: future }, { name: 'tracknick', value: '%E5%85%AC%E5%8F%B8\\u0041', expires: -1 },
    ])
    expect(await collector.account()).toEqual({ loggedIn: true, nick: '公司A' })
    browser.context.cookies.mockResolvedValueOnce([{ name: 'unb', value: '1', expires: -1 }, { name: '_nk_', value: '%E0%A4%A', expires: -1 }])
    expect(await collector.account()).toEqual({ loggedIn: true, nick: '%E0%A4%A' })
    browser.context.cookies.mockResolvedValueOnce([
      { name: 'unb', value: '', expires: -1 }, { name: 'cookie17', value: 'stale', expires: future - 7200 }, { name: 'tracknick', value: 'ghost', expires: future - 7200 },
    ])
    expect(await collector.account()).toEqual({ loggedIn: false })
    expect(browser.page.goto).not.toHaveBeenCalled()
  })

  it('signs out by clearing the shared cookies and keeps the shared Chrome running', async () => {
    const shared = sharedBrowser()
    connect.mockResolvedValue(shared)
    collector = sharedCollector()
    await collect()
    await collector.logout()
    expect(browser.context.clearCookies).toHaveBeenCalledOnce()
    expect(shared.close).toHaveBeenCalledOnce()
    expect(browser.context.close).not.toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
  })

  it('reads owned tabs after the active tab closes and closes previous owned tabs before the next product', async () => {
    connect.mockResolvedValue(sharedBrowser())
    collector = sharedCollector()
    await collect()
    browser.page.isClosed.mockReturnValue(true)
    const control = await collector.takeControl(report)
    await collector.releaseControl(report, control.controlId)
    browser.page.isClosed.mockReturnValue(false)
    browser.page.close.mockClear()
    await collect()
    expect(browser.page.close).toHaveBeenCalled()
  })
})

describe('Taobao login window and browser fallbacks', () => {
  it('maps a navigation timeout to a retryable timeout error', async () => {
    browser.page.goto.mockRejectedValueOnce(Object.assign(new Error('Timeout 30000ms exceeded'), { name: 'TimeoutError' }))
    await expect(collect()).rejects.toMatchObject({ code: 'timeout' })
  })

  it('requires a configured browser before any capture starts', async () => {
    collector = new TaobaoCollector({ channel: 'chrome', timeoutMs: 30_000, settleMs: 1, maxFileBytes: 100_000,
      maxTotalBytes: 200_000, maxImagePixels: 100_000, maxAssets: 20, controlLeaseMs: 1000 }, transport)
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
    expect(launch).not.toHaveBeenCalled()
  })

  it('refuses a login window while a report owns the browser', async () => {
    await collect()
    await expect(collector.beginLogin()).rejects.toMatchObject({ code: 'browser-busy' })
    expect(launch).toHaveBeenCalledOnce()
  })

  it('refuses a second login window while the first control lease is active', async () => {
    const first = await collector.beginLogin()
    await expect(collector.beginLogin()).rejects.toMatchObject({ code: 'browser-busy' })
    await collector.endLogin(first.controlId)
  })

  it('reports a login navigation that fails outside the collector as an operation failure and releases the lease', async () => {
    browser.page.goto.mockRejectedValueOnce(new Error('net::ERR_FAILED'))
    await expect(collector.beginLogin()).rejects.toMatchObject({ code: 'browser-operation' })
    const { controlId } = await collector.beginLogin()
    await collector.endLogin(controlId)
  })

  it('clears a failed login start so the browser can be used again', async () => {
    launch.mockRejectedValueOnce(new Error('launch failed'))
    await expect(collector.beginLogin()).rejects.toMatchObject({ code: 'browser-unavailable' })
    const { controlId } = await collector.beginLogin()
    await collector.endLogin(controlId)
    await collect()
    expect(launch).toHaveBeenCalledTimes(2)
  })

  it('reuses the open login tab after a release and ignores a stale control when closing', async () => {
    browser.context.pages.mockReturnValue([])
    await collect()
    await collector.release(report)
    const first = await collector.beginLogin()
    expect(browser.context.newPage).toHaveBeenCalledOnce()
    browser.page.close.mockImplementationOnce(async () => { browser.page.isClosed.mockReturnValue(true); throw new Error('tab already gone') })
    await collector.endLogin('stale-control' as ComplianceControlId)
    await collector.endLogin(first.controlId)
    await collector.endLogin(first.controlId)
  })
})

describe('Taobao private profile ownership', () => {
  it('refuses profile files and symlinked profiles without deleting their targets', async () => {
    await writeFile(profileDir, 'unrelated file')
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
    await rm(profileDir)
    await symlink(root, profileDir, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
  })
  it('retains an invalid marker and refuses account removal from an unmarked profile', async () => {
    await collect()
    await writeFile(join(profileDir, '.dsh-product-compliance-profile'), 'wrong owner')
    await expect(collector.logout()).rejects.toMatchObject({ code: 'browser-unavailable' })
    expect(await readFile(join(profileDir, '.dsh-product-compliance-profile'), 'utf8')).toBe('wrong owner')
  })
})

describe('Taobao teardown and bounded capture callbacks', () => {
  it('contains mouse failures during release', async () => {
    browser.context.pages.mockReturnValue([])
    await collect()
    const id = (await collector.takeControl(report)).controlId
    expect(() => collect()).toThrow('Another product')
    browser.page.mouse.up.mockRejectedValueOnce(new Error('released tab already closed'))
    await collector.releaseControl(report, id)
    browser.page.mouse.up.mockRejectedValueOnce(new Error('released tab already closed'))
    await collector.release(report)
  })
  it('drains an active rejected capture before shutting down', async () => {
    const entered = Promise.withResolvers<undefined>()
    const finish = Promise.withResolvers<undefined>()
    browser.page.goto.mockImplementationOnce(async () => { entered.resolve(undefined); await finish.promise; throw new Error('page closed') })
    const pending = collect().catch((error: unknown) => error)
    await entered.promise
    const closing = collector.close()
    finish.resolve(undefined)
    await closing
    expect(await pending).toMatchObject({ code: 'browser-operation' })
    expect(browser.context.close).toHaveBeenCalledOnce()
  })
  it('drains a rejected context launch and a failed sign-out without leaking errors', async () => {
    launch.mockRejectedValueOnce(new Error('browser launch failed'))
    const pending = collect().catch((error: unknown) => error)
    await collector.close()
    expect(await pending).toMatchObject({ code: 'browser-unavailable' })
    collector = new TaobaoCollector(settings, transport)
    await collect()
    await writeFile(join(profileDir, '.dsh-product-compliance-profile'), 'invalid marker')
    const signingOut = collector.logout()
    const rejecting = expect(signingOut).rejects.toMatchObject({ code: 'browser-unavailable' })
    await collector.close()
    await rejecting
  })
  it('awaits an aborted page close even when that close is already rejected', async () => {
    browser.context.pages.mockReturnValue([])
    browser.page.close.mockRejectedValueOnce(new Error('page was already closed'))
    const controller = new AbortController()
    browser.page.goto.mockImplementationOnce(async () => { controller.abort(); throw new Error('cancelled navigation') })
    await expect(collect(source, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('rejects later downloads when the exact transfer budget has been consumed', async () => {
    await collector.close()
    collector = new TaobaoCollector({ ...settings, maxTotalBytes: 2 }, transport)
    browser.setDom({ ...emptyDom, main: ['a', 'b'].map(name => ({ url: 'https://img.alicdn.com/' + name, label: '' })) })
    transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'image/png' }, body: new Uint8Array(2) })
    const result = await collect()
    expect(transport).toHaveBeenCalledOnce()
    expect(result.assets.filter(x => x.kind === 'unsupported')).toHaveLength(2)
    expect(result.assets[1]?.unavailableReason).toContain('下载限制')
  })
  it('stops caching additional image and metadata responses at the material limit', async () => {
    await collector.close()
    collector = new TaobaoCollector({ ...settings, maxAssets: 1 }, transport)
    transport.mockImplementation(async input => input.url.endsWith('.png') ? reply('png', 'image/png') : reply('{}', 'application/json'))
    browser.page.goto.mockImplementationOnce(async () => {
      await browser.send({ url: 'https://img.alicdn.com/a.png' })
      await browser.send({ url: 'https://img.alicdn.com/b.png' })
      await browser.send({ url: 'https://h5api.m.taobao.com/detail' })
      await browser.send({ url: 'https://h5api.m.taobao.com/detail-two' })
    })
    await collect()
    expect(transport).toHaveBeenCalledTimes(4)
  })
})

it('caches image responses for the active page task only', async () => {
  const imageUrl = 'https://img.alicdn.com/a.png'
  const body = new Uint8Array([7, 8, 9])
  transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'image/png' }, body })
  const seen = await collector.withPage(report, new AbortController().signal, input => new URL(input), async () => {
    await browser.send({ url: imageUrl })
    return collector.pageImages().get(imageUrl)
  }, settings.timeoutMs)
  expect(seen).toEqual({ body, mediaType: 'image/png' })
  expect(collector.pageImages().get(imageUrl)).toBeUndefined()
})

it('aborts and drains a page task before releasing its report', async () => {
  const entered = Promise.withResolvers<AbortSignal>()
  const finishing = Promise.withResolvers<undefined>()
  const closeFinished = Promise.withResolvers<undefined>()
  browser.page.close.mockImplementationOnce(async () => { await closeFinished.promise })
  const pending = collector.withPage(report, new AbortController().signal, input => new URL(input), async (_page, taskSignal) => {
    entered.resolve(taskSignal)
    await new Promise<void>((resolve) => { taskSignal.addEventListener('abort', () => { resolve() }, { once: true }) })
    await finishing.promise
    taskSignal.throwIfAborted()
  }, settings.timeoutMs).catch((error: unknown) => error)
  try {
    const taskSignal = await entered.promise
    expect(taskSignal).toBeInstanceOf(AbortSignal)
    let released = false
    const release = collector.release(report).then(() => { released = true })
    expect(taskSignal.aborted).toBe(true)
    await Promise.resolve()
    expect(released).toBe(false)
    finishing.resolve(undefined)
    await Promise.resolve()
    expect(released).toBe(false)
    closeFinished.resolve(undefined)
    await release
    expect(await pending).toMatchObject({ name: 'AbortError' })
  } finally {
    finishing.resolve(undefined)
    closeFinished.resolve(undefined)
    await collector.release(report)
    await pending
  }
})

it('reports the page task deadline when the task observes cancellation', async () => {
  const pending = collector.withPage(report, new AbortController().signal, input => new URL(input), async (_page, taskSignal) => {
    await new Promise<void>((resolve) => { taskSignal.addEventListener('abort', () => { resolve() }, { once: true }) })
    taskSignal.throwIfAborted()
  }, 20)
  await expect(pending).rejects.toMatchObject({ code: 'timeout' })
})

it('does not return a page result after its deadline expired', async () => {
  const pending = collector.withPage(report, new AbortController().signal, input => new URL(input), async (_page, taskSignal) => {
    await new Promise<void>((resolve) => { taskSignal.addEventListener('abort', () => { resolve() }, { once: true }) })
    return 'late result'
  }, 20)
  await expect(pending).rejects.toMatchObject({ code: 'timeout' })
})

it('waits for a late browser context and closes it after cancellation', async () => {
  const entered = Promise.withResolvers<undefined>()
  const launched = Promise.withResolvers<typeof browser.context>()
  launch.mockImplementationOnce(async () => { entered.resolve(undefined); return await launched.promise })
  const controller = new AbortController()
  const task = vi.fn(async () => 'unexpected')
  const pending = collector.withPage(report, controller.signal, input => new URL(input), task, settings.timeoutMs)
    .catch((error: unknown) => error)
  try {
    await entered.promise
    controller.abort()
    const closing = collector.close()
    launched.resolve(browser.context)
    expect(await pending).toMatchObject({ name: 'AbortError' })
    await closing
    expect(task).not.toHaveBeenCalled()
    expect(browser.context.newPage).not.toHaveBeenCalled()
    expect(browser.context.close).toHaveBeenCalledOnce()
  } finally {
    launched.resolve(browser.context)
    await collector.close()
    await pending
  }
})

it('closes a page acquired after release before allowing another report', async () => {
  const entered = Promise.withResolvers<undefined>()
  const opened = Promise.withResolvers<typeof browser.page>()
  browser.context.newPage.mockImplementationOnce(async () => { entered.resolve(undefined); return await opened.promise })
  const task = vi.fn(async () => 'unexpected')
  const pending = collector.withPage(report, new AbortController().signal, input => new URL(input), task, settings.timeoutMs)
    .catch((error: unknown) => error)
  try {
    await entered.promise
    const releasing = collector.release(report)
    opened.resolve(browser.page)
    await releasing
    expect(await pending).toMatchObject({ name: 'AbortError' })
    expect(task).not.toHaveBeenCalled()
    expect(browser.page.close).toHaveBeenCalledOnce()
    let next: Promise<string> | undefined
    await vi.waitFor(() => {
      next = collector.withPage('next' as ComplianceReportId, new AbortController().signal,
        input => new URL(input), async () => 'ok', settings.timeoutMs)
    })
    expect(await next).toBe('ok')
  } finally {
    opened.resolve(browser.page)
    await pending
  }
})

it('cancels while browser initialization is pending and quarantines the late context', async () => {
  const entered = Promise.withResolvers<undefined>()
  const launched = Promise.withResolvers<typeof browser.context>()
  launch.mockImplementationOnce(async () => { entered.resolve(undefined); return await launched.promise })
  const controller = new AbortController()
  const task = vi.fn(async () => 'unexpected')
  const pending = collector.withPage(report, controller.signal, input => new URL(input), task, settings.timeoutMs)
    .catch((error: unknown) => error)
  try {
    await entered.promise
    controller.abort()
    const result = await beforeDeadline(pending)
    expect(result).toMatchObject({ name: 'AbortError' })
    await collector.release(report)
    expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
      input => new URL(input), task, settings.timeoutMs)).toThrow('Another product')
    const closing = collector.close()
    launched.resolve(browser.context)
    await closing
    expect(task).not.toHaveBeenCalled()
    expect(browser.context.close).toHaveBeenCalledOnce()
  } finally {
    launched.resolve(browser.context)
    await pending
    await collector.close()
  }
})

it('cancels while a shared browser page is pending and closes only the late page', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  const entered = Promise.withResolvers<undefined>()
  const opened = Promise.withResolvers<typeof browser.page>()
  const closingPage = Promise.withResolvers<undefined>()
  const pageClosed = Promise.withResolvers<undefined>()
  browser.context.newPage.mockImplementationOnce(async () => { entered.resolve(undefined); return await opened.promise })
  browser.page.close.mockImplementationOnce(async () => { closingPage.resolve(undefined); await pageClosed.promise })
  const controller = new AbortController()
  const task = vi.fn(async () => 'unexpected')
  const pending = collector.withPage(report, controller.signal, input => new URL(input), task, settings.timeoutMs)
    .catch((error: unknown) => error)
  try {
    await entered.promise
    controller.abort()
    const result = await beforeDeadline(pending)
    expect(result).toMatchObject({ name: 'AbortError' })
    await collector.release(report)
    expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
      input => new URL(input), task, settings.timeoutMs)).toThrow('Another product')
    opened.resolve(browser.page)
    await closingPage.promise
    expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
      input => new URL(input), task, settings.timeoutMs)).toThrow('Another product')
    pageClosed.resolve(undefined)
    await collector.close()
    expect(task).not.toHaveBeenCalled()
    expect(browser.page.close).toHaveBeenCalledOnce()
    expect(browser.context.close).not.toHaveBeenCalled()
    expect(shared.close).toHaveBeenCalledOnce()
  } finally {
    opened.resolve(browser.page)
    pageClosed.resolve(undefined)
    await pending
    await collector.close()
  }
})

it('closes a late shared page when its setup rejects after cancellation', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  const entered = Promise.withResolvers<undefined>()
  const setup = Promise.withResolvers<undefined>()
  const closed = Promise.withResolvers<undefined>()
  browser.page.setViewportSize.mockImplementationOnce(async () => { entered.resolve(undefined); await setup.promise })
  browser.page.close.mockImplementationOnce(async () => { closed.resolve(undefined) })
  const controller = new AbortController()
  const pending = collector.withPage(report, controller.signal, input => new URL(input), async () => 'unexpected', settings.timeoutMs)
    .catch((error: unknown) => error)
  try {
    await entered.promise
    controller.abort()
    expect(await pending).toMatchObject({ name: 'AbortError' })
    await collector.release(report)
    setup.reject(new Error('late setup failed'))
    const result = await beforeDeadline(closed.promise.then(() => 'closed'))
    expect(result).toBe('closed')
    await collector.close()
    expect(browser.context.close).not.toHaveBeenCalled()
  } finally {
    setup.reject(new Error('late setup failed'))
    await pending
    await collector.close()
  }
})

it('does not initialize a browser for an already-cancelled page task', async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(collector.withPage(report, controller.signal, input => new URL(input), async () => 'unexpected', settings.timeoutMs))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(launch).not.toHaveBeenCalled()
})

it('recovers after an abandoned context initialization fails', async () => {
  const entered = Promise.withResolvers<undefined>()
  const launched = Promise.withResolvers<typeof browser.context>()
  launch.mockImplementationOnce(async () => { entered.resolve(undefined); return await launched.promise })
  const controller = new AbortController()
  const pending = collector.withPage(report, controller.signal, input => new URL(input), async () => 'unexpected', settings.timeoutMs)
    .catch((error: unknown) => error)
  try {
    await entered.promise
    controller.abort()
    expect(await pending).toMatchObject({ name: 'AbortError' })
    await collector.release(report)
    launched.reject(new Error('late initialization failed'))
    let next: Promise<string> | undefined
    await vi.waitFor(() => {
      next = collector.withPage('next' as ComplianceReportId, new AbortController().signal,
        input => new URL(input), async () => 'ok', settings.timeoutMs)
    })
    expect(await next).toBe('ok')
  } finally {
    launched.reject(new Error('late initialization failed'))
    await pending
  }
})

it('refuses a new report when a late page could not be closed', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  const logged = Promise.withResolvers<undefined>()
  collector = new TaobaoCollector({ ...settings, cdpUrl, onError: () => { logged.resolve(undefined) } }, transport)
  const entered = Promise.withResolvers<undefined>()
  const opened = Promise.withResolvers<typeof browser.page>()
  browser.context.newPage.mockImplementationOnce(async () => { entered.resolve(undefined); return await opened.promise })
  browser.page.close.mockRejectedValueOnce(new Error('cannot close late page'))
  const controller = new AbortController()
  const pending = collector.withPage(report, controller.signal, input => new URL(input), async () => 'unexpected', settings.timeoutMs)
    .catch((error: unknown) => error)
  try {
    await entered.promise
    controller.abort()
    expect(await beforeDeadline(pending)).toMatchObject({ name: 'AbortError' })
    await collector.release(report)
    opened.resolve(browser.page)
    await logged.promise
    expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
      input => new URL(input), async () => 'unexpected', settings.timeoutMs)).toThrow('Another product')
    await collector.close()
    expect(browser.page.close).toHaveBeenCalledTimes(2)
    expect(browser.context.close).not.toHaveBeenCalled()
  } finally {
    opened.resolve(browser.page)
    await pending
    await collector.close()
  }
})

it('fails a completed shared-page task and blocks reuse when its page cannot close', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  const error = new Error('shared page close failed')
  const onError = vi.fn()
  collector = new TaobaoCollector({ ...settings, cdpUrl, onError }, transport)
  browser.page.close.mockRejectedValueOnce(error)
  await expect(collector.withPage(report, new AbortController().signal, input => new URL(input), async () => 'ok', settings.timeoutMs))
    .rejects.toMatchObject({ code: 'browser-operation' })
  expect(onError).toHaveBeenCalledWith(error)
  await collector.release(report)
  expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
    input => new URL(input), async () => 'unexpected', settings.timeoutMs)).toThrow('Another product')
  await collector.close()
  expect(browser.context.close).not.toHaveBeenCalled()
})

it('blocks reuse after cancellation when closing the shared page fails', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  const error = new Error('cancelled page close failed')
  const onError = vi.fn()
  collector = new TaobaoCollector({ ...settings, cdpUrl, onError }, transport)
  const entered = Promise.withResolvers<undefined>()
  const controller = new AbortController()
  browser.page.close.mockRejectedValueOnce(error)
  const pending = collector.withPage(report, controller.signal, input => new URL(input), async (_page, signal) => {
    entered.resolve(undefined)
    await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
    signal.throwIfAborted()
  }, settings.timeoutMs)
  await entered.promise
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(onError).toHaveBeenCalledWith(error)
  await collector.release(report)
  expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
    input => new URL(input), async () => 'unexpected', settings.timeoutMs)).toThrow('Another product')
  await collector.close()
  expect(browser.context.close).not.toHaveBeenCalled()
})

it('keeps shared browser isolation when logout cannot close an owned page, then permits retry', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  const onError = vi.fn()
  collector = new TaobaoCollector({ ...settings, cdpUrl, onError }, transport)
  browser.page.close.mockRejectedValueOnce(new Error('initial close failed')).mockRejectedValueOnce(new Error('logout close failed'))
  await expect(collector.withPage(report, new AbortController().signal, input => new URL(input), async () => 'ok', settings.timeoutMs))
    .rejects.toMatchObject({ code: 'browser-operation' })
  await collector.release(report)
  await expect(collector.logout()).rejects.toMatchObject({ code: 'browser-operation' })
  expect(shared.close).not.toHaveBeenCalled()
  expect(browser.context.close).not.toHaveBeenCalled()
  expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
    input => new URL(input), async () => 'unexpected', settings.timeoutMs)).toThrow('Another product')
  await collector.logout()
  expect(shared.close).toHaveBeenCalledOnce()
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'logout close failed' }))
})

it('blocks reuse when a login page remains open after closing the login window', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  const control = await collector.beginLogin()
  browser.page.close.mockRejectedValueOnce(new Error('login page remains open'))
  await expect(collector.endLogin(control.controlId)).rejects.toMatchObject({ code: 'browser-operation' })
  expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
    input => new URL(input), async () => 'unexpected', settings.timeoutMs)).toThrow('Another product')
  await collector.close()
  expect(browser.context.close).not.toHaveBeenCalled()
})

it('blocks a Taobao capture when the previous owned page cannot close', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  await collect()
  browser.page.close.mockRejectedValueOnce(new Error('previous page remains open'))
  await expect(collect()).rejects.toMatchObject({ code: 'browser-operation' })
  await collector.release(report)
  expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
    input => new URL(input), async () => 'unexpected', settings.timeoutMs)).toThrow('Another product')
  await collector.close()
  expect(browser.context.close).not.toHaveBeenCalled()
})

it('keeps the browser busy until the login page finishes closing', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  const control = await collector.beginLogin()
  const started = Promise.withResolvers<undefined>()
  const finished = Promise.withResolvers<undefined>()
  browser.page.close.mockImplementationOnce(async () => { started.resolve(undefined); await finished.promise })
  const ending = collector.endLogin(control.controlId)
  let unexpected: Promise<string> | undefined
  try {
    await started.promise
    expect(() => {
      unexpected = collector.withPage('next' as ComplianceReportId, new AbortController().signal,
        input => new URL(input), async () => 'unexpected', settings.timeoutMs)
    }).toThrow('Another product')
    await expect(collector.beginLogin()).rejects.toMatchObject({ code: 'browser-busy' })
    finished.resolve(undefined)
    await ending
    expect(await collector.withPage('next' as ComplianceReportId, new AbortController().signal,
      input => new URL(input), async () => 'ok', settings.timeoutMs)).toBe('ok')
  } finally {
    finished.resolve(undefined)
    await ending.catch(() => undefined)
    await unexpected?.catch(() => undefined)
  }
})

it('waits for a pending login page before disconnecting shared Chrome on logout', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  const entered = Promise.withResolvers<undefined>()
  const opened = Promise.withResolvers<typeof browser.page>()
  browser.context.newPage.mockImplementationOnce(async () => { entered.resolve(undefined); return await opened.promise })
  const beginning = collector.beginLogin().catch((error: unknown) => error)
  try {
    await entered.promise
    const loggingOut = collector.logout()
    const early = await Promise.race([loggingOut.then(() => 'closed'),
      new Promise<'waiting'>((resolve) => { setTimeout(() => { resolve('waiting') }, 100) })])
    expect(early).toBe('waiting')
    expect(shared.close).not.toHaveBeenCalled()
    opened.resolve(browser.page)
    await beginning
    await loggingOut
    expect(browser.page.close).toHaveBeenCalled()
    expect(browser.context.close).not.toHaveBeenCalled()
    expect(shared.close).toHaveBeenCalledOnce()
  } finally {
    opened.resolve(browser.page)
    await beginning
  }
})

it('blocks reuse when a private browser context fails to close during logout', async () => {
  const error = new Error('private context remains open')
  const onError = vi.fn()
  collector = new TaobaoCollector({ ...settings, onError }, transport)
  await collect()
  await collector.release(report)
  browser.context.close.mockRejectedValueOnce(error)
  await expect(collector.logout()).rejects.toMatchObject({ code: 'browser-operation' })
  expect(onError).toHaveBeenCalledWith(error)
  expect(() => collector.withPage('next' as ComplianceReportId, new AbortController().signal,
    input => new URL(input), async () => 'unexpected', settings.timeoutMs)).toThrow('Another product')
  await collector.logout()
  expect(await collector.withPage('next' as ComplianceReportId, new AbortController().signal,
    input => new URL(input), async () => 'ok', settings.timeoutMs)).toBe('ok')
})

it('closes an owned login page to interrupt navigation before collector shutdown', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  const entered = Promise.withResolvers<undefined>()
  const navigation = Promise.withResolvers<undefined>()
  browser.page.goto.mockImplementationOnce(async () => { entered.resolve(undefined); await navigation.promise; throw new Error('page closed') })
  browser.page.close.mockImplementationOnce(async () => { navigation.resolve(undefined) })
  const opening = collector.beginLogin().catch((error: unknown) => error)
  try {
    await entered.promise
    const closing = collector.close()
    expect(await beforeDeadline(closing)).not.toBe('not-settled')
    expect(browser.page.close).toHaveBeenCalled()
    expect(await opening).toMatchObject({ code: 'browser-operation' })
    expect(browser.context.close).not.toHaveBeenCalled()
  } finally {
    navigation.resolve(undefined)
    await opening
    await collector.close().catch(() => undefined)
  }
})

it('closes the login page to unblock in-flight control before collector shutdown', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  const control = await collector.beginLogin()
  const entered = Promise.withResolvers<undefined>()
  const motion = Promise.withResolvers<undefined>()
  browser.page.mouse.move.mockImplementationOnce(async () => { entered.resolve(undefined); await motion.promise; throw new Error('page closed') })
  browser.page.close.mockImplementationOnce(async () => { motion.resolve(undefined) })
  const moving = collector.input('taobao-login' as ComplianceReportId, control.controlId, { kind: 'move', x: 1, y: 1 })
    .catch((error: unknown) => error)
  try {
    await entered.promise
    const ending = collector.endLogin(control.controlId).catch((error: unknown) => error)
    const closing = collector.close()
    expect(await beforeDeadline(closing)).not.toBe('not-settled')
    await moving
    await ending
    expect(browser.page.close).toHaveBeenCalled()
    expect(browser.context.close).not.toHaveBeenCalled()
  } finally {
    motion.resolve(undefined)
    await moving
    await collector.close().catch(() => undefined)
  }
})

it('clears shared cookies after pending login navigation has stopped', async () => {
  const shared = sharedBrowser()
  connect.mockResolvedValue(shared)
  collector = sharedCollector()
  const entered = Promise.withResolvers<undefined>()
  const navigation = Promise.withResolvers<undefined>()
  const events: string[] = []
  browser.page.goto.mockImplementationOnce(async () => { entered.resolve(undefined); await navigation.promise; events.push('navigation'); throw new Error('page closed') })
  browser.page.close.mockImplementationOnce(async () => { navigation.resolve(undefined) })
  browser.context.clearCookies.mockImplementationOnce(async () => { events.push('clear') })
  const opening = collector.beginLogin().catch((error: unknown) => error)
  try {
    await entered.promise
    const logout = collector.logout()
    expect(await beforeDeadline(logout)).not.toBe('not-settled')
    await opening
    expect(events).toEqual(['navigation', 'clear'])
    expect(browser.context.close).not.toHaveBeenCalled()
  } finally {
    navigation.resolve(undefined)
    await opening
  }
})

it('awaits a rejected navigation when its report is released', async () => {
  const entered = Promise.withResolvers<undefined>()
  const finish = Promise.withResolvers<undefined>()
  browser.page.goto.mockImplementationOnce(async () => { entered.resolve(undefined); await finish.promise; throw new Error('released navigation') })
  const pending = collect().catch((error: unknown) => error)
  await entered.promise
  const release = collector.release(report)
  finish.resolve(undefined)
  await release
  expect(await pending).toMatchObject({ code: 'browser-operation' })
})

it('drains a browser launch that fails while human control is opening', async () => {
  launch.mockRejectedValueOnce(new Error('initial launch unavailable'))
  await expect(collect()).rejects.toMatchObject({ code: 'browser-unavailable' })
  const entered = Promise.withResolvers<undefined>()
  const context = Promise.withResolvers<never>()
  launch.mockImplementationOnce(async () => { entered.resolve(undefined); return context.promise })
  const taking = collector.takeControl(report)
  const rejected = expect(taking).rejects.toMatchObject({ code: 'browser-unavailable' })
  await entered.promise
  const closing = collector.close()
  context.reject(new Error('launch interrupted'))
  await Promise.all([rejected, closing])
})
