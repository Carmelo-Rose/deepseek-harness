/** Model actions chosen from a terminal turn failure. */
import { expect, it, vi } from 'vitest'
import {
  failureRecoveryEnabled, loadTurnErrorOffers, noteUnrecordedDefault, observeSelection,
  previousRouteFromLog, recommendSwitch, restoreTarget, type RememberedRoute,
} from '../src/client/chat/turn-error-recovery.ts'

const gemma = { provider: 'openrouter', model: 'google/gemma-4-31b-it:free' }
const nemotron = { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b:free' }
const flash = { provider: 'deepseek-official', model: 'deepseek-v4-flash' }
const pro = { provider: 'deepseek-official', model: 'deepseek-v4-pro' }
const groups = [
  { id: 'openrouter', models: [
    { id: gemma.model, name: 'Gemma 4 31B (free)' },
    { id: nemotron.model, name: 'Nemotron 3 Super (free)' },
  ] },
  { id: 'deepseek-official', models: [
    { id: flash.model, name: 'DeepSeek-V4.1-Flash' },
    { id: pro.model, name: 'DeepSeek-V4-Pro' },
  ] },
]

it('recommends a non-free model other than the one that failed', () => {
  expect(recommendSwitch(groups, gemma)).toEqual({ ...flash, name: 'DeepSeek-V4.1-Flash' })
  const openrouter = groups[0]
  const deepseek = groups[1]
  if (openrouter === undefined || deepseek === undefined) throw new Error('fixture groups')
  expect(recommendSwitch([openrouter], gemma)).toEqual({
    ...nemotron, name: 'Nemotron 3 Super (free)',
  })
  expect(recommendSwitch([deepseek], flash)).toEqual({ ...pro, name: 'DeepSeek-V4-Pro' })
  expect(recommendSwitch(groups, flash, { unusableProviders: ['deepseek-official'] })).toEqual({
    ...gemma, name: 'Gemma 4 31B (free)',
  })
  expect(recommendSwitch([deepseek], flash, { unusableProviders: ['deepseek-official'] })).toBeNull()
  expect(recommendSwitch(groups, gemma, { unusableModels: [flash] })).toEqual({ ...pro, name: 'DeepSeek-V4-Pro' })
})

it('restores the route captured before the switch, then the unused last request', () => {
  expect(restoreTarget({ previous: gemma, current: nemotron }, nemotron)).toEqual(gemma)
  expect(restoreTarget({ lastUsed: gemma, current: nemotron }, nemotron)).toEqual(gemma)
  expect(restoreTarget({ previous: gemma, current: gemma }, gemma)).toBeNull()
  expect(restoreTarget({ lastUsed: nemotron, current: nemotron }, nemotron)).toBeNull()
})

it('switches after a rate limit or upstream failure and retries only after the selection is accepted', async () => {
  const selected: string[] = []
  let retried = 0
  const offers = loadTurnErrorOffers({
    code: 'SERVER',
    groups,
    remembered: { current: gemma },
    current: gemma,
    select: (route) => { selected.push(route.model); return Promise.resolve(true) },
    retry: () => { retried += 1; return Promise.resolve() },
  })
  expect(offers).toMatchObject([{ kind: 'switch', name: 'DeepSeek-V4.1-Flash' }])
  await offers[0]?.run()
  expect(selected).toEqual([flash.model])
  expect(retried).toBe(1)

  const refused = vi.fn<(route: { model: string }) => Promise<boolean>>().mockResolvedValue(false)
  const retry = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const blocked = loadTurnErrorOffers({
    code: 'RATE_LIMIT',
    groups,
    remembered: { current: gemma },
    current: gemma,
    select: refused,
    retry,
  })
  await blocked[0]?.run()
  expect(retry).not.toHaveBeenCalled()
})

it('offers a switch after an invalid API key and skips that provider', async () => {
  const remembered = { current: flash }
  const offers = loadTurnErrorOffers({
    code: 'AUTH',
    groups,
    remembered,
    current: flash,
    select: () => Promise.resolve(true),
    retry: () => Promise.resolve(),
  })
  expect(offers.map(action => action.kind)).toEqual(['switch'])
  expect(offers[0]).toMatchObject({ name: 'Gemma 4 31B (free)' })
  expect(remembered).toMatchObject({ unusableProviders: ['deepseek-official'] })
})

it('restores the previous model after any later failure once the Session has switched', async () => {
  const selected: string[] = []
  const offers = loadTurnErrorOffers({
    code: 'RATE_LIMIT',
    groups,
    remembered: { previous: flash, current: gemma, unusableProviders: ['deepseek-official'] },
    current: gemma,
    select: (route) => { selected.push(`${route.provider}/${route.model}`); return Promise.resolve(true) },
    retry: () => Promise.resolve(),
  })
  expect(offers.map(action => action.kind)).toEqual(['switch', 'restore'])
  expect(offers[0]).toMatchObject({ name: 'Nemotron 3 Super (free)' })
  expect(offers[1]).toMatchObject({ name: 'DeepSeek-V4.1-Flash' })
  await offers[1]?.run()
  expect(selected).toEqual([`${flash.provider}/${flash.model}`])

  const auth = loadTurnErrorOffers({
    code: 'AUTH',
    groups,
    remembered: { previous: gemma, current: flash },
    current: flash,
    select: () => Promise.resolve(true),
    retry: () => Promise.resolve(),
  })
  expect(auth.map(action => action.kind)).toEqual(['switch', 'restore'])
  expect(auth[1]).toMatchObject({ name: 'Gemma 4 31B (free)' })
})

it('offers a member only a continuation of the current turn, including a missing credential', async () => {
  const selected: string[] = []
  let retried = 0
  const offers = loadTurnErrorOffers({
    code: 'MISSING_CREDENTIAL',
    audience: 'member',
    groups,
    remembered: { previous: flash, current: gemma },
    current: gemma,
    select: (route) => { selected.push(route.model); return Promise.resolve(true) },
    retry: () => { retried += 1; return Promise.resolve() },
  })
  expect(offers.map(action => action.kind)).toEqual(['retry'])
  await offers[0]?.run()
  expect(retried).toBe(1)
  expect(selected).toEqual([])
})

it('does not recommend a model switch for a missing credential', () => {
  const offers = loadTurnErrorOffers({
    code: 'MISSING_CREDENTIAL',
    groups,
    remembered: { previous: flash, current: gemma },
    current: gemma,
    select: () => Promise.resolve(true),
    retry: () => Promise.resolve(),
  })
  expect(offers).toEqual([])
})

it('records a manual switch made before the first failure and restores it without sending', async () => {
  const entry: RememberedRoute = {}
  observeSelection(entry, undefined)
  noteUnrecordedDefault(entry, flash)
  observeSelection(entry, gemma)
  const selected: string[] = []
  let retried = 0
  const offers = loadTurnErrorOffers({
    code: 'RATE_LIMIT',
    groups,
    remembered: entry,
    current: gemma,
    select: (route) => { selected.push(route.model); return Promise.resolve(true) },
    retry: () => { retried += 1; return Promise.resolve() },
  })
  const restore = offers.find(action => action.kind === 'restore')
  expect(restore).toMatchObject({ name: 'DeepSeek-V4.1-Flash' })
  await restore?.run()
  expect(selected).toEqual([flash.model])
  expect(retried).toBe(0)
})

it('does not invent a previous model when the chat opens on the current selection', () => {
  const entry: RememberedRoute = {}
  observeSelection(entry, gemma)
  noteUnrecordedDefault(entry, flash)
  expect(entry.previous).toBeUndefined()
  const late: RememberedRoute = { openedWithoutSelection: true, captureDefaultAsPrevious: true, current: gemma }
  noteUnrecordedDefault(late, gemma)
  expect(late.previous).toBeUndefined()
})

it('folds the closer previous route from the session log', () => {
  expect(previousRouteFromLog([
    { type: 'request/header', route: flash },
    { type: 'model/selection', route: gemma },
    { type: 'model/selection', route: nemotron },
    { type: 'request/header', route: nemotron },
  ], nemotron)).toEqual(gemma)
  expect(previousRouteFromLog([{ type: 'request/header', route: gemma }], gemma)).toBeNull()
})

it('enables recovery only while the failure is the latest turn', () => {
  expect(failureRecoveryEnabled(3, 3)).toBe(true)
  expect(failureRecoveryEnabled(2, 3)).toBe(false)
  expect(failureRecoveryEnabled(3, undefined)).toBe(false)
})

it('hides restore when the previous model is no longer listed', () => {
  const deepseek = groups[1]
  if (deepseek === undefined) throw new Error('fixture groups')
  const offers = loadTurnErrorOffers({
    code: 'RATE_LIMIT',
    groups: [deepseek],
    remembered: { previous: gemma, current: flash },
    current: flash,
    select: () => Promise.resolve(true),
    retry: () => Promise.resolve(),
  })
  expect(offers.map(action => action.kind)).toEqual(['switch'])
})

it('restores the previous model without resending', async () => {
  const selected: string[] = []
  let retried = 0
  const offers = loadTurnErrorOffers({
    code: 'RATE_LIMIT',
    groups,
    remembered: { previous: flash, current: gemma },
    current: gemma,
    select: (route) => { selected.push(route.model); return Promise.resolve(true) },
    retry: () => { retried += 1; return Promise.resolve() },
  })
  const restore = offers.find(action => action.kind === 'restore')
  await restore?.run()
  expect(selected).toEqual([flash.model])
  expect(retried).toBe(0)
})

it('hides the switch when every other listed model is already unusable', () => {
  const openrouter = groups[0]
  const deepseek = groups[1]
  if (openrouter === undefined || deepseek === undefined) throw new Error('fixture groups')
  const gemmaOnly = openrouter.models[0]
  if (gemmaOnly === undefined) throw new Error('fixture groups')
  const offers = loadTurnErrorOffers({
    code: 'SERVER',
    groups: [{ id: openrouter.id, models: [gemmaOnly] }, deepseek],
    remembered: {
      previous: gemma,
      current: flash,
      unusableProviders: ['deepseek-official'],
      unusableModels: [gemma],
    },
    current: flash,
    select: () => Promise.resolve(true),
    retry: () => Promise.resolve(),
  })
  expect(offers.map(action => action.kind)).toEqual(['restore'])
})

it('restores the previous model after a failed switch or an unavailable model', async () => {
  const selected: string[] = []
  const offers = loadTurnErrorOffers({
    code: 'MODEL_SWITCH_COMPACTION_FAILED',
    groups,
    remembered: { previous: gemma, current: nemotron, lastUsed: gemma },
    current: nemotron,
    select: (route) => { selected.push(route.model); return Promise.resolve(true) },
    retry: () => Promise.resolve(),
  })
  expect(offers.find(action => action.kind === 'restore')).toMatchObject({ name: 'Gemma 4 31B (free)' })
  await offers.find(action => action.kind === 'restore')?.run()
  expect(selected).toEqual([gemma.model])

  const unavailable = loadTurnErrorOffers({
    code: 'MODEL_UNAVAILABLE',
    groups,
    remembered: { lastUsed: gemma, current: nemotron },
    current: nemotron,
    select: () => Promise.resolve(true),
    retry: () => Promise.resolve(),
  })
  expect(unavailable.find(action => action.kind === 'restore')).toMatchObject({ name: 'Gemma 4 31B (free)' })
})
