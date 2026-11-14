/** Real Loader/HTTP security coverage with an isolated in-memory credential provider and mock GitHub. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import HttpServer from '@deepseek-ai/dsh-host-webserver'
import * as Frontend from '@deepseek-ai/dsh-host-frontend-static'
import * as TokenAuthentication from '@deepseek-ai/dsh-host-authentication-token'
import type { WebEntryUrl } from '@deepseek-ai/dsh-host-webserver'
import { MemoryCredentials } from '../../../credentials/credentials/tests/memory.ts'
import * as FeatureRequest from '../src/index.ts'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

const network = vi.hoisted(() => {
  const local: { base: string | undefined } = { base: undefined }
  const originalFetch = globalThis.fetch
  const writes = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ number: 123 }, { status: 201 })))
  // Hoisting prevents imported modules or Loader-created handlers from capturing an unguarded fetch.
  const guard = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const endpoint = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url
    if (endpoint === 'https://api.github.com/repos/Carmelo-Rose/deepseek-harness/issues'
      && init?.method === 'POST') return writes(url, init)
    if (local.base === undefined || !endpoint.startsWith(local.base + '/')) {
      return Promise.reject(new Error('fixture denied undeclared network request'))
    }
    return originalFetch(url, { ...init, redirect: init?.redirect === 'manual' ? 'manual' : 'error' })
  })
  return { local, writes, guard }
})

afterAll(() => { network.guard.mockRestore() })

let ctx: Context | undefined
let directory: string | undefined
afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  network.local.base = undefined
  network.writes.mockClear()
  if (directory !== undefined) await rm(directory, { recursive: true, force: true })
  directory = undefined
})

async function boot(enabled: boolean, configured: boolean) {
  directory = await mkdtemp(join(tmpdir(), 'dsh-feature-request-'))
  const index = join(directory, 'index.html')
  await writeFile(index, '<head></head><body>isolated fixture</body>')
  const configPath = join(directory, 'cordis.yml')
  await writeFile(configPath, [
    '- name: mock:credentials', '  config:', `    MOCK_FEATURE_CREDENTIAL: '${configured ? 'mock-only-secret' : ''}'`,
    "- name: '@deepseek-ai/dsh-host-webserver'", '  config:', "    host: '127.0.0.1'", '    port: 0',
    "- name: '@deepseek-ai/dsh-client-connection'",
    "- name: '@deepseek-ai/dsh-host-authentication-token'",
    "- name: '@deepseek-ai/dsh-host-frontend-static'", '  config:', `    distIndex: '${index.replaceAll('\\', '/')}'`,
    '- id: feature-request', "  name: '@deepseek-ai/dsh-client-ui-feature-request'", '  config:',
    `    enabled: ${String(enabled)}`, '    credentialRef: MOCK_FEATURE_CREDENTIAL', '',
  ].join('\n'))
  ctx = new Context()
  ctx.baseUrl = pathToFileURL(directory).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, object>([
    ['mock:credentials', MemoryCredentials], ['@deepseek-ai/dsh-host-webserver', HttpServer],
    ['@deepseek-ai/dsh-client-connection', Connection],
    ['@deepseek-ai/dsh-host-authentication-token', TokenAuthentication], ['@deepseek-ai/dsh-host-frontend-static', Frontend],
    ['@deepseek-ai/dsh-client-ui-feature-request', FeatureRequest],
  ])
  // The fixture replaces only module import resolution, leaving the Loader's YAML/application path intact.
  Reflect.set(ctx.loader, 'internal', {
    version: 'v2',
    async import(specifier: string) {
      const module = modules.get(specifier)
      if (module === undefined) throw new Error(`unexpected fixture module: ${specifier}`)
      return module
    },
  })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const base = `http://127.0.0.1:${String(ctx.webServer.port)}`
  network.local.base = base
  const entries: WebEntryUrl[] = []
  ctx.emit('webserver/entry-url', base, entries)
  const entry = entries.find(candidate => candidate.label === 'dsh web')
  if (entry === undefined) throw new Error('fixture has no token entry URL')
  const exchange = await fetch(entry.url, { redirect: 'manual' })
  await exchange.text()
  const cookie = exchange.headers.get('set-cookie')?.split(';')[0]
  if (cookie === undefined) throw new Error('fixture authentication failed')
  return { base, cookie, writes: network.writes, context: ctx }
}

describe('real hosted request composition', () => {
  it('denies undeclared network requests before Loader or a local fixture exists', async () => {
    await expect(fetch('https://api.github.com/repos/unconfigured/target/issues', { method: 'POST' }))
      .rejects.toThrow('fixture denied undeclared network request')
    await expect(fetch('https://example.invalid/')).rejects.toThrow('fixture denied undeclared network request')
    expect(network.writes).not.toHaveBeenCalled()
  })
  it('authenticates and checks the source before any body, capability, or GitHub write', async () => {
    const { base, cookie, writes, context } = await boot(true, true)
    const body = JSON.stringify({ id: randomUUID(), title: 'request', description: 'description' })
    for (const path of ['availability', 'submit']) {
      const method = path === 'submit' ? 'POST' : 'GET'
      const endpoint = `${base}/api/feature-requests/${path}`
      const unauthenticated = await fetch(endpoint, { method, ...(method === 'POST' ? { body } : {}) })
      expect(unauthenticated.status).toBe(401)
      await unauthenticated.text()
      const foreign = await fetch(endpoint, { method, headers: { cookie, origin: 'https://evil.invalid' },
        ...(method === 'POST' ? { body } : {}) })
      expect(foreign.status).toBe(403)
      await foreign.text()
    }
    expect(writes).not.toHaveBeenCalled()
    expect(await (await fetch(`${base}/api/feature-requests/availability`, { headers: { cookie } })).json())
      .toMatchObject({ enabled: true })
    const response = await fetch(`${base}/api/feature-requests/submit`, {
      method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body,
    })
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ ok: true, number: 123 })
    expect(writes).toHaveBeenCalledTimes(1)
    const postedBody = writes.mock.calls[0]?.[1]?.body
    if (typeof postedBody !== 'string') throw new Error('fixture expected a JSON string body')
    expect(JSON.parse(postedBody)).toEqual({
      title: 'request', body: 'description', labels: ['用户需求'],
    })
    const entry = [...context.loader.entries()].find(row => row.options.id === 'feature-request')
    if (entry?.fiber === undefined) throw new Error('feature request fixture did not activate')
    await entry.fiber.dispose()
    const removed = await fetch(`${base}/api/feature-requests/availability`, { headers: { cookie } })
    expect(removed.status).toBe(404)
    await removed.text()
  })

  it.each([[false, true], [true, false]])('keeps opt-out/missing-credential entries hidden: %s/%s', async (enabled, configured) => {
    const { base, cookie, writes } = await boot(enabled, configured)
    expect(await (await fetch(`${base}/api/feature-requests/availability`, { headers: { cookie } })).json())
      .toMatchObject({ enabled: false })
    const denied = await fetch(`${base}/api/feature-requests/submit`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ id: randomUUID(), title: 'request', description: 'description' }),
    })
    expect(denied.status).toBe(503)
    await denied.text()
    expect(writes).not.toHaveBeenCalled()
  })
})
