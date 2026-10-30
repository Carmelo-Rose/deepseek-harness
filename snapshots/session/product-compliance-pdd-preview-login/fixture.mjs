/** Isolated external vision and Playwright fixtures for the PDD login failure. */
import { registerHooks } from 'node:module'
import { createServer } from 'node:http'
const endpoint = 'https://product-compliance.snapshot.invalid/v1/chat/completions'
export async function apply(ctx) {
  let requests = 0
  let submitted
  let jobId
  let markSettled
  const settled = new Promise(resolve => { markSettled = resolve })
  ctx.on('session/event', (session, event) => {
    if (event.type === 'productCompliance/report-published' && submitted === undefined) submitted = session.id
    if (session.id !== submitted) return
    if (event.type === 'job/registered' && event.data.kind === 'product-compliance' && event.data.owner === submitted) jobId = event.data.jobId
    if (event.type === 'job/settled' && jobId !== undefined && event.data.jobId === jobId
      && event.data.kind === 'product-compliance' && event.data.owner === submitted) markSettled(event.data.status)
  })
  ctx.on('agent/pre-step', async ({ agent, step }, next) => {
    if (step === 2 && submitted === agent.session.id) {
      let timer
      try {
        const status = await Promise.race([settled, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('product-compliance job did not settle')), 30000)
        })])
        if (status !== 'failed') throw new Error(`expected product-compliance job failure, got ${status}`)
      } finally { clearTimeout(timer) }
    }
    return await next()
  })
  ctx.effect(async () => {
    const browserFixture = new URL('./fake-browser.mjs', import.meta.url).href
    const server = createServer((request, response) => {
      if (request.method !== 'POST' || request.url !== '/v1/chat/completions') { request.resume(); response.writeHead(404).end(); return }
      requests += 1
      request.resume()
      response.writeHead(503, { 'content-type': 'application/json' }).end('{"error":"fixture unavailable"}')
    })
    const original = globalThis.fetch
    let redirect
    let hooks
    const closeServer = async () => {
      if (!server.listening) return
      await new Promise((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections() })
    }
    try {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('vision fixture did not bind')
      hooks = registerHooks({ resolve(specifier, context, nextResolve) {
        if (specifier === 'playwright-core') return { url: browserFixture, shortCircuit: true }
        return nextResolve(specifier, context)
      } })
      redirect = (input, init) => input === endpoint ? original(`http://127.0.0.1:${address.port}/v1/chat/completions`, init) : original(input, init)
      globalThis.fetch = redirect
    } catch (error) {
      try { hooks?.deregister() } catch (cleanupError) { /* Preserve the setup error. */ void cleanupError }
      if (redirect !== undefined && globalThis.fetch === redirect) globalThis.fetch = original
      try { await closeServer() } catch (cleanupError) { /* Preserve the setup error. */ void cleanupError }
      throw error
    }
    return async () => {
      try { hooks.deregister() } finally {
        if (globalThis.fetch === redirect) globalThis.fetch = original
        await closeServer()
      }
      if (requests !== 0) throw new Error(`expected no vision requests before login, got ${requests}`)
    }
  }, 'pddSnapshot.externalServices')
}