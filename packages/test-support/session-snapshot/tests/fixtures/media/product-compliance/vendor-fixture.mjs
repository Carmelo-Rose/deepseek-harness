/** External vision fixture for the real headless product-inspection composition. */
import { createServer } from 'node:http'

const endpoint = 'https://product-compliance.snapshot.invalid/v1/chat/completions'

/**
 * Bind one private HTTP service and redirect only its exact logical vendor endpoint.
 * @param {import('@deepseek-ai/cordis').Context} ctx - isolated snapshot process context.
 */
export function apply(ctx) {
  let submittedSession
  let running
  const productRunning = new Promise(resolve => { running = resolve })
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'productCompliance/report-published') return
    submittedSession = session.id
    if (event.data.items?.some(item => item.state === 'running')) running()
  })
  // The scripted job wait starts after the producer has published its running state.
  ctx.on('agent/pre-step', async ({ agent, step }, next) => {
    if (step === 2 && submittedSession === agent.session.id) await productRunning
    return await next()
  })
  ctx.effect(async () => {
    let recognition = 0
    let assessment = 0
    const receive = async (request, response) => {
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
        request.resume()
        response.writeHead(404).end('unexpected fixture request')
        return
      }
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const instruction = body.messages[0].content
      let content
      if (instruction.includes('商品素材识别器')) {
        recognition += 1
        content = { text: 'MINISO', observations: [{ kind: 'brand', scope: 'product', description: 'MINISO' }] }
      } else {
        assessment += 1
        const assets = JSON.parse(body.messages[1].content[0].text).assets
        const title = assets.find(asset => asset.part === 'title')
        if (title === undefined) throw new Error('fixture requires a retained title asset')
        content = { findings: [
          { ruleId: 'other-brand', status: 'issue', scope: 'product', assetId: title.assetId, quote: 'MINISO', location: 'L1',
            summary: '自有品牌不应成为他牌问题', suggestion: '保留自有品牌' },
          { ruleId: 'other-brand', status: 'issue', scope: 'product', assetId: title.assetId, quote: 'NIKE', location: 'L2',
            summary: '标题素材出现其他品牌NIKE', suggestion: '删除与本商品无关的其他品牌信息' },
        ] }
      }
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }] }))
    }
    const server = createServer((request, response) => {
      void receive(request, response).catch(() => { response.writeHead(500).end('fixture response failed') })
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('vision fixture did not bind an IP address')
    const original = globalThis.fetch
    const redirect = (input, init) => {
      if (input === endpoint) return original(`http://127.0.0.1:${address.port}/v1/chat/completions`, init)
      return original(input, init)
    }
    globalThis.fetch = redirect
    return async () => {
      if (globalThis.fetch === redirect) globalThis.fetch = original
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
      if (recognition !== 1 || assessment !== 1) {
        throw new Error(`expected one recognition and one assessment, received ${recognition}/${assessment}`)
      }
    }
  }, 'productComplianceSnapshot.externalVision')
}
