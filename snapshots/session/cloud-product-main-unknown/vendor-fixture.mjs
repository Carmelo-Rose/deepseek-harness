/** Ark and ImageGeneration HTTP fixture for an unknown cloud submission outcome. */
import { createServer } from 'node:http'
import { setPipelineTimingSink } from '../../../packages/media/product-pipeline/src/timing.ts'

/**
 * Start on an OS-assigned port and retain only the external vendor behavior.
 * @param {import('@deepseek-ai/cordis').Context} ctx - snapshot Loader context.
 */
export function apply(ctx) {
  ctx.effect(async () => {
    setPipelineTimingSink(() => {})
    let submissions = 0
    const server = createServer((request, response) => {
      if (request.method === 'POST' && request.url === '/chat/completions') {
        request.resume()
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ choices: [{ message: {
          content: '{"kind":"full","confidence":0.96,"reason":"完整背面"}',
        } }] }))
        return
      }
      if (request.method === 'POST' && request.url === '/v1/api/generate') {
        submissions += 1
        request.resume()
        request.once('end', () => { request.socket.destroy() })
        return
      }
      response.writeHead(500).end('Unexpected poll, ComfyUI or Toolbox request')
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Cloud vendor did not bind an Internet address')
    const remove = ctx.reflect.provide('cloudProductVendor', { baseURL: `http://127.0.0.1:${String(address.port)}` })
    return async () => {
      setPipelineTimingSink(undefined)
      remove()
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
      if (submissions !== 1) throw new Error(`Expected one unknown submission, received ${String(submissions)}`)
    }
  }, 'cloudProductVendor.http')
}
