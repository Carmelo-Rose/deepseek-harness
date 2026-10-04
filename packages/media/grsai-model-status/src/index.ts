/**
 * Scheduled Grsai maintenance announcements shared by image-generation admission
 * and the Image2 model picker. Checks use the anonymous catalog, never paid generation.
 * @module @deepseek-ai/dsh-grsai-model-status
 */
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-image-generation'
import z from '@deepseek-ai/schemastery'
import { parseGrsaiCatalog } from './catalog.ts'
import { nextGrsaiCheck } from './timing.ts'
import type { GrsaiModelStatus, GrsaiModelStatusSnapshot } from './types.ts'

export type { GrsaiModelStatus, GrsaiModelStatusSnapshot } from './types.ts'

/** Schedule and vendor routes for one image-generation deployment. */
export interface Config {
  /** Exact image-generation base URL this monitor may block. Required to avoid affecting other vendors. */
  generationBaseUrl: string
  /** Anonymous model-catalog endpoint used by the vendor dashboard. */
  catalogUrl?: string
  /** Public page linked alongside the announcement. */
  sourceUrl?: string
  /** IANA timezone; omitted uses the Host's timezone. */
  timeZone?: string
  /** Daily local checks, defaulting to 09:00, 13:00, and 16:00. */
  dailyTimes?: string[]
  /** Deadline for a catalog check, in milliseconds. */
  timeoutMs?: number
  /** Maximum age of a successful observation, in milliseconds. */
  staleAfterMs?: number
}

/** Loader schema for the monitor. */
export const Config = z.object({
  generationBaseUrl: z.string().required(),
  catalogUrl: z.string().default('https://eb.grsaiapi.com/client/serverGrsai/getModelListV2'),
  sourceUrl: z.string().default('https://grsai.ai/zh/dashboard/models'),
  timeZone: z.string(),
  dailyTimes: z.array(z.string()).default(['09:00', '13:00', '16:00']),
  timeoutMs: z.number().min(1).default(15_000),
  staleAfterMs: z.number().min(1).default(24 * 60 * 60 * 1000),
})

interface ResolvedConfig {
  readonly generationBaseUrl: string
  readonly catalogUrl: string
  readonly sourceUrl: string
  readonly timeZone: string
  readonly dailyTimes: readonly string[]
  readonly timeoutMs: number
  readonly staleAfterMs: number
}

function httpUrl(value: string): string {
  const url = new URL(value)
  if (!['https:', 'http:'].includes(url.protocol) || url.username !== '' || url.password !== '') {
    throw new Error('grsai-model-status: URLs must use HTTP(S) without embedded credentials')
  }
  return url.href.replace(/\/$/, '')
}

