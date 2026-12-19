/**
 * In-process cutout and WhiteField arbiter: same-folder fairness, global
 * ceilings, exclusive GPU, and per-article `run` serialisation.
 * @module @deepseek-ai/dsh-product-pipeline/scheduler
 */

import { callerAbortError } from './abort.ts'
import { emitPipelineTiming } from './timing.ts'

type CutoutWaiter = {
  folderKey: string
  resolve: (release: () => void) => void
  reject: (reason: Error) => void
  signal?: AbortSignal
  onAbort?: () => void
}

type ExclusiveWaiter = Omit<CutoutWaiter, 'folderKey'>

/** Cutout / exclusive-GPU face used by prepare, main, and SKU. */
export interface CutoutScheduler {
  /**
   * Run `work` under the global and per-folder cutout ceilings.
   * @param folderKey - same-article queue id (`relativePath`).
   * @param work - cutout body.
   * @param signal - cancellation; already-aborted rejects immediately.
   */
  run<T>(folderKey: string, work: () => Promise<T>, signal?: AbortSignal): Promise<T>
  /**
   * Wait for in-flight cutouts, then give WhiteField exclusive GPU use.
   * @param work - WhiteField body.
   * @param signal - cancellation.
   */
  runExclusive<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T>
}

/** Pass-through scheduler for isolated unit tests that do not share a GPU. */
export const passthroughScheduler: CutoutScheduler = {
  run: async <T>(_folderKey: string, work: () => Promise<T>): Promise<T> => work(),
  runExclusive: async <T>(work: () => Promise<T>): Promise<T> => work(),
}

/**
 * Shared cutout ceiling that prefers the least-occupied folder and rotates ties.
 */
export class ProductCutoutScheduler implements CutoutScheduler {
  private readonly globalCutouts: number
  private readonly perFolderCutouts: number
  private active = 0
  private readonly activeByFolder = new Map<string, number>()
  private readonly waitersByFolder = new Map<string, CutoutWaiter[]>()
  private folderOrder: string[] = []
  private lastGrantedFolder: string | null = null
  private drainScheduled = false
  private exclusiveHeld = false
  private exclusiveWaiters: ExclusiveWaiter[] = []

  /**
   * @param settings - global and per-folder cutout ceilings.
   */
  constructor(settings: { readonly globalCutouts: number; readonly perFolderCutouts: number }) {
    this.globalCutouts = Math.max(1, Math.floor(settings.globalCutouts))
    this.perFolderCutouts = Math.min(
      this.globalCutouts,
      Math.max(1, Math.floor(settings.perFolderCutouts)),
    )
  }

  async run<T>(folderKey: string, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(folderKey, signal)
    try {
      return await work()
    } finally {
      release()
    }
  }

