/**
 * Tests for the entitlement-policy home: the unconfigured composition that
 * narrows nothing, the narrowing an `allow` table applies, the loud failure a
 * misconfigured value produces at `declare()`, daily metering with its
 * timezone-local reset, and the disposal every registry contribution owes.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { Session } from '@deepseek-ai/dsh-session-store'
import type { SessionId } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import { brandString } from '@deepseek-ai/dsh-brand'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import type { KvUnit } from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import EntitlementPolicyService, {
  entitlementOperationId, EntitlementDeclarationConflict, EntitlementOperationConflict, entitlementUsageDomainSpec, entitlementUsageKey,
} from '../src/index.ts'
import type { Config } from '../src/index.ts'

declare module '../src/types.ts' {
  interface EntitlementMap {
    'test.model': 'alpha' | 'beta' | 'gamma'
    'test.size': '2K' | '4K'
  }
}

const MODELS = ['alpha', 'beta', 'gamma'] as const
const SIZES = ['2K', '4K'] as const

const contexts: Context[] = []
const roots: string[] = []

async function mount(
  config: Partial<Config> = {},
  options: { root?: string; beforePolicy?: (context: Context) => Promise<void> } = {},
): Promise<Context> {
  const root = options.root ?? await mkdtemp(join(tmpdir(), 'dsh-entitlement-'))
  if (options.root === undefined) roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(root, 'storage') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await options.beforePolicy?.(ctx)
  await ctx.plugin(EntitlementPolicyService, { resetTimezone: 'Asia/Shanghai', ...config })
  return ctx
}

/** Create a detached Session for projection tests without a persistence backend. */
async function createProjectionSession(ctx: Context): Promise<Session> {
  const data = await ctx.sessionData.create(brandString<SessionId>('entitlement-test'))
  ctx.effect(() => () => data.close())
  return Session.fromData(data, { mode: 'create' })
}

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(contexts.splice(0).map(item => item.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  vi.restoreAllMocks()
})

describe('unconfigured composition', () => {
  it('permits every declared value, which is what keeps existing profiles unchanged', async () => {
    const ctx = await mount()
    ctx.entitlementPolicy.declare('test.model', MODELS)
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual([...MODELS])
    expect(ctx.entitlementPolicy.check([{ key: 'test.model', value: 'gamma' }], 8)).toBeUndefined()
  })

  it('meters nothing, so no value ever runs out', async () => {
    const ctx = await mount()
    ctx.entitlementPolicy.declare('test.model', MODELS)
    await ctx.entitlementPolicy.consume([{ key: 'test.model', value: 'alpha' }], 1_000_000)
    expect(ctx.entitlementPolicy.check([{ key: 'test.model', value: 'alpha' }], 1)).toBeUndefined()
    expect(ctx.entitlementPolicy.remainingOf({ key: 'test.model', value: 'alpha' })).toBeUndefined()
  })
})

