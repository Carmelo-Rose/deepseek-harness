/** Isolated external vision endpoint for the folder-submission recorded Session. */
import { createServer } from 'node:http'

const endpoint = 'https://product-compliance-folder.snapshot.invalid/v1/chat/completions'

export const inject = ['productCompliance']

/**
 * Answer recognition and assessment through a private HTTP server.
 * @param {import('@deepseek-ai/cordis').Context} ctx - the scenario's isolated Web Host.
 */
export function apply(ctx) {
  ctx.effect(async () => {
    const receive = async (request, response) => {
      const chunks = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body = JSON.parse(Buffer.concat(chunks).toString())
      const instruction = body.messages[0].content
      let result
      if (instruction.includes('品牌介绍图片分类器')) result = { classification: 'content' }
      else if (instruction.includes('商品素材识别器')) {
        if (!body.messages[1].content.some(part => part.type === 'image_url')) throw new Error('Recognition requires the uploaded image')
        result = { text: 'MINISO 围巾', observations: [{ kind: 'brand', scope: 'product', description: 'MINISO' }], personPhotos: [] }
      } else if (instruction.includes('公司商品内容检查员')) {
        const material = JSON.parse(body.messages[1].content[0].text)
        if (material.product !== '商品A' || material.assets.filter(asset => asset.relativePath.endsWith('.png')).length !== 2
          || !material.assets.some(asset => asset.texts.some(text => text.text === 'MINISO 围巾，柔软面料'))) {
          throw new Error('Assessment must retain both originals and the same-product copy')
        }
        result = { findings: [] }
      } else throw new Error('The folder fixture received an unexpected vision operation')
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: 'stop' }] }))
    }
    const server = createServer((request, response) => {
      void receive(request, response).catch((error) => {
        process.stderr.write(`Folder vision fixture rejected a request: ${String(error)}\n`)
        response.writeHead(500).end('Folder vision fixture rejected the request')
      })
    })
    await new Promise((resolve, reject) => {
      const ready = () => { server.off('error', reject); resolve() }
      server.once('error', reject)
      server.once('listening', ready)
      server.listen(0, '127.0.0.1')
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('The folder vision fixture did not bind a TCP port')
    const original = globalThis.fetch
    const redirect = (input, init) => input === endpoint
      ? original(`http://127.0.0.1:${address.port}/v1/chat/completions`, init) : original(input, init)
    globalThis.fetch = redirect
    return async () => {
      if (globalThis.fetch === redirect) globalThis.fetch = original
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
    }
  }, 'product-compliance-folder: isolated external vision')
}
