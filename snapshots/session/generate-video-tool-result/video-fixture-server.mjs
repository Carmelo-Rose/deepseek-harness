/** Deterministic MiniMax H3-style loopback fixture for Loader composition tests. */
import { createServer } from 'node:http'

const MP4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])
let port = 0

/** Cordis plugin name. */
export const name = 'video-fixture-server'

/** Start the local vendor fixture on an OS-assigned port and close it with the plugin fiber. */
export async function apply(ctx) {
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/api/generate') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: 'loader-video-job', status: 'running' }))
      return
    }
    if (req.method === 'GET' && req.url === '/v1/api/result?id=loader-video-job') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        status: 'succeeded', results: [{ url: `http://127.0.0.1:${String(port)}/generated/video.mp4` }],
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
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('Video fixture server did not receive an Internet socket address'))
      } else {
        port = address.port
        resolve(undefined)
      }
    })
  })
  server.unref()
  ctx.effect(() => async () => {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve(undefined))
      server.closeAllConnections()
    })
  }, 'video-fixture-server')
}
