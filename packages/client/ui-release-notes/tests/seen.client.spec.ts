/** Seen ids stay in localStorage, one key per browser or gateway account. */
import { expect, it } from 'vitest'
import { readSeen, RELEASE_NOTES_BROWSER_SEEN_KEY, seenStorageKey, writeSeen } from '../src/client/seen.ts'
import type { ReleaseNoteScope } from '../src/types.ts'

function memory(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => { values.clear() },
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key) },
    setItem: (key, value) => { values.set(key, value) },
  }
}

function broken(throwValue: unknown): Storage {
  const fail = (): never => { throw throwValue }
  const storage = memory()
  return {
    get length() { return storage.length },
    clear: () => { storage.clear() },
    getItem: fail,
    key: index => storage.key(index),
    removeItem: (key) => { storage.removeItem(key) },
    setItem: fail,
  }
}

const browser: ReleaseNoteScope = { kind: 'browser' }
const account: ReleaseNoteScope = { kind: 'account', name: '李/a' }

it('keeps a browser key and an encoded account key apart', () => {
  const storage = memory()
  expect(seenStorageKey(browser)).toBe(RELEASE_NOTES_BROWSER_SEEN_KEY)
  expect(seenStorageKey(account)).toBe(`${RELEASE_NOTES_BROWSER_SEEN_KEY}:${encodeURIComponent('李/a')}`)
  expect(readSeen(storage, browser)).toBeUndefined()
  expect(writeSeen(storage, browser, '')).toBe(true)
  expect(readSeen(storage, browser)).toBeUndefined()
  expect(writeSeen(storage, account, '2026-10-14')).toBe(true)
  expect(readSeen(storage, account)).toBe('2026-10-14')
  expect(readSeen(storage, browser)).toBeUndefined()
})

it('treats blocked storage as unseen and reports the failed write', () => {
  expect(readSeen(broken(new Error('blocked')), browser)).toBeUndefined()
  expect(writeSeen(broken(new Error('blocked')), browser, '2026-10-14')).toBe(false)
  let readFailure: unknown
  try { readSeen(broken('blocked'), browser) } catch (error) { readFailure = error }
  expect(readFailure).toBe('blocked')
  let writeFailure: unknown
  try { writeSeen(broken('blocked'), account, '2026-10-14') } catch (error) { writeFailure = error }
  expect(writeFailure).toBe('blocked')
})

it('preserves a newer valid seen date and replaces damaged stored ids', () => {
  const storage = memory()
  expect(writeSeen(storage, account, '2026-10-15')).toBe(true)
  expect(writeSeen(storage, account, '2026-10-14')).toBe(true)
  expect(readSeen(storage, account)).toBe('2026-10-15')
  storage.setItem(seenStorageKey(account), 'bad-date')
  expect(writeSeen(storage, account, '2026-10-14')).toBe(true)
  expect(readSeen(storage, account)).toBe('2026-10-14')
})
