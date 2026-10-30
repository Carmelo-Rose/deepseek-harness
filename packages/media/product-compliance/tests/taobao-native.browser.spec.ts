/** Real CONNECT/TLS and Chrome fixtures replace only external DNS and the upstream TCP destination. */
import { createHash, X509Certificate } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { createServer, type Server } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { connect as connectTls, TLSSocket } from 'node:tls'
import { gzipSync } from 'node:zlib'
import sharp from 'sharp'
import { chromium, type BrowserContext } from 'playwright-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { ComplianceReportId } from '../src/types.ts'
import { TaobaoCollector, type TaobaoCollectorOptions } from '../src/taobao.ts'
import { TaobaoTunnel, taobaoTunnelIdentity } from '../src/taobao-tunnel.ts'
import { bootCompliance } from './fixtures/composition.ts'

const network = vi.hoisted(() => ({
  originPort: 0, answers: [{ address: '8.8.8.8', family: 4 }],
  targets: [] as Array<{ host: string | undefined; port: number }>,
}))
vi.mock('node:dns/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:dns/promises')>(), lookup: async () => network.answers,
}))
vi.mock('node:net', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:net')>()
  return { ...real, connect: (options: import('node:net').TcpNetConnectOpts) => {
    options.lookup?.(options.host ?? '', { all: true }, (error, addresses) => {
      if (error !== null) throw error
      network.targets.push({ host: typeof addresses === 'string' ? addresses : addresses[0]?.address, port: options.port })
    })
    return real.connect({ ...options, host: '127.0.0.1', port: network.originPort })
  } }
})

const executable = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
].find(path => existsSync(path))
const cleanup: Array<() => Promise<void>> = []
let root: string
let origin: Server
let tunnel: TaobaoTunnel
let endpoint: string
let requests: Array<{ url: string; cookie: string; sni: string | false | null | undefined }>
let compressed = false
const reportId = 'native-fixture-report' as ComplianceReportId

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-taobao-native-'))
  cleanup.push(async () => { await rm(root, { recursive: true, force: true }) })
  requests = []
  network.targets = []
  network.answers = [{ address: '8.8.8.8', family: 4 }]
  compressed = false
  const image = await sharp({ create: { width: 32, height: 24, channels: 3, background: 'red' } }).png().toBuffer()
  origin = createServer({
    // Public test-only key and certificate; no production trust store is modified.
    key: await readFile(new URL('./fixtures/tls/key.pem', import.meta.url)),
    cert: await readFile(new URL('./fixtures/tls/cert.pem', import.meta.url)),
  }, (request, response) => {
    requests.push({ url: request.url ?? '', cookie: request.headers.cookie ?? '', sni: request.socket instanceof TLSSocket ? request.socket.servername : undefined })
    response.setHeader('connection', 'close')
    response.setHeader('access-control-allow-origin', '*')
    if (request.url === '/member/login.jhtml') {
      response.setHeader('set-cookie', 'unb=fixture; Domain=.taobao.com; Path=/; Secure; HttpOnly')
      response.end('<h1>登录测试页面</h1>')
    } else if (request.url?.includes('item.htm')) {
      response.setHeader('content-type', 'text/html;charset=utf-8')
      if (compressed) {
        response.setHeader('content-encoding', 'gzip')
        response.end(gzipSync('<h1>' + 'x'.repeat(20_000) + '</h1>'))
      } else response.end('<h1>名创优品 棉帽</h1><div class="mainPic"><img src="https://img.alicdn.com/main.png"></div><script>fetch("https://h5api.m.taobao.com/h5/mtop.taobao.detail.get/1.0/")</script>')
    } else if (request.url?.includes('mtop.taobao.detail.get')) {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ data: {
        item: { itemId: '123456', title: '名创优品 棉帽', images: ['https://img.alicdn.com/main.png'] },
        skuBase: { props: [{ name: '颜色', values: [{ name: '红色', image: 'https://img.alicdn.com/sku.png' }] }] },
        pcDescContent: '<p>纯棉详情</p><img src="https://img.alicdn.com/detail.png">',
      } }))
    } else if (request.url?.endsWith('.png')) {
      response.setHeader('content-type', 'image/png')
      response.end(image)
    } else response.writeHead(404).end()
  })
  const sockets = new Set<Duplex>()
  origin.on('connection', (socket) => { sockets.add(socket); socket.once('close', () => { sockets.delete(socket) }) })
  cleanup.push(async () => {
    const closed = new Promise<void>((resolve) => { origin.close(() => { resolve() }) })
    for (const socket of sockets) socket.destroy()
    await closed
  })
  await new Promise<void>((resolve, reject) => { origin.once('error', reject); origin.listen(0, '127.0.0.1', resolve) })
  const address = origin.address()
  if (address === null || typeof address === 'string') throw new Error('TLS fixture did not bind')
  network.originPort = address.port
  tunnel = new TaobaoTunnel({ timeoutMs: 30_000, maxConnections: 40, maxBytes: 2_000_000, allowFakeIp: false })
  cleanup.push(async () => { await tunnel.close() })
  endpoint = await tunnel.listen(0)
})
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

