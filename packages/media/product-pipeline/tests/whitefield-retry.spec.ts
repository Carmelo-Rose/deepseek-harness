import { describe, expect, it, vi } from 'vitest'
import { retryWhiteFieldRequest } from '../src/whitefield-retry.ts'

describe('retryWhiteFieldRequest', () => {
  it('returns the first successful attempt', async () => {
    const runAttempt = vi.fn(async (attempt: number) => `attempt-${attempt}`)

    await expect(retryWhiteFieldRequest(new AbortController().signal, 'WhiteField main', runAttempt))
      .resolves.toBe('attempt-1')
    expect(runAttempt).toHaveBeenCalledTimes(1)
  })

  it('retries failures and reports the final failure after three attempts', async () => {
    const runAttempt = vi.fn(async (attempt: number) => {
      if (attempt < 3) throw new Error('temporary')
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- Exercise formatting for a non-Error failure value.
      return Promise.reject('final failure')
    })

    await expect(retryWhiteFieldRequest(new AbortController().signal, 'WhiteField SKU field', runAttempt))
      .rejects.toThrow('product-pipeline: WhiteField SKU field failed three times: final failure')
    expect(runAttempt.mock.calls.map(([attempt]) => attempt)).toEqual([1, 2, 3])
  })

  it('rethrows an in-flight failure after the caller aborts', async () => {
    const controller = new AbortController()
    const failure = new Error('cancelled')
    const runAttempt = vi.fn(async () => {
      controller.abort()
      throw failure
    })

    await expect(retryWhiteFieldRequest(controller.signal, 'WhiteField main', runAttempt)).rejects.toBe(failure)
    expect(runAttempt).toHaveBeenCalledTimes(1)
  })
})