/** Apply config defaults for hand-mounted instances; the Loader path already defaulted them. */
function resolveConfig(config: Config): ResolvedConfig {
  const timeZone = config.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  new Intl.DateTimeFormat('en', { timeZone })
  /* v8 ignore next 1 -- the Config schema defaults an omitted schedule before this call. */
  const dailyTimes = [...new Set(config.dailyTimes ?? ['09:00', '13:00', '16:00'])].sort()
  if (dailyTimes.length === 0 || dailyTimes.some(time => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) {
    throw new Error('grsai-model-status: dailyTimes must contain local HH:mm times')
  }
  /* v8 ignore next 1 -- the Config schema defaults an omitted deadline before this call. */
  const timeoutMs = config.timeoutMs ?? 15_000
  /* v8 ignore next 1 -- the Config schema defaults an omitted age before this call. */
  const staleAfterMs = config.staleAfterMs ?? 24 * 60 * 60 * 1000
  if (![timeoutMs, staleAfterMs].every(value => Number.isSafeInteger(value) && value > 0)
    || timeoutMs > 2_147_483_647) throw new Error('grsai-model-status: timing budgets must be positive safe integers; timeoutMs must fit a Node timer')
  return {
    generationBaseUrl: httpUrl(config.generationBaseUrl),
    /* v8 ignore next 1 -- the Config schema defaults an omitted catalog URL before this call. */
    catalogUrl: httpUrl(config.catalogUrl ?? 'https://eb.grsaiapi.com/client/serverGrsai/getModelListV2'),
    /* v8 ignore next 1 -- the Config schema defaults an omitted source URL before this call. */
    sourceUrl: httpUrl(config.sourceUrl ?? 'https://grsai.ai/zh/dashboard/models'),
    timeZone, dailyTimes: Object.freeze(dailyTimes), timeoutMs, staleAfterMs,
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    grsaiModelStatus: GrsaiModelStatusService
  }
}

/** Host-wide scheduled catalog observations; unloading aborts and drains the current check. */
export class GrsaiModelStatusService extends Service {
  static inject = ['imageGeneration']
  static Config = Config
  private readonly config: ResolvedConfig
  private readonly lifetime = new AbortController()
  private readonly initialized: Promise<void>
  private pending: Promise<void> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private models: readonly GrsaiModelStatus[] = []
  private checkedAt: number | null = null
  private failed = true

  /**
   * @param ctx - Host context owning generation admission and reversible effects.
   * @param config - vendor route and daily check settings.
   */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'grsaiModelStatus')
    this.config = resolveConfig(config)
    ctx.effect(() => async () => {
      this.lifetime.abort()
      if (this.timer !== undefined) clearTimeout(this.timer)
      await this.pending
    })
    ctx.on('image-generation/admit', async (model, baseUrl, next) => {
      if (httpUrl(baseUrl) === this.config.generationBaseUrl) {
        await this.initialized
        const status = this.snapshot().models.find(row => row.model === model)
        if (status?.status === 'maintenance') {
          throw new Error(`模型 ${model} 维护中${status.message === '' ? '' : `：${status.message}`}。请选择其他模型`)
        }
      }
      await next()
    })
    this.initialized = this.check().then(() => { this.arm() })
  }

  protected [Service.init](): Promise<void> { return this.initialized }

  /**
   * Read the current observation without contacting the vendor. Failed or expired
   * observations become unknown and do not block generation.
   * @returns immutable model statuses and the daily schedule.
   */
  snapshot(): GrsaiModelStatusSnapshot {
    const now = Date.now()
    const unknown = this.failed || this.checkedAt === null || now < this.checkedAt
      || now - this.checkedAt >= this.config.staleAfterMs
    return Object.freeze({
      sourceUrl: this.config.sourceUrl, timeZone: this.config.timeZone,
      dailyTimes: this.config.dailyTimes, checkedAt: this.checkedAt, unknown,
      nextCheckAt: nextGrsaiCheck(now, this.config.timeZone, this.config.dailyTimes),
      models: unknown ? Object.freeze(this.models.map(row => Object.freeze({ ...row, status: 'unknown' as const }))) : this.models,
    })
  }

  private check(): Promise<void> {
    this.pending = this.readCatalog()
    return this.pending
  }

  private async readCatalog(): Promise<void> {
    try {
      const response = await fetch(this.config.catalogUrl, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', redirect: 'error',
        signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(this.config.timeoutMs)]),
      })
      if (!response.ok) throw new Error(`catalog HTTP ${String(response.status)}`)
      const value: unknown = await response.json()
      const models = parseGrsaiCatalog(value)
      if (this.lifetime.signal.aborted) return
      this.models = models
      this.checkedAt = Date.now()
      this.failed = false
    } catch (error: unknown) {
      if (this.lifetime.signal.aborted) return
      this.failed = true
      this.ctx.logger.warn(`grsai-model-status: catalog check failed: ${String(error)}`)
    }
    this.ctx.emit('grsai-model-status/changed')
  }

  private arm(): void {
    if (this.lifetime.signal.aborted) return
    const target = nextGrsaiCheck(Date.now(), this.config.timeZone, this.config.dailyTimes)
    const drive = (): void => {
      /* v8 ignore next 1 -- disposal clears this timer, and arm() checks the same signal before drive runs. */
      if (this.lifetime.signal.aborted) return
      const delay = target - Date.now()
      if (delay > 0) {
        this.timer = setTimeout(drive, delay)
        this.timer.unref()
        return
      }
      this.timer = undefined
      void this.check().then(() => { this.arm() })
    }
    drive()
  }
}

export default GrsaiModelStatusService