function settings(cdpUrl: string): TaobaoCollectorOptions {
  return { cdpUrl, tunnelUrl: endpoint, channel: 'chrome', timeoutMs: 10_000, settleMs: 1000,
    maxFileBytes: 100_000, maxTotalBytes: 1_000_000, maxImagePixels: 100_000, maxAssets: 40, controlLeaseMs: 10_000 }
}

async function openChrome(proxy = true, httpOnly = false): Promise<{ context: BrowserContext; cdpUrl: string }> {
  const profile = join(root, proxy ? 'proxied' : 'direct')
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, ...(executable === undefined ? {} : { executablePath: executable }),
    ...(proxy ? { proxy: { server: endpoint, bypass: '<-loopback>' } } : {}),
    args: ['--remote-debugging-port=0', '--ignore-certificate-errors', ...httpOnly ? [`--proxy-server=http=${new URL(endpoint).host}`] : []],
  })
  cleanup.push(async () => { await context.close() })
  const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')
  return { context, cdpUrl: `http://127.0.0.1:${port}` }
}

it('pins the upstream address and passes the origin TLS certificate through unchanged', async () => {
  const proxy = new URL(endpoint)
  const socket = await new Promise<Duplex>((resolve, reject) => {
    const request = httpRequest({ hostname: proxy.hostname, port: proxy.port, method: 'CONNECT', path: 'item.taobao.com:443' })
    request.on('connect', (_response, connection) => { resolve(connection) })
    request.on('error', reject)
    request.end()
  })
  cleanup.push(async () => { socket.destroy() })
  const tls = connectTls({ socket, servername: 'item.taobao.com', rejectUnauthorized: false })
  cleanup.push(async () => { tls.destroy() })
  await new Promise<void>((resolve, reject) => { tls.once('secureConnect', resolve); tls.once('error', reject) })
  const certificate = new X509Certificate(await readFile(new URL('./fixtures/tls/cert.pem', import.meta.url)))
  expect(createHash('sha256').update(tls.getPeerCertificate().raw).digest('hex')).toBe(createHash('sha256').update(certificate.raw).digest('hex'))
  expect(network.targets).toEqual([{ host: '8.8.8.8', port: 443 }])
  const closed = new Promise<void>((resolve) => { socket.once('close', () => { resolve() }) })
  await tunnel.close()
  await closed
})

it.each(['127.0.0.1:443', 'item.taobao.com:80', 'taobao.com.evil.invalid:443'])('refuses CONNECT authority %s without an upstream connection', async (authority) => {
  const proxy = new URL(endpoint)
  await new Promise<void>((resolve) => {
    const request = httpRequest({ hostname: proxy.hostname, port: proxy.port, method: 'CONNECT', path: authority })
    request.on('connect', (_response, socket) => { socket.destroy(); resolve() })
    request.on('error', () => { resolve() })
    request.end()
  })
  expect(network.targets).toEqual([])
})

it('keeps a shared tunnel alive until its Loader-owned Host is disposed', async () => {
  const listen = vi.spyOn(TaobaoTunnel.prototype, 'listen')
  const ctx = await bootCompliance(root, { browserTunnelListenPort: 0 })
  cleanup.push(async () => { await ctx.fiber.dispose() })
  const owned = await listen.mock.results[0]?.value as string | undefined
  if (owned === undefined) throw new Error('Loader did not start the shared tunnel')
  expect(await taobaoTunnelIdentity(owned, 1000)).toMatch(/^[a-f0-9-]{36}$/u)
  await ctx.fiber.dispose()
  await expect(taobaoTunnelIdentity(owned, 1000)).rejects.toMatchObject({ code: 'browser-proxy' })
})

