/** Playwright fixture: deterministic PDD preview and local CONNECT handshake. */
import { request } from 'node:http'
import { createRequire } from 'node:module'
const sharp = createRequire(new URL('../../../packages/media/product-compliance/package.json', import.meta.url))('sharp')
const imageUrl = 'https://img.pddpic.com/fixture.png'
const previewUrl = 'https://mobile.yangkeduo.com/decoration_preview'
const image = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'white' } }).png().toBuffer()
function requestProxy(proxy, target, connect = false) {
  return new Promise((resolve, reject) => {
    const u = new URL(proxy)
    const r = request({ host: u.hostname, port: u.port, method: connect ? 'CONNECT' : 'GET', path: target })
    if (connect) r.on('connect', (_res, socket) => { socket.destroy(); resolve('') })
    else r.on('response', res => { let data = ''; res.setEncoding('utf8'); res.on('data', chunk => { data += chunk }); res.on('end', () => resolve(data)) })
    r.on('error', reject); r.end()
  })
}
function makeContext(proxy) {
  let paused
  let fulfilled
  let current = 'about:blank'
  let closed = false
  const cdp = {
    on(event, cb) { if (event === 'Fetch.requestPaused') paused = cb },
    async send(method) {
      if (method === 'Fetch.takeResponseBodyAsStream') return { stream: 'preview' }
      if (method === 'IO.read') return { data: image.toString('base64'), base64Encoded: true, eof: true }
      if (method === 'Fetch.fulfillRequest' || method === 'Fetch.failRequest') fulfilled?.()
      return {}
    },
  }
  async function warm(url) {
    if (!paused) throw new Error('CDP interception missing')
    const req = { url, method: 'GET' }
    paused({ requestId: 'preview', request: req })
    await new Promise(resolve => setImmediate(resolve))
    await new Promise(resolve => {
      fulfilled = resolve
      paused({ requestId: 'preview', request: req, responseStatusCode: 200, responseHeaders: [{ name: 'content-type', value: 'image/png' }] })
    })
  }
  const frame = {
    url: () => previewUrl, parentFrame: () => ({}),
    async evaluate(expression, urls) {
      if (typeof expression === 'string' && expression.includes('new Image()')) { for (const url of urls) await warm(url); return true }
      return { login: false, href: previewUrl, stopTop: null, viewTop: 0, viewBottom: 20, viewWidth: 20,
        images: [{ url: imageUrl, top: 0, bottom: 20, left: 0, width: 20 }], name: 'fixture' }
    },
  }
  const context = {
    newCDPSession: async () => cdp,
    newPage: async () => page,
    pages: () => closed ? [] : [page], close: async () => { await page.close() },
  }
  const closeListeners = []
  const page = {
    context: () => context, on: (event, listener) => { if (event === 'close') closeListeners.push(listener) },
    mouse: { up: async () => { if (closed) throw new Error('Page is closed') } },
    setViewportSize: async () => {}, isClosed: () => closed,
    close: async () => { if (!closed) { closed = true; for (const listener of closeListeners) listener() } }, url: () => current,
    goto: async url => {
      if (url.startsWith('http://dsh-taobao-tunnel.invalid/')) {
        const body = await requestProxy(proxy, url)
        return { status: () => 200, text: async () => body }
      }
      current = url; return null
    },
    evaluate: async (expression, url) => {
      if (typeof expression === 'function') { await requestProxy(proxy, `${new URL(url).hostname}:443`, true); return }
      return { merchantLogin: true, previewSrc: previewUrl }
    },
    waitForSelector: async () => ({}), frames: () => [frame],
  }
  return context
}
export const chromium = { launchPersistentContext: async (_path, options) => makeContext(options.proxy.server) }