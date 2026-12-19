import { useCallback, useSyncExternalStore } from 'react'

const STORAGE_PREFIX = 'dsh.chat.turn-bookmarks:'

interface BookmarkSnapshot {
  readonly bookmarks: ReadonlySet<number>
  readonly saveFailed: boolean
}

const EMPTY: BookmarkSnapshot = { bookmarks: new Set<number>(), saveFailed: false }
const snapshots = new Map<string, BookmarkSnapshot>()
const listeners = new Map<string, Set<() => void>>()

function isTurn(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function decode(raw: string | null): BookmarkSnapshot {
  if (raw === null) return EMPTY
  try {
    const value: unknown = JSON.parse(raw)
    if (Array.isArray(value)) return { bookmarks: new Set(value.filter(isTurn)), saveFailed: false }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  return EMPTY
}

function snapshotFor(sessionId: string | undefined): BookmarkSnapshot {
  if (sessionId === undefined) return EMPTY
  const cached = snapshots.get(sessionId)
  if (cached !== undefined) return cached
  let snapshot = EMPTY
  try {
    snapshot = decode(window.localStorage.getItem(STORAGE_PREFIX + sessionId))
  } catch (_storageUnavailable) {
    // Browser storage can be unavailable in restricted contexts.
  }
  snapshots.set(sessionId, snapshot)
  return snapshot
}

function publish(sessionId: string): void {
  listeners.get(sessionId)?.forEach((listener) => { listener() })
}

function onStorage(event: StorageEvent): void {
  if (event.key === null) {
    snapshots.clear()
    for (const id of listeners.keys()) publish(id)
  } else {
    if (!event.key.startsWith(STORAGE_PREFIX)) return
    const sessionId = event.key.slice(STORAGE_PREFIX.length)
    if (!snapshots.has(sessionId)) return
    snapshots.set(sessionId, decode(event.newValue))
    publish(sessionId)
  }
}

function subscribe(sessionId: string | undefined, listener: () => void): () => void {
  if (sessionId === undefined) return () => {}
  if (listeners.size === 0) window.addEventListener('storage', onStorage)
  const observers = listeners.get(sessionId) ?? new Set<() => void>()
  listeners.set(sessionId, observers)
  observers.add(listener)
  return () => {
    observers.delete(listener)
    if (observers.size === 0) {
      listeners.delete(sessionId)
      snapshots.delete(sessionId)
    }
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

function toggleBookmark(sessionId: string | undefined, turn: number): void {
  if (sessionId === undefined || !isTurn(turn)) return
  const bookmarks = new Set(snapshotFor(sessionId).bookmarks)
  if (bookmarks.has(turn)) bookmarks.delete(turn)
  else bookmarks.add(turn)
  let saveFailed = false
  try {
    if (bookmarks.size === 0) window.localStorage.removeItem(STORAGE_PREFIX + sessionId)
    else window.localStorage.setItem(STORAGE_PREFIX + sessionId, JSON.stringify([...bookmarks]))
  } catch {
    // Keep the current view usable and report the failed persistence.
    saveFailed = true
  }
  snapshots.set(sessionId, { bookmarks, saveFailed })
  publish(sessionId)
}

/** Read and toggle locally persisted bookmarks for one Session. */
export function useTurnBookmarks(sessionId: string | undefined): {
  readonly bookmarks: ReadonlySet<number>
  readonly toggle: (turn: number) => void
  readonly saveFailed: boolean
} {
  const getSnapshot = useCallback(() => snapshotFor(sessionId), [sessionId])
  const observe = useCallback((listener: () => void) => subscribe(sessionId, listener), [sessionId])
  const snapshot = useSyncExternalStore(observe, getSnapshot, () => EMPTY)
  const toggle = useCallback((turn: number) => { toggleBookmark(sessionId, turn) }, [sessionId])
  return { ...snapshot, toggle }
}
