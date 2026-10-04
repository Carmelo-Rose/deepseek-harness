import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import GrsaiModelStatusService from '../src/index.ts'

const baseUrl = 'https://generation.example'
const catalogUrl = 'https://catalog.example/models'
const row = { name: 'gpt-image-2.5-sunburst', type: 'image', closeModel: true, maintenance: '维护中，模型正在修复' }
const response = (closeModel = true) => new Response(JSON.stringify({ code: 0, data: { list: [{ ...row, closeModel }] } }))

class GenerationDependency extends Service {
  constructor(ctx: Context) { super(ctx, 'imageGeneration') }
}

let ctx: Context
let fiber: ReturnType<Context['plugin']>
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-04T08:00:00+08:00'))
  ctx = new Context()
  await ctx.plugin(GenerationDependency)
  fetchMock = vi.fn<typeof fetch>(async () => response())
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  await ctx.fiber.dispose()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function mount() {
  fiber = ctx.plugin(GrsaiModelStatusService, { generationBaseUrl: baseUrl, catalogUrl, timeZone: 'Asia/Shanghai' })
  await fiber
  await vi.waitFor(() =>{  expect(ctx.grsaiModelStatus.snapshot().checkedAt).not.toBeNull() })
}

const admit = (url = baseUrl) => ctx.waterfall('image-generation/admit', row.name, url, async () => {})

describe('scheduled maintenance monitor', () => {
  it('checks at startup and at 09:00, 13:00, 16:00, then next morning', async () => {
    await mount()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(catalogUrl, expect.objectContaining({ method: 'POST', body: '{}' }))
    for (const hours of [1, 4, 3, 17]) {
      await vi.advanceTimersByTimeAsync(hours * 60 * 60 * 1000)
    }
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('blocks the announced model only for its configured generation route', async () => {
    await mount()
    await expect(admit()).rejects.toThrow('维护中')
    await expect(admit('https://another-vendor.example')).resolves.toBeUndefined()
    await expect(ctx.waterfall('image-generation/admit', 'gpt-image-2.5', baseUrl, async () => {})).resolves.toBeUndefined()
  })

  it('marks a failed synchronization unknown and recovers from the next announcement', async () => {
    await mount()
    fetchMock.mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(ctx.grsaiModelStatus.snapshot()).toMatchObject({ unknown: true, models: [{ status: 'unknown' }] })
    await expect(admit()).resolves.toBeUndefined()
    fetchMock.mockResolvedValueOnce(response(false))
    await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000)
    expect(ctx.grsaiModelStatus.snapshot()).toMatchObject({ unknown: false, models: [{ status: 'available' }] })
    await expect(admit()).resolves.toBeUndefined()
  })

  it('expires a maintenance observation without treating it as current', async () => {
    await mount()
    vi.setSystemTime(new Date('2026-10-06T08:00:00+08:00'))
    expect(ctx.grsaiModelStatus.snapshot().unknown).toBe(true)
    await expect(admit()).resolves.toBeUndefined()
  })

  it('unloading removes admission and scheduled checks', async () => {
    await mount()
    await fiber.dispose()
    await expect(admit()).resolves.toBeUndefined()
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('aborts and drains an in-flight check without a late notification', async () => {
    await mount()
    const changed = vi.fn()
    ctx.on('grsai-model-status/changed', changed)
    let accepted: (() => void) | undefined
    const started = new Promise<void>((resolve) => { accepted = resolve })
    fetchMock.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
      accepted?.()
    }))
    const advance = vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    await started
    await fiber.dispose()
    await advance
    expect(changed).not.toHaveBeenCalled()
  })
})
