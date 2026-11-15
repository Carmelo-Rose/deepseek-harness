/** Real app-boot Loader + PluginManager + HMR composition test for `@deepseek-ai/dsh-recruitment-bundle`. */
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as yaml from 'js-yaml'
import { expect, it, onTestFinished } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Timer from '@deepseek-ai/cordis-plugin-timer'
import { boot, initProfile, loadProfileDirectory, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import Hmr from '@deepseek-ai/dsh-hmr'
import Llm from '@deepseek-ai/dsh-llm'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import RecruitmentService from '@deepseek-ai/dsh-recruitment'
import Sessions from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as ToolRecruitment from '@deepseek-ai/dsh-tool-recruitment'
import Tools from '@deepseek-ai/dsh-tools'
import * as BundleModule from '../src/index.ts'

/** Host-side stand-in for the Client-owned UI plugin so this Host test never imports the browser entry. */
const UiRecruitmentHost = {
  name: 'ui-recruitment',
  inject: [] as const,
  apply(_ctx: Context): void {},
}

interface Row {
  readonly id: string
  readonly name: string
}

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string
  publishConfig: { access: string }
  dependencies: Record<string, string>
  dsh: { bundle: { patch: string } }
}
const patch = yaml.load(readFileSync(new URL(`../${manifest.dsh.bundle.patch}`, import.meta.url), 'utf8'), {
  schema: entryListSchema,
}) as { insert: Row[] }[]
const rows = patch[0]?.insert ?? []

const MODULES: Readonly<Record<string, object>> = {
  '@deepseek-ai/dsh-recruitment': RecruitmentService,
  '@deepseek-ai/dsh-tool-recruitment': ToolRecruitment,
  '@deepseek-ai/dsh-ui-recruitment': UiRecruitmentHost,
}

it('omits a default export on the bundle module and declares exact patch dependencies', () => {
  expect('default' in BundleModule).toBe(false)
  expect(Loader.prototype.unwrapExports(BundleModule)).toBe(BundleModule)
  expect('default' in ToolRecruitment).toBe(false)
  expect(Loader.prototype.unwrapExports(ToolRecruitment)).toBe(ToolRecruitment)
  expect(Loader.prototype.unwrapExports(UiRecruitmentHost)).toBe(UiRecruitmentHost)

  expect(manifest.publishConfig.access).toBe('public')
  expect(manifest.dsh.bundle.patch).toBe('./cordis.patch.yml')
  expect(patch).toEqual([{
    insert: [
      { id: 'recruitment', name: '@deepseek-ai/dsh-recruitment' },
      { id: 'tool-recruitment', name: '@deepseek-ai/dsh-tool-recruitment' },
      { id: 'ui-recruitment', name: '@deepseek-ai/dsh-ui-recruitment' },
    ],
  }])
  expect(Object.keys(manifest.dependencies).sort()).toEqual(rows.map(row => row.name).sort())
})

it('boots through real Loader profile patches and toggles service, tools, and UI rows via PluginManager', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-recruitment-bundle-'))
  let owner: Context | undefined
  onTestFinished(async () => {
    await owner?.fiber.dispose()
    await rm(home, { recursive: true, force: true })
  })

  const dir = join(home, 'profiles', 'test')
  const anchor = join(home, 'package.json')
  await writeFile(anchor, JSON.stringify({ name: 'installation', dependencies: { [manifest.name]: '1.0.0' } }))
  initProfile(dir, ['fixture-base', manifest.name])

  async function writeBundle(root: string, name: string, inserted: object[]) {
    const pkgPath = join(root, 'node_modules', name)
    await mkdir(pkgPath, { recursive: true })
    await writeFile(join(pkgPath, 'package.json'), JSON.stringify({
      name,
      version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    await writeFile(join(pkgPath, 'cordis.patch.yml'), JSON.stringify([{ insert: inserted }]))
  }

  await writeBundle(dir, 'fixture-base', [
    { id: 'storage', name: 'cordis:storage' },
    { id: 'storage-json', name: 'cordis:storage-json', config: { root: join(home, 'domain-data') } },
    { id: 'storage-domain', name: 'cordis:storage-domain', config: { backend: 'json' } },
    { id: 'session', name: 'cordis:sessions' },
    { id: 'llm', name: 'cordis:llm' },
    { id: 'prompt', name: 'cordis:prompt' },
    { id: 'tools', name: 'cordis:tools' },
    { id: 'executor', name: 'cordis:executor' },
    { id: 'manager', name: 'cordis:manager' },
  ])
  await writeBundle(home, manifest.name, rows.map(row => ({ id: row.id, name: `cordis:${row.id}` })))
  await writeFile(join(dir, 'cordis.yml'), '[]\n')

  const profile: ProfileContext = {
    name: 'test',
    dir,
    home,
    cwd: home,
    patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: anchor,
    startedBundles: loadProfileDirectory('test', dir, anchor).layers.map(layer => layer.packageName),
    overlays: [],
    telemetryDisabledEnv: undefined,
  }

  const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (bootCtx) => {
    owner = bootCtx
    bootCtx.provide('profileContext', profile)
    bootCtx.provide('appReady', { onReady: (listener) => { listener(); return () => {} } })
    Object.assign(bootCtx.loader.builtins, {
      storage: Storage,
      'storage-json': StorageJson,
      'storage-domain': StorageDomain,
      sessions: Sessions,
      llm: Llm,
      prompt: SystemPrompt,
      tools: Tools,
      executor: NativeToolExecutor,
      manager: PluginManager,
      ...Object.fromEntries(rows.map(row => [row.id, MODULES[row.name]])),
    })
  })
  await ctx.plugin(Timer)
  await ctx.plugin(Hmr, { root: [], ignored: [], debounce: 0 })
  await ctx.hmr.runExclusive(async () => {})

  const toolNames = () => ctx.tools.schemas().map(s => s.name).sort()
  expect(toolNames()).toEqual(['recruitment_job', 'recruitment_match', 'recruitment_report'])
  expect(ctx.get('recruitment')).toBeDefined()

  const listed = (await ctx.pluginManager.listBundles()).find(b => b.name === manifest.name)
  expect(listed).toMatchObject({ enabled: true, optional: true })
  expect(listed?.rows.map(r => r.rowId)).toEqual(['recruitment', 'tool-recruitment', 'ui-recruitment'])

  const toggle = async (id: string, enabled: boolean) => {
    const entryId = listed?.rows.find(r => r.rowId === id)?.entryId
    if (entryId === undefined) throw new Error(`missing live row ${id}`)
    expect(await ctx.pluginManager.setPluginEnabled(entryId, enabled)).toMatchObject({ application: 'applied' })
  }

  // Disabling `recruitment` withdraws both `ctx.recruitment` and its dependent `tool-recruitment` tools.
  await toggle('recruitment', false)
  expect(ctx.get('recruitment')).toBeUndefined()
  expect(toolNames()).toEqual([])

  await toggle('recruitment', true)
  expect(ctx.get('recruitment')).toBeDefined()
  expect(toolNames()).toEqual(['recruitment_job', 'recruitment_match', 'recruitment_report'])
  expect(yaml.load(await readFile(profile.patchPath, 'utf8'))).toEqual([])
}, 30_000)
