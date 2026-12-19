/** Bounded, shared original preview work owned by one preview cache. */
interface Work<T> {
  controller: AbortController
  waiters: number
  promise: Promise<T>
}

interface Queued {
  priority: number
  start: () => void
}

/** Schedules shared preview work while keeping cancellation local to its waiters. */
export class PreviewWork {
  private readonly scopes = new Map<object | undefined, Map<string, Work<unknown>>>()
  private readonly queue: Queued[] = []
  private active = 0

  /** @param limit - Maximum active jobs for this service. */
  constructor(private readonly limit = 4) {}

  /**
   * Run a versioned preview once per scope and key.
   * @param scope - Active tenant, or undefined for the local cache.
   * @param key - Versioned source and rendition key.
   * @param priority - Larger values start first when capacity becomes available.
   * @param signal - This caller's cancellation signal.
   * @param load - Work shared by callers of the same key.
   * @returns The shared result.
   */
  async run<T>(scope: object | undefined, key: string, priority: number, signal: AbortSignal,
    load: (signal: AbortSignal) => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    let entries = this.scopes.get(scope)
    if (!entries) {
      entries = new Map<string, Work<unknown>>()
      this.scopes.set(scope, entries)
    }
    let work = entries.get(key) as Work<T> | undefined
    if (!work || work.controller.signal.aborted) {
      const controller = new AbortController()
      const currentEntries = entries
      const promise: Promise<T> = new Promise<T>((resolve, reject) => {
        const cancelQueued = () => {
          const index = this.queue.indexOf(queued)
          if (index < 0) return
          this.queue.splice(index, 1)
          const reason: unknown = controller.signal.reason
          reject(reason instanceof Error ? reason : /* plain-error: cancelQueued constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Preview work aborted', { cause: reason }))
        }
        const start = () => {
          controller.signal.removeEventListener('abort', cancelQueued)
          this.active++
          Promise.resolve().then(() => {
            controller.signal.throwIfAborted()
            return load(controller.signal)
          }).then(resolve, reject).finally(() => {
            this.active--
            this.pump()
          })
        }
        const queued = { priority, start }
        controller.signal.addEventListener('abort', cancelQueued, { once: true })
        this.queue.push(queued)
        this.queue.sort((a, b) => b.priority - a.priority)
        this.pump()
      }).finally(() => {
        if (currentEntries.get(key) === item) currentEntries.delete(key)
        if (currentEntries.size === 0 && this.scopes.get(scope) === currentEntries) this.scopes.delete(scope)
      })
      const item: Work<T> = { controller, waiters: 0, promise }
      entries.set(key, item)
      work = item
    }
    const selected = work
    selected.waiters++
    let listening = true
    const leave = () => {
      if (!listening) return
      listening = false
      if (--selected.waiters === 0) selected.controller.abort()
    }
    signal.addEventListener('abort', leave, { once: true })
    if (signal.aborted) leave()
    try {
      const result = await selected.promise
      signal.throwIfAborted()
      return result
    } finally {
      signal.removeEventListener('abort', leave)
      leave()
    }
  }

  private pump(): void {
    while (this.active < this.limit && this.queue.length > 0) {
      // A strip should not occupy the last slot when another product's main picture arrives.
      if (this.limit > 1 && this.active === this.limit - 1 && this.queue[0]?.priority === 0) return
      this.queue.shift()?.start()
    }
  }
}
