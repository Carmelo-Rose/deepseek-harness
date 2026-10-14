/** The startup dialog waits for the gateway account, then compares one seen id. */
import { expect, it } from 'vitest'
import { decideReleasePrompt, readAccountScope } from '../src/client/account.ts'
import { writeSeen } from '../src/client/seen.ts'

function memory(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size },
    clear: () => { values.clear() },
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => { values.delete(key) },
    setItem: (key, value) => { values.set(key, value) },
  }
}

function json(body: unknown, status = 200, type?: string): Response {
  const headers = type === undefined ? undefined : { 'content-type': type }
  return new Response(JSON.stringify(body), headers === undefined ? { status } : { status, headers })
}

const signal = new AbortController().signal

it('uses the gateway login and falls back to the browser when the page has no account', async () => {
  const fetchImpl = (async () => json({ name: 'ada', displayName: 'Ada', console: false }, 200, 'application/json; charset=utf-8')) as typeof fetch
  expect(await readAccountScope(fetchImpl, signal)).toEqual({ kind: 'account', name: 'ada' })
  const browserCases = [
    json({ name: 'ada' }, 404, 'application/json'),
  ]
  for (const response of browserCases) {
    expect(await readAccountScope((async () => response) as typeof fetch, signal)).toEqual({ kind: 'browser' })
  }
  await expect(readAccountScope((async () => json({}, 503)) as typeof fetch, signal)).rejects.toThrow('gateway account lookup failed (503)')
  await expect(readAccountScope((async () => { throw new Error('offline') }) as typeof fetch, signal)).rejects.toThrow('offline')
})

it('does not assign a browser scope to an invalid successful gateway response', async () => {
  const invalidResponses = [
    () => new Response('<html>fallback</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    () => json({ name: 'ada' }),
    () => json({ name: '  ' }, 200, 'application/json'),
    () => json({ name: 1 }, 200, 'application/json'),
    () => json(1, 200, 'application/json'),
    () => json(['ada'], 200, 'application/json'),
    () => json(null, 200, 'application/json'),
    () => json({}, 200, 'application/json'),
  ]
  const storage = memory()
  writeSeen(storage, { kind: 'account', name: 'ada' }, '2026-10-14')
  for (const response of invalidResponses) {
    await expect(readAccountScope((async () => response()) as typeof fetch, signal)).rejects.toThrow('invalid gateway account response')
    await expect(decideReleasePrompt((async () => response()) as typeof fetch, signal, '2026-10-14', storage)).resolves.toBeUndefined()
    expect(storage.length).toBe(1)
    expect(storage.getItem('dsh.release-notes.seen.v1')).toBeNull()
  }
})

it('opens only an unseen latest note and ignores an aborted lookup', async () => {
  const storage = memory()
  const account = (async () => json({ name: 'ada' }, 200, 'application/json')) as typeof fetch
  expect(await decideReleasePrompt(account, signal, undefined, storage)).toEqual({ scope: { kind: 'account', name: 'ada' }, prompt: false })
  expect(await decideReleasePrompt(account, signal, '2026-10-14', storage)).toEqual({ scope: { kind: 'account', name: 'ada' }, prompt: true })
  writeSeen(storage, { kind: 'account', name: 'ada' }, '2026-10-01')
  expect((await decideReleasePrompt(account, signal, '2026-10-14', storage))?.prompt).toBe(true)
  writeSeen(storage, { kind: 'account', name: 'ada' }, '2026-10-14')
  expect((await decideReleasePrompt(account, signal, '2026-10-14', storage))?.prompt).toBe(false)
  expect((await decideReleasePrompt(account, signal, '2026-10-01', storage))?.prompt).toBe(false)
  expect(storage.getItem('dsh.release-notes.seen.v1:ada')).toBe('2026-10-14')
  writeSeen(storage, { kind: 'account', name: 'ada' }, 'damaged')
  expect((await decideReleasePrompt(account, signal, '2026-10-14', storage))?.prompt).toBe(true)

  const controller = new AbortController()
  let release: (response: Response) => void = () => {}
  const pending = decideReleasePrompt((() => new Promise<Response>(resolve => { release = resolve })) as typeof fetch, controller.signal, '2026-10-14', storage)
  controller.abort()
  release(json({ name: 'ada' }, 200, 'application/json'))
  await expect(pending).resolves.toBeUndefined()

  const aborted = new AbortController()
  aborted.abort()
  await expect(decideReleasePrompt((async () => { throw new Error('late') }) as typeof fetch, aborted.signal, '2026-10-14', storage)).resolves.toBeUndefined()
  await expect(decideReleasePrompt((async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }) }) as typeof fetch, signal, '2026-10-14', storage)).resolves.toBeUndefined()
  await expect(decideReleasePrompt((async () => { throw 'blocked' }) as typeof fetch, signal, '2026-10-14', storage)).rejects.toBe('blocked')

  const offline = (async () => { throw new Error('offline') }) as typeof fetch
  expect(await decideReleasePrompt(offline, signal, '2026-10-14', memory())).toBeUndefined()
  expect(await decideReleasePrompt(offline, signal, undefined, memory())).toBeUndefined()
  const seen = memory()
  writeSeen(seen, { kind: 'account', name: 'ada' }, '2026-10-14')
  expect(await decideReleasePrompt((async () => json({}, 503)) as typeof fetch, signal, '2026-10-14', seen)).toBeUndefined()
  expect(seen.length).toBe(1)
  expect(seen.getItem('dsh.release-notes.seen.v1')).toBeNull()
  await expect(decideReleasePrompt((async () => new Response('nope', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch, signal, '2026-10-14', memory()))
    .resolves.toBeUndefined()
})
