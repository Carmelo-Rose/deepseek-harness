/**
 * Host half: the PDF.js payload route serves this package's own build artifact
 * from one exact path, and a load without that artifact fails loud instead of
 * registering a route the browser cannot act on.
 */
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { IncomingMessage, ServerResponse } from 'node:http'
import type { OutgoingHttpHeader, OutgoingHttpHeaders } from 'node:http'
import { Socket } from 'node:net'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { Config } from '../src/config.ts'
import { PDF_PAYLOAD_PATH } from '../src/pdf-payload-path.ts'
import { apply, inject, name } from '../src/index.ts'

/** The artifact this package's lib build emits beside its Node half. */
const ARTIFACT = fileURLToPath(new URL('../lib/pdf-payload.json', import.meta.url))

/**
 * Reader the Host half sees: real `node:fs` by default, a recorded byte string
 * once a test opts in, so the load path is provable without a prior lib build.
 */
const reader = vi.hoisted(() => ({
  mode: 'real' as 'real' | 'fixture' | 'missing',
  bytes: Buffer.from(''),
  paths: [] as string[],
}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    readFileSync: ((path: unknown, ...rest: unknown[]) => {
      if (reader.mode === 'real') return (actual.readFileSync as (...args: unknown[]) => unknown)(path, ...rest)
      reader.paths.push(String(path))
      if (reader.mode === 'missing') throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' })
      return reader.bytes
    }) as typeof actual.readFileSync,
  }
})

/**
 * Real `ServerResponse` that records instead of writing.
 *
 * Subclassing rather than casting a literal keeps the value a `ServerResponse`
 * for the handler; `writeHead` and `end` are overridden so nothing reaches the
 * unconnected socket the instance is built on.
 */
class ResponseRecorder extends ServerResponse {
  /** Last status passed to `writeHead`. */
  status: number | undefined
  /** Last headers passed to `writeHead`. */
  sentHeaders: OutgoingHttpHeaders | undefined
  /** Last body passed to `end`. */
  body: unknown
  /** Whether the handler ended the response. */
  ended = false

  constructor() {
    super(new IncomingMessage(new Socket()))
  }

  override writeHead(
    status: number,
    reasonOrHeaders?: string | OutgoingHttpHeaders | OutgoingHttpHeader[],
    headers?: OutgoingHttpHeaders | OutgoingHttpHeader[],
  ): this {
    this.status = status
    const record = typeof reasonOrHeaders === 'string' ? headers : reasonOrHeaders
    if (typeof record === 'object' && record !== null && !Array.isArray(record)) {
      this.sentHeaders = record
    }
    return this
  }

  override end(chunk?: unknown): this {
    this.ended = true
    if (chunk !== undefined) this.body = chunk
    return this
  }
}

/**
 * Record one response without opening a socket.
 * @returns the recorder standing in for the Node `ServerResponse`.
 */
function recordResponse(): ResponseRecorder {
  return new ResponseRecorder()
}

/**
 * One request line for the route handler.
 * @param method - the HTTP method to report.
 * @returns a real `IncomingMessage` carrying that method.
 */
function request(method: string): IncomingMessage {
  const message = new IncomingMessage(new Socket())
  message.method = method
  return message
}

/**
 * Boot the Host half against a structural `webServer` that records registrations.
 * @returns the routes the plugin registered.
 */
async function bootHost(): Promise<WebRoute[]> {
  const routes: WebRoute[] = []
  const ctx = new Context()
  ctx.provide('webServer', {
    register(route: WebRoute) {
      routes.push(route)
      return () => { routes.splice(routes.indexOf(route), 1) }
    },
  } as never)
  const fiber = ctx.plugin({ inject, apply }, Config({}))
  onTestFinished(async () => { await fiber.dispose() })
  await fiber.await()
  return routes
}

describe('ui-sidebar-documentpreview host half', () => {
  it('names itself and requires the webServer service', () => {
    expect(name).toBe('client-ui-sidebar-documentpreview')
    expect(inject).toEqual(['webServer'])
  })

  it('reads the build artifact once, before any request, and serves it on one exact route', async () => {
    reader.mode = 'fixture'
    reader.bytes = Buffer.from('{"workerSource":"worker"}')
    reader.paths.length = 0
    const routes = await bootHost()

    expect(reader.paths).toEqual([ARTIFACT])
    expect(routes).toHaveLength(1)
    const [route] = routes
    expect(route?.kind).toBe('exact')
    expect(route?.path).toBe(PDF_PAYLOAD_PATH)
    expect(PDF_PAYLOAD_PATH).toBe('/dsh-documentpreview/pdf-payload.json')

    const get = recordResponse()
    await route?.handler(request('GET'), get)
    expect(get.status).toBe(200)
    expect(get.sentHeaders).toEqual({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(reader.bytes.byteLength),
      'Cache-Control': 'public, max-age=0, must-revalidate',
    })
    expect(get.body).toBe(reader.bytes)
    expect(get.ended).toBe(true)
    expect(reader.paths).toEqual([ARTIFACT])
  })

  it('answers HEAD with the same headers and no body', async () => {
    reader.mode = 'fixture'
    reader.bytes = Buffer.from('{"workerSource":"worker"}')
    const [route] = await bootHost()

    const head = recordResponse()
    await route?.handler(request('HEAD'), head)
    expect(head.status).toBe(200)
    expect(head.sentHeaders?.['Content-Length']).toBe(String(reader.bytes.byteLength))
    expect(head.body).toBeUndefined()
    expect(head.ended).toBe(true)
  })

  it('refuses other methods without reading the artifact again', async () => {
    reader.mode = 'fixture'
    reader.bytes = Buffer.from('{"workerSource":"worker"}')
    reader.paths.length = 0
    const [route] = await bootHost()

    const post = recordResponse()
    await route?.handler(request('POST'), post)
    expect(post.status).toBe(405)
    expect(post.sentHeaders).toEqual({ Allow: 'GET, HEAD' })
    expect(post.body).toBeUndefined()
    expect(reader.paths).toEqual([ARTIFACT])
  })

  it('fails the load with a build instruction instead of registering an unusable route', async () => {
    reader.mode = 'missing'
    reader.paths.length = 0
    const routes: WebRoute[] = []
    const ctx = new Context()
    ctx.provide('webServer', {
      register(route: WebRoute) {
        routes.push(route)
        return () => {}
      },
    } as never)

    expect(() => { apply(ctx, Config({})) }).toThrow(
      new RegExp('PDF\\.js payload .* is unreadable; build @deepseek-ai/dsh-client-ui-sidebar-documentpreview', 'u'),
    )
    expect(reader.paths).toEqual([ARTIFACT])
    expect(routes).toEqual([])
  })
})
