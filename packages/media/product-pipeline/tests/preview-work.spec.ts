import { expect, it } from 'vitest'
import { PreviewWork } from '../src/preview-work.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function voidDeferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

it('shares a rendition without cancelling another waiter', async () => {
  const work = new PreviewWork()
  const ready = voidDeferred()
  const result = deferred<number>()
  const first = new AbortController()
  const second = new AbortController()
  let calls = 0
  let sharedSignal: AbortSignal | undefined
  const load = (signal: AbortSignal) => {
    calls++
    sharedSignal = signal
    ready.resolve()
    return result.promise
  }
  const a = work.run(undefined, 'same', 0, first.signal, load)
  const b = work.run(undefined, 'same', 0, second.signal, load)
  await ready.promise
  first.abort()
  expect(sharedSignal?.aborted).toBe(false)
  result.resolve(7)
  await expect(a).rejects.toBeDefined()
  await expect(b).resolves.toBe(7)
  expect(calls).toBe(1)
})

it('limits active work, prioritizes display requests, and removes cancelled queued work', async () => {
  const work = new PreviewWork()
  const blocked = voidDeferred()
  const allStarted = voidDeferred()
  const order: string[] = []
  let started = 0
  const signal = new AbortController().signal
  const running = Array.from({ length: 4 }, (_, index) => work.run(undefined, `running${index}`, index === 3 ? 1 : 0, signal, async () => {
    if (++started === 4) allStarted.resolve()
    await blocked.promise
  }))
  await allStarted.promise
  const low = work.run(undefined, 'low', 0, signal, async () => { order.push('thumb') })
  const high = work.run(undefined, 'high', 1, signal, async () => { order.push('display') })
  const abort = new AbortController()
  const cancelled = work.run(undefined, 'cancelled', 1, abort.signal, async () => { order.push('cancelled') })
  abort.abort()
  await expect(cancelled).rejects.toBeDefined()
  blocked.resolve()
  await Promise.all([...running, low, high])
  expect(order).toEqual(['display', 'thumb'])
})

it('keeps a foreground slot while a strip still has queued thumbnails', async () => {
  const work = new PreviewWork(2)
  const gate = voidDeferred()
  const signal = new AbortController().signal
  const order: string[] = []
  const first = work.run(undefined, 'first', 0, signal, async () => { await gate.promise })
  const next = work.run(undefined, 'next', 0, signal, async () => { order.push('next') })
  const display = work.run(undefined, 'display', 1, signal, async () => { order.push('display') })
  try {
    await display
    expect(order).toEqual(['display'])
  } finally {
    gate.resolve()
    await Promise.all([first, next])
  }
  expect(order).toEqual(['display', 'next'])
})
