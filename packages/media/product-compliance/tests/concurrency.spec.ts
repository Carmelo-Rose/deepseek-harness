/** Deterministic admission and draining checks without clocks or network resources. */
import { describe, expect, it } from 'vitest'
import { createConcurrencyLimit, mapConcurrent } from '../src/concurrency.ts'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

describe('bounded compliance work', () => {
  it('bounds admission and retains input order despite reversed completion', async () => {
    const first = deferred()
    const second = deferred()
    const started: number[] = []
    const run = mapConcurrent([0, 1, 2], 2, new AbortController().signal, async (value) => {
      started.push(value)
      if (value === 0) await first.promise
      if (value === 1) await second.promise
      return value
    })
    expect(started).toEqual([0, 1])
    second.resolve()
    await second.promise
    await Promise.resolve()
    expect(started).toEqual([0, 1, 2])
    first.resolve()
    expect(await run).toEqual([0, 1, 2])
  })

  it('drains admitted work and stops admitting after a failure', async () => {
    const blocked = deferred()
    const failure = new Error('write failed')
    const started: number[] = []
    let drained = false
    const run = mapConcurrent([0, 1, 2], 2, new AbortController().signal, async (value) => {
      started.push(value)
      if (value === 0) throw failure
      await blocked.promise
      drained = true
      return value
    })
    const outcome = expect(run).rejects.toBe(failure)
    await Promise.resolve()
    expect(started).toEqual([0, 1])
    expect(drained).toBe(false)
    blocked.resolve()
    await outcome
    expect(drained).toBe(true)
  })

  it('shares slots across callers and cancels queued work before it starts', async () => {
    const controller = new AbortController()
    const schedule = createConcurrencyLimit(1, controller.signal)
    const blocked = deferred()
    const first = schedule(() => blocked.promise)
    let started = false
    const second = schedule(async () => { started = true })
    const outcome = expect(second).rejects.toThrow('cancelled')
    controller.abort(new Error('cancelled'))
    blocked.resolve()
    await first
    await outcome
    expect(started).toBe(false)
  })
})
