// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { loadRemakeEdit, saveRemakeEdit, submitRemake } from '../src/client/submit.ts'

afterEach(() => { vi.unstubAllGlobals() })

type FetchCall = (input: string, init?: RequestInit) => Promise<Response>

function requestBody(init: RequestInit | undefined): string {
  const body = init?.body
  if (typeof body !== 'string') throw new Error('expected a string request body')
  return body
}

it('stages and submits a person-only request without a product image', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ stage: 'staging' }) })
    .mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetch)
  const video = new File(['video'], 'source.mp4', { type: 'video/mp4' })
  const person = new File(['image'], 'person.png', { type: 'image/png' })
  await submitRemake('session', { jobId: 'job', mode: 'person', notes: '', files: [
    { role: 'source', file: video }, { role: 'person', file: person },
  ] }, new AbortController().signal)
  const init = fetch.mock.calls[0]![1] as RequestInit
  expect(JSON.parse(init.body as string)).toMatchObject({ sessionId: 'session', mode: 'person', revision: 1, files: [
    { role: 'source', name: 'source.mp4' }, { role: 'person', name: 'person.png' },
  ] })
  expect(fetch.mock.calls.map(call => call[0] as string)).toEqual([
    'api/video-remake/jobs', 'api/video-remake/jobs/job/files/0', 'api/video-remake/jobs/job/files/1',
    'api/video-remake/jobs/job/submit',
  ])
})

const original = { role: 'source', name: 'source.mp4', size: 5, mediaType: 'video/mp4', previousIndex: 0 } as const
const person = { role: 'person', name: 'person.png', size: 5, mediaType: 'image/png' } as const
const current = { jobId: 'job', stage: 'pending', revision: 2, editable: true, mode: 'person', notes: 'Revised',
  files: [{ role: original.role, name: original.name, size: original.size, mediaType: original.mediaType }, person] } as const

it('uploads only new files and commits a mixed revision after upload', async () => {
  const fetch = vi.fn<FetchCall>()
    .mockResolvedValueOnce(Response.json({ editId: 'draft', committed: false }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json(current))
  vi.stubGlobal('fetch', fetch)
  const file = new File(['image'], person.name, { type: person.mediaType })
  const result = await saveRemakeEdit({
    jobId: current.jobId, revision: 1, editId: 'draft', mode: 'person', notes: current.notes,
    materials: [original, { role: 'person', file }],
  }, new AbortController().signal)

  expect(result).toEqual({ kind: 'saved', view: current })
  expect(fetch.mock.calls.map(([url, request]) => [url, request?.method])).toEqual([
    ['api/video-remake/jobs/job/edit', 'POST'],
    ['api/video-remake/jobs/job/edit/draft/files/1', 'PUT'],
    ['api/video-remake/jobs/job/edit/draft/commit', 'POST'],
  ])
  expect(JSON.parse(requestBody(fetch.mock.calls[0]?.[1]))).toEqual({
    revision: 1, editId: 'draft', mode: 'person', notes: current.notes, files: [original, person],
  })
  expect(fetch.mock.calls[1]?.[1]?.body).toBe(file)
})

it('uses an acknowledged revision after an interrupted commit and skips the uploads', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ editId: 'draft', committed: true, view: current }))
  vi.stubGlobal('fetch', fetch)
  const result = await saveRemakeEdit({
    jobId: current.jobId, revision: 1, editId: 'draft', mode: 'person', notes: current.notes,
    materials: [original, { role: 'person', file: new File(['image'], person.name, { type: person.mediaType }) }],
  }, new AbortController().signal)
  expect(result).toEqual({ kind: 'saved', view: current })
  expect(fetch).toHaveBeenCalledOnce()
})

it('never publishes after an upload reports a conflict and reads the locked view', async () => {
  const claimed = { ...current, stage: 'claimed', editable: false }
  const fetch = vi.fn<FetchCall>()
    .mockResolvedValueOnce(Response.json({ editId: 'draft', committed: false }))
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(Response.json(claimed))
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  expect(await saveRemakeEdit({
    jobId: current.jobId, revision: 1, editId: 'draft', mode: 'person', notes: current.notes,
    materials: [original, { role: 'person', file: new File(['image'], person.name, { type: person.mediaType }) }],
  }, signal)).toEqual({ kind: 'conflict' })
  expect(await loadRemakeEdit(current.jobId, signal)).toEqual(claimed)
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain('api/video-remake/jobs/job/edit/draft/commit')
})
