/**
 * Host half: serve the lazily loaded PDF.js worker and decoder payload.
 *
 * The browser plugin combo must not carry those bytes; the first PDF open
 * fetches them from this exact route. Missing `lib/pdf-payload.json` is a
 * build gap and answers 503 until the client bundle runs.
 */
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { PDF_PAYLOAD_PATH } from './pdf-payload-path.ts'

/** Cordis function-plugin name. */
export const name = 'ui-sidebar-documentpreview'

/** The route registry that serves the PDF.js payload. */
export const inject = ['webServer']

const PAYLOAD_FILE = fileURLToPath(new URL('../lib/pdf-payload.json', import.meta.url))

let cached: Buffer | undefined

function payloadBytes(): Buffer {
  return cached ??= readFileSync(PAYLOAD_FILE)
}

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * Register the same-origin PDF.js payload route.
 * @param ctx - host context carrying `webServer`.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PDF_PAYLOAD_PATH,
    handler: (req: IncomingMessage, res: ServerResponse) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
      }
      let body: Buffer
      try {
        body = payloadBytes()
      } catch (error) {
        // ENOENT: tsdown has not written lib/pdf-payload.json yet.
        if (isEnoent(error)) {
          res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('PDF.js payload is not built')
          return
        }
        throw error
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'public, max-age=0, must-revalidate',
      })
      res.end(req.method === 'HEAD' ? undefined : body)
    },
  }), 'ui-sidebar-documentpreview: PDF.js payload')
}
