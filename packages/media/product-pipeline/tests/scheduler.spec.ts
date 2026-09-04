import { describe, expect, it } from 'vitest'
import { callerAbortError } from '../src/abort.ts'
import { ProductCutoutScheduler, ProductFolderGate } from '../src/scheduler.ts'

describe('ProductCutoutScheduler', () => {
  it('caps global cutouts and rejects an already-aborted wait', async () => {
    const scheduler = new ProductCutoutScheduler({ globalCutouts: 1, perFolderCutouts: 1 })
    let released = false
    const first = scheduler.run('a', async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
      released = true
      return 'ok'
    })
    const secondStarted = Date.now()
    const second = scheduler.run('b', async () => {
      expect(released).toBe(true)
      return 'b'
    })
    await expect(Promise.all([first, second])).resolves.toEqual(['ok', 'b'])
    expect(Date.now() - secondStarted).toBeGreaterThanOrEqual(15)

    const signal = AbortSignal.abort(new Error('stop'))
    await expect(scheduler.run('c', async () => 'x', signal)).rejects.toThrow('stop')
  })

  it('holds exclusive until cutouts drain', async () => {
    const scheduler = new ProductCutoutScheduler({ globalCutouts: 2, perFolderCutouts: 2 })
    const order: string[] = []
    let enteredCutout!: () => void
    const inCutout = new Promise<void>((resolve) => {
      enteredCutout = resolve
    })
    const cutout = scheduler.run('a', async () => {
      order.push('cutout-start')
      enteredCutout()
      await new Promise(resolve => setTimeout(resolve, 20))
      order.push('cutout-end')
    })
    await inCutout
    await scheduler.runExclusive(async () => {
      order.push('exclusive')
    })
    await cutout
    expect(order).toEqual(['cutout-start', 'cutout-end', 'exclusive'])
  })
})

describe('ProductFolderGate', () => {
  it('serialises the same article and respects abort', async () => {
    const gate = new ProductFolderGate(2)
    const order: string[] = []
    await Promise.all([
      gate.run('sku-1', async () => {
        order.push('a-start')
        await new Promise(resolve => setTimeout(resolve, 20))
        order.push('a-end')
      }, new AbortController().signal),
      gate.run('sku-1', async () => {
        order.push('b')
      }, new AbortController().signal),
    ])
    expect(order).toEqual(['a-start', 'a-end', 'b'])
    const signal = AbortSignal.abort(callerAbortError(AbortSignal.abort()))
    await expect(gate.run('sku-2', async () => 'x', signal)).rejects.toBeInstanceOf(Error)
  })
})
