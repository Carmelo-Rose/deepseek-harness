/**
 * Real appends under a temporary harness home: create the directory, keep old
 * lines, and leave the caller unblocked when the write fails.
 */

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { pathToFileURL } from 'node:url'
import UiActionLog from '../src/index.ts'
import { appendUiActionLine } from '../src/append.ts'

const homes: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  await Promise.all(homes.splice(0).map(home => rm(home, { recursive: true, force: true })))
})

async function tempHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dsh-ui-action-log-'))
  homes.push(home)
  return home
}

describe('appendUiActionLine', () => {
  it('creates storages and appends without rewriting an earlier line', async () => {
    const home = await tempHome()
    const path = join(home, 'storages', 'ui_actions.jsonl')
    const first = '{"v":1,"at":1731600000000,"plugin":"image2","action":"retry","target":"job_abc"}'
    await appendUiActionLine(path, first)
    await appendUiActionLine(path, '{"v":1,"at":1731600001000,"plugin":"image2","action":"edit"}')
    const text = await readFile(path, 'utf8')
    expect(text).toBe(`${first}\n{"v":1,"at":1731600001000,"plugin":"image2","action":"edit"}\n`)
    const file = await stat(path)
    const directory = await stat(join(home, 'storages'))
    if (process.platform !== 'win32') {
      expect(file.mode & 0o777).toBe(0o600)
      expect(directory.mode & 0o777).toBe(0o700)
    }
  })
})

describe('UiActionLog', () => {
  async function start(home: string): Promise<UiActionLog> {
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = home
    const ctx = new Context()
    contexts.push(ctx)
    try {
      await ctx.plugin(UiActionLog)
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
    return ctx.uiActionLog
  }

  it('appends one catalogued line through the service', async () => {
    const home = await tempHome()
    const log = await start(home)
    await log.record({ plugin: 'image2', action: 'retry', target: 'job_abc', at: 1731600000000 })
    const text = await readFile(join(home, 'storages', 'ui_actions.jsonl'), 'utf8')
    expect(text).toBe('{"v":1,"at":1731600000000,"plugin":"image2","action":"retry","target":"job_abc"}\n')
  })

  it('drops an unknown pair and an illegal target without creating a line', async () => {
    const home = await tempHome()
    const log = await start(home)
    await log.record({ plugin: 'image2', action: 'missing' })
    await log.record({ plugin: 'image2', action: 'retry', target: 'has space' })
    await expect(stat(join(home, 'storages', 'ui_actions.jsonl'))).rejects.toThrow()
  })

  it('drops a click after the plugin unloads', async () => {
    const home = await tempHome()
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = home
    const ctx = new Context()
    try {
      await ctx.plugin(UiActionLog)
      const log = ctx.uiActionLog
      await ctx.fiber.dispose()
      await expect(log.record({ plugin: 'image2', action: 'retry', at: 1 })).resolves.toBeUndefined()
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
    await expect(stat(join(home, 'storages', 'ui_actions.jsonl'))).rejects.toThrow()
  })

  it('does not throw when the log directory cannot be created', async () => {
    const home = await tempHome()
    const blocked = join(home, 'not-a-directory')
    await writeFile(blocked, 'x')
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = blocked
    const ctx = new Context()
    contexts.push(ctx)
    const debug = vi.spyOn(ctx.logger, 'debug').mockImplementation(() => undefined)
    try {
      await ctx.plugin(UiActionLog)
      await expect(ctx.uiActionLog.record({
        plugin: 'image2', action: 'storyboard', target: 'job_abc', at: 1731600000000,
      })).resolves.toBeUndefined()
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
    expect(debug).toHaveBeenCalled()
  })
})

describe('ui action log through a Loader', () => {
  it('mounts the host plugin and appends under the harness home', async () => {
    const home = await tempHome()
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = home
    const configPath = join(home, 'cordis.yml')
    await writeFile(configPath, "- name: '@deepseek-ai/dsh-ui-action-log'\n")
    const ctx = new Context()
    contexts.push(ctx)
    try {
      ctx.baseUrl = pathToFileURL(home).href + '/'
      await ctx.plugin(Loader)
      ctx.loader.builtins.include = Include
      const modules = new Map<string, unknown>([
        ['@deepseek-ai/dsh-ui-action-log', UiActionLog],
      ])
      ctx.loader.internal = {
        version: 'v2',
        loadCache: Object.assign(new Map<string, never>(), { set() { throw new Error('unexpected Loader cache write') } }),
        register() { throw new Error('unexpected Loader registration') },
        getOrCreateModuleJob() { throw new Error('unexpected Loader module job') },
        resolveSync() { throw new Error('unexpected Loader resolution') },
        async load() { throw new Error('unexpected Loader load') },
        async import(specifier: string) {
          if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
          return modules.get(specifier)
        },
      }
      await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
      await ctx.loader.await()
      expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
      await ctx.uiActionLog.record({ plugin: 'image2', action: 'edit', at: 1731600000000 })
      await mkdir(join(home, 'storages'), { recursive: true })
      const text = await readFile(join(home, 'storages', 'ui_actions.jsonl'), 'utf8')
      expect(text).toBe('{"v":1,"at":1731600000000,"plugin":"image2","action":"edit"}\n')
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })
})
