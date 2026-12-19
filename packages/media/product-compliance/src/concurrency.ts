/** Bounded report work that retains ownership until every started operation settles. */

/**
 * Share a concurrency budget across operations; queued operations check cancellation before starting.
 * @param concurrency - Positive integer number of operations allowed at once.
 * @param signal - Owner cancellation.
 * @returns A scheduler that releases its slot after success or failure.
 */
export function createConcurrencyLimit(concurrency: number, signal: AbortSignal): <T>(operation: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: Array<() => void> = []
  return async <T>(operation: () => Promise<T>): Promise<T> => {
    signal.throwIfAborted()
    if (active >= concurrency) await new Promise<void>(resolve => waiting.push(resolve))
    else active++
    try {
      signal.throwIfAborted()
      return await operation()
    } finally {
      const next = waiting.shift()
      if (next === undefined) active--
      else next()
    }
  }
}

/**
 * Process inputs concurrently while retaining input order and draining started work on failure.
 * @param items - Inputs in output order.
 * @param concurrency - Positive integer worker limit.
 * @param signal - Owner cancellation.
 * @param operation - Work performed once for each admitted input.
 * @returns Ordered results, or the first worker failure after every worker settles.
 */
export async function mapConcurrent<T, R>(
  items: readonly T[], concurrency: number, signal: AbortSignal,
  operation: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = []
  let cursor = 0
  let failed = false
  const workers = Array.from({ length: Math.min(items.length, concurrency) }, async () => {
    while (!failed && cursor < items.length) {
      const index = cursor++
      const item = items[index]
      if (item === undefined) throw /* plain-error: mapConcurrent throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`mapConcurrent: missing item at index ${String(index)}`)
      try {
        signal.throwIfAborted()
        results[index] = await operation(item, index)
      } catch (error) {
        failed = true
        throw error
      }
    }
  })
  const settled = await Promise.allSettled(workers)
  const failure = settled.find(result => result.status === 'rejected')
  if (failure?.status === 'rejected') throw failure.reason
  return results
}
