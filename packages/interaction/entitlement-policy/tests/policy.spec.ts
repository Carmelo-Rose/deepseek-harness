/**
 * Tests for the entitlement-policy home: the unconfigured composition that
 * narrows nothing, the narrowing an `allow` table applies, the loud failure a
 * misconfigured value produces at `declare()`, daily metering with its
 * timezone-local reset, and the disposal every registry contribution owes.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import EntitlementPolicyService from '../src/index.ts'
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

async function mount(config: Partial<Config> = {}): Promise<Context> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-entitlement-'))
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(root, 'storage') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(EntitlementPolicyService, { resetTimezone: 'Asia/Shanghai', ...config })
  return ctx
}

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(contexts.splice(0).map(item => item.fiber.dispose()))
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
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

describe('projection', () => {
  it('publishes the permitted set of every declared key', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    ctx.entitlementPolicy.declare('test.size', SIZES)
    const session = ctx.sessions.create()
    const view = ctx.sessionProjections.snapshot(session).values['entitlements']
    expect(view).toEqual({ 'test.model': ['alpha'], 'test.size': ['2K', '4K'] })
  })

  it('omits the daily balance, which no menu needs', async () => {
    const ctx = await mount({ dailyLimits: { 'test.model': { alpha: 3 } } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    const session = ctx.sessions.create()
    expect(JSON.stringify(ctx.sessionProjections.snapshot(session).values['entitlements']))
      .not.toContain('3')
  })

  it('folds an unrelated committed event as the identity, since no event narrows an entitlement', async () => {
    const ctx = await mount({ allow: { 'test.model': ['alpha'] } })
    ctx.entitlementPolicy.declare('test.model', MODELS)
    const session = ctx.sessions.create()
    const before = ctx.sessionProjections.snapshot(session).values['entitlements']
    session.append('turn/start', { turn: 1 })
    expect(ctx.sessionProjections.snapshot(session).values['entitlements']).toEqual(before)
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
