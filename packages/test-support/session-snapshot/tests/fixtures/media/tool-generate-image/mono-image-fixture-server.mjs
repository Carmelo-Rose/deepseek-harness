/**
 * Deterministic loopback HTTP fixture for the tool-generate-image scenarios:
 * a minimal MONO_IMAGE vendor on a fixed port — `POST /v1/api/generate`
 * returns a direct result URL, `GET /generated/cat.png` serves one fixed
 * 1x1 PNG — so recording and keyless replay drive the REAL `fetch` without
 * external network. The port is fixed because the configured `baseUrl` is
 * part of the recorded transcript, and the served bytes are fixed because the
 * committed attachment id is their content hash.
 */
import { createServer } from 'node:http'

/** Fixed loopback port the composition points the vendor `baseUrl` at. */
const PORT = 43125

/** One fixed 1x1 PNG; its sha256 becomes the deterministic attachment id. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/** Cordis plugin name. */
export const name = 'mono-image-fixture-server'

/**
 * Start the fixture server on 127.0.0.1 and register its shutdown.
 * @param ctx - Cordis context; the effect disposes the server with the fiber.
 */
export async function apply(ctx) {
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/api/generate') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ results: [{ url: `http://127.0.0.1:${String(PORT)}/generated/cat.png` }] }))
      return
    }
    if (req.method === 'GET' && req.url === '/generated/cat.png') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(PNG)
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
  }, 'mono-image-fixture-server')
}
