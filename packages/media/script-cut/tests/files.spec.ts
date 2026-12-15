import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { mediaResponse, readJson, writeJson } from '../src/files.ts'

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'script-cut-files-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })
it('replaces the complete task record and keeps one trailing newline', async () => {
  const file = join(root, 'task.json')
  await writeJson(file, { version: 1 })
  await writeJson(file, { version: 2 })
  expect(await readJson(file)).toEqual({ version: 2 })
  expect(await readFile(file, 'utf8')).toBe('{\n  "version": 2\n}\n')
})
it('serves seekable ranges and suffix ranges without returning the full video', async () => {
  const file = join(root, 'source.mp4')
  await writeFile(file, '0123456789')
  const part = await mediaResponse(new Request('http://local/api/script-cut', { headers: { range: 'bytes=2-4' } }), file, 'video/mp4')
  expect(part.status).toBe(206)
  expect(part.headers.get('content-range')).toBe('bytes 2-4/10')
  expect(await part.text()).toBe('234')
  const suffix = await mediaResponse(new Request('http://local/api/script-cut', { headers: { range: 'bytes=-3' } }), file, 'video/mp4')
  expect(await suffix.text()).toBe('789')
  const head = await mediaResponse(new Request('http://local/api/script-cut', { method: 'HEAD' }), file, 'video/mp4')
  expect(head.headers.get('content-length')).toBe('10')
  expect(await head.text()).toBe('')
})
it('refuses invalid, multiple and out-of-range byte requests', async () => {
  const file = join(root, 'source.mp4')
  await writeFile(file, '0123456789')
  for (const range of ['bytes=10-', 'bytes=5-1', 'bytes=1-2,4-5', 'bytes=-', 'bytes=-0']) {
    expect((await mediaResponse(new Request('http://local/api/script-cut', { headers: { range } }), file, 'video/mp4')).status).toBe(416)
  }
})
it('revalidates private media while preserving range and HEAD semantics', async () => {
  const file = join(root, 'source.mp4')
  await writeFile(file, '0123456789')
  const first = await mediaResponse(new Request('http://local/api/script-cut'), file, 'video/mp4')
  const etag = first.headers.get('etag')!
  expect(first.headers.get('cache-control')).toBe('private, no-cache, must-revalidate')
  await first.arrayBuffer()
  const conditional = await mediaResponse(new Request('http://local/api/script-cut', { method: 'HEAD', headers: { 'if-none-match': etag, range: 'bytes=1-2' } }), file, 'video/mp4')
  expect(conditional.status).toBe(304)
  const partial = await mediaResponse(new Request('http://local/api/script-cut', { method: 'HEAD', headers: { range: 'bytes=1-2' } }), file, 'video/mp4')
  expect(partial.status).toBe(206)
  expect(partial.headers.get('content-range')).toBe('bytes 1-2/10')
  const ifRange = await mediaResponse(new Request('http://local/api/script-cut', { headers: { range: 'bytes=1-2', 'if-range': etag } }), file, 'video/mp4')
  expect(ifRange.status).toBe(200)
  await ifRange.arrayBuffer()
  await writeFile(file, 'changed content')
  const changed = await mediaResponse(new Request('http://local/api/script-cut', { headers: { 'if-none-match': etag } }), file, 'video/mp4')
  expect(changed.status).toBe(200)
  expect(await changed.text()).toBe('changed content')
})
