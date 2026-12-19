// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTurnBookmarks } from '../src/client/chat/use-turn-bookmarks.ts'

const first = 'bookmark-test-first'
const second = 'bookmark-test-second'
const prefix = 'dsh.chat.turn-bookmarks:'
const originalLocks = Object.getOwnPropertyDescriptor(window.navigator, 'locks')
const originalDatabase = Object.getOwnPropertyDescriptor(window, 'indexedDB')
let lockQueue: Promise<unknown>

beforeEach(() => {
  lockQueue = Promise.resolve()
  Object.defineProperty(window.navigator, 'locks', {
    configurable: true,
    value: {
      request: (_name: string, update: () => void) => {
        const next = lockQueue.then(update)
        lockQueue = next.catch(() => {})
        return next
      },
    },
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  if (originalLocks === undefined) Reflect.deleteProperty(window.navigator, 'locks')
  else Object.defineProperty(window.navigator, 'locks', originalLocks)
  if (originalDatabase === undefined) Reflect.deleteProperty(window, 'indexedDB')
  else Object.defineProperty(window, 'indexedDB', originalDatabase)
  window.localStorage.removeItem(prefix + first)
  window.localStorage.removeItem(prefix + second)
})

describe('turn bookmarks', () => {
  it('persists and removes bookmarks independently for each Session', async () => {
    const hook = renderHook(({ id }) => useTurnBookmarks(id), { initialProps: { id: first } })
    await act(async () => { hook.result.current.toggle(3); await lockQueue })
    expect(window.localStorage.getItem(prefix + first)).toBe('[3]')
    hook.rerender({ id: second })
    expect(hook.result.current.bookmarks.size).toBe(0)
    await act(async () => { hook.result.current.toggle(8); await lockQueue })
    hook.rerender({ id: first })
    expect([...hook.result.current.bookmarks]).toEqual([3])
    await act(async () => { hook.result.current.toggle(3); await lockQueue })
    expect(window.localStorage.getItem(prefix + first)).toBeNull()
    expect(window.localStorage.getItem(prefix + second)).toBe('[8]')
  })

  it('updates the current Session when another tab changes its bookmarks', () => {
    const hook = renderHook(() => useTurnBookmarks(first))
    act(() => {
      window.localStorage.setItem(prefix + first, '[2,4]')
      window.dispatchEvent(new StorageEvent('storage', { key: prefix + first, newValue: '[2,4]' }))
    })
    expect([...hook.result.current.bookmarks]).toEqual([2, 4])
  })

  it('keeps another tab’s update made before the lock is granted and ignores delayed events', async () => {
    const hook = renderHook(() => useTurnBookmarks(first))
    await act(async () => {
      hook.result.current.toggle(86)
      // The other tab writes before this tab receives its storage event.
      window.localStorage.setItem(prefix + first, '[85]')
      await lockQueue
      window.dispatchEvent(new StorageEvent('storage', { key: prefix + first, newValue: '[85]' }))
    })
    expect(JSON.parse(window.localStorage.getItem(prefix + first) ?? 'null')).toEqual([85, 86])
    expect([...hook.result.current.bookmarks]).toEqual([85, 86])
  })

  it('preserves a concurrent addition when removing a bookmark', async () => {
    window.localStorage.setItem(prefix + first, '[85,86]')
    const hook = renderHook(() => useTurnBookmarks(first))
    await act(async () => {
      hook.result.current.toggle(85)
      window.localStorage.setItem(prefix + first, '[85,86,87]')
      await lockQueue
    })
    expect(JSON.parse(window.localStorage.getItem(prefix + first) ?? 'null')).toEqual([86, 87])
    expect([...hook.result.current.bookmarks]).toEqual([86, 87])
  })

  it('coordinates through IndexedDB when Web Locks is unavailable', async () => {
    Reflect.deleteProperty(window.navigator, 'locks')
    const close = vi.fn()
    let transactions = 0
    const database = {
      close,
      transaction: (_store: string, mode: string) => {
        expect(mode).toBe('readwrite')
        transactions++
        const request = { onsuccess: null as (() => void) | null }
        const tx = {
          objectStore: () => ({ get: () => request }),
          oncomplete: null as (() => void) | null,
        }
        queueMicrotask(() => {
          request.onsuccess?.()
          tx.oncomplete?.()
        })
        return tx
      },
    }
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      value: {
        open: () => {
          const request = { result: database, onsuccess: null as (() => void) | null }
          queueMicrotask(() => { request.onsuccess?.() })
          return request
        },
      },
    })
    const hook = renderHook(() => useTurnBookmarks(first))
    act(() => {
      hook.result.current.toggle(85)
      hook.result.current.toggle(86)
    })
    await waitFor(() => { expect([...hook.result.current.bookmarks]).toEqual([85, 86]) })
    expect(window.localStorage.getItem(prefix + first)).toBe('[85,86]')
    expect(transactions).toBe(2)
    await waitFor(() => { expect(close).toHaveBeenCalledTimes(2) })
  })

  it('reports failure when neither locking mechanism is available', async () => {
    Reflect.deleteProperty(window.navigator, 'locks')
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined })
    const hook = renderHook(() => useTurnBookmarks(first))
    act(() => { hook.result.current.toggle(3) })
    await waitFor(() => { expect(hook.result.current.saveFailed).toBe(true) })
    expect([...hook.result.current.bookmarks]).toEqual([])
    expect(window.localStorage.getItem(prefix + first)).toBeNull()
  })
  it('retains the saved state on failure and retries the same action', async () => {
    const hook = renderHook(() => useTurnBookmarks(first))
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Storage unavailable') })
    await act(async () => { hook.result.current.toggle(3); await lockQueue })
    expect(hook.result.current.saveFailed).toBe(true)
    expect([...hook.result.current.bookmarks]).toEqual([])
    expect(window.localStorage.getItem(prefix + first)).toBeNull()
    write.mockRestore()
    await act(async () => { hook.result.current.toggle(3); await lockQueue })
    expect(hook.result.current.saveFailed).toBe(false)
    expect([...hook.result.current.bookmarks]).toEqual([3])
    expect(window.localStorage.getItem(prefix + first)).toBe('[3]')
  })
})
