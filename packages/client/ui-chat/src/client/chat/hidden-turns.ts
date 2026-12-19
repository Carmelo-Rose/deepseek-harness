/** Client-local hidden turn state backed by `localStorage` per Session. */

import { createContext, useContext, useSyncExternalStore } from 'react'

const STORAGE_PREFIX = 'dsh.chat.hiddenTurns.'
const EMPTY_SET: ReadonlySet<number> = new Set()

const cache = new Map<string, ReadonlySet<number>>()
const listeners = new Set<() => void>()

/** React context supplying the viewed Session id to flow seats without widening slot contracts. */
const HiddenTurnsSessionContext = createContext<string | undefined>(undefined)

/** Provider wrapping the Chat flow slot with the current Session id. */
export const HiddenTurnsSessionProvider = HiddenTurnsSessionContext.Provider

/** Read the current Session id supplied by `ChatView`, if mounted inside one. */
export function useHiddenTurnsSession(): string | undefined {
  return useContext(HiddenTurnsSessionContext)
}

function storageKey(sessionId: string): string {
  return `${STORAGE_PREFIX}${sessionId}`
}

function readFromStorage(sessionId: string): ReadonlySet<number> {
  try {
    const raw = window.localStorage.getItem(storageKey(sessionId))
    if (raw === null) return EMPTY_SET
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return EMPTY_SET
    const turns = parsed.filter((item): item is number => typeof item === 'number' && Number.isInteger(item) && item >= 0)
    return turns.length === 0 ? EMPTY_SET : new Set(turns)
  } catch (error: unknown) {
    // Unavailable or malformed storage falls back to showing every turn.
    void error
    return EMPTY_SET
  }
}

function getHiddenTurns(sessionId: string | undefined): ReadonlySet<number> {
  if (sessionId === undefined) return EMPTY_SET
  const cached = cache.get(sessionId)
  if (cached !== undefined) return cached
  const loaded = readFromStorage(sessionId)
  cache.set(sessionId, loaded)
  return loaded
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * Subscribe to the set of hidden turn numbers for one Session.
 * @param sessionId - viewed Session id, or `undefined` outside a ChatView.
 * @returns immutable set of turn numbers hidden in this browser.
 */
export function useHiddenTurns(sessionId: string | undefined): ReadonlySet<number> {
  return useSyncExternalStore(
    subscribe,
    () => getHiddenTurns(sessionId),
    () => EMPTY_SET,
  )
}

/**
 * Hide one turn locally for a Session and notify subscribed Chat components.
 * @param sessionId - viewed Session id.
 * @param turn - turn number to hide in the UI.
 */
export function hideTurn(sessionId: string, turn: number): void {
  const current = getHiddenTurns(sessionId)
  if (current.has(turn)) return
  const next = new Set(current)
  next.add(turn)
  cache.set(sessionId, next)
  try {
    window.localStorage.setItem(storageKey(sessionId), JSON.stringify([...next]))
  } catch (error: unknown) {
    // Quota or privacy restrictions still hide the turn for this tab lifetime.
    void error
  }
  for (const listener of listeners) listener()
}
