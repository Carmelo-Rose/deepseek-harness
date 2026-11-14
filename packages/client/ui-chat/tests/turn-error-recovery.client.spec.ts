/** Model actions chosen from a terminal turn failure. */
import { expect, it, vi } from 'vitest'
import { loadTurnErrorOffer, recommendSwitch, restoreTarget } from '../src/client/chat/turn-error-recovery.ts'

const gemma = { provider: 'openrouter', model: 'google/gemma-4-31b-it:free' }
const nemotron = { provider: 'openrouter', model: 'nvidia/nemotron-3-super-120b-a12b:free' }
const flash = { provider: 'deepseek-official', model: 'deepseek-v4-flash' }
const groups = [
  { id: 'openrouter', models: [
    { id: gemma.model, name: 'Gemma 4 31B (free)' },
    { id: nemotron.model, name: 'Nemotron 3 Super (free)' },
  ] },
  { id: 'deepseek-official', models: [{ id: flash.model, name: 'DeepSeek-V4.1-Flash' }] },
]

it('recommends a non-free model other than the one that failed', () => {
  expect(recommendSwitch(groups, gemma)).toEqual({ ...flash, name: 'DeepSeek-V4.1-Flash' })
  const openrouter = groups[0]
  const deepseek = groups[1]
  if (openrouter === undefined || deepseek === undefined) throw new Error('fixture groups')
  expect(recommendSwitch([openrouter], gemma)).toEqual({
    ...nemotron, name: 'Nemotron 3 Super (free)',
  })
  expect(recommendSwitch([deepseek], flash)).toBeNull()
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
  const offer = loadTurnErrorOffer({
    code: 'SERVER',
    groups,
    remembered: { current: gemma },
    current: gemma,
    select: (route) => { selected.push(route.model); return Promise.resolve(true) },
    retry: () => { retried += 1; return Promise.resolve() },
  })
  expect(offer).toMatchObject({ kind: 'switch', name: 'DeepSeek-V4.1-Flash' })
  await offer?.run()
  expect(selected).toEqual([flash.model])
  expect(retried).toBe(1)

  const refused = vi.fn<(route: { model: string }) => Promise<boolean>>().mockResolvedValue(false)
  const retry = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const blocked = loadTurnErrorOffer({
    code: 'RATE_LIMIT',
    groups,
    remembered: { current: gemma },
    current: gemma,
    select: refused,
    retry,
  })
  await blocked?.run()
  expect(retry).not.toHaveBeenCalled()
})

it('restores the previous model after a failed switch or an unavailable model', async () => {
  const selected: string[] = []
  const offer = loadTurnErrorOffer({
    code: 'MODEL_SWITCH_COMPACTION_FAILED',
    groups,
    remembered: { previous: gemma, current: nemotron, lastUsed: gemma },
    current: nemotron,
    select: (route) => { selected.push(route.model); return Promise.resolve(true) },
    retry: () => Promise.resolve(),
  })
  expect(offer).toMatchObject({ kind: 'restore', name: 'Gemma 4 31B (free)' })
  await offer?.run()
  expect(selected).toEqual([gemma.model])

  const unavailable = loadTurnErrorOffer({
    code: 'MODEL_UNAVAILABLE',
    groups,
    remembered: { lastUsed: gemma, current: nemotron },
    current: nemotron,
    select: () => Promise.resolve(true),
    retry: () => Promise.resolve(),
  })
  expect(unavailable).toMatchObject({ kind: 'restore', name: 'Gemma 4 31B (free)' })
})
