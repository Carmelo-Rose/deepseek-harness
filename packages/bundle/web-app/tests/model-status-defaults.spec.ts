/** Maintenance monitoring from the shipped Web and Desktop bundle rows. */
import { fileURLToPath } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { applyEntryPatches } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import GrsaiModelStatus from '@deepseek-ai/dsh-grsai-model-status'
import { expect, it, onTestFinished, vi } from 'vitest'

class GenerationDependency extends Service {
  constructor(ctx: Context) { super(ctx, 'imageGeneration') }
}

it.each([
  { baseUrl: undefined, override: undefined, enabled: false },
  { baseUrl: 'https://generation.example', override: undefined, enabled: true },
  { baseUrl: 'https://generation.example', override: true, enabled: false },
])('loads maintenance monitoring with $baseUrl and disabled override $override', async ({ baseUrl, override, enabled }) => {
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
  vi.stubEnv('MONO_IMAGE_BASE_URL', baseUrl)
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
    code: 0, data: { list: [{
      name: 'gpt-image-2.5-sunburst', type: 'image', closeModel: true, maintenance: '维护中',
    }] },
  })))
  vi.stubGlobal('fetch', fetchMock)
  const rows = loadOverlayPatches('model-status-defaults', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? []).filter(row => row.id === 'grsai-model-status')
  expect(rows).toHaveLength(1)
  expect(rows[0]!.name).toBe('@deepseek-ai/dsh-grsai-model-status')
  const configured = applyEntryPatches(rows, override === undefined ? [] : [{ id: 'grsai-model-status', disabled: override }],
    (message) => { throw new Error(message) }).data
  await ctx.plugin(GenerationDependency)
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  ctx.loader.builtins.monitor = GrsaiModelStatus
  await ctx.loader.root.update([{ ...configured[0]!, name: 'cordis:monitor' }])
  await ctx.loader.await()
  expect(ctx.loader.resolve('grsai-model-status').disabled).toBe(!enabled)
  if (!enabled) {
    expect(ctx.get('grsaiModelStatus')).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
    return
  }
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(ctx.grsaiModelStatus.snapshot()).toMatchObject({
    unknown: false,
    timeZone: 'Asia/Shanghai', dailyTimes: ['09:00', '13:00', '16:00'],
    models: [{ model: 'gpt-image-2.5-sunburst', status: 'maintenance', message: '维护中' }],
  })
  await expect(ctx.waterfall('image-generation/admit', 'gpt-image-2.5-sunburst', baseUrl!, async () => {}))
    .rejects.toThrow('维护中')
})
