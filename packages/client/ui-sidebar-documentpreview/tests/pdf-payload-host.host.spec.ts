/**
 * Host half: the PDF.js payload route serves this package's own build artifact
 * from one exact path, and a load without that artifact fails loud instead of
 * registering a route the browser cannot act on.
 */
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { IncomingMessage, ServerResponse } from 'node:http'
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

/** A response recorder standing in for the Node `ServerResponse`. */
interface RecordedResponse {
  readonly state: { status: number | undefined; headers: Record<string, string> | undefined; body: unknown; ended: boolean }
  readonly res: ServerResponse
}

/**
 * Record one response without opening a socket.
 * @returns the recorder and the `ServerResponse` handed to the route handler.
 */
function recordResponse(): RecordedResponse {
  const state: RecordedResponse['state'] = { status: undefined, headers: undefined, body: undefined, ended: false }
  return {
    state,
    res: {
      writeHead(status: number, headers?: Record<string, string>) {
        state.status = status
        state.headers = headers
      },
      end(body?: unknown) {
        state.ended = true
        state.body = body
      },
    } as unknown as ServerResponse,
  }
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
    await route?.handler({ method: 'GET' } as IncomingMessage, get.res)
    expect(get.state.status).toBe(200)
    expect(get.state.headers).toEqual({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(reader.bytes.byteLength),
      'Cache-Control': 'public, max-age=0, must-revalidate',
    })
    expect(get.state.body).toBe(reader.bytes)
    expect(get.state.ended).toBe(true)
    expect(reader.paths).toEqual([ARTIFACT])
  })

  it('answers HEAD with the same headers and no body', async () => {
    reader.mode = 'fixture'
    reader.bytes = Buffer.from('{"workerSource":"worker"}')
    const [route] = await bootHost()

    const head = recordResponse()
    await route?.handler({ method: 'HEAD' } as IncomingMessage, head.res)
    expect(head.state.status).toBe(200)
    expect(head.state.headers?.['Content-Length']).toBe(String(reader.bytes.byteLength))
    expect(head.state.body).toBeUndefined()
    expect(head.state.ended).toBe(true)
  })

  it('refuses other methods without reading the artifact again', async () => {
    reader.mode = 'fixture'
    reader.bytes = Buffer.from('{"workerSource":"worker"}')
    reader.paths.length = 0
    const [route] = await bootHost()

    const post = recordResponse()
    await route?.handler({ method: 'POST' } as IncomingMessage, post.res)
    expect(post.state.status).toBe(405)
    expect(post.state.headers).toEqual({ Allow: 'GET, HEAD' })
    expect(post.state.body).toBeUndefined()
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
