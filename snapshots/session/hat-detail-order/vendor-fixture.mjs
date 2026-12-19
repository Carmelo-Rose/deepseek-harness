/** Vendor HTTP fixture for automatic hat detail placement. */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { setPipelineTimingSink } from '../../../packages/media/product-pipeline/src/timing.ts'

const require = createRequire(new URL('../../../packages/media/product-pipeline/package.json', import.meta.url))
const sharp = require('sharp')

/**
 * Start ephemeral vendor HTTP for the recorded detail-page task.
 * @param {import('@deepseek-ai/cordis').Context} ctx - snapshot Loader context.
 */
export function apply(ctx) {
  ctx.effect(async () => {
    setPipelineTimingSink(() => {})
    const mask = await sharp({ create: { width: 80, height: 80, channels: 3, background: 'white' } }).png().toBuffer()
    const photo = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#999999' } }).jpeg().toBuffer()
    const server = createServer((request, response) => {
      const json = value => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(value))
      }
      if (request.url === '/chat/completions') {
        const chunks = []
        request.on('data', chunk => chunks.push(chunk))
        request.on('end', () => {
          void (async () => {
            const body = JSON.parse(Buffer.concat(chunks).toString())
            const imageUrl = body.messages[1].content[0].image_url.url
            const rgb = await sharp(Buffer.from(imageUrl.split(',')[1], 'base64')).resize(1, 1).raw().toBuffer()
            let part
            if (rgb[0] > 100) part = rgb[1] > 100 ? 'strap' : 'front'
            else if (rgb[1] > 100) part = 'crown'
            else part = 'brim'
            json({ choices: [{ message: { content: JSON.stringify({ part, confidence: 0.99 }) } }] })
          })().catch(error => { response.writeHead(500).end(String(error)) })
        })
        return
      }
      request.resume()
      if (request.url.startsWith('/files/raw')) return json({ file_id: 'fixture-file' })
      if (request.url === '/jobs') return json({ id: 'fixture-cutout' })
      if (request.url === '/jobs/fixture-cutout') return json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
      if (request.url === '/jobs/fixture-cutout/artifacts/mask.png') {
        response.writeHead(200, { 'content-type': 'image/png' }).end(mask)
        return
      }
      if (request.url === '/v1/api/generate') {
        return json({ url: `${baseURL}/photo.jpg` })
      }
      if (request.url === '/photo.jpg') {
        response.writeHead(200, { 'content-type': 'image/jpeg' }).end(photo)
        return
      }
      response.writeHead(500).end('Unexpected hat-detail vendor request')
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Hat detail fixture did not bind TCP')
    const baseURL = `http://127.0.0.1:${String(address.port)}`
    const remove = ctx.reflect.provide('hatDetailVendor', { baseURL })
    return async () => {
      setPipelineTimingSink(undefined)
      remove()
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
    }
  }, 'hatDetailVendor.http')
}
