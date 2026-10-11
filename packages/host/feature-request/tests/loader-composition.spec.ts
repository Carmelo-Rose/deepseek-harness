/**
 * The route is mounted by the real Loader, answers on the webserver, and
 * leaves with the fiber. A repository that fails validation never starts.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import type { LoadResult, ModuleJob, ModuleLoaderV2, ResolveResult } from '@deepseek-ai/cordis-plugin-loader'
import HttpServer from '@deepseek-ai/dsh-host-webserver'
import * as FeatureRequest from '../src/index.ts'

const PACKAGE = '@deepseek-ai/dsh-host-feature-request'
const TOKEN_ENV = 'DSH_FEATURE_REQUEST_TEST_TOKEN'
const realFetch = globalThis.fetch.bind(globalThis)

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

function moduleLoader(modules: ReadonlyMap<string, object>): ModuleLoaderV2 {
  const unsupported = (method: string): never => {
    throw new Error(`unsupported loader operation: ${method}`)
  }
  return {
    version: 'v2',
    loadCache: new Map() as ModuleLoaderV2['loadCache'],
    import(specifier: string): Promise<object> {
      const found = modules.get(specifier)
      if (found === undefined) return Promise.reject(new Error(`unexpected Loader import: ${specifier}`))
      return Promise.resolve(found)
    },
    register(): void {
      unsupported('register')
    },
    getOrCreateModuleJob(): Promise<ModuleJob> {
      return unsupported('getOrCreateModuleJob')
    },
    resolveSync(): ResolveResult {
      return unsupported('resolveSync')
    },
    load(): Promise<LoadResult> {
      return unsupported('load')
    },
  }
}

function provideConnection(ctx: Context): void {
  const provide = ctx.provide as (key: string, value: { requestRejection(): undefined }) => void
  provide('connection', { requestRejection: () => undefined })
}

async function loadComposition(pluginYaml: string): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'dsh-feature-request-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-host-webserver'",
    '  config:',
    "    host: '127.0.0.1'",
    '    port: 0',
    pluginYaml,
    '',
  ].join('\n'))
  context = new Context()
  context.baseUrl = pathToFileURL(root).href + '/'
  provideConnection(context)
  await context.plugin(Loader)
  context.loader.builtins.include = Include
  context.loader.internal = moduleLoader(new Map<string, object>([
    ['@deepseek-ai/dsh-host-webserver', HttpServer],
    [PACKAGE, FeatureRequest],
  ]))
  await context.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(configPath).href },
  })
  await context.loader.await()
  return context
}

const hidden = [
  `- name: '${PACKAGE}'`,
  '  config:',
  '    enabled: false',
  '    repository: Carmelo-Rose/deepseek-harness',
  `    tokenEnv: ${TOKEN_ENV}`,
  '    label: 用户需求',
].join('\n')

describe('feature-request through a real Loader composition', () => {
  it('hides the entry until a token is configured, then files without echoing the token', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify({ number: 4 }), { status: 201 })
      return realFetch(input)
    }))
    const hiddenCtx = await loadComposition(hidden)
    const hiddenPort = hiddenCtx.webServer.port
    const status = await realFetch(`http://127.0.0.1:${hiddenPort}/api/feature-request`)
    expect(await status.json()).toEqual({ available: false })
    await hiddenCtx.fiber.dispose()
    context = undefined

    vi.stubEnv(TOKEN_ENV, 'test-token-not-real')
    const enabled = hidden.replace('enabled: false', 'enabled: true')
    const ctx = await loadComposition(enabled)
    const port = ctx.webServer.port
    const before = await realFetch(`http://127.0.0.1:${port}/api/feature-request`)
    expect(await before.json()).toEqual({ available: true })
    const filed = await realFetch(`http://127.0.0.1:${port}/api/feature-request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '导出', description: '请加一个导出' }),
    })
    expect(filed.status).toBe(200)
    expect(await filed.text()).toBe('{"ok":true}')
    await ctx.fiber.dispose()
    context = undefined
    await expect(realFetch(`http://127.0.0.1:${port}/api/feature-request`)).rejects.toThrow()
  })

  it('fails loud when the repository is not owner/repo', async () => {
    const yaml = [
      `- name: '${PACKAGE}'`,
      '  config:',
      '    enabled: true',
      "    repository: 'not a repo'",
      `    tokenEnv: ${TOKEN_ENV}`,
      '    label: 用户需求',
    ].join('\n')
    await expect(loadComposition(yaml)).rejects.toThrow()
  })
})
