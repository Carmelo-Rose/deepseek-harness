/** Keep the submitted request open until the client cancels it. */
import { createServer } from 'node:http'

export const name = 'video-fixture-server'

/** Serve a submission that never returns a provider response. */
export function apply(ctx) {
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/api/generate') {
      req.resume()
      return
    }
    res.writeHead(404).end()
  })
  ctx.effect(async () => {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Video fixture did not receive an Internet socket address')
    server.unref()
    ctx.reflect.provide('videoResultFixture', { baseURL: `http://127.0.0.1:${String(address.port)}` })
    return () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve(undefined))
      server.closeAllConnections()
    })
  }, 'video-fixture-server')
}