describe('narrowing', () => {
  it('keeps a shared vocabulary until every consumer registration releases it', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    const first = ctx.entitlementPolicy.declare('test.model', MODELS)
    const second = ctx.entitlementPolicy.declare('test.model', [...MODELS])
    first()
    first()
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual(['alpha'])
    second()
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual([])
  })

  it('rejects differing values or order without replacing the active declaration', async () => {
    const ctx = await mount()
    ctx.entitlementPolicy.declare('test.model', MODELS)
    expect(() => ctx.entitlementPolicy.declare('test.model', ['alpha'])).toThrow(EntitlementDeclarationConflict)
    expect(() => ctx.entitlementPolicy.declare('test.model', [...MODELS].reverse())).toThrow(EntitlementDeclarationConflict)
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual([...MODELS])
  })

  it('does not let a stale disposer remove a later declaration', async () => {
    const ctx = await mount()
    const previous = ctx.entitlementPolicy.declare('test.model', ['alpha'])
    previous()
    ctx.entitlementPolicy.declare('test.model', ['beta'])
    previous()
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual(['beta'])
  })

  it('releases only the disposed consumer effect in a composition with two declarations', async () => {
    const ctx = await mount()
    const first = await ctx.plugin({ name: 'first-consumer', inject: ['entitlementPolicy'], apply: (scope: Context) => {
      scope.effect(() => scope.entitlementPolicy.declare('test.model', MODELS), 'first model choices')
    } })
    const second = await ctx.plugin({ name: 'second-consumer', inject: ['entitlementPolicy'], apply: (scope: Context) => {
      scope.effect(() => scope.entitlementPolicy.declare('test.model', MODELS), 'second model choices')
    } })
    await first.dispose()
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual([...MODELS])
    await second.dispose()
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual([])
  })

  it('keeps the permitted subset in the consumer display order', async () => {
    const ctx = await mount({ allow: { 'test.model': ['gamma', 'alpha'] } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual(['alpha', 'gamma'])
  })

  it('refuses a value outside the permitted set', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    const denial = ctx.entitlementPolicy.check([{ key: 'test.model', value: 'beta' }], 1)
    expect(denial?.reason).toBe('not-allowed')
    expect(denial?.message).toContain('beta')
  })

  it('reads an undeclared key as empty rather than unrestricted', async () => {
    const ctx = await mount()
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual([])
  })

  it('does not enforce a charge against a key nothing has declared', async () => {
    // Unlike allowedOf, check() cannot refuse a key it has no vocabulary for:
    // there is nothing to compare the charge's value against, so the loop
    // skips it and the charge passes through unjudged.
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    expect(ctx.entitlementPolicy.check([{ key: 'test.model', value: 'beta' }], 1)).toBeUndefined()
  })
})

describe('isAllowed', () => {
  it('agrees with allowedOf for a permitted and a refused value', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    expect(ctx.entitlementPolicy.isAllowed('test.model', 'alpha')).toBe(true)
    expect(ctx.entitlementPolicy.isAllowed('test.model', 'beta')).toBe(false)
  })
})

describe('misconfiguration fails loud', () => {
  it('rejects an allow value the consumer does not offer', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha', 'delta'] } })
    expect(() => ctx.entitlementPolicy.declare('test.model', MODELS))
      .toThrow(/"delta".*does not offer/)
  })

  it('rejects a dailyLimits value the consumer does not offer', async () => {
    const ctx = await mount({ dailyLimits: { 'test.model': { omega: 5 } } })
    expect(() => ctx.entitlementPolicy.declare('test.model', MODELS))
      .toThrow(/"omega".*does not offer/)
  })

  it('rejects an unusable reset timezone at load', async () => {
    await expect(mount({ resetTimezone: 'Mars/Olympus' })).rejects.toThrow()
  })
})