describe.skipIf(executable === undefined)('native Chrome through the shared tunnel', { timeout: 30_000 }, () => {
  it('uses the real Loader login path, keeps cookies, and captures all four product sections including image downloads', async () => {
    const chrome = await openChrome()
    await mkdir(join(root, 'consumer'))
    const ctx = await bootCompliance(join(root, 'consumer'), { browserCdpUrl: chrome.cdpUrl, browserTunnelUrl: endpoint })
    cleanup.push(async () => { await ctx.fiber.dispose() })
    const agent = (await ctx.agents.create({ sessionId: SessionId('native-login'), agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
    const login = await ctx.productCompliance.loginOpen(agent, {})
    expect(await ctx.productCompliance.account(agent, {})).toMatchObject({ state: 'logged-in' })
    await ctx.productCompliance.loginClose(agent, { controlId: login.controlId })
    const collector = new TaobaoCollector(settings(chrome.cdpUrl))
    cleanup.push(async () => { await collector.close() })
    const result = await collector.collect(reportId, 'https://item.taobao.com/item.htm?id=123456', {
      saveFile: async (data, name) => ({ attachmentId: `fixture-${name}` as import('@deepseek-ai/dsh-attachment/types').FileAttachmentRef['attachmentId'], name, bytes: data.byteLength }),
    }, new AbortController().signal)
    expect(result.name).toBe('名创优品 棉帽')
    expect(result.coverage.map(part => part.status)).toEqual(['complete', 'complete', 'complete', 'complete'])
    expect(result.assets.filter(asset => asset.kind === 'image')).toHaveLength(3)
    expect(requests.find(request => request.url.includes('item.htm'))?.cookie).toContain('unb=fixture')
    expect(requests.some(request => request.sni === 'item.taobao.com')).toBe(true)
    expect(requests.map(request => request.url)).toEqual(expect.arrayContaining(['/main.png', '/sku.png', '/detail.png']))
    await collector.close()
    expect(await chrome.context.cookies('https://www.taobao.com')).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'unb', value: 'fixture' })]))
  })

  it('rejects Chrome without the proxy before opening a product URL', async () => {
    const chrome = await openChrome(false)
    const collector = new TaobaoCollector(settings(chrome.cdpUrl))
    cleanup.push(async () => { await collector.close() })
    await expect(collector.beginLogin()).rejects.toMatchObject({ code: 'browser-proxy' })
    expect(requests).toEqual([])
  })

  it('refuses private DNS answers before the native TLS connection', async () => {
    const chrome = await openChrome()
    network.answers = [{ address: '127.0.0.1', family: 4 }]
    const collector = new TaobaoCollector(settings(chrome.cdpUrl))
    cleanup.push(async () => { await collector.close() })
    await expect(collector.beginLogin()).rejects.toMatchObject({ code: 'browser-operation' })
    expect(network.targets).toEqual([])
  })

  it('refuses a Chrome configuration that proxies HTTP but sends HTTPS directly', async () => {
    const chrome = await openChrome(false, true)
    const collector = new TaobaoCollector(settings(chrome.cdpUrl))
    cleanup.push(async () => { await collector.close() })
    await expect(collector.beginLogin()).rejects.toMatchObject({ code: 'browser-proxy' })
    expect(requests).toEqual([])
  })

  it('enforces the decoded response limit on compressed native HTML', async () => {
    const chrome = await openChrome()
    compressed = true
    const collector = new TaobaoCollector({ ...settings(chrome.cdpUrl), maxFileBytes: 1000 })
    cleanup.push(async () => { await collector.close() })
    await expect(collector.collect(reportId, 'https://item.taobao.com/item.htm?id=123456', {
      saveFile: async () => { throw new Error('Oversized HTML must not publish evidence') },
    }, new AbortController().signal)).rejects.toMatchObject({ code: 'browser-operation' })
  })
})
