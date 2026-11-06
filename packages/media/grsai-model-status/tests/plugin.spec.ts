import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import GrsaiModelStatusService, { type Config } from '../src/index.ts'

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

/** Announce maintenance without a vendor explanation. */
const blankMessage = () => new Response(JSON.stringify({
  code: 0, data: { list: [{ ...row, maintenance: '' }] },
}))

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

  it('marks a failed synchronization unknown and recovers from its retry', async () => {
    await mount()
    fetchMock.mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(ctx.grsaiModelStatus.snapshot()).toMatchObject({ unknown: true, models: [{ status: 'unknown' }] })
    await expect(admit()).resolves.toBeUndefined()
    fetchMock.mockResolvedValueOnce(response(false))
    await vi.advanceTimersByTimeAsync(60 * 1000)
    expect(ctx.grsaiModelStatus.snapshot()).toMatchObject({ unknown: false, models: [{ status: 'available' }] })
    await expect(admit()).resolves.toBeUndefined()
  })

  it('retries a failed startup check without delaying startup and notifies on recovery', async () => {
    fetchMock.mockRejectedValueOnce(new Error('timed out'))
    fiber = ctx.plugin(GrsaiModelStatusService, { generationBaseUrl: baseUrl, catalogUrl, timeZone: 'Asia/Shanghai' })
    await fiber
    expect(ctx.grsaiModelStatus.snapshot()).toMatchObject({ unknown: true, checkedAt: null })
    const changed = vi.fn()
    ctx.on('grsai-model-status/changed', changed)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(ctx.grsaiModelStatus.snapshot().unknown).toBe(false)
    expect(changed).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('stops after the retry budget and gives the next daily failure a fresh budget', async () => {
    fetchMock.mockRejectedValue(new Error('down'))
    fiber = ctx.plugin(GrsaiModelStatusService, { generationBaseUrl: baseUrl, catalogUrl, timeZone: 'Asia/Shanghai' })
    await fiber
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(6)
    await vi.advanceTimersByTimeAsync(54 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(6)
    await vi.advanceTimersByTimeAsync(60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(7)
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(12)
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(12)
  })

  it('lets a daily time that precedes the retry run instead of it', async () => {
    vi.setSystemTime(new Date('2026-10-04T08:59:30+08:00'))
    fetchMock.mockRejectedValueOnce(new Error('down'))
    fiber = ctx.plugin(GrsaiModelStatusService, { generationBaseUrl: baseUrl, catalogUrl, timeZone: 'Asia/Shanghai' })
    await fiber
    await vi.advanceTimersByTimeAsync(30 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(ctx.grsaiModelStatus.snapshot().unknown).toBe(false)
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('unloading cancels a pending retry', async () => {
    fetchMock.mockRejectedValueOnce(new Error('down'))
    fiber = ctx.plugin(GrsaiModelStatusService, { generationBaseUrl: baseUrl, catalogUrl, timeZone: 'Asia/Shanghai' })
    await fiber
    await fiber.dispose()
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('waits for the daily time when retries are disabled', async () => {
    fetchMock.mockRejectedValueOnce(new Error('down'))
    fiber = ctx.plugin(GrsaiModelStatusService, { generationBaseUrl: baseUrl, catalogUrl, timeZone: 'Asia/Shanghai', maxRetries: 0 })
    await fiber
    await vi.advanceTimersByTimeAsync(59 * 60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60 * 1000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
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

  it('discards a catalog read that completes after unloading', async () => {
    await mount()
    const changed = vi.fn()
    ctx.on('grsai-model-status/changed', changed)
    let finish: ((value: Response) => void) | undefined
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const advance = vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(2) })
    const disposing = fiber.dispose()
    finish?.(response())
    await disposing
    await advance
    expect(changed).not.toHaveBeenCalled()
  })

  it('refuses a maintenance announcement that carries no explanation', async () => {
    fetchMock.mockResolvedValueOnce(blankMessage())
    await mount()
    await expect(admit()).rejects.toThrow('模型 gpt-image-2.5-sunburst 维护中。请选择其他模型')
  })
})

describe('monitor configuration', () => {
  async function mountWith(config: Config) {
    const mounted = ctx.plugin(GrsaiModelStatusService, config)
    await mounted
    await vi.waitFor(() => { expect(ctx.grsaiModelStatus.snapshot().checkedAt).not.toBeNull() })
    return mounted
  }

  it('reads the vendor catalog and announcement defaults', async () => {
    await mountWith({ generationBaseUrl: baseUrl })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://eb.grsaiapi.com/client/serverGrsai/getModelListV2', expect.objectContaining({ method: 'POST' }),
    )
    expect(ctx.grsaiModelStatus.snapshot()).toMatchObject({
      sourceUrl: 'https://grsai.ai/zh/dashboard/models', dailyTimes: ['09:00', '13:00', '16:00'],
    })
  })

  it('trims trailing slashes and collapses duplicate daily times', async () => {
    await mountWith({
      generationBaseUrl: `${baseUrl}/`, catalogUrl: `${catalogUrl}/`, sourceUrl: 'https://status.example/dashboard/',
      dailyTimes: ['16:00', '09:00', '09:00'], timeoutMs: 5_000, staleAfterMs: 3_600_000, timeZone: 'Asia/Shanghai',
    })
    expect(fetchMock).toHaveBeenCalledWith(catalogUrl, expect.anything())
    expect(ctx.grsaiModelStatus.snapshot()).toMatchObject({
      sourceUrl: 'https://status.example/dashboard', dailyTimes: ['09:00', '16:00'],
    })
  })

  it('rejects a time zone that Intl cannot resolve', async () => {
    await expect(ctx.plugin(GrsaiModelStatusService, { generationBaseUrl: baseUrl, timeZone: 'Mars/Olympus' }))
      .rejects.toThrow(RangeError)
  })

  // The loader schema checks numeric bounds; resolveConfig validates URL schemes, time formats, and timer budgets.
  it.each([
    ['a non-HTTP generation URL', { generationBaseUrl: 'ftp://generation.example' }, /URLs must use/],
    ['generation URL credentials', { generationBaseUrl: 'https://user:pass@generation.example' }, /URLs must use/],
    ['a non-HTTP catalog URL', { generationBaseUrl: baseUrl, catalogUrl: 'javascript:alert(1)' }, /URLs must use/],
    ['catalog URL credentials', { generationBaseUrl: baseUrl, catalogUrl: 'https://user:pass@catalog.example' }, /URLs must use/],
    ['an unanchored daily time', { generationBaseUrl: baseUrl, dailyTimes: ['9:00'] }, /dailyTimes must contain/],
    ['an out-of-range daily time', { generationBaseUrl: baseUrl, dailyTimes: ['24:00'] }, /dailyTimes must contain/],
    ['no daily time', { generationBaseUrl: baseUrl, dailyTimes: [] }, /dailyTimes must contain/],
    ['a zero request deadline', { generationBaseUrl: baseUrl, timeoutMs: 0 }, /expected number >= 1/],
    ['a fractional observation age', { generationBaseUrl: baseUrl, staleAfterMs: 1.5 }, /positive safe integers/],
    ['a deadline beyond a Node timer', { generationBaseUrl: baseUrl, timeoutMs: 2_147_483_648 }, /must fit a Node timer/],
    ['a zero retry delay', { generationBaseUrl: baseUrl, retryDelayMs: 0 }, /expected number >= 1/],
    ['a fractional retry delay', { generationBaseUrl: baseUrl, retryDelayMs: 1.5 }, /positive safe integers/],
    ['a retry delay beyond a Node timer', { generationBaseUrl: baseUrl, retryDelayMs: 2_147_483_648 }, /must fit a Node timer/],
    ['a negative retry budget', { generationBaseUrl: baseUrl, maxRetries: -1 }, /expected number >= 0/],
    ['a fractional retry budget', { generationBaseUrl: baseUrl, maxRetries: 1.5 }, /maxRetries must be/],
  ] satisfies [string, Config, RegExp][])(
    'refuses %s', async (_label, config, message) => {
      await expect(ctx.plugin(GrsaiModelStatusService, config)).rejects.toThrow(message)
    },
  )
})
