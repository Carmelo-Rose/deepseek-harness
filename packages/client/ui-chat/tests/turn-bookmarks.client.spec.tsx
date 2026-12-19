// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useTurnBookmarks } from '../src/client/chat/use-turn-bookmarks.ts'

const first = 'bookmark-test-first'
const second = 'bookmark-test-second'
const prefix = 'dsh.chat.turn-bookmarks:'

afterEach(() => {
  cleanup()
  window.localStorage.removeItem(prefix + first)
  window.localStorage.removeItem(prefix + second)
})

describe('turn bookmarks', () => {
  it('persists and removes bookmarks independently for each Session', () => {
    const hook = renderHook(({ id }) => useTurnBookmarks(id), { initialProps: { id: first } })
    act(() => { hook.result.current.toggle(3) })
    expect(window.localStorage.getItem(prefix + first)).toBe('[3]')
    hook.rerender({ id: second })
    expect(hook.result.current.bookmarks.size).toBe(0)
    act(() => { hook.result.current.toggle(8) })
    hook.rerender({ id: first })
    expect([...hook.result.current.bookmarks]).toEqual([3])
    act(() => { hook.result.current.toggle(3) })
    expect(window.localStorage.getItem(prefix + first)).toBeNull()
    expect(window.localStorage.getItem(prefix + second)).toBe('[8]')
  })

  it('updates the current Session when another tab changes its bookmarks', () => {
    const hook = renderHook(() => useTurnBookmarks(first))
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: prefix + first, newValue: '[2,4]' }))
    })
    expect([...hook.result.current.bookmarks]).toEqual([2, 4])
  })
})
