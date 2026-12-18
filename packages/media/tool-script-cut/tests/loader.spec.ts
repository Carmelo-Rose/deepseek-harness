import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { projectToolSchema } from '@deepseek-ai/dsh-tools'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import Skills from '@deepseek-ai/dsh-skill'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import Jobs from '@deepseek-ai/dsh-jobs-local'
import ScriptCut from '@deepseek-ai/dsh-script-cut'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { afterEach, expect, it, vi } from 'vitest'
import * as Tool from '../src/index.ts'

let root: string | undefined
let ctx: Context | undefined
afterEach(async () => {
  await ctx?.fiber.dispose()
  if (root !== undefined) await rm(root, { recursive: true, force: true })
})
it('registers the tool only while the script-cut service is available', async () => {
  ctx = new Context()
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(Tool)
  expect(ctx.tools.get('script_cut')).toBeUndefined()

  const withdraw = ctx.provide('scriptCut', {} as never)
  await vi.waitFor(() => { expect(ctx!.tools.get('script_cut')).toBeDefined() })
  withdraw()
  await vi.waitFor(() => { expect(ctx!.tools.get('script_cut')).toBeUndefined() })
})
it('boots the real calculators, skill provider and tool through a Loader composition', async () => {
  root = await mkdtemp(join(tmpdir(), 'script-cut-loader-'))
  const config = join(root, 'cordis.yml')
  const source = await readFile(new URL('./fixtures/loader.yml', import.meta.url), 'utf8')
  await writeFile(config, source.replaceAll('__ROOT__', JSON.stringify(root)))
  ctx = new Context()
  ctx.baseUrl = `${pathToFileURL(root).href}/`
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  // The resolver keeps the fixture in the same source plane as the test's real implementations.
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionDataService],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-tool-registry-native', NativeToolRegistry],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt], ['@deepseek-ai/dsh-tools', Tools],
    ['@deepseek-ai/dsh-skill', Skills], ['@deepseek-ai/dsh-subprocess-local', Subprocess],
    ['@deepseek-ai/dsh-jobs-local', Jobs], ['@deepseek-ai/dsh-script-cut', ScriptCut],
    ['@deepseek-ai/dsh-tool-script-cut', Tool],
  ])
  const resolver: ModuleLoaderV2 = {
    version: 'v2', loadCache: new Map(),
    async import(specifier) {
      if (!modules.has(specifier)) throw new Error(`unexpected import: ${specifier}`)
      return modules.get(specifier)
    },
    register(): never { throw new Error('unexpected registration') },
    getOrCreateModuleJob(): never { throw new Error('unexpected module job') },
    resolveSync(): never { throw new Error('unexpected resolution') },
    load(): never { throw new Error('unexpected module load') },
  }
  ctx.loader.internal = resolver
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect((await ctx.skills.get('script-cut'))?.content).toContain('beatsJson')
  expect(ctx.tools.getAll().map(tool => projectToolSchema(tool, true)).find(tool => tool.name === 'script_cut')?.description).toContain('不运行权限修复')
  const result = await executeToolFixture(ctx, { name: 'script_cut', arguments: { action: 'publish' },
    callId: ToolCallId('script-cut-no-owner'), signal: new AbortController().signal })
  expect(result.isError).toBe(true)
  expect(result.content).toContainEqual({ type: 'text', text: 'Error: script_cut: an owning session is required' })
})
