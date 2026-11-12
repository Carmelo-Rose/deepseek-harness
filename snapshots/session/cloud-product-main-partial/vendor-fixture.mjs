/** External image vendor: one committed main image and one original failing three distinct tasks. */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// The Loader boots this scene from `lib/index.js` under `DSH_EXAMPLE_MODE=lib` and from
// `src/index.ts` otherwise, so the sink must be taken from the entry the plugin runs from.
const pipelineEntry = process.env.DSH_EXAMPLE_MODE === 'lib' ? 'lib/index.js' : 'src/index.ts'
const { setPipelineTimingSink } = await import(
  new URL(`../../../packages/media/product-pipeline/${pipelineEntry}`, import.meta.url).href
)

/**
 * Register a local vendor whose terminal failures exercise the product pipeline's retry budget.
 * @param {import('@deepseek-ai/cordis').Context} ctx - snapshot Loader context.
 */
export function apply(ctx) {
  ctx.effect(async () => {
    setPipelineTimingSink(() => {})
    const native = await readFile(join(process.cwd(), 'source', 'p1', '原图', 'blue.png'))
    let submissions = 0
    let origin = ''
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://fixture.invalid')
      if (request.method === 'POST' && url.pathname === '/chat/completions') {
        request.resume()
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ choices: [{ message: {
          content: '{"kind":"full","confidence":0.96,"reason":"完整商品"}',
        } }] }))
        return
      }
      if (request.method === 'POST' && url.pathname === '/v1/api/generate') {
        submissions += 1
        request.resume()
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ id: submissions === 1 ? 'blue-task' : 'yellow-task-' + String(submissions - 1) }))
        return
      }
      if (url.pathname === '/v1/api/result') {
        const id = url.searchParams.get('id')
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(id === 'blue-task'
          ? { id, status: 'succeeded', url: origin + '/blue.png' }
          : { id, status: 'failed', error: 'generate failed' }))
        return
      }
      if (url.pathname === '/blue.png') {
        response.writeHead(200, { 'content-type': 'image/png' })
        response.end(native)
        return
      }
      response.writeHead(500).end('Unexpected vendor request')
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Cloud vendor did not bind an Internet address')
    origin = `http://127.0.0.1:${String(address.port)}`
    const remove = ctx.reflect.provide('cloudProductVendor', { baseURL: origin })
    return async () => {
      setPipelineTimingSink(undefined)
      remove()
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
      if (submissions !== 4) throw new Error(`Expected one success and three failed submissions, received ${String(submissions)}`)
    }
  }, 'cloudProductVendor.http')
}
