// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { submitRemake } from '../src/client/submit.ts'

afterEach(() => { vi.unstubAllGlobals() })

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
  expect(JSON.parse(init.body as string)).toMatchObject({ sessionId: 'session', mode: 'person', files: [
    { role: 'source', name: 'source.mp4' }, { role: 'person', name: 'person.png' },
  ] })
  expect(fetch.mock.calls.map(call => call[0] as string)).toEqual([
    'api/video-remake/jobs', 'api/video-remake/jobs/job/files/0', 'api/video-remake/jobs/job/files/1',
    'api/video-remake/jobs/job/submit',
  ])
})
