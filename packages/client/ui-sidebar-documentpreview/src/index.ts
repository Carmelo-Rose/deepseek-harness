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
import z from '@deepseek-ai/schemastery'
import { EXCEL_DEFAULTS, OFFICE_DEFAULTS } from './defaults.ts'
import type { DocumentPreviewConfig, ExcelLimits, OfficeLimits } from './types.ts'
import { PDF_PAYLOAD_FILE, PDF_PAYLOAD_PATH } from './pdf-payload-path.ts'

/** Preview limits synced to the browser. */
export type Config = DocumentPreviewConfig

/** Deployment limits synced to the browser, which applies them when the plugin activates. */
export const Config: z<{ office?: Partial<OfficeLimits>; excel?: Partial<ExcelLimits>; newFilePreview?: boolean }, Config> = z.object({
  office: z.object({
    maxCachedEntries: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(OFFICE_DEFAULTS.maxCachedEntries),
    maxCachedBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(OFFICE_DEFAULTS.maxCachedBytes),
    maxPending: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(OFFICE_DEFAULTS.maxPending),
    maxReaders: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(OFFICE_DEFAULTS.maxReaders),
  }).default({}).volatile(),
  excel: z.object({
    maxBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(EXCEL_DEFAULTS.maxBytes),
    maxCells: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(EXCEL_DEFAULTS.maxCells),
    timeoutMs: z.natural().min(1).max(2_147_483_647).default(EXCEL_DEFAULTS.timeoutMs),
  }).default({}).volatile(),
  newFilePreview: z.boolean().default(false).volatile(),
})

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
    throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(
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
    const value = { office: config.office.get(), excel: config.excel.get(), newFilePreview: config.newFilePreview.get() }
    table.push({ kind: 'global', name: '__DSH_DOCUMENT_PREVIEW_CONFIG__', value })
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