  async runExclusive<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const waitStarted = performance.now()
    const release = await this.acquireExclusive(signal)
    emitPipelineTiming('exclusive.wait', performance.now() - waitStarted, true)
    const holdStarted = performance.now()
    try {
      const value = await work()
      emitPipelineTiming('exclusive.hold', performance.now() - holdStarted, true)
      return value
    } catch (error: unknown) {
      emitPipelineTiming('exclusive.hold', performance.now() - holdStarted, false, {
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    } finally {
      release()
    }
  }

  private acquire(folderKey: string, signal?: AbortSignal): Promise<() => void> {
    if (folderKey.length === 0) return Promise.reject(/* plain-error: acquire constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('product-pipeline: cutout queue id is empty'))
    if (signal?.aborted) return Promise.reject(callerAbortError(signal))
    return new Promise<() => void>((resolve, reject) => {
      const waiter: CutoutWaiter = { folderKey, resolve, reject, ...(signal === undefined ? {} : { signal }) }
      const onAbort = (): void => {
        this.removeWaiter(waiter)
        if (signal === undefined) return
        reject(callerAbortError(signal))
        this.scheduleDrain()
      }
      waiter.onAbort = onAbort
      const queue = this.waitersByFolder.get(folderKey) ?? []
      if (!this.waitersByFolder.has(folderKey)) {
        this.waitersByFolder.set(folderKey, queue)
        this.folderOrder.push(folderKey)
      }
      queue.push(waiter)
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) onAbort()
      this.scheduleDrain()
    })
  }

  private acquireExclusive(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(callerAbortError(signal))
    return new Promise<() => void>((resolve, reject) => {
      const waiter: ExclusiveWaiter = { resolve, reject, ...(signal === undefined ? {} : { signal }) }
      const onAbort = (): void => {
        const index = this.exclusiveWaiters.indexOf(waiter)
        if (index >= 0) this.exclusiveWaiters.splice(index, 1)
        if (signal === undefined) return
        reject(callerAbortError(signal))
        this.scheduleDrain()
      }
      waiter.onAbort = onAbort
      this.exclusiveWaiters.push(waiter)
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) onAbort()
      this.scheduleDrain()
    })
  }

  private scheduleDrain(): void {
    if (this.drainScheduled) return
    this.drainScheduled = true
    queueMicrotask(() => {
      this.drainScheduled = false
      this.drain()
    })
  }

  private drain(): void {
    if (this.exclusiveHeld) return
    if (this.exclusiveWaiters.length > 0) {
      if (this.active > 0) return
      const waiter = this.exclusiveWaiters.shift()
      if (waiter === undefined) return
      if (waiter.onAbort !== undefined) waiter.signal?.removeEventListener('abort', waiter.onAbort)
      this.exclusiveHeld = true
      waiter.resolve(this.releaseExclusive())
      return
    }
    while (this.active < this.globalCutouts) {
      const folderKey = this.nextFolderToGrant()
      if (folderKey === null) return
      const queue = this.waitersByFolder.get(folderKey)
      const waiter = queue?.shift()
      if (waiter === undefined) {
        this.pruneFolder(folderKey)
        continue
      }
      if (waiter.onAbort !== undefined) waiter.signal?.removeEventListener('abort', waiter.onAbort)
      this.active += 1
      this.activeByFolder.set(folderKey, (this.activeByFolder.get(folderKey) ?? 0) + 1)
      this.lastGrantedFolder = folderKey
      waiter.resolve(this.releaseFor(folderKey))
    }
  }

  private releaseExclusive(): () => void {
    let released = false
    return (): void => {
      if (released) return
      released = true
      this.exclusiveHeld = false
      this.scheduleDrain()
    }
  }

  private nextFolderToGrant(): string | null {
    const candidates = this.folderOrder.filter((folderKey) => {
      const queue = this.waitersByFolder.get(folderKey)
      return Boolean(queue?.length) && (this.activeByFolder.get(folderKey) ?? 0) < this.perFolderCutouts
    })
    if (candidates.length === 0) return null
    const fewestActive = Math.min(...candidates.map(key => this.activeByFolder.get(key) ?? 0))
    const eligible = new Set(candidates.filter(key => (this.activeByFolder.get(key) ?? 0) === fewestActive))
    const lastIndex = this.lastGrantedFolder === null ? -1 : this.folderOrder.indexOf(this.lastGrantedFolder)
    for (let offset = 1; offset <= this.folderOrder.length; offset += 1) {
      const key = this.folderOrder[(lastIndex + offset + this.folderOrder.length) % this.folderOrder.length]
      if (key !== undefined && eligible.has(key)) return key
    }
    return candidates[0] ?? null
  }

  private releaseFor(folderKey: string): () => void {
    let released = false
    return (): void => {
      if (released) return
      released = true
      const previous = this.activeByFolder.get(folderKey) ?? 0
      this.active = Math.max(0, this.active - 1)
      if (previous <= 1) this.activeByFolder.delete(folderKey)
      else this.activeByFolder.set(folderKey, previous - 1)
      this.pruneFolder(folderKey)
      this.scheduleDrain()
    }
  }

  private removeWaiter(waiter: CutoutWaiter): void {
    const queue = this.waitersByFolder.get(waiter.folderKey)
    const index = queue?.indexOf(waiter) ?? -1
    if (index >= 0) queue?.splice(index, 1)
    this.pruneFolder(waiter.folderKey)
  }

  private pruneFolder(folderKey: string): void {
    const queue = this.waitersByFolder.get(folderKey)
    if ((queue?.length ?? 0) > 0 || (this.activeByFolder.get(folderKey) ?? 0) > 0) return
    this.waitersByFolder.delete(folderKey)
    this.folderOrder = this.folderOrder.filter(key => key !== folderKey)
    if (this.lastGrantedFolder === folderKey) this.lastGrantedFolder = null
  }
}

type FolderWaiter = {
  folderKey: string
  resolve: () => void
  reject: (reason: Error) => void
  signal: AbortSignal
  onAbort: () => void
}

/**
 * Serialises `run` calls for the same article and caps concurrent folders.
 */
export class ProductFolderGate {
  private active = 0
  private readonly activeKeys = new Set<string>()
  private readonly waiters: FolderWaiter[] = []

  /**
   * @param activeFolders - concurrent product-folder ceiling.
   */
  constructor(private readonly activeFolders: number) {}

  /**
   * Run one folder job: wait for an earlier same-key job, then a global slot.
   * @param folderKey - canonical output folder of the product (one key per published directory).
   * @param work - the whole product-set body.
   * @param signal - cancellation.
   * @returns the completed product-set result after exclusive folder execution.
   */
  async run<T>(folderKey: string, work: () => Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) throw callerAbortError(signal)
    await this.acquire(folderKey, signal)
    try {
      return await work()
    } finally {
      this.release(folderKey)
    }
  }

  private acquire(folderKey: string, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const waiter: FolderWaiter = {
        folderKey,
        resolve,
        reject,
        signal,
        onAbort: () => {
          const index = this.waiters.indexOf(waiter)
          if (index >= 0) this.waiters.splice(index, 1)
          reject(callerAbortError(signal))
          this.enqueueGrant()
        },
      }
      this.waiters.push(waiter)
      signal.addEventListener('abort', waiter.onAbort, { once: true })
      if (signal.aborted) waiter.onAbort()
      this.enqueueGrant()
    })
  }

  private release(folderKey: string): void {
    this.active = Math.max(0, this.active - 1)
    this.activeKeys.delete(folderKey)
    this.enqueueGrant()
  }

  private enqueueGrant(): void {
    queueMicrotask(() => {
      this.grantNextFolders()
    })
  }

  private grantNextFolders(): void {
    while (this.active < this.activeFolders) {
      const index = this.waiters.findIndex(waiter => !this.activeKeys.has(waiter.folderKey))
      if (index < 0) return
      const waiter = this.waiters.splice(index, 1)[0]
      if (waiter === undefined) return
      waiter.signal.removeEventListener('abort', waiter.onAbort)
      this.active += 1
      this.activeKeys.add(waiter.folderKey)
      waiter.resolve()
    }
  }
}
