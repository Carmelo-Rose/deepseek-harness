/** Vendor HTTP fixture for the three revised scarf detail pages. */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setPipelineTimingSink } from '../../../packages/media/product-pipeline/src/timing.ts'

const require = createRequire(new URL('../../../packages/media/product-pipeline/package.json', import.meta.url))
const sharp = require('sharp')

/**
 * Start a deterministic image vendor and reject incorrect product-reference crops.
 * @param {import('@deepseek-ai/cordis').Context} ctx - snapshot Loader context.
 */
export function apply(ctx) {
  ctx.effect(async () => {
    setPipelineTimingSink(() => {})
    const mask = await sharp({ create: { width: 80, height: 80, channels: 3, background: 'white' } }).png().toBuffer()
    const photo = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#df2222' } }).jpeg().toBuffer()
    const seen = new Set()
    const server = createServer((request, response) => {
      const json = value => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify(value))
      }
      if (request.url === '/v1/api/generate') {
        const chunks = []
        request.on('data', chunk => chunks.push(chunk))
        request.on('end', () => {
          void (async () => {
            const body = JSON.parse(Buffer.concat(chunks).toString())
            let slot
            if (body.prompt.includes('焦糖棕针织开衫')) slot = '01'
            else if (body.prompt.includes('雾霾蓝针织毛衣')) slot = '05'
            else if (body.prompt.includes('深蓝色圆领针织毛衣')) slot = '06'
            else slot = undefined
            if (slot === undefined || seen.has(slot) || body.images?.length !== 2) {
              throw new Error(`Unexpected scarf page request: ${String(slot)}`)
            }
            const requiredFraming = {
              '01': ['连同流苏完整留在画内', '流苏不碰画面底边'],
              '05': ['下面露出蓝色毛衣', '不得从尾幅最外侧伸出一根垂到页底的长线'],
              '06': ['彼此分开，不能粘成锯齿或连片', '流苏结束处下面仍能看到完整的蓝色毛衣'],
            }
            if (!requiredFraming[slot].every(phrase => body.prompt.includes(phrase))) {
              throw new Error(`Page ${slot} lost its revised fringe framing instructions`)
            }
            const master = await sharp(Buffer.from(body.images[0].split(',')[1], 'base64')).metadata()
            const productBytes = Buffer.from(body.images[1].split(',')[1], 'base64')
            const product = await sharp(productBytes).metadata()
            if (master.width !== 790 || master.height < 1000 || product.width === undefined || product.height === undefined) {
              throw new Error(`Invalid ${slot} reference sizes`)
            }
            if (slot === '05' ? product.width !== 80 || product.height !== 80
              : product.width >= 80 || product.height >= 80 || product.width < 35 || product.height < 35) {
              throw new Error(`Page ${slot} product reference was not ${slot === '05' ? 'full frame' : 'cropped'}`)
            }
            if (slot !== '05') {
              const { data, info } = await sharp(productBytes).raw().toBuffer({ resolveWithObject: true })
              let fringePixels = 0
              for (let y = Math.floor(info.height * 0.8); y < info.height; y += 1) {
                for (let x = 0; x < info.width; x += 1) {
                  const pixel = (y * info.width + x) * info.channels
                  if (data[pixel] > 130 && data[pixel + 1] < 100 && data[pixel + 2] < 100) fringePixels += 1
                }
              }
              if (fringePixels < 10) throw new Error(`Page ${slot} cropped reference lost its synthetic fringe ends`)
            }
            seen.add(slot)
            json({ url: `${baseURL}/photo.jpg` })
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
      if (request.url === '/photo.jpg') {
        response.writeHead(200, { 'content-type': 'image/jpeg' }).end(photo)
        return
      }
      response.writeHead(500).end('Unexpected scarf detail vendor request')
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Scarf detail fixture did not bind TCP')
    const baseURL = `http://127.0.0.1:${String(address.port)}`
    const remove = ctx.reflect.provide('scarfDetailVendor', { baseURL })
    return async () => {
      setPipelineTimingSink(undefined)
      remove()
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
      if (seen.size !== 3) throw new Error(`Expected three scarf pages; received ${[...seen].join(', ')}`)
      for (const [slot, height] of [['01', 1116], ['05', 1106], ['06', 1125]]) {
        const file = join(process.cwd(), '.dsh/product-output/p1/images', `p1_${slot}.jpg`)
        const result = await sharp(file).metadata()
        if (result.width !== 790 || result.height !== height) throw new Error(`Page ${slot} was not published at its template size`)
      }
    }
  }, 'scarfDetailVendor.http')
}
