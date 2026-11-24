/**
 * Local HTTP stand-in for the image vendor. It records how many images each
 * generate POST carried, then returns HTTP 500. Nothing here is a generated
 * image, and no request is forwarded.
 */

import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const name = 'image2-vendor-stub'

/** @type {{ path: string, imageCount: number }[]} */
const posts = []

/** Replace the workspace observation. The snapshot compares these exact bytes. */
function publish() {
  writeFileSync(join(process.cwd(), 'vendor-posts.json'), `${JSON.stringify(posts)}\n`)
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 */
export function apply(ctx) {
  const server = createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => { chunks.push(chunk) })
    request.on('end', () => {
      let imageCount = -1
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        imageCount = Array.isArray(body.images) ? body.images.length : 0
      } catch (error) {
        void error
        imageCount = -1
      }
      posts.push({ path: request.url ?? '', imageCount })
      publish()
      response.writeHead(500, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: 'local stub refuses vendor generation' }))
    })
  })
  ctx.effect(async () => {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => { resolve(undefined) })
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('image2 vendor stub did not bind a port')
    ctx.provide('image2VendorStub', { baseURL: `http://127.0.0.1:${address.port}` })
    publish()
    return () => new Promise((resolve) => { server.close(() => { resolve(undefined) }) })
  })
}
