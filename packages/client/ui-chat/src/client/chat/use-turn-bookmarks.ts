import { useCallback, useSyncExternalStore } from 'react'

const STORAGE_PREFIX = 'dsh.chat.turn-bookmarks:'
const LOCK_DATABASE = 'dsh-chat-bookmark-locks'
const LOCK_STORE = 'sessions'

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

function readBookmarks(sessionId: string): BookmarkSnapshot {
  return decode(window.localStorage.getItem(STORAGE_PREFIX + sessionId))
}

function snapshotFor(sessionId: string | undefined): BookmarkSnapshot {
  if (sessionId === undefined) return EMPTY
  const cached = snapshots.get(sessionId)
  if (cached !== undefined) return cached
  let snapshot = EMPTY
  try {
    snapshot = readBookmarks(sessionId)
  } catch (_storageUnavailable) {
    // Browser storage can be unavailable in restricted contexts.
  }
  snapshots.set(sessionId, snapshot)
  return snapshot
}

function publish(sessionId: string): void {
  listeners.get(sessionId)?.forEach((listener) => { listener() })
}

function updateSnapshot(sessionId: string, snapshot: BookmarkSnapshot): void {
  const previous = snapshots.get(sessionId)
  if (previous !== undefined && previous.saveFailed === snapshot.saveFailed
    && previous.bookmarks.size === snapshot.bookmarks.size
    && [...previous.bookmarks].every(turn => snapshot.bookmarks.has(turn))) return
  snapshots.set(sessionId, snapshot)
  publish(sessionId)
}

function refresh(sessionId: string): void {
  try {
    updateSnapshot(sessionId, readBookmarks(sessionId))
  } catch (_storageUnavailable) {
    // Retain the last visible snapshot while storage is unavailable.
  }
}

function onStorage(event: StorageEvent): void {
  if (event.key === null) {
    for (const id of snapshots.keys()) refresh(id)
  } else if (event.key.startsWith(STORAGE_PREFIX)) {
    const sessionId = event.key.slice(STORAGE_PREFIX.length)
    // Events can arrive after a later write. Read the current value instead.
    if (snapshots.has(sessionId)) refresh(sessionId)
  }
}

function subscribe(sessionId: string | undefined, listener: () => void): () => void {
  if (sessionId === undefined) return () => {}
  if (listeners.size === 0) window.addEventListener('storage', onStorage)
  const observers = listeners.get(sessionId) ?? new Set<() => void>()
  listeners.set(sessionId, observers)
  observers.add(listener)
  // The value may have changed between render and subscription.
  refresh(sessionId)
  return () => {
    observers.delete(listener)
    if (observers.size === 0) {
      listeners.delete(sessionId)
      snapshots.delete(sessionId)
    }
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

function openLockDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(LOCK_DATABASE, 1)
    request.onupgradeneeded = () => { request.result.createObjectStore(LOCK_STORE) }
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(new Error('Bookmark lock database could not be opened', { cause: request.error })) }
    request.onblocked = () => { reject(new Error('Bookmark lock database is blocked')) }
  })
}

async function withDatabaseLock(sessionId: string, update: () => void): Promise<void> {
  const db = await openLockDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      // Read-write transactions on this store are exclusive across tabs.
      const tx = db.transaction(LOCK_STORE, 'readwrite')
      let failure: Error | undefined
      const request = tx.objectStore(LOCK_STORE).get(sessionId)
      request.onsuccess = () => {
        try {
          update()
        } catch (error) {
          failure = error instanceof Error ? error : new Error('Bookmark update failed', { cause: error })
          tx.abort()
        }
      }
      tx.oncomplete = () => { resolve() }
      tx.onabort = () => { reject(failure ?? new Error('Bookmark lock was aborted', { cause: tx.error })) }
      tx.onerror = () => { reject(new Error('Bookmark lock failed', { cause: tx.error })) }
    })
  } finally {
    db.close()
  }
}

async function withBookmarkLock(sessionId: string, update: () => void): Promise<void> {
  const locks = (window.navigator as Partial<Navigator>).locks
  if (locks !== undefined) {
    await locks.request(STORAGE_PREFIX + sessionId, update)
  } else {
    // Web Locks requires a secure context. IndexedDB also coordinates HTTP tabs.
    await withDatabaseLock(sessionId, update)
  }
}

async function toggleBookmark(sessionId: string | undefined, turn: number): Promise<void> {
  if (sessionId === undefined || !isTurn(turn)) return
  const shouldAdd = !snapshotFor(sessionId).bookmarks.has(turn)
  try {
    await withBookmarkLock(sessionId, () => {
      const bookmarks = new Set(readBookmarks(sessionId).bookmarks)
      if (shouldAdd) bookmarks.add(turn)
      else bookmarks.delete(turn)
      if (bookmarks.size === 0) window.localStorage.removeItem(STORAGE_PREFIX + sessionId)
      else window.localStorage.setItem(STORAGE_PREFIX + sessionId, JSON.stringify([...bookmarks]))
    })
    refresh(sessionId)
  } catch (_saveFailed) {
    // Keep the last saved value so the same action can be retried.
    const snapshot = snapshotFor(sessionId)
    updateSnapshot(sessionId, { bookmarks: snapshot.bookmarks, saveFailed: true })
  }
}

/**
 * Read and toggle locally persisted bookmarks for one Session.
 * @param sessionId - Session whose bookmarks are displayed, if available.
 * @returns the current bookmarks, toggle action, and persistence status.
 */
export function useTurnBookmarks(sessionId: string | undefined): {
  readonly bookmarks: ReadonlySet<number>
  readonly toggle: (turn: number) => void
  readonly saveFailed: boolean
} {
  const getSnapshot = useCallback(() => snapshotFor(sessionId), [sessionId])
  const observe = useCallback((listener: () => void) => subscribe(sessionId, listener), [sessionId])
  const snapshot = useSyncExternalStore(observe, getSnapshot, () => EMPTY)
  const toggle = useCallback((turn: number) => { void toggleBookmark(sessionId, turn) }, [sessionId])
  return { ...snapshot, toggle }
}
