/** Anonymous vendor-catalog fixture; generation requests fail the fixture. */
import { createServer } from 'node:http'

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - snapshot Loader context.
 */
export function apply(ctx) {
  const server = createServer((request, response) => {
    if (request.url !== '/catalog') {
      response.writeHead(500).end('Generation must be rejected before vendor submission')
      return
    }
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ code: 0, data: { list: [{
      name: 'gpt-image-2.5', type: 'image', closeModel: true, maintenance: '维护中，模型正在修复',
    }] } }))
  })
  ctx.effect(async () => {
    await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    ctx.reflect.provide('grsaiCatalogFixture', { baseURL: `http://127.0.0.1:${String(address.port)}` })
    return () => new Promise((resolve, reject) => {
      server.close(error => { if (error) reject(error); else resolve() })
      server.closeAllConnections()
    })
  })
}
