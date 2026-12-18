/** Permission defaults and selector activation through the shipped bundle patches. */
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'

it.each(['web', 'desktop'])('resolves permission composition for %s', async (profile) => {
  const base = loadOverlayPatches('base', fileURLToPath(new URL('../../base/cordis.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? []).filter(row => row.id === 'permission')
  const patches = loadOverlayPatches('web', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)))
  const permission = applyEntryPatches(base, patches.filter(patch => patch.id === 'permission'),
    (message) => { throw new Error(message) }).data
  const ui = patches.flatMap(patch => patch.insert ?? []).filter(row => row.id === 'ui-permission')
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  ctx.provide('profileContext', {
    name: profile, dir: '/', patchPath: '/cordis.patch.yml', installAnchor: '/',
    cwd: '/', home: '/', startedBundles: [], overlayPaths: [], telemetryDisabledEnv: undefined,
  })
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  let resolved: { defaultPreset?: string; presets: Record<string, { sandbox: string; approval: string }> } | undefined
  let selectorMounted = false
  ctx.loader.builtins.permission = (_ctx: Context, config: NonNullable<typeof resolved>) => { resolved = config }
  ctx.loader.builtins.selector = () => { selectorMounted = true }
  await ctx.loader.root.update([
    { ...permission[0]!, name: 'cordis:permission' },
    { ...ui[0]!, name: 'cordis:selector' },
  ])
  await ctx.loader.await()
  expect(resolved?.defaultPreset).toBe(profile === 'desktop' ? undefined : 'danger-full-access')
  expect(selectorMounted).toBe(profile === 'desktop')
  expect(resolved?.presets).toEqual({
    'read-only': { sandbox: 'read-only', approval: 'ask' },
    'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
    'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
  })
})
