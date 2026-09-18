/**
 * Host half: serve the lazily loaded PDF.js worker and decoder payload.
 *
 * The browser plugin combo must not carry those bytes; the first PDF open
 * fetches them from this exact route. The artifact comes from this package's
 * own lib build, so a Host half that loads without it is a broken install:
 * the payload is read once here, before any request, rather than answered
 * with a failure the browser cannot act on.
 */
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { Config } from './config.ts'
import { PDF_PAYLOAD_FILE, PDF_PAYLOAD_PATH } from './pdf-payload-path.ts'

export { Config } from './config.ts'

/** Cordis function-plugin name. */
export const name = 'client-ui-sidebar-documentpreview'

/** The route registry that serves the PDF.js payload. */
export const inject = ['webServer']

const PAYLOAD_FILE = fileURLToPath(new URL(`../lib/${PDF_PAYLOAD_FILE}`, import.meta.url))

/**
 * Read the build-owned payload.
 * @returns the artifact bytes every request is answered from.
 * @throws {Error} when the artifact is unreadable, which means this package's
 *   lib build did not run or its `lib` tree was edited by hand.
 */
function payloadBytes(): Buffer {
  try {
    return readFileSync(PAYLOAD_FILE)
  } catch (error) {
    throw new Error(
      `PDF.js payload ${PAYLOAD_FILE} is unreadable; build @deepseek-ai/dsh-client-ui-sidebar-documentpreview before serving the Web host`,
      { cause: error },
    )
  }
}

/**
 * Register the same-origin PDF.js payload route and embed validated preview settings.
 * @param ctx - host context carrying `webServer`.
 * @param config - cache limits adopted when the page loads.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: '__DSH_DOCUMENT_PREVIEW_CONFIG__', value: config })
  })
  const body = payloadBytes()
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PDF_PAYLOAD_PATH,
    handler: (req: IncomingMessage, res: ServerResponse) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end()
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'public, max-age=0, must-revalidate',
      })
      res.end(req.method === 'HEAD' ? undefined : body)
    },
  }), 'client-ui-sidebar-documentpreview: PDF.js payload')
}
