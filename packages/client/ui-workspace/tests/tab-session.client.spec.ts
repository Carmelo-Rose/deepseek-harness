import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearTabSession, readTabSession, webTabMemoryActive, writeTabSession } from '../src/client/tab-session.ts'

afterEach(() => { vi.unstubAllGlobals() })

/** @param protocol - the page protocol under test. */
function memory(protocol: string): Map<string, string> {
  const entries = new Map<string, string>()
  vi.stubGlobal('location', { protocol })
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value) },
    removeItem: (key: string) => { entries.delete(key) },
  })
  return entries
}

describe('tab session memory', () => {
  it('remembers a session for an http(s) page and does not write the page URL', () => {
    const entries = memory('https:')
    expect(webTabMemoryActive()).toBe(true)
    writeTabSession('session-1')
    expect(readTabSession()).toBe('session-1')
    expect(entries.get('dsh.tab.session')).toBe('session-1')
    expect(entries.has('session')).toBe(false)
    clearTabSession()
    expect(readTabSession()).toBeUndefined()
  })

  it('stays inactive on the desktop protocol', () => {
    memory('dsh-app:')
    expect(webTabMemoryActive()).toBe(false)
    writeTabSession('session-1')
    expect(readTabSession()).toBeUndefined()
  })
})
