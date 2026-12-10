/**
 * Local HTTP stand-in that records outgoing generation settings before
 * refusing the request, and serves the asynchronous layer stack in
 * foreground-first order.
 */

import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const name = 'image2-vendor-stub'

const background = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP89esXAwMDAA60AvChdriEAAAAAElFTkSuQmCC', 'base64')
const foreground = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGO4w8Dwn4GBgQEAC+QB3AurgmQAAAAASUVORK5CYII=', 'base64')

/** @type {{ path: string, imageCount: number, model?: string, imageSize?: string, background?: string, mimeType?: string }[]} */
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
    const address = server.address()
    if (process.env.DSH_IMAGE2_DISPATCH_CASE === 'layers' && address !== null && typeof address !== 'string') {
      if (request.method === 'GET' && request.url === '/v1/api/result?id=fixture-layer-task') {
        const base = `http://127.0.0.1:${address.port}`
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({
          status: 'succeeded',
          results: [{ url: `${base}/foreground.png` }, { url: `${base}/background.png` }],
        }))
        return
      }
      if (request.method === 'GET' && (request.url === '/foreground.png' || request.url === '/background.png')) {
        response.writeHead(200, { 'content-type': 'image/png' })
        response.end(request.url === '/foreground.png' ? foreground : background)
        return
      }
    }
    const chunks = []
    request.on('data', (chunk) => { chunks.push(chunk) })
    request.on('end', () => {
      /** @type {(typeof posts)[number]} */
      const post = { path: request.url ?? '', imageCount: -1 }
      const native = post.path.endsWith(':generateContent')
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        post.imageCount = Array.isArray(body.images) ? body.images.length : 0
        if (typeof body.model === 'string') post.model = body.model
        if (typeof body.imageSize === 'string') post.imageSize = body.imageSize
        if (native) {
          const parts = body.contents?.[0]?.parts
          const config = body.generationConfig?.imageConfig
          post.imageCount = Array.isArray(parts) ? parts.filter(part => part.inlineData || part.fileData).length : 0
          if (typeof config?.imageSize === 'string') post.imageSize = config.imageSize
          if (typeof config?.background === 'string') post.background = config.background
          if (typeof config?.imageOutputOptions?.mimeType === 'string') post.mimeType = config.imageOutputOptions.mimeType
        }
      } catch (error) {
        void error
      }
      posts.push(post)
      publish()
      if (process.env.DSH_IMAGE2_DISPATCH_CASE === 'layers' && request.method === 'POST' && request.url === '/v1/api/generate') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ id: 'fixture-layer-task', status: 'running' }))
        return
      }
      const message = 'local stub refuses vendor generation'
      response.writeHead(native ? 403 : 500, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: native ? { message } : message }))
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
