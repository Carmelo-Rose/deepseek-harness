/**
 * Deterministic loopback HTTP fixture for the tool-image-to-prompt scenarios:
 * a minimal OpenAI-compatible `/chat/completions` endpoint on a fixed port
 * returning a fixed Chinese reverse-engineered prompt, so recording and
 * keyless replay drive the REAL `fetch` without external network. The port is
 * fixed because the configured `baseUrl` is part of the recorded transcript.
 */
import { createServer } from 'node:http'

/** Fixed loopback port the composition points the vision `baseUrl` at. */
const PORT = 43123

const COMPLETION = {
  choices: [{ message: { content: '一只坐在窗台上的橘猫，逆光轮廓，电影感柔和光线，浅景深' } }],
}

/** Cordis plugin name. */
export const name = 'vision-fixture-server'

/**
 * Start the fixture server on 127.0.0.1 and register its shutdown.
 * @param ctx - Cordis context; the effect disposes the server with the fiber.
 */
export async function apply(ctx) {
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(COMPLETION))
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found')
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(PORT, '127.0.0.1', () => resolve(undefined))
  })
  // The fixture must never hold the process open past protocol shutdown.
  server.unref()
  ctx.effect(() => async () => {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve(undefined))
      // Stop accepting first so a connection cannot arrive after the forced close.
      server.closeAllConnections()
    })
  }, 'vision-fixture-server')
}
