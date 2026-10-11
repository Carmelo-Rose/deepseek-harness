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
import { MemoryCredentials } from '../../../credentials/credentials/tests/memory.ts'
import * as FeatureRequest from '../src/index.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'

let ctx: Context | undefined
let directory: string | undefined
afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  vi.restoreAllMocks()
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
    ['@deepseek-ai/dsh-client-connection', Connection], ['@deepseek-ai/dsh-host-frontend-static', Frontend],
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
  const originalFetch = globalThis.fetch
  const writes = vi.fn<typeof fetch>(async () => Response.json({ number: 123 }, { status: 201 }))
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    if (String(url) === 'https://api.github.com/repos/Carmelo-Rose/deepseek-harness/issues') return writes(url, init)
    if (!String(url).startsWith(base + '/')) return Promise.reject(new Error('fixture denied external network'))
    return originalFetch(url, init)
  })
  const exchange = await fetch(ctx.connection.authenticatedUrl(base), { redirect: 'manual' })
  await exchange.text()
  const cookie = exchange.headers.get('set-cookie')?.split(';')[0]
  if (cookie === undefined) throw new Error('fixture authentication failed')
  return { base, cookie, writes, context: ctx }
}

describe('real hosted request composition', () => {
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