describe('daily quota', () => {
  it('admits the whole request against the remaining balance', async () => {
    const ctx = await mount({ dailyLimits: { 'test.model': { alpha: 4 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    expect(ctx.entitlementPolicy.check([{ key: 'test.model', value: 'alpha' }], 4)).toBeUndefined()
    expect(ctx.entitlementPolicy.check([{ key: 'test.model', value: 'alpha' }], 5)?.reason)
      .toBe('quota-exhausted')
  })

  it('spends only what was committed, so a retry does not bill twice', async () => {
    const ctx = await mount({ dailyLimits: { 'test.model': { alpha: 4 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    const charge = [{ key: 'test.model' as const, value: 'alpha' }]
    // Two of four slots produced an image; the other two failed.
    await ctx.entitlementPolicy.consume(charge, 2)
    expect(ctx.entitlementPolicy.remainingOf(charge[0]!)).toBe(2)
    // The retry of one failed slot commits one image, not the whole run again.
    await ctx.entitlementPolicy.consume(charge, 1)
    expect(ctx.entitlementPolicy.remainingOf(charge[0]!)).toBe(1)
  })

  it('refuses once the day is spent', async () => {
    const ctx = await mount({ dailyLimits: { 'test.model': { alpha: 2 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    const charge = [{ key: 'test.model' as const, value: 'alpha' }]
    await ctx.entitlementPolicy.consume(charge, 2)
    expect(ctx.entitlementPolicy.check(charge, 1)?.reason).toBe('quota-exhausted')
    expect(ctx.entitlementPolicy.remainingOf(charge[0]!)).toBe(0)
  })

  it('leaves an unmetered value of a metered key alone', async () => {
    const ctx = await mount({ dailyLimits: { 'test.model': { alpha: 1 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    await ctx.entitlementPolicy.consume([{ key: 'test.model', value: 'beta' }], 99)
    expect(ctx.entitlementPolicy.check([{ key: 'test.model', value: 'beta' }], 99)).toBeUndefined()
  })

  it('resets when the configured timezone rolls over, with no sweep', async () => {
    vi.useFakeTimers()
    // 15:00 UTC is the same day in Shanghai (23:00) and the previous day in
    // Los Angeles (08:00), which is what separates the two zones below.
    vi.setSystemTime(new Date('2026-09-13T15:00:00Z'))
    const ctx = await mount({ dailyLimits: { 'test.model': { alpha: 2 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    const charge = [{ key: 'test.model' as const, value: 'alpha' }]
    await ctx.entitlementPolicy.consume(charge, 2)
    expect(ctx.entitlementPolicy.check(charge, 1)?.reason).toBe('quota-exhausted')

    // 17:00 UTC is past Shanghai midnight, so the count belongs to a new day.
    vi.setSystemTime(new Date('2026-09-13T17:00:00Z'))
    expect(ctx.entitlementPolicy.check(charge, 2)).toBeUndefined()
    expect(ctx.entitlementPolicy.remainingOf(charge[0]!)).toBe(2)
  })

  it('follows the configured zone rather than the host zone', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-13T17:00:00Z'))
    const shanghai = await mount({ dailyLimits: { 'test.model': { alpha: 1 } } })
    const angeles = await mount({
      resetTimezone: 'America/Los_Angeles',
      dailyLimits: { 'test.model': { alpha: 1 } },
    })
    shanghai.entitlementPolicy.declare('test.model', MODELS)
    angeles.entitlementPolicy.declare('test.model', MODELS)
    const charge = [{ key: 'test.model' as const, value: 'alpha' }]
    await shanghai.entitlementPolicy.consume(charge, 1)
    await angeles.entitlementPolicy.consume(charge, 1)
    // 17:00 UTC is 2026-09-14 in Shanghai and still 2026-09-13 in Los Angeles.
    vi.setSystemTime(new Date('2026-09-14T02:00:00Z'))
    // Shanghai is still on 09-14; Los Angeles has rolled from 09-13 to 09-13
    // 19:00, i.e. the same day, so both still read their spent counts.
    expect(shanghai.entitlementPolicy.remainingOf(charge[0]!)).toBe(0)
    expect(angeles.entitlementPolicy.remainingOf(charge[0]!)).toBe(0)
    // 09-14 08:00 UTC is 09-14 01:00 in Los Angeles: its day has now rolled.
    vi.setSystemTime(new Date('2026-09-14T08:00:00Z'))
    expect(angeles.entitlementPolicy.remainingOf(charge[0]!)).toBe(1)
  })
})

describe('multiple charges', () => {
  it('refuses on the first exhausted axis', async () => {
    const ctx = await mount({ dailyLimits: { 'test.size': { '4K': 1 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    ctx.entitlementPolicy.declare('test.size', SIZES)
    const charges = [
      { key: 'test.model' as const, value: 'alpha' },
      { key: 'test.size' as const, value: '4K' },
    ]
    await ctx.entitlementPolicy.consume(charges, 1)
    const denial = ctx.entitlementPolicy.check(charges, 1)
    expect(denial?.reason).toBe('quota-exhausted')
    expect(denial?.key).toBe('test.size')
  })
})

describe('durable idempotent metering', () => {
  const config = { dailyLimits: { 'test.model': { alpha: 100 }, 'test.size': { '4K': 100 } } }
  const charges = [{ key: 'test.model' as const, value: 'alpha' }, { key: 'test.size' as const, value: '4K' }]

  it('preserves all increments when ordinary and idempotent consumes overlap', async () => {
    const ctx = await mount(config)
    ctx.entitlementPolicy.declare('test.model', MODELS)
    ctx.entitlementPolicy.declare('test.size', SIZES)
    const replayId = entitlementOperationId('same-output')
    const results = await Promise.all([
      ...Array.from({ length: 20 }, () => ctx.entitlementPolicy.consume(charges, 1)),
      ...Array.from({ length: 20 }, (_, index) => ctx.entitlementPolicy.consumeOnce(entitlementOperationId(`output-${index}`), charges, 1)),
      ...Array.from({ length: 10 }, () => ctx.entitlementPolicy.consumeOnce(replayId, charges, 1)),
    ])
    expect(results.filter(result => result === true)).toHaveLength(21)
    expect(results.filter(result => result === false)).toHaveLength(9)
    expect(ctx.entitlementPolicy.remainingOf(charges[0]!)).toBe(59)
    expect(ctx.entitlementPolicy.remainingOf(charges[1]!)).toBe(59)
  })

  it('replays a committed operation after reopening real storage without spending again', async () => {
    const first = await mount(config)
    first.entitlementPolicy.declare('test.model', MODELS)
    const root = roots.at(-1)!
    const id = entitlementOperationId('crash-after-metering-before-caller-checkpoint')
    expect(await first.entitlementPolicy.consumeOnce(id, charges, 2)).toBe(true)
    expect(JSON.parse(await readFile(join(root, 'storage', 'entitlement_metering.json'), 'utf8'))).toMatchObject({
      global: { usage: { 'test.model:alpha': { used: 2 }, 'test.size:4K': { used: 2 } }, operations: { [id]: { count: 2 } } },
    })
    await first.fiber.dispose()
    contexts.splice(contexts.indexOf(first), 1)
    const restored = await mount(config, { root })
    restored.entitlementPolicy.declare('test.model', MODELS)
    expect(await restored.entitlementPolicy.consumeOnce(id, [...charges].reverse(), 2)).toBe(false)
    expect(restored.entitlementPolicy.remainingOf(charges[0]!)).toBe(98)
  })

  it('retains operation deduplication when the quota day resets', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-13T15:00:00Z'))
    const ctx = await mount(config)
    const id = entitlementOperationId('same-output-next-day')
    await ctx.entitlementPolicy.consumeOnce(id, charges, 1)
    vi.setSystemTime(new Date('2026-09-13T17:00:00Z'))
    expect(await ctx.entitlementPolicy.consumeOnce(id, charges, 1)).toBe(false)
    expect(ctx.entitlementPolicy.remainingOf(charges[0]!)).toBe(100)
  })

  it('refuses conflicting identity reuse while preserving the original usage', async () => {
    const ctx = await mount(config)
    const id = entitlementOperationId('stable-output')
    await ctx.entitlementPolicy.consumeOnce(id, charges, 1)
    await expect(ctx.entitlementPolicy.consumeOnce(id, charges, 2)).rejects.toBeInstanceOf(EntitlementOperationConflict)
    await expect(ctx.entitlementPolicy.consumeOnce(id, charges.slice(0, 1), 1)).rejects.toMatchObject({ code: 'operation-id-conflict', operationId: id })
    expect(ctx.entitlementPolicy.remainingOf(charges[0]!)).toBe(99)
  })

  it('publishes neither usage nor deduplication when the atomic backend write fails', async () => {
    let meteringUnit: KvUnit | undefined
    const ctx = await mount(config, { beforePolicy: async (context) => {
      const kv = context.storage.backend.get('json').kv!
      const open = kv.open.bind(kv)
      vi.spyOn(kv, 'open').mockImplementation(async (descriptor) => {
        const unit = await open(descriptor)
        if (descriptor.name === 'entitlement_metering') meteringUnit = unit
        return unit
      })
    } })
    if (meteringUnit === undefined) throw new Error('fixture did not capture the metering unit')
    const publish = vi.spyOn(meteringUnit, 'setGlobal').mockRejectedValueOnce(new Error('disk full'))
    const id = entitlementOperationId('failed-publish')
    await expect(ctx.entitlementPolicy.consumeOnce(id, charges, 1)).rejects.toThrow('disk full')
    expect(ctx.entitlementPolicy.remainingOf(charges[0]!)).toBe(100)
    expect(ctx.entitlementPolicy.remainingOf(charges[1]!)).toBe(100)
    expect(await ctx.entitlementPolicy.consumeOnce(id, charges, 1)).toBe(true)
    expect(publish).toHaveBeenCalledTimes(2)
    expect(ctx.entitlementPolicy.remainingOf(charges[0]!)).toBe(99)
  })

  it('copies legacy usage once without overwriting the released legacy document', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-13T15:00:00Z'))
    let legacyText = ''
    const ctx = await mount(config, { beforePolicy: async (context) => {
      const legacy = await context.storageDomain.open(entitlementUsageDomainSpec)
      await legacy.table('usage').put(entitlementUsageKey('test.model', 'alpha'), { day: '2026-09-13', used: 7 })
      await legacy.close()
      legacyText = await readFile(join(roots.at(-1)!, 'storage', 'entitlement_usage.json'), 'utf8')
    } })
    const root = roots.at(-1)!
    expect(ctx.entitlementPolicy.remainingOf(charges[0]!)).toBe(93)
    await ctx.entitlementPolicy.consumeOnce(entitlementOperationId('after-import'), charges, 1)
    expect(await readFile(join(root, 'storage', 'entitlement_usage.json'), 'utf8')).toBe(legacyText)
    await ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(ctx), 1)
    const restored = await mount(config, { root })
    expect(restored.entitlementPolicy.remainingOf(charges[0]!)).toBe(92)
    expect(await readFile(join(root, 'storage', 'entitlement_usage.json'), 'utf8')).toBe(legacyText)
  })
})

describe('projection', () => {
  it('publishes the permitted set of every declared key', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    ctx.entitlementPolicy.declare('test.size', SIZES)
    const session = await createProjectionSession(ctx)
    const view = ctx.sessionProjections.getProjections(session).values['entitlements']
    expect(view).toEqual({ 'test.model': ['alpha'], 'test.size': ['2K', '4K'] })
  })

  it('omits the daily balance, which no menu needs', async () => {
    const ctx = await mount({ dailyLimits: { 'test.model': { alpha: 3 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    const session = await createProjectionSession(ctx)
    expect(JSON.stringify(ctx.sessionProjections.getProjections(session).values['entitlements']))
      .not.toContain('3')
  })

  it('folds an unrelated committed event as the identity, since no event narrows an entitlement', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    const session = await createProjectionSession(ctx)
    const before = ctx.sessionProjections.getProjections(session).values['entitlements']
    session.append('turn/start', { turn: 1 })
    expect(ctx.sessionProjections.getProjections(session).values['entitlements']).toEqual(before)
  })
})

describe('disposal', () => {
  it('retracts a declaration when its owning fiber disposes', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    const dispose = ctx.entitlementPolicy.declare('test.model', MODELS)
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual(['alpha'])
    dispose()
    expect(ctx.entitlementPolicy.allowedOf('test.model')).toEqual([])
  })

  it('releases the usage domain when the service fiber disposes', async () => {
    const ctx = await mount({ dailyLimits: { 'test.model': { alpha: 1 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    await ctx.entitlementPolicy.consume([{ key: 'test.model', value: 'alpha' }], 1)
    await expect(ctx.fiber.dispose()).resolves.not.toThrow()
    contexts.splice(contexts.indexOf(ctx), 1)
  })
})
