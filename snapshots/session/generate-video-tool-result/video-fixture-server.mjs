/** Deterministic MiniMax H3-style loopback fixture for Loader composition tests. */
import { createServer } from 'node:http'

const MP4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])

/** Cordis plugin name. */
export const name = 'video-fixture-server'

/** Serve a result that first returns the vendor's missing-task response. */
export function apply(ctx) {
  let baseURL
  let submitted = false
  let missing = true
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/api/generate') {
      if (submitted) {
        res.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'duplicate submission' }))
        return
      }
      submitted = true
      req.resume()
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: 'loader-video-job', status: 'running' }))
      return
    }
    if (req.method === 'GET' && req.url === '/v1/api/result?id=loader-video-job') {
      if (missing) {
        missing = false
        res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'result not exist, valid for 2 hours' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        status: 'succeeded', results: [{ url: `${baseURL}/generated/video.mp4` }],
      }))
      return
    }
    if (req.method === 'GET' && req.url === '/generated/video.mp4') {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(MP4.byteLength) })
      res.end(MP4)
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  ctx.effect(async () => {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Video fixture did not receive an Internet socket address')
    baseURL = `http://127.0.0.1:${String(address.port)}`
    server.unref()
    ctx.reflect.provide('videoResultFixture', { baseURL })
    return () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve(undefined))
      server.closeAllConnections()
    })
  }, 'video-fixture-server')
}
